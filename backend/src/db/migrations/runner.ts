/**
 * Migration runner (ST1-003): forward-only, one dedicated connection, one lock,
 * one transaction.
 *
 * - Files are read and hashed by Drizzle's own reader (see journal.ts).
 * - History lives in Drizzle's table, `drizzle.__drizzle_migrations`
 *   (`id`, `hash`, `created_at` = journal `when`), written with the same SQL
 *   Drizzle uses (verified by tests/migration.drizzle-compat.test.ts), so
 *   Drizzle and drizzle-kit read it exactly as they would their own.
 * - Unlike Drizzle's `migrate()`, it takes an advisory lock, verifies every
 *   recorded hash, refuses out-of-order or unknown history, reports which
 *   migration and statement failed, and never prints a URL or error detail.
 */
import { Client } from "pg";
import type { MigrationConfig } from "../../config/migration";
import { toDatabaseConnectionError } from "../client";
import { MigrationJournalError, readLocalMigrations, type LocalMigration } from "./journal";
import { planMigrations, type AppliedRow, type MigrationPlan } from "./plan";

export const MIGRATIONS_SCHEMA = "drizzle";
export const MIGRATIONS_TABLE = "__drizzle_migrations";

/**
 * Advisory lock key held while migrating. A fixed constant (not a hash), so
 * every runner in every environment agrees on it.
 */
export const MIGRATION_LOCK_KEY = "7202612080003";

/** How long a migration may wait for a table lock before failing (protects live queries). */
export const DDL_LOCK_TIMEOUT = "10s";

/** The SQL this runner sends; the Drizzle-format statements are checked against Drizzle. */
export const MIGRATION_SQL = {
  createSchema: `CREATE SCHEMA IF NOT EXISTS "${MIGRATIONS_SCHEMA}"`,
  createTable: `
			CREATE TABLE IF NOT EXISTS "${MIGRATIONS_SCHEMA}"."${MIGRATIONS_TABLE}" (
				id SERIAL PRIMARY KEY,
				hash text NOT NULL,
				created_at bigint
			)
		`,
  insertApplied: `insert into "${MIGRATIONS_SCHEMA}"."${MIGRATIONS_TABLE}" ("hash", "created_at") values($1, $2)`,
  historyExists: `select to_regclass('"${MIGRATIONS_SCHEMA}"."${MIGRATIONS_TABLE}"') is not null as "exists"`,
  readHistory: `select id, hash, created_at from "${MIGRATIONS_SCHEMA}"."${MIGRATIONS_TABLE}" order by id`,
  tryLock: "select pg_try_advisory_lock($1) as locked",
  unlock: "select pg_advisory_unlock($1)",
  setLockTimeout: `SET LOCAL lock_timeout = '${DDL_LOCK_TIMEOUT}'`,
} as const;

export type MigrationFailureReason =
  | "journal"
  | "connection"
  | "lock_timeout"
  | "history_conflict"
  | "not_fresh"
  | "migration_failed"
  | "verification_failed";

/** A migration run that did not complete. Messages never contain URLs, values or error details. */
export class MigrationError extends Error {
  constructor(
    readonly reason: MigrationFailureReason,
    message: string,
    readonly problems: readonly string[] = [],
  ) {
    super(message);
    this.name = "MigrationError";
  }
}

export interface MigrationLogger {
  info: (message: string) => void;
  error: (message: string) => void;
}

/** The part of `pg.Client` the runner uses; injectable for tests. */
export interface MigrationClient {
  connect(): Promise<unknown>;
  query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
  end(): Promise<void>;
  on(event: "error", listener: (error: Error) => void): unknown;
}

export interface MigrationOptions {
  config: MigrationConfig;
  migrationsFolder: string;
  logger?: MigrationLogger;
  /** Injected for tests; defaults to a new `pg.Client`. */
  createClient?: (config: MigrationConfig) => MigrationClient;
  /** Delay between lock attempts, in ms. */
  lockRetryMillis?: number;
}

export interface MigrationStatus {
  /** Database name (not secret). */
  database: string;
  /** Whether the history table exists yet. */
  historyExists: boolean;
  plan: MigrationPlan;
}

export interface MigrationResult {
  /** Tags applied by this run, in order; empty when already up to date. */
  applied: string[];
  status: MigrationStatus;
}

const defaultClient = (config: MigrationConfig): MigrationClient =>
  new Client({
    connectionString: config.connectionString,
    connectionTimeoutMillis: config.connectionTimeoutMillis,
    application_name: config.applicationName,
  });

const SQLSTATE = /^[0-9A-Z]{5}$/;

/** The shared connection messages name DATABASE_URL; migrations use MIGRATION_DATABASE_URL. */
const connectionMessage = (error: unknown, timeoutMillis?: number): string =>
  toDatabaseConnectionError(error, timeoutMillis).message.replace(/\bDATABASE_URL\b/g, "MIGRATION_DATABASE_URL");

/**
 * `[code] message` for a PostgreSQL error; never `detail`, `where`, `hint` or
 * parameters. Class 22 (data exception) messages quote the offending value,
 * e.g. `invalid input syntax for type integer: "…"`, which can be row data,
 * so for those only the code is shown.
 */
export const describeSqlError = (error: unknown): string => {
  const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown };
  if (typeof code === "string" && SQLSTATE.test(code) && typeof message === "string") {
    if (code.startsWith("22")) {
      return `[${code}] data exception (message withheld: it can contain row values)`;
    }
    return `[${code}] ${message}`;
  }
  return connectionMessage(error);
};

const loadLocal = (folder: string): LocalMigration[] => {
  try {
    return readLocalMigrations(folder);
  } catch (error) {
    if (error instanceof MigrationJournalError) {
      throw new MigrationError("journal", error.message, error.problems);
    }
    throw error;
  }
};

async function connect(options: MigrationOptions): Promise<MigrationClient> {
  const client = (options.createClient ?? defaultClient)(options.config);
  // A dropped connection also rejects the pending query; this only stops a crash.
  client.on("error", () => undefined);
  try {
    await client.connect();
  } catch (error) {
    await client.end().catch(() => undefined);
    throw new MigrationError("connection", connectionMessage(error, options.config.connectionTimeoutMillis));
  }
  return client;
}

async function readHistory(client: MigrationClient): Promise<{ exists: boolean; rows: AppliedRow[] }> {
  const { rows: existsRows } = await client.query(MIGRATION_SQL.historyExists);
  if (existsRows[0]?.exists !== true) return { exists: false, rows: [] };
  const { rows } = await client.query(MIGRATION_SQL.readHistory);
  return {
    exists: true,
    rows: rows.map((row) => ({
      id: Number(row.id),
      hash: String(row.hash),
      // bigint arrives as a string; Drizzle compares it with Number() as well.
      createdAt: Number(row.created_at),
    })),
  };
}

async function readStatus(client: MigrationClient, options: MigrationOptions, local: LocalMigration[]) {
  try {
    const history = await readHistory(client);
    const status: MigrationStatus = {
      database: options.config.database,
      historyExists: history.exists,
      plan: planMigrations(local, history.rows),
    };
    return { status, recorded: history.rows.length };
  } catch (error) {
    throw new MigrationError("connection", `Could not read the migration history: ${describeSqlError(error)}`);
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function acquireLock(client: MigrationClient, options: MigrationOptions): Promise<void> {
  const deadline = Date.now() + options.config.lockTimeoutMillis;
  const retry = options.lockRetryMillis ?? 1_000;
  for (;;) {
    let locked: unknown;
    try {
      const { rows } = await client.query(MIGRATION_SQL.tryLock, [MIGRATION_LOCK_KEY]);
      locked = rows[0]?.locked;
    } catch (error) {
      throw new MigrationError("connection", `Could not take the migration lock: ${describeSqlError(error)}`);
    }
    if (locked === true) return;
    if (Date.now() + retry > deadline) {
      throw new MigrationError(
        "lock_timeout",
        `Another migration run held the lock for over ${options.config.lockTimeoutMillis} ms; nothing was changed`,
      );
    }
    options.logger?.info("[migrations] another migration run is in progress; waiting for its lock");
    await sleep(retry);
  }
}

/** Applies `pending` in one transaction: all of them, or none. */
async function applyPending(client: MigrationClient, pending: LocalMigration[]): Promise<void> {
  const failed = (message: string): never => {
    throw new MigrationError(
      "migration_failed",
      `${message}. The transaction was rolled back; no migrations were applied`,
    );
  };

  await client.query("BEGIN");
  try {
    await client.query(MIGRATION_SQL.setLockTimeout);
    await client.query(MIGRATION_SQL.createSchema);
    await client.query(MIGRATION_SQL.createTable);
    for (const migration of pending) {
      const total = migration.statements.length;
      for (const [index, statement] of migration.statements.entries()) {
        try {
          await client.query(statement);
        } catch (error) {
          failed(`Migration ${migration.tag} failed at statement ${index + 1} of ${total}: ${describeSqlError(error)}`);
        }
      }
      try {
        await client.query(MIGRATION_SQL.insertApplied, [migration.hash, migration.when]);
      } catch (error) {
        failed(`Could not record migration ${migration.tag}: ${describeSqlError(error)}`);
      }
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    if (error instanceof MigrationError) throw error;
    failed(`Migration transaction failed: ${describeSqlError(error)}`);
  }
}

/**
 * Read-only status: which migrations are applied, pending or in conflict.
 * Takes no lock and creates nothing.
 */
export async function getMigrationStatus(options: MigrationOptions): Promise<MigrationStatus> {
  const local = loadLocal(options.migrationsFolder);
  const client = await connect(options);
  try {
    return (await readStatus(client, options, local)).status;
  } finally {
    await client.end().catch(() => undefined);
  }
}

/**
 * Applies every pending migration. With `mode: "init"`, first refuses unless the
 * database has no migration history. Throws `MigrationError` on any failure;
 * nothing is applied unless every check passes, and a failure part-way rolls
 * the whole run back.
 */
export async function runMigrations(
  options: MigrationOptions & { mode?: "migrate" | "init" },
): Promise<MigrationResult> {
  const logger = options.logger;
  const local = loadLocal(options.migrationsFolder);
  const client = await connect(options);
  let locked = false;
  try {
    await acquireLock(client, options);
    locked = true;

    const { status, recorded } = await readStatus(client, options, local);
    const { plan } = status;
    if (plan.problems.length > 0) {
      throw new MigrationError(
        "history_conflict",
        `Migration history does not match the migration files; nothing was changed: ${plan.problems.join("; ")}`,
        plan.problems,
      );
    }
    if (options.mode === "init" && recorded > 0) {
      throw new MigrationError(
        "not_fresh",
        `Database is not fresh: ${recorded} migration(s) already recorded. Use db:migrate instead`,
      );
    }
    if (plan.pending.length === 0) {
      logger?.info(`[migrations] database "${status.database}" is up to date (${local.length} applied)`);
      return { applied: [], status };
    }

    logger?.info(`[migrations] applying ${plan.pending.length} migration(s) to database "${status.database}"`);
    await applyPending(client, plan.pending);

    const after = await readStatus(client, options, local);
    if (after.status.plan.problems.length > 0 || after.status.plan.pending.length > 0) {
      throw new MigrationError(
        "verification_failed",
        "Migrations were committed but the history does not match the files afterwards; run db:status",
      );
    }
    const applied = plan.pending.map((migration) => migration.tag);
    for (const tag of applied) logger?.info(`[migrations] applied ${tag}`);
    return { applied, status: after.status };
  } finally {
    if (locked) {
      await client.query(MIGRATION_SQL.unlock, [MIGRATION_LOCK_KEY]).catch(() => undefined);
    }
    await client.end().catch(() => undefined);
  }
}
