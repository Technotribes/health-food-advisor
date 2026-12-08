import { MIGRATION_SQL, type MigrationClient } from "../../src/db/migrations/runner";

export interface RecordedQuery {
  text: string;
  values: unknown[] | undefined;
}

interface HistoryRow {
  id: number;
  hash: string;
  createdAt: number;
}

/**
 * In-memory stand-in for a PostgreSQL connection, enough for the runner:
 * the history table, transactions (with rollback), the advisory lock and
 * injected failures. Records every query in order.
 */
export class FakeMigrationClient implements MigrationClient {
  readonly queries: RecordedQuery[] = [];
  tableExists = false;
  history: HistoryRow[] = [];
  /** Results for successive pg_try_advisory_lock calls; `true` once exhausted. */
  lockResults: boolean[] = [];
  /** Return an error to make that query fail. */
  failOn: (text: string) => Error | undefined = () => undefined;
  connectError: Error | undefined;
  ended = false;

  private snapshot: { tableExists: boolean; history: HistoryRow[] } | null = null;

  async connect(): Promise<void> {
    if (this.connectError) throw this.connectError;
  }

  async end(): Promise<void> {
    this.ended = true;
  }

  on(): this {
    return this;
  }

  /** Queries other than the lock, history reads and transaction control. */
  get statements(): RecordedQuery[] {
    const control = new Set<string>([
      MIGRATION_SQL.tryLock,
      MIGRATION_SQL.unlock,
      MIGRATION_SQL.historyExists,
      MIGRATION_SQL.readHistory,
      MIGRATION_SQL.setLockTimeout,
      "BEGIN",
      "COMMIT",
      "ROLLBACK",
    ]);
    return this.queries.filter((q) => !control.has(q.text));
  }

  async query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }> {
    this.queries.push({ text, values });
    const failure = this.failOn(text);
    if (failure) throw failure;

    switch (text) {
      case MIGRATION_SQL.tryLock:
        return { rows: [{ locked: this.lockResults.shift() ?? true }] };
      case MIGRATION_SQL.historyExists:
        return { rows: [{ exists: this.tableExists }] };
      case MIGRATION_SQL.readHistory:
        return {
          rows: this.history.map((row) => ({ id: row.id, hash: row.hash, created_at: String(row.createdAt) })),
        };
      case MIGRATION_SQL.createTable:
        this.tableExists = true;
        return { rows: [] };
      case MIGRATION_SQL.insertApplied:
        this.history.push({
          id: this.history.length + 1,
          hash: String(values?.[0]),
          createdAt: Number(values?.[1]),
        });
        return { rows: [] };
      case "BEGIN":
        this.snapshot = { tableExists: this.tableExists, history: [...this.history] };
        return { rows: [] };
      case "COMMIT":
        this.snapshot = null;
        return { rows: [] };
      case "ROLLBACK":
        if (this.snapshot) ({ tableExists: this.tableExists, history: this.history } = this.snapshot);
        this.snapshot = null;
        return { rows: [] };
      default:
        return { rows: [] };
    }
  }
}

/** A PostgreSQL-style error with a SQLSTATE code and a detail that must never be printed. */
export const pgError = (code: string, message: string) =>
  Object.assign(new Error(message), { code, detail: "Key (email)=(private@example.test) already exists." });
