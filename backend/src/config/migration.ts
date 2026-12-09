/**
 * Migration configuration (ST1-003). Migrations use their own connection,
 * `MIGRATION_DATABASE_URL`, which is required in every environment and never
 * falls back to `DATABASE_URL`.
 *
 * `DATABASE_URL` is read here for one purpose only: the migration process opens
 * a short-lived, read-only probe with it to learn the application's actual
 * PostgreSQL identity (see src/db/migrations/identity.ts). It is never used to
 * run migrations, and migration credentials never flow to the application.
 *
 * Security: connection strings hold passwords. They are never logged, and no
 * message built here contains a value from the environment.
 */
import { DATABASE_DEFAULTS, type Env, parseConnectionUrl, readIntSetting } from "./database";

/** The application connection the migration process probes (read-only). */
export interface AppProbeConfig {
  /** `DATABASE_URL`. Secret: never log it. */
  connectionString: string;
}

export interface MigrationConfig {
  /** `MIGRATION_DATABASE_URL`. Secret: never log it. */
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
  /** `NODE_ENV=production`: identity checks refuse instead of warning. */
  isProduction: boolean;
  /** From `DATABASE_URL`, for the identity probe; absent when not set (development only). */
  app: AppProbeConfig | undefined;
  /** `EXPECTED_DATABASE_ID`: required in production, optional in development. Not secret. */
  expectedDatabaseId: string | undefined;
  /** Non-fatal configuration findings (development only). Never contain values. */
  warnings: string[];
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

/** Allowed form of `EXPECTED_DATABASE_ID` (a UUID is recommended). */
export const DATABASE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/;

/**
 * Reads and validates the migration settings. Throws `MigrationConfigError`
 * listing every problem found.
 *
 * - `MIGRATION_DATABASE_URL` is required; `DATABASE_URL` is never used instead.
 * - Same URL rules as `DATABASE_URL` (format, and TLS / no local host in production).
 * - Neon pooled endpoints (`-pooler` hosts) are rejected: migrations hold a
 *   session-level advisory lock, which a transaction-mode pooler does not keep.
 * - Production also requires `DATABASE_URL` (for the identity probe) and
 *   `EXPECTED_DATABASE_ID` (the database marker every connection must report).
 */
export function loadMigrationConfig(source: Env = process.env): MigrationConfig {
  const problems: string[] = [];
  const warnings: string[] = [];
  const isProduction = (source.NODE_ENV ?? "development") === "production";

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

  // The application connection, probed read-only. Validated separately so its
  // problems never mix with the migration connection's.
  let app: AppProbeConfig | undefined;
  if (source.DATABASE_URL?.trim()) {
    const appProblems: string[] = [];
    const appParsed = parseConnectionUrl(source, "DATABASE_URL", appProblems);
    if (appParsed && appProblems.length === 0) {
      app = { connectionString: appParsed.raw };
    } else if (isProduction) {
      problems.push(...appProblems.map((p) => `${p} (needed for the migration role check)`));
    } else {
      warnings.push("DATABASE_URL is not usable, so the application role will not be verified");
    }
  } else if (isProduction) {
    problems.push("DATABASE_URL is required in production so the migration role check can run");
  }

  const rawId = source.EXPECTED_DATABASE_ID?.trim();
  let expectedDatabaseId: string | undefined;
  if (rawId) {
    if (DATABASE_ID_PATTERN.test(rawId)) {
      expectedDatabaseId = rawId;
    } else {
      problems.push("EXPECTED_DATABASE_ID must be 8-128 characters: letters, digits, '.', '_', ':' or '-'");
    }
  } else if (isProduction) {
    problems.push("EXPECTED_DATABASE_ID is required in production");
  }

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
    isProduction,
    app,
    expectedDatabaseId,
    warnings,
  };
}
