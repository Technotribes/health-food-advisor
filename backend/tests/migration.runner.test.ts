import path from "node:path";
import {
  describeSqlError,
  getMigrationStatus,
  MIGRATION_LOCK_KEY,
  MIGRATION_SQL,
  MigrationError,
  runMigrations,
  type MigrationOptions,
} from "../src/db/migrations/runner";
import { readLocalMigrations } from "../src/db/migrations/journal";
import { IDENTITY_SQL } from "../src/db/migrations/identity";
import { devConfig, FakeMigrationClient, pgError } from "./helpers/fake-migration-client";

const VALID = path.join(__dirname, "fixtures", "migrations", "valid");
const FAILING = path.join(__dirname, "fixtures", "migrations", "failing");
const EMPTY = path.join(__dirname, "..", "drizzle");

const SECRET = "synthetic-secret-789";
// Development config with no DATABASE_URL: the identity probe is skipped with a
// warning, so these tests focus on the runner. Identity has its own tests.
const config = { ...devConfig, connectionString: `postgresql://synthetic_user:${SECRET}@db.example.test:5432/hfa_test` };
const identityQueries = new Set<string>(Object.values(IDENTITY_SQL));

function setup(folder = VALID) {
  const client = new FakeMigrationClient();
  const logger = { info: jest.fn(), error: jest.fn() };
  const options: MigrationOptions = {
    config,
    migrationsFolder: folder,
    logger,
    createClient: () => client,
    lockRetryMillis: 10,
  };
  return { client, logger, options };
}

/** Marks the first `count` fixture migrations as already applied. */
function applyFirst(client: FakeMigrationClient, count: number, folder = VALID) {
  client.tableExists = true;
  client.history = readLocalMigrations(folder)
    .slice(0, count)
    .map((m, i) => ({ id: i + 1, hash: m.hash, createdAt: m.when }));
}

async function failure(promise: Promise<unknown>): Promise<MigrationError> {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(MigrationError);
  return error as MigrationError;
}

/** Queries sent, excluding the identity queries that always come first. */
const texts = (client: FakeMigrationClient) =>
  client.queries.map((q) => q.text).filter((text) => !identityQueries.has(text));

describe("runMigrations", () => {
  it("applies every pending migration in one transaction, under the lock", async () => {
    const { client, options, logger } = setup();

    const result = await runMigrations(options);

    expect(result.applied).toEqual([
      "20261201000000_create_test_schema",
      "20261201000100_create_widget",
      "20261201000200_add_widget_note",
    ]);
    expect(client.history.map((row) => row.createdAt)).toEqual([1796083200000, 1796083260000, 1796083320000]);

    const order = texts(client);
    expect(order[0]).toBe(MIGRATION_SQL.tryLock);
    expect(order.filter((t) => t === "BEGIN")).toHaveLength(1);
    expect(order.filter((t) => t === "COMMIT")).toHaveLength(1);
    expect(order.indexOf(MIGRATION_SQL.setLockTimeout)).toBe(order.indexOf("BEGIN") + 1);
    expect(order.at(-1)).toBe(MIGRATION_SQL.unlock);
    expect(client.queries.find((q) => q.text === MIGRATION_SQL.tryLock)!.values).toEqual([MIGRATION_LOCK_KEY]);
    expect(client.ended).toBe(true);

    expect(result.status.plan.pending).toEqual([]);
    expect(logger.info).toHaveBeenCalledWith("[migrations] applied 20261201000200_add_widget_note");
  });

  it("applies only the pending migrations", async () => {
    const { client, options } = setup();
    applyFirst(client, 2);

    const result = await runMigrations(options);

    expect(result.applied).toEqual(["20261201000200_add_widget_note"]);
    expect(client.history).toHaveLength(3);
  });

  it("does not send CREATE SCHEMA when the migration schema already exists (pre-created by an administrator)", async () => {
    const { client, options } = setup();
    client.schemaExists = true;

    const result = await runMigrations(options);

    expect(result.applied).toHaveLength(3);
    expect(texts(client)).toContain(MIGRATION_SQL.schemaExists);
    expect(texts(client)).not.toContain(MIGRATION_SQL.createSchema);
    expect(texts(client)).toContain(MIGRATION_SQL.createTable);
  });

  it("does nothing when already up to date, and opens no transaction", async () => {
    const { client, options, logger } = setup();
    applyFirst(client, 3);

    const result = await runMigrations(options);

    expect(result.applied).toEqual([]);
    expect(texts(client)).not.toContain("BEGIN");
    expect(client.history).toHaveLength(3);
    expect(logger.info).toHaveBeenCalledWith('[migrations] database "hfa_test" is up to date (3 applied)');
  });

  it("rolls everything back when a statement fails, naming the migration and statement", async () => {
    const { client, options } = setup(FAILING);
    client.failOn = (text) =>
      text.includes("missing_table") ? pgError("42P01", 'relation "migration_test.missing_table" does not exist') : undefined;

    const error = await failure(runMigrations(options));

    expect(error.reason).toBe("migration_failed");
    expect(error.message).toBe(
      'Migration 20261201000200_broken_statement failed at statement 2 of 2: [42P01] relation "migration_test.missing_table" does not exist. ' +
        "The transaction was rolled back; no migrations were applied",
    );
    expect(error.message).not.toContain("private@example.test");
    expect(error.message).not.toContain(SECRET);
    expect(texts(client)).toContain("ROLLBACK");
    expect(texts(client)).not.toContain("COMMIT");
    // Nothing recorded, not even the migrations before the failure.
    expect(client.history).toEqual([]);
    expect(client.tableExists).toBe(false);
    expect(texts(client).at(-1)).toBe(MIGRATION_SQL.unlock);
    expect(client.ended).toBe(true);
  });

  it("reports a failure to record a migration", async () => {
    const { client, options } = setup();
    client.failOn = (text) => (text === MIGRATION_SQL.insertApplied ? pgError("23505", "duplicate key") : undefined);

    const error = await failure(runMigrations(options));

    expect(error.reason).toBe("migration_failed");
    expect(error.message).toMatch(/^Could not record migration 20261201000000_create_test_schema: \[23505\] duplicate key/);
    expect(client.history).toEqual([]);
  });

  it("refuses to apply anything when the history conflicts with the files", async () => {
    const { client, options } = setup();
    applyFirst(client, 2);
    client.history[1]!.hash = "edited";

    const error = await failure(runMigrations(options));

    expect(error.reason).toBe("history_conflict");
    expect(error.problems).toEqual([expect.stringContaining("20261201000100_create_widget was changed after it was applied")]);
    expect(texts(client)).not.toContain("BEGIN");
    expect(texts(client).at(-1)).toBe(MIGRATION_SQL.unlock);
  });

  it("refuses init on a database with history", async () => {
    const { client, options } = setup();
    applyFirst(client, 1);

    const error = await failure(runMigrations({ ...options, mode: "init" }));

    expect(error.reason).toBe("not_fresh");
    expect(error.message).toBe("Database is not fresh: 1 migration(s) already recorded. Use db:migrate instead");
    expect(texts(client)).not.toContain("BEGIN");
  });

  it("runs init on a fresh database", async () => {
    const { client, options } = setup();
    const result = await runMigrations({ ...options, mode: "init" });
    expect(result.applied).toHaveLength(3);
    expect(client.history).toHaveLength(3);
  });

  it("waits for another run's lock, then proceeds", async () => {
    const { client, options, logger } = setup();
    client.lockResults = [false, false, true];

    await runMigrations(options);

    expect(texts(client).filter((t) => t === MIGRATION_SQL.tryLock)).toHaveLength(3);
    expect(logger.info).toHaveBeenCalledWith("[migrations] another migration run is in progress; waiting for its lock");
    expect(client.history).toHaveLength(3);
  });

  it("gives up after the lock timeout without changing anything or unlocking another run's lock", async () => {
    const { client, options } = setup();
    client.lockResults = Array<boolean>(1_000).fill(false);

    const error = await failure(runMigrations({ ...options, config: { ...config, lockTimeoutMillis: 1_000 }, lockRetryMillis: 200 }));

    expect(error.reason).toBe("lock_timeout");
    expect(error.message).toBe("Another migration run held the lock for over 1000 ms; nothing was changed");
    expect(texts(client)).not.toContain(MIGRATION_SQL.unlock);
    expect(texts(client)).not.toContain(MIGRATION_SQL.historyExists);
    expect(client.ended).toBe(true);
  });

  it("reports connection failures safely", async () => {
    const { client, options } = setup();
    client.connectError = Object.assign(new Error(`password authentication failed: ${config.connectionString}`), {
      code: "28P01",
    });

    const error = await failure(runMigrations(options));

    expect(error.reason).toBe("connection");
    expect(error.message).toBe("PostgreSQL rejected the credentials: check the user and password in MIGRATION_DATABASE_URL");
    expect(error.message).not.toContain(SECRET);
  });

  it("reports an invalid migration folder before connecting", async () => {
    const { options } = setup(path.join(__dirname, "fixtures", "migrations"));
    const createClient = jest.fn();

    const error = await failure(runMigrations({ ...options, createClient }));

    expect(error.reason).toBe("journal");
    expect(createClient).not.toHaveBeenCalled();
  });

  it("handles the real, empty migration folder", async () => {
    const { client, options } = setup(EMPTY);
    const result = await runMigrations(options);
    expect(result.applied).toEqual([]);
    expect(texts(client)).not.toContain("BEGIN");
  });
});

describe("error messages", () => {
  it("withhold class 22 (data exception) messages, which quote row values", async () => {
    const { client, options } = setup(FAILING);
    client.failOn = (text) =>
      text.includes("missing_table")
        ? pgError("22P02", 'invalid input syntax for type integer: "private health value"')
        : undefined;

    const error = await failure(runMigrations(options));

    expect(error.message).toBe(
      "Migration 20261201000200_broken_statement failed at statement 2 of 2: " +
        "[22P02] data exception (message withheld: it can contain row values). " +
        "The transaction was rolled back; no migrations were applied",
    );
    expect(error.message).not.toContain("private health value");
  });

  it("keep other PostgreSQL messages, without detail", () => {
    expect(describeSqlError(pgError("42P07", 'relation "widget" already exists'))).toBe(
      '[42P07] relation "widget" already exists',
    );
    expect(describeSqlError(pgError("23505", "duplicate key value violates unique constraint \"u\""))).not.toContain(
      "private@example.test",
    );
  });

  it("name MIGRATION_DATABASE_URL when the connection drops part-way", async () => {
    const { client, options } = setup();
    client.failOn = (text) =>
      text === MIGRATION_SQL.createSchema
        ? Object.assign(new Error(`read ECONNRESET ${config.connectionString}`), { code: "ECONNRESET" })
        : undefined;

    const error = await failure(runMigrations(options));

    expect(error.reason).toBe("migration_failed");
    expect(error.message).toContain("check the host and port in MIGRATION_DATABASE_URL");
    expect(error.message).not.toMatch(/(?<!MIGRATION_)DATABASE_URL/);
    expect(error.message).not.toContain(SECRET);
  });
});

describe("getMigrationStatus", () => {
  it("is read-only: no lock, no transaction, nothing created", async () => {
    const { client, options } = setup();
    applyFirst(client, 1);

    const status = await getMigrationStatus(options);

    expect(texts(client)).toEqual([MIGRATION_SQL.historyExists, MIGRATION_SQL.readHistory]);
    expect(status.database).toBe("hfa_test");
    expect(status.historyExists).toBe(true);
    expect(status.plan.migrations.map((m) => m.state)).toEqual(["applied", "pending", "pending"]);
    expect(client.ended).toBe(true);
  });

  it("reports a fresh database without reading a missing table", async () => {
    const { client, options } = setup();
    const status = await getMigrationStatus(options);
    expect(texts(client)).toEqual([MIGRATION_SQL.historyExists]);
    expect(status.historyExists).toBe(false);
    expect(status.plan.pending).toHaveLength(3);
  });

  it("reports history problems without throwing", async () => {
    const { client, options } = setup();
    applyFirst(client, 3);
    client.history.push({ id: 4, hash: "unknown", createdAt: 1896083320000 });

    const status = await getMigrationStatus(options);

    expect(status.plan.unknownApplied).toHaveLength(1);
    expect(status.plan.problems).toHaveLength(1);
  });

  it("reports a failed history read safely", async () => {
    const { client, options } = setup();
    client.failOn = (text) => (text === MIGRATION_SQL.historyExists ? pgError("42501", "permission denied for schema drizzle") : undefined);

    const error = await failure(getMigrationStatus(options));

    expect(error.reason).toBe("connection");
    expect(error.message).toBe("Could not read the migration history: [42501] permission denied for schema drizzle");
    expect(client.ended).toBe(true);
  });
});
