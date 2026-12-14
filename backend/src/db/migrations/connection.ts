/**
 * Connection helpers shared by the migration runner and the identity check
 * (ST1-003). Migration-only: application code never imports this module.
 *
 * Error messages built here never contain a URL, host, user name, password,
 * SQL parameters or PostgreSQL `detail` / `hint` / `where` fields.
 */
import { toDatabaseConnectionError } from "../client";

export type MigrationFailureReason =
  | "journal"
  | "connection"
  | "lock_timeout"
  | "history_conflict"
  | "not_fresh"
  | "migration_failed"
  | "verification_failed"
  | "role_conflict"
  | "role_unverified"
  | "identity_unverified"
  | "target_mismatch"
  | "migration_role_invalid";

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

/** The part of `pg.Client` the migration code uses; injectable for tests. */
export interface MigrationClient {
  connect(): Promise<unknown>;
  query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
  end(): Promise<void>;
  on(event: "error", listener: (error: Error) => void): unknown;
}

const SQLSTATE = /^[0-9A-Z]{5}$/;

/** True for an error reported by the PostgreSQL server (it has a SQLSTATE code). */
export const isServerError = (error: unknown): boolean => {
  const { code } = (error ?? {}) as { code?: unknown };
  return typeof code === "string" && SQLSTATE.test(code);
};

/** Safe connection message. `variable` names the setting the user should check. */
export const connectionMessage = (
  error: unknown,
  variable: "MIGRATION_DATABASE_URL" | "DATABASE_URL",
  timeoutMillis?: number,
): string => {
  // The shared ST1-002 messages name DATABASE_URL.
  const message = toDatabaseConnectionError(error, timeoutMillis).message;
  return variable === "DATABASE_URL" ? message : message.replace(/\bDATABASE_URL\b/g, variable);
};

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
  return connectionMessage(error, "MIGRATION_DATABASE_URL");
};

/** Raised by `withTimeout`; never a server error, so callers treat it as a broken connection. */
export class QueryTimeoutError extends Error {
  constructor(readonly timeoutMillis: number) {
    super(`Timed out after ${timeoutMillis} ms`);
    this.name = "QueryTimeoutError";
  }
}

/** Rejects with `QueryTimeoutError` if `promise` does not settle within `ms`. */
export async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new QueryTimeoutError(ms)), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** How long cleanup waits for a connection to close before moving on. */
export const CLOSE_TIMEOUT_MS = 2_000;

/**
 * Closes a client without ever throwing and without waiting forever. pg's
 * `end()` resolves (never rejects); after a failed connect it resolves at once
 * or when the socket closes, and with a query still running it destroys the
 * socket. The time limit only guards against a half-closed socket. Cleanup
 * problems are reported as a warning and never replace the original error.
 */
export async function endQuietly(
  client: MigrationClient,
  logger?: MigrationLogger,
  timeoutMillis = CLOSE_TIMEOUT_MS,
): Promise<void> {
  try {
    await withTimeout(client.end(), timeoutMillis);
  } catch {
    logger?.info("[migrations] warning: a database connection did not close cleanly");
  }
}
