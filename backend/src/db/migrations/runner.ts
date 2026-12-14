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
 * - Before any of that, it verifies the actual PostgreSQL identities of the
 *   migration and application connections (identity.ts); production refuses
 *   unless the target is verified and the roles are separate.
 */
import { Client } from "pg";
import type { AppProbeConfig, MigrationConfig } from "../../config/migration";
import {
  CLOSE_TIMEOUT_MS,
  connectionMessage,
  describeSqlError,
  endQuietly,
  MigrationError,
  withTimeout,
  type MigrationClient,
  type MigrationLogger,
} from "./connection";
import { verifyIdentity, type IdentityResult } from "./identity";
import { MigrationJournalError, readLocalMigrations, type LocalMigration } from "./journal";
import { planMigrations, type AppliedRow, type MigrationPlan } from "./plan";

export {
  describeSqlError,
  MigrationError,
  type MigrationClient,
  type MigrationFailureReason,
  type MigrationLogger,
} from "./connection";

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
  schemaExists: `select to_regnamespace('"${MIGRATIONS_SCHEMA}"') is not null as "exists"`,
  readHistory: `select id, hash, created_at from "${MIGRATIONS_SCHEMA}"."${MIGRATIONS_TABLE}" order by id`,
  tryLock: "select pg_try_advisory_lock($1) as locked",
  unlock: "select pg_advisory_unlock($1)",
  setLockTimeout: `SET LOCAL lock_timeout = '${DDL_LOCK_TIMEOUT}'`,
} as const;

export interface MigrationOptions {
  config: MigrationConfig;
  migrationsFolder: string;
  logger?: MigrationLogger;
  /** Injected for tests; defaults to a new `pg.Client`. */
  createClient?: (config: MigrationConfig) => MigrationClient;
  /** Injected for tests; the read-only application identity probe. */
  createProbeClient?: (app: AppProbeConfig, config: MigrationConfig) => MigrationClient;
  /** Delay between lock attempts, in ms. */
  lockRetryMillis?: number;
  /** Per-query limit for identity queries (tests shorten it; default 5 s). */
  identityTimeoutMillis?: number;
  /** Limit for closing connections and releasing the lock (tests shorten it; default 2 s). */
  closeTimeoutMillis?: number;
}

export interface MigrationStatus {
  /** Database name (not secret). */
  database: string;
  /** Whether the history table exists yet. */
  historyExists: boolean;
  plan: MigrationPlan;
  /** Role and target identity verification (checked before anything else). */
  identity: IdentityResult;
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
    await endQuietly(client, options.logger, options.closeTimeoutMillis);
    throw new MigrationError(
      "connection",
      connectionMessage(error, "MIGRATION_DATABASE_URL", options.config.connectionTimeoutMillis),
    );
  }
  return client;
}

/**
 * Verifies role and target identity. Production refusals throw (before any
 * lock, history read or transaction); development warnings are logged.
 */
async function checkIdentity(client: MigrationClient, options: MigrationOptions): Promise<IdentityResult> {
  for (const warning of options.config.warnings) options.logger?.info(`[migrations] warning: ${warning}`);
  const identity = await verifyIdentity({
    migrationClient: client,
    config: options.config,
    ...(options.createProbeClient ? { createProbeClient: options.createProbeClient } : {}),
    ...(options.logger ? { logger: options.logger } : {}),
    ...(options.identityTimeoutMillis !== undefined ? { queryTimeoutMillis: options.identityTimeoutMillis } : {}),
    ...(options.closeTimeoutMillis !== undefined ? { closeTimeoutMillis: options.closeTimeoutMillis } : {}),
  });
  if (identity.refusal) {
    throw new MigrationError(identity.refusal.reason, identity.refusal.message);
  }
  for (const warning of identity.warnings) options.logger?.info(`[migrations] ${warning}`);
  return identity;
}

/** Releases the advisory lock without throwing or waiting forever. */
async function unlockQuietly(client: MigrationClient, options: MigrationOptions): Promise<void> {
  const logger = options.logger;
  try {
    await withTimeout(
      client.query(MIGRATION_SQL.unlock, [MIGRATION_LOCK_KEY]),
      options.closeTimeoutMillis ?? CLOSE_TIMEOUT_MS,
    );
  } catch {
    // The lock is released anyway when the connection closes.
    logger?.info("[migrations] warning: the migration lock was not released cleanly; it is freed when the connection closes");
  }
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

async function readStatus(
  client: MigrationClient,
  options: MigrationOptions,
  local: LocalMigration[],
  identity: IdentityResult,
) {
  try {
    const history = await readHistory(client);
    const status: MigrationStatus = {
      database: options.config.database,
      historyExists: history.exists,
      plan: planMigrations(local, history.rows),
      identity,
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
    // PostgreSQL checks the database-level CREATE privilege before IF NOT EXISTS,
    // so CREATE SCHEMA IF NOT EXISTS fails with 42501 for a role that owns the
    // pre-created schema but has no database CREATE (the ST1-003A model; verified
    // on PostgreSQL 18). Only create the schema when it is actually missing.
    const { rows: schemaRows } = await client.query(MIGRATION_SQL.schemaExists);
    if (schemaRows[0]?.exists !== true) {
      await client.query(MIGRATION_SQL.createSchema);
    }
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
 * Read-only status: identity checks, then which migrations are applied,
 * pending or in conflict. Takes no lock and creates nothing. In production an
 * identity refusal throws before the history is read.
 */
export async function getMigrationStatus(options: MigrationOptions): Promise<MigrationStatus> {
  const local = loadLocal(options.migrationsFolder);
  const client = await connect(options);
  try {
    const identity = await checkIdentity(client, options);
    return (await readStatus(client, options, local, identity)).status;
  } finally {
    await endQuietly(client, options.logger, options.closeTimeoutMillis);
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
    // Identity first: a refusal happens before any lock, history read or BEGIN.
    const identity = await checkIdentity(client, options);

    await acquireLock(client, options);
    locked = true;

    const { status, recorded } = await readStatus(client, options, local, identity);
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

    const after = await readStatus(client, options, local, identity);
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
    // Cleanup never throws, so the original error (if any) is what the caller gets.
    if (locked) await unlockQuietly(client, options);
    await endQuietly(client, logger, options.closeTimeoutMillis);
  }
}
