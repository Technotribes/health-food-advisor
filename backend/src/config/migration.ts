/**
 * Migration configuration (ST1-003). Migrations use their own connection,
 * `MIGRATION_DATABASE_URL`, which is required in every environment and never
 * falls back to `DATABASE_URL`.
 *
 * Security: `connectionString` holds a password. It is never logged, and no
 * error message built here contains a value from the environment.
 */
import { DATABASE_DEFAULTS, type Env, parseConnectionUrl, readIntSetting } from "./database";

export interface MigrationConfig {
  /** Full connection URL. Secret: never log it. */
  connectionString: string;
  /** Database name from the URL (not secret). */
  database: string;
  tls: boolean;
  /** How long to wait for a new connection, in ms. */
  connectionTimeoutMillis: number;
  /** How long to wait for another migration run to release the lock, in ms. */
  lockTimeoutMillis: number;
  /** Reported to PostgreSQL as `application_name`. */
  applicationName: string;
}

/** Raised when migration settings are missing or invalid. Messages never contain values. */
export class MigrationConfigError extends Error {
  constructor(readonly problems: readonly string[]) {
    super(`Invalid migration configuration: ${problems.join("; ")}`);
    this.name = "MigrationConfigError";
  }
}

export const MIGRATION_DEFAULTS = {
  lockTimeoutMillis: 60_000,
  applicationName: "hfa-migrations",
} as const;

/**
 * Reads and validates the migration settings. Throws `MigrationConfigError`
 * listing every problem found.
 *
 * - `MIGRATION_DATABASE_URL` is required; `DATABASE_URL` is never used instead.
 * - Same URL rules as `DATABASE_URL` (format, and TLS / no local host in production).
 * - Neon pooled endpoints (`-pooler` hosts) are rejected: migrations hold a
 *   session-level advisory lock, which a transaction-mode pooler does not keep.
 */
export function loadMigrationConfig(source: Env = process.env): MigrationConfig {
  const problems: string[] = [];
  const parsed = parseConnectionUrl(source, "MIGRATION_DATABASE_URL", problems);

  if (parsed?.url.hostname.includes("-pooler")) {
    problems.push(
      "MIGRATION_DATABASE_URL must use a direct (non-pooled) endpoint: remove -pooler from the host",
    );
  }

  const lockTimeoutMillis = readIntSetting(
    source,
    "MIGRATION_LOCK_TIMEOUT_MS",
    { min: 1_000, max: 600_000, fallback: MIGRATION_DEFAULTS.lockTimeoutMillis },
    problems,
  );

  if (problems.length > 0 || !parsed) {
    throw new MigrationConfigError(problems);
  }

  return {
    connectionString: parsed.raw,
    database: parsed.database,
    tls: parsed.tls,
    connectionTimeoutMillis: DATABASE_DEFAULTS.connectionTimeoutMillis,
    lockTimeoutMillis,
    applicationName: MIGRATION_DEFAULTS.applicationName,
  };
}
