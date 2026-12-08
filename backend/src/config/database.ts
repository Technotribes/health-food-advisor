/**
 * Database configuration, read from environment variables and validated before
 * any connection is attempted.
 *
 * Security: `connectionString` holds the database password. It is never logged,
 * and no error message built here ever contains a value from the environment.
 * Use `describeDatabaseConfig()` for anything that gets printed.
 */

export interface DatabasePoolConfig {
  /** Maximum number of open connections in the pool. */
  max: number;
  /** How long to wait for a new connection before failing, in ms. */
  connectionTimeoutMillis: number;
  /** How long an idle connection stays open before it is closed, in ms. */
  idleTimeoutMillis: number;
}

export interface DatabaseConfig {
  /** Full connection URL. Secret: never log it. */
  connectionString: string;
  /** Database name from the URL (not secret). */
  database: string;
  /** Whether the URL asks for TLS (`sslmode` other than `disable` / `allow`). */
  tls: boolean;
  pool: DatabasePoolConfig;
  /** Reported to PostgreSQL as `application_name`. */
  applicationName: string;
}

/** Raised when database settings are missing or invalid. Messages never contain values. */
export class DatabaseConfigError extends Error {
  constructor(readonly problems: readonly string[]) {
    super(`Invalid database configuration: ${problems.join("; ")}`);
    this.name = "DatabaseConfigError";
  }
}

export const DATABASE_DEFAULTS = {
  poolMax: 10,
  connectionTimeoutMillis: 10_000,
  idleTimeoutMillis: 10_000,
  applicationName: "hfa-backend",
} as const;

const TLS_SSL_MODES = new Set(["require", "verify-ca", "verify-full"]);
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

type Env = Readonly<Record<string, string | undefined>>;

const readInt = (
  source: Env,
  name: string,
  { min, max, fallback }: { min: number; max: number; fallback: number },
  problems: string[],
): number => {
  const raw = source[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    problems.push(`${name} must be a whole number between ${min} and ${max}`);
    return fallback;
  }
  return value;
};

const parseUrl = (raw: string, problems: string[]): URL | null => {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    // The URL constructor's own error repeats the input, so it is not reused.
    problems.push("DATABASE_URL is not a valid URL");
    return null;
  }
  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
    problems.push("DATABASE_URL must start with postgres:// or postgresql://");
  }
  if (!url.hostname) problems.push("DATABASE_URL must include a host");
  if (!url.username) problems.push("DATABASE_URL must include a user name");
  if (url.pathname.replace(/^\//, "") === "") {
    problems.push("DATABASE_URL must include a database name");
  }
  return url;
};

/**
 * Reads and validates the database settings. Throws `DatabaseConfigError`
 * listing every problem found. There is no default URL in any environment.
 *
 * In production (`NODE_ENV=production`) the URL must also request TLS and must
 * not point at a local database, so development settings cannot slip through.
 */
export function loadDatabaseConfig(source: Env = process.env): DatabaseConfig {
  const problems: string[] = [];
  const isProduction = (source.NODE_ENV ?? "development") === "production";

  const raw = source.DATABASE_URL?.trim();
  let url: URL | null = null;
  if (!raw) {
    problems.push("DATABASE_URL is required");
  } else {
    url = parseUrl(raw, problems);
  }

  const sslMode = url?.searchParams.get("sslmode") ?? undefined;
  const tls = sslMode !== undefined && TLS_SSL_MODES.has(sslMode);

  if (url && isProduction) {
    if (!tls) {
      problems.push(
        "DATABASE_URL must enable TLS in production (sslmode=verify-full, verify-ca or require)",
      );
    }
    if (LOCAL_HOSTS.has(url.hostname)) {
      problems.push("DATABASE_URL must not point at a local database in production");
    }
  }

  const pool: DatabasePoolConfig = {
    max: readInt(
      source,
      "DATABASE_POOL_MAX",
      { min: 1, max: 100, fallback: DATABASE_DEFAULTS.poolMax },
      problems,
    ),
    connectionTimeoutMillis: readInt(
      source,
      "DATABASE_CONNECT_TIMEOUT_MS",
      { min: 1_000, max: 60_000, fallback: DATABASE_DEFAULTS.connectionTimeoutMillis },
      problems,
    ),
    idleTimeoutMillis: readInt(
      source,
      "DATABASE_IDLE_TIMEOUT_MS",
      { min: 1_000, max: 600_000, fallback: DATABASE_DEFAULTS.idleTimeoutMillis },
      problems,
    ),
  };

  if (problems.length > 0 || !raw || !url) {
    throw new DatabaseConfigError(problems);
  }

  return {
    connectionString: raw,
    database: decodeURIComponent(url.pathname.replace(/^\//, "")),
    tls,
    pool,
    applicationName: DATABASE_DEFAULTS.applicationName,
  };
}

/** A summary that is safe to log: no URL, host, user name or password. */
export function describeDatabaseConfig(config: DatabaseConfig): string {
  const { max, connectionTimeoutMillis, idleTimeoutMillis } = config.pool;
  return (
    `database "${config.database}", TLS ${config.tls ? "on" : "off"}, ` +
    `pool max ${max}, connect timeout ${connectionTimeoutMillis} ms, idle timeout ${idleTimeoutMillis} ms`
  );
}
