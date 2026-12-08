import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import {
  DatabaseConfigError,
  describeDatabaseConfig,
  loadDatabaseConfig,
  type DatabaseConfig,
} from "../config/database";

/**
 * The single PostgreSQL connection for the process: one `pg` Pool wrapped by
 * Drizzle (ADR-003). The table schema is added in ST1-004.
 *
 * Lifecycle: `initDatabase()` once at startup (validates config, opens the pool,
 * runs `select 1`), `getDatabase()` everywhere else, `closeDatabase()` on shutdown.
 */
export type Database = NodePgDatabase;

export type DatabaseFailureReason =
  | "invalid_credentials"
  | "database_not_found"
  | "unreachable"
  | "timeout"
  | "tls"
  | "pool_init"
  | "not_initialized"
  | "unknown";

/** Connection failure with a message that is safe to log and show. */
export class DatabaseConnectionError extends Error {
  constructor(
    readonly reason: DatabaseFailureReason,
    message: string,
    /** PostgreSQL SQLSTATE or Node error code, when there is one. */
    readonly code?: string,
  ) {
    super(message);
    this.name = "DatabaseConnectionError";
  }
}

export interface DatabaseLogger {
  info(message: string): void;
  error(message: string): void;
}

export interface InitDatabaseOptions {
  /** Defaults to `loadDatabaseConfig()` (reads `process.env`). */
  config?: DatabaseConfig;
  /** Defaults to `console`. */
  logger?: DatabaseLogger;
}

const UNREACHABLE_CODES = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ECONNRESET",
  "57P01", // admin_shutdown
  "57P03", // cannot_connect_now
]);

const errorCode = (error: unknown): string | undefined => {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : undefined;
};

/**
 * Maps a driver error to a safe, actionable error. The driver's own message is
 * never copied, because it can contain the user name, host or database name.
 */
export function toDatabaseConnectionError(
  error: unknown,
  timeoutMillis?: number,
): DatabaseConnectionError {
  if (error instanceof DatabaseConnectionError) return error;
  const code = errorCode(error);
  const text = error instanceof Error ? error.message : "";

  if (code === "28P01" || code === "28000") {
    return new DatabaseConnectionError(
      "invalid_credentials",
      "PostgreSQL rejected the credentials: check the user and password in DATABASE_URL",
      code,
    );
  }
  if (code === "3D000") {
    return new DatabaseConnectionError(
      "database_not_found",
      "The database named in DATABASE_URL does not exist",
      code,
    );
  }
  if (code === "ETIMEDOUT" || /timeout/i.test(text)) {
    const after = timeoutMillis ? ` after ${timeoutMillis} ms` : "";
    return new DatabaseConnectionError(
      "timeout",
      `Timed out connecting to PostgreSQL${after}: check the host, network access and DATABASE_CONNECT_TIMEOUT_MS`,
      code,
    );
  }
  if (code !== undefined && UNREACHABLE_CODES.has(code)) {
    return new DatabaseConnectionError(
      "unreachable",
      "Could not reach the PostgreSQL server: check the host and port in DATABASE_URL and that the server is running",
      code,
    );
  }
  if (
    (code !== undefined && (code.startsWith("ERR_TLS") || code.includes("CERT"))) ||
    /\b(ssl|tls|certificate)\b/i.test(text)
  ) {
    return new DatabaseConnectionError(
      "tls",
      "TLS negotiation with PostgreSQL failed: check sslmode in DATABASE_URL",
      code,
    );
  }
  return new DatabaseConnectionError(
    "unknown",
    `Could not connect to PostgreSQL${code ? ` (code ${code})` : ""}`,
    code,
  );
}

/** One-line, secret-free description of any database startup error. */
export function formatDatabaseError(error: unknown): string {
  if (error instanceof DatabaseConfigError || error instanceof DatabaseConnectionError) {
    return error.message;
  }
  return toDatabaseConnectionError(error).message;
}

interface ConnectionState {
  pool: Pool;
  db: Database;
  timeoutMillis: number;
}

let state: ConnectionState | null = null;
let initializing: Promise<Database> | null = null;
let closing: Promise<void> | null = null;
let logger: DatabaseLogger = console;

const verify = async (pool: Pool): Promise<void> => {
  await pool.query("select 1");
};

/**
 * Validates the configuration, opens the pool and proves the database answers.
 * Safe to call more than once: later and concurrent calls share one pool.
 * On failure nothing stays open and the error is a `DatabaseConfigError` or a
 * `DatabaseConnectionError`, both with safe messages.
 */
export async function initDatabase(options: InitDatabaseOptions = {}): Promise<Database> {
  if (state) return state.db;
  if (initializing) return initializing;

  initializing = (async () => {
    if (options.logger) logger = options.logger;
    const config = options.config ?? loadDatabaseConfig();

    let pool: Pool;
    try {
      pool = new Pool({
        connectionString: config.connectionString,
        max: config.pool.max,
        connectionTimeoutMillis: config.pool.connectionTimeoutMillis,
        idleTimeoutMillis: config.pool.idleTimeoutMillis,
        application_name: config.applicationName,
      });
    } catch (error) {
      throw new DatabaseConnectionError(
        "pool_init",
        "Could not create the PostgreSQL connection pool: check DATABASE_URL",
        errorCode(error),
      );
    }

    // An idle connection that drops (server restart, network loss) emits
    // "error" on the pool. Without a listener Node would crash the process.
    // The pool discards that connection and opens a new one when needed.
    pool.on("error", (error) => {
      const safe = toDatabaseConnectionError(error, config.pool.connectionTimeoutMillis);
      logger.error(`[database] idle connection lost (${safe.reason}); it will be replaced`);
    });

    try {
      await verify(pool);
    } catch (error) {
      await pool.end().catch(() => undefined);
      throw toDatabaseConnectionError(error, config.pool.connectionTimeoutMillis);
    }

    state = {
      pool,
      db: drizzle({ client: pool }),
      timeoutMillis: config.pool.connectionTimeoutMillis,
    };
    logger.info(`[database] connected (${describeDatabaseConfig(config)})`);
    return state.db;
  })();

  try {
    return await initializing;
  } finally {
    initializing = null;
  }
}

/** The Drizzle database. Throws if `initDatabase()` has not succeeded. */
export function getDatabase(): Database {
  if (!state) {
    throw new DatabaseConnectionError(
      "not_initialized",
      "The database is not initialised: call initDatabase() during startup",
    );
  }
  return state.db;
}

/** Whether `initDatabase()` has succeeded and `closeDatabase()` has not run since. */
export function isDatabaseInitialized(): boolean {
  return state !== null;
}

/**
 * Runs `select 1` on the open pool. Resolves if PostgreSQL answers, otherwise
 * throws a `DatabaseConnectionError`. For later readiness checks (ST1-010).
 */
export async function pingDatabase(): Promise<void> {
  const current = state;
  if (!current) {
    throw new DatabaseConnectionError(
      "not_initialized",
      "The database is not initialised: call initDatabase() during startup",
    );
  }
  try {
    await verify(current.pool);
  } catch (error) {
    throw toDatabaseConnectionError(error, current.timeoutMillis);
  }
}

/**
 * Closes the pool and waits for checked-out connections to be released.
 * Safe to call at any time: before initialisation, twice, or concurrently.
 * Never throws; a failure while closing is logged.
 */
export async function closeDatabase(): Promise<void> {
  if (initializing) {
    await initializing.catch(() => undefined);
  }
  if (closing) return closing;
  const current = state;
  if (!current) return;
  state = null;

  closing = current.pool
    .end()
    .then(() => logger.info("[database] connection pool closed"))
    .catch((error: unknown) => {
      logger.error(
        `[database] error while closing the pool (${toDatabaseConnectionError(error).reason})`,
      );
    })
    .finally(() => {
      closing = null;
    });
  return closing;
}
