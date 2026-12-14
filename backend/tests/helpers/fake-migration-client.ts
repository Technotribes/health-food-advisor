import { IDENTITY_SQL } from "../../src/db/migrations/identity";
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

/** What the identity queries report. An Error makes that query fail with it. */
export interface FakeIdentity {
  loginRole: string;
  effectiveRole: string;
  database: string;
  cluster: string | null | Error;
  marker: string | null | Error;
  /** Result of the role-membership query (`IDENTITY_SQL.canSwitch`). */
  canSwitch: boolean | Error;
}

/** A promise that never settles: simulates a hung query, connect or close. */
export const never = <T>(): Promise<T> => new Promise<T>(() => undefined);

/**
 * In-memory stand-in for a PostgreSQL connection: the history table,
 * transactions (with rollback), the advisory lock, the identity queries and
 * injected failures or hangs. Records every query in order.
 */
export class FakeMigrationClient implements MigrationClient {
  readonly queries: RecordedQuery[] = [];
  tableExists = false;
  schemaExists = false;
  history: HistoryRow[] = [];
  /** Results for successive pg_try_advisory_lock calls; `true` once exhausted. */
  lockResults: boolean[] = [];
  /** Return an error to make that query fail. */
  failOn: (text: string) => Error | undefined = () => undefined;
  /** Return true to make that query never settle. */
  hangOn: (text: string) => boolean = () => false;
  connectError: Error | undefined;
  connectHangs = false;
  endBehaviour: "ok" | "hang" | "reject" = "ok";
  endCalls = 0;
  connectCalls = 0;
  ended = false;
  identity: FakeIdentity = {
    loginRole: "hfa_migrations",
    effectiveRole: "hfa_migrations",
    database: "hfa_test",
    cluster: "7400000000000000001",
    marker: null,
    canSwitch: false,
  };

  private snapshot: { tableExists: boolean; schemaExists: boolean; history: HistoryRow[] } | null = null;

  constructor(identity: Partial<FakeIdentity> = {}) {
    this.identity = { ...this.identity, ...identity };
  }

  async connect(): Promise<void> {
    this.connectCalls++;
    if (this.connectHangs) return never();
    if (this.connectError) throw this.connectError;
  }

  async end(): Promise<void> {
    this.endCalls++;
    this.ended = true;
    if (this.endBehaviour === "hang") return never();
    if (this.endBehaviour === "reject") throw new Error("end failed");
  }

  on(): this {
    return this;
  }

  /** Queries other than identity, lock, history reads and transaction control. */
  get statements(): RecordedQuery[] {
    const control = new Set<string>([
      ...Object.values(IDENTITY_SQL),
      MIGRATION_SQL.tryLock,
      MIGRATION_SQL.unlock,
      MIGRATION_SQL.historyExists,
      MIGRATION_SQL.schemaExists,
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
    if (this.hangOn(text)) return never();
    const failure = this.failOn(text);
    if (failure) throw failure;

    const answer = (value: unknown, column: string) => {
      if (value instanceof Error) throw value;
      return { rows: [{ [column]: value }] };
    };

    switch (text) {
      case IDENTITY_SQL.roles:
        return {
          rows: [
            {
              login_role: this.identity.loginRole,
              effective_role: this.identity.effectiveRole,
              database_name: this.identity.database,
            },
          ],
        };
      case IDENTITY_SQL.cluster:
        return answer(this.identity.cluster, "cluster");
      case IDENTITY_SQL.marker:
        return answer(this.identity.marker, "marker");
      case IDENTITY_SQL.canSwitch:
        return answer(this.identity.canSwitch, "member");
      case MIGRATION_SQL.tryLock:
        return { rows: [{ locked: this.lockResults.shift() ?? true }] };
      case MIGRATION_SQL.historyExists:
        return { rows: [{ exists: this.tableExists }] };
      case MIGRATION_SQL.schemaExists:
        return { rows: [{ exists: this.schemaExists }] };
      case MIGRATION_SQL.createSchema:
        this.schemaExists = true;
        return { rows: [] };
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
        this.snapshot = { tableExists: this.tableExists, schemaExists: this.schemaExists, history: [...this.history] };
        return { rows: [] };
      case "COMMIT":
        this.snapshot = null;
        return { rows: [] };
      case "ROLLBACK":
        if (this.snapshot) ({ tableExists: this.tableExists, schemaExists: this.schemaExists, history: this.history } = this.snapshot);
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

/** Development config for tests (no app probe, no marker). */
export const devConfig = {
  connectionString: "postgresql://synthetic_user:synthetic-secret-789@db.example.test:5432/hfa_test",
  database: "hfa_test",
  tls: false,
  connectionTimeoutMillis: 1_000,
  lockTimeoutMillis: 1_000,
  applicationName: "hfa-migrations",
  isProduction: false,
  app: undefined,
  expectedDatabaseId: undefined,
  warnings: [],
};
