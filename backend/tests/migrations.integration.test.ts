/**
 * Migration framework against a real PostgreSQL server (ST1-003).
 *
 * DISPOSABLE LOCAL CLUSTER ONLY. Opt-in: skipped only when
 * MIGRATION_TEST_DATABASE_URL is not set at all. Once it is set, the suite
 * FAILS (never skips, never connects) unless:
 *   - the host is localhost, 127.0.0.1 or ::1;
 *   - the URL names an explicit port other than 5432 (the default service);
 *   - MIGRATION_TEST_DISPOSABLE=1 is set;
 * and, after connecting, it refuses to create or drop anything unless the
 * URL's database carries the comment DISPOSABLE_CLUSTER_COMMENT, which only the
 * disposable-cluster setup writes. Never point it at Neon or a shared database.
 *
 * The URL's role needs CREATEDB: each test creates its own empty database
 * named hfa_migtest_<random>, and drops only that database afterwards.
 * Migrations come from tests/fixtures/migrations (synthetic tables in a
 * `migration_test` schema), copied to a temp folder before any change.
 *
 * Setup: docs/database-migrations.md#testing. Run: pnpm test:migrations
 */
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate as drizzleMigrate } from "drizzle-orm/node-postgres/migrator";
import { Client } from "pg";
import { loadMigrationConfig, type MigrationConfig } from "../src/config/migration";
import { EXIT, runCli } from "../src/db/migrations/cli";
import { WARNINGS } from "../src/db/migrations/identity";
import { readLocalMigrations } from "../src/db/migrations/journal";
import {
  getMigrationStatus,
  MIGRATION_LOCK_KEY,
  MigrationError,
  runMigrations,
  type MigrationOptions,
} from "../src/db/migrations/runner";

const url = process.env.MIGRATION_TEST_DATABASE_URL?.trim();
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const hostOf = (value: string): string | undefined => {
  try {
    return new URL(value).hostname;
  } catch {
    return undefined;
  }
};
const portOf = (value: string): string | undefined => {
  try {
    return new URL(value).port || undefined;
  } catch {
    return undefined;
  }
};
/** Written by the disposable-cluster setup on the test database (COMMENT ON DATABASE). */
export const DISPOSABLE_CLUSTER_COMMENT = "hfa-disposable-test-cluster";

const guardProblems = (): string[] => {
  if (!url) return [];
  const problems: string[] = [];
  if (!LOCAL_HOSTS.has(hostOf(url) ?? "")) problems.push("the host must be localhost, 127.0.0.1 or ::1");
  const port = portOf(url);
  if (!port || port === "5432") problems.push("the URL must name an explicit port other than 5432");
  if (process.env.MIGRATION_TEST_DISPOSABLE !== "1") problems.push("MIGRATION_TEST_DISPOSABLE=1 must be set");
  return problems;
};
const problems = guardProblems();
const isLocal = url !== undefined && url !== "" && problems.length === 0;

const FIXTURES = path.join(__dirname, "fixtures", "migrations");
/** Exactly the names this file generates: hfa_migtest_ + 12 hex characters. */
const TEST_DB_PATTERN = /^hfa_migtest_[0-9a-f]{12}$/;
const TIMEOUT_MS = 60_000;
const silent = { info: () => undefined, error: () => undefined };

if (url && !isLocal) {
  // Fail loudly rather than skip: anything else is a configuration mistake.
  describe("migration integration (MIGRATION_TEST_DATABASE_URL)", () => {
    it("refuses anything but the disposable local test cluster", () => {
      throw new Error(
        `MIGRATION_TEST_DATABASE_URL refused: ${problems.join("; ")}. ` +
          "These tests run only against a disposable local cluster, never a shared database.",
      );
    });
  });
}

const describeLocal = isLocal ? describe : describe.skip;

/** URL of a database on the same local server (same role and password). */
const urlFor = (database: string): string => {
  const target = new URL(url!);
  target.pathname = `/${database}`;
  return target.toString();
};

async function connectTo(connectionString: string): Promise<Client> {
  const client = new Client({ connectionString, application_name: "hfa-migration-tests" });
  client.on("error", () => undefined);
  await client.connect();
  return client;
}

/** Copies a fixture folder to a temp folder that tests may change. */
function copyFixture(name: string): string {
  const target = fs.mkdtempSync(path.join(os.tmpdir(), `hfa-migtest-${name}-`));
  fs.cpSync(path.join(FIXTURES, name), target, { recursive: true });
  return target;
}

interface JournalEntry {
  idx: number;
  version: string;
  when: number;
  tag: string;
  breakpoints: boolean;
}

const journalPath = (folder: string) => path.join(folder, "meta", "_journal.json");
const readEntries = (folder: string): JournalEntry[] =>
  (JSON.parse(fs.readFileSync(journalPath(folder), "utf8")) as { entries: JournalEntry[] }).entries;

/** Rewrites a folder's journal to list exactly `entries` (renumbered). */
function writeEntries(folder: string, entries: JournalEntry[]): void {
  const renumbered = entries.map((entry, idx) => ({ ...entry, idx }));
  fs.writeFileSync(
    journalPath(folder),
    JSON.stringify({ version: "7", dialect: "postgresql", entries: renumbered }, null, 2),
  );
}

describeLocal("migration integration (local throwaway PostgreSQL)", () => {
  let admin: Client;
  let database: string;
  let config: MigrationConfig;
  const extraClients: Client[] = [];
  const tempFolders: string[] = [];

  const options = (migrationsFolder: string, overrides: Partial<MigrationOptions> = {}): MigrationOptions => ({
    config,
    migrationsFolder,
    logger: silent,
    lockRetryMillis: 50,
    ...overrides,
  });

  const folder = (name: string) => {
    const copy = copyFixture(name);
    tempFolders.push(copy);
    return copy;
  };

  /** A client on this test's database, closed after the test. */
  const testClient = async () => {
    const client = await connectTo(config.connectionString);
    extraClients.push(client);
    return client;
  };

  const history = async () => {
    const client = await testClient();
    const exists = await client.query(`select to_regclass('"drizzle"."__drizzle_migrations"') is not null as "exists"`);
    if (exists.rows[0]?.exists !== true) return null;
    const { rows } = await client.query<{ id: number; hash: string; created_at: string }>(
      `select id, hash, created_at from "drizzle"."__drizzle_migrations" order by id`,
    );
    return rows.map((row) => ({ id: Number(row.id), hash: row.hash, createdAt: Number(row.created_at) }));
  };

  const columnsOf = async (table: string) => {
    const client = await testClient();
    const { rows } = await client.query<{ column_name: string }>(
      "select column_name from information_schema.columns where table_schema = 'migration_test' and table_name = $1 order by ordinal_position",
      [table],
    );
    return rows.map((row) => row.column_name);
  };

  const schemaExists = async (schema: string) => {
    const client = await testClient();
    const { rows } = await client.query("select 1 from pg_namespace where nspname = $1", [schema]);
    return rows.length > 0;
  };

  const failure = async (promise: Promise<unknown>): Promise<MigrationError> => {
    const error = await promise.then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(MigrationError);
    return error as MigrationError;
  };

  /** Names of databases this run created; the only ones it may drop. */
  const createdDatabases = new Set<string>();
  /** Set only after the URL's database is confirmed to be the disposable cluster. */
  let disposableConfirmed = false;

  const requireDisposable = () => {
    if (!disposableConfirmed) throw new Error("refusing to change a cluster not confirmed as the disposable test cluster");
  };

  /** Creates an empty database (or a copy of `template`) with a fresh hfa_migtest_<12 hex> name. */
  const createTestDatabase = async (template?: string): Promise<string> => {
    requireDisposable();
    const name = `hfa_migtest_${randomBytes(6).toString("hex")}`;
    if (!TEST_DB_PATTERN.test(name)) throw new Error("unexpected test database name");
    if (template !== undefined && !createdDatabases.has(template)) throw new Error("template must be a test database");
    await admin.query(`CREATE DATABASE "${name}"${template ? ` TEMPLATE "${template}"` : ""}`);
    createdDatabases.add(name);
    return name;
  };

  /** Drops a database only if this run created it and its name matches the pattern. */
  const dropTestDatabase = async (name: string): Promise<void> => {
    requireDisposable();
    if (!createdDatabases.has(name) || !TEST_DB_PATTERN.test(name)) {
      throw new Error("refusing to drop a database this test run did not create");
    }
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    createdDatabases.delete(name);
  };

  /** Roles this run created (hfa_migtest_app_<12 hex>); the only ones it may drop. */
  const createdRoles = new Set<string>();
  const TEST_ROLE_PATTERN = /^hfa_migtest_app_[0-9a-f]{12}$/;

  /** Creates a temporary login role; returns its name and a URL for `database`. Password never printed. */
  const createTestRole = async (database: string): Promise<{ name: string; url: string }> => {
    requireDisposable();
    const name = `hfa_migtest_app_${randomBytes(6).toString("hex")}`;
    const password = randomBytes(24).toString("hex");
    if (!TEST_ROLE_PATTERN.test(name)) throw new Error("unexpected test role name");
    await admin.query(`CREATE ROLE "${name}" LOGIN PASSWORD '${password}'`);
    createdRoles.add(name);
    const roleUrl = new URL(urlFor(database));
    roleUrl.username = name;
    roleUrl.password = password;
    return { name, url: roleUrl.toString() };
  };

  const dropTestRole = async (name: string): Promise<void> => {
    requireDisposable();
    if (!createdRoles.has(name) || !TEST_ROLE_PATTERN.test(name)) {
      throw new Error("refusing to drop a role this test run did not create");
    }
    await admin.query(`DROP ROLE IF EXISTS "${name}"`);
    createdRoles.delete(name);
  };

  beforeAll(async () => {
    admin = await connectTo(url!);
    const { rows } = await admin.query<{ comment: string | null }>(
      "select shobj_description(oid, 'pg_database') as comment from pg_database where datname = current_database()",
    );
    if (rows[0]?.comment !== DISPOSABLE_CLUSTER_COMMENT) {
      throw new Error("MIGRATION_TEST_DATABASE_URL is not the disposable test cluster (database comment missing)");
    }
    disposableConfirmed = true;
  }, TIMEOUT_MS);

  afterAll(async () => {
    // Anything a failed test left behind (still only what this run created).
    if (disposableConfirmed) {
      for (const name of [...createdDatabases]) await dropTestDatabase(name).catch(() => undefined);
      for (const name of [...createdRoles]) await dropTestRole(name).catch(() => undefined);
    }
    await admin?.end().catch(() => undefined);
    for (const dir of tempFolders) fs.rmSync(dir, { recursive: true, force: true });
  }, TIMEOUT_MS);

  beforeEach(async () => {
    database = await createTestDatabase();
    config = loadMigrationConfig({ MIGRATION_DATABASE_URL: urlFor(database), NODE_ENV: "test" });
  }, TIMEOUT_MS);

  afterEach(async () => {
    for (const client of extraClients.splice(0)) await client.end().catch(() => undefined);
    await dropTestDatabase(database);
  }, TIMEOUT_MS);

  it("initialises a fresh database and records history in journal order", async () => {
    const valid = folder("valid");
    const local = readLocalMigrations(valid);

    const before = await getMigrationStatus(options(valid));
    expect(before.historyExists).toBe(false);
    expect(before.plan.pending.map((m) => m.tag)).toEqual(local.map((m) => m.tag));
    // Status is read-only: it did not create the history table.
    expect(await history()).toBeNull();

    const result = await runMigrations({ ...options(valid), mode: "init" });

    expect(result.applied).toEqual(local.map((m) => m.tag));
    expect(await history()).toEqual(local.map((m, i) => ({ id: i + 1, hash: m.hash, createdAt: m.when })));
    expect(await columnsOf("widget")).toEqual(["id", "name", "note"]);

    const after = await getMigrationStatus(options(valid));
    expect(after.plan.pending).toEqual([]);
    expect(after.plan.problems).toEqual([]);
  }, TIMEOUT_MS);

  it("is safe to run again: nothing is applied twice", async () => {
    const valid = folder("valid");
    await runMigrations(options(valid));
    const first = await history();

    const again = await runMigrations(options(valid));

    expect(again.applied).toEqual([]);
    expect(await history()).toEqual(first);
  }, TIMEOUT_MS);

  it("applies only new migrations to a partly migrated database", async () => {
    const valid = folder("valid");
    const entries = readEntries(valid);
    writeEntries(valid, entries.slice(0, 2));
    await runMigrations(options(valid));

    writeEntries(valid, entries);
    const result = await runMigrations(options(valid));

    expect(result.applied).toEqual(["20261201000200_add_widget_note"]);
    expect(await history()).toHaveLength(3);
  }, TIMEOUT_MS);

  it("rolls back the whole run when a statement fails, then recovers once fixed", async () => {
    const failing = folder("failing");

    const error = await failure(runMigrations(options(failing)));

    expect(error.reason).toBe("migration_failed");
    expect(error.message).toMatch(
      /^Migration 20261201000200_broken_statement failed at statement 2 of 2: \[42P01\] .*The transaction was rolled back; no migrations were applied$/,
    );
    // Nothing from the run survived: not the history table, not the earlier migrations.
    expect(await history()).toBeNull();
    expect(await schemaExists("migration_test")).toBe(false);

    // Recovery: the failed migration was never applied, so it may be fixed in place.
    fs.writeFileSync(
      path.join(failing, "20261201000200_broken_statement.sql"),
      'ALTER TABLE "migration_test"."widget" ADD COLUMN "note" text;\n',
    );
    const result = await runMigrations(options(failing));

    expect(result.applied).toHaveLength(3);
    expect(await columnsOf("widget")).toEqual(["id", "name", "note"]);
  }, TIMEOUT_MS);

  it("refuses to run when an applied migration was edited", async () => {
    const valid = folder("valid");
    await runMigrations(options(valid));
    const recorded = await history();
    fs.appendFileSync(path.join(valid, "20261201000100_create_widget.sql"), "\n-- edited after apply\n");

    const status = await getMigrationStatus(options(valid));
    expect(status.plan.migrations.map((m) => m.state)).toEqual(["applied", "hash_mismatch", "applied"]);

    const error = await failure(runMigrations(options(valid)));
    expect(error.reason).toBe("history_conflict");
    expect(await history()).toEqual(recorded);
  }, TIMEOUT_MS);

  it("refuses a migration that arrives out of order instead of skipping it", async () => {
    const valid = folder("valid");
    const entries = readEntries(valid);
    // Make the third migration independent of the second (temp copy only), so
    // applying 1 and 3 first succeeds and the late arrival of 2 is what is tested.
    fs.writeFileSync(
      path.join(valid, `${entries[2]!.tag}.sql`),
      'CREATE TABLE "migration_test"."gadget" ("id" integer PRIMARY KEY NOT NULL);\n',
    );
    writeEntries(valid, [entries[0]!, entries[2]!]);
    await runMigrations(options(valid));

    writeEntries(valid, entries);
    const error = await failure(runMigrations(options(valid)));

    expect(error.reason).toBe("history_conflict");
    expect(error.problems).toEqual([expect.stringContaining("20261201000100_create_widget is not applied but is older")]);
    expect(await history()).toHaveLength(2);
  }, TIMEOUT_MS);

  it("refuses to run when the database is ahead of the code", async () => {
    const valid = folder("valid");
    const entries = readEntries(valid);
    await runMigrations(options(valid));

    writeEntries(valid, entries.slice(0, 2));
    const error = await failure(runMigrations(options(valid)));

    expect(error.reason).toBe("history_conflict");
    expect(error.problems).toEqual([expect.stringContaining("have no local file")]);
  }, TIMEOUT_MS);

  it("init refuses a database that already has history", async () => {
    const valid = folder("valid");
    await runMigrations({ ...options(valid), mode: "init" });

    const error = await failure(runMigrations({ ...options(valid), mode: "init" }));

    expect(error.reason).toBe("not_fresh");
  }, TIMEOUT_MS);

  it("lets only one of two concurrent runs apply the migrations", async () => {
    const valid = folder("valid");

    const results = await Promise.all([runMigrations(options(valid)), runMigrations(options(valid))]);

    expect(results.map((r) => r.applied.length).sort()).toEqual([0, 3]);
    const rows = await history();
    expect(rows).toHaveLength(3);
    expect(new Set(rows!.map((r) => r.createdAt)).size).toBe(3);
  }, TIMEOUT_MS);

  it("gives up cleanly while another session holds the lock, and works once it is released", async () => {
    const valid = folder("valid");
    const holder = await testClient();
    await holder.query("select pg_advisory_lock($1)", [MIGRATION_LOCK_KEY]);

    const error = await failure(
      runMigrations(options(valid, { config: { ...config, lockTimeoutMillis: 1_000 }, lockRetryMillis: 100 })),
    );
    expect(error.reason).toBe("lock_timeout");
    expect(await history()).toBeNull();

    await holder.query("select pg_advisory_unlock($1)", [MIGRATION_LOCK_KEY]);
    const result = await runMigrations(options(valid));
    expect(result.applied).toHaveLength(3);
  }, TIMEOUT_MS);

  it("applies a custom migration that contains only drizzle-kit's comment", async () => {
    const custom = fs.mkdtempSync(path.join(os.tmpdir(), "hfa-migtest-custom-"));
    tempFolders.push(custom);
    fs.mkdirSync(path.join(custom, "meta"));
    const tag = "20261201000000_empty_custom";
    fs.writeFileSync(path.join(custom, `${tag}.sql`), "-- Custom SQL migration file, put your code below! --");
    writeEntries(custom, [{ idx: 0, version: "7", when: 1796083200000, tag, breakpoints: true }]);

    const result = await runMigrations(options(custom));

    expect(result.applied).toEqual([tag]);
    expect(await history()).toHaveLength(1);
  }, TIMEOUT_MS);

  it("shares its history with Drizzle's own migrate(), in both directions", async () => {
    const valid = folder("valid");

    // Ours first: Drizzle then finds nothing to do.
    await runMigrations(options(valid));
    const recorded = await history();
    const client = await testClient();
    await drizzleMigrate(drizzle({ client }), { migrationsFolder: valid });
    expect(await history()).toEqual(recorded);

    // Drizzle first (on a second fresh database): ours then sees everything applied.
    const second = await createTestDatabase();
    try {
      const otherConfig = loadMigrationConfig({ MIGRATION_DATABASE_URL: urlFor(second), NODE_ENV: "test" });
      const other = await connectTo(otherConfig.connectionString);
      try {
        await drizzleMigrate(drizzle({ client: other }), { migrationsFolder: valid });
      } finally {
        await other.end();
      }
      const status = await getMigrationStatus({ ...options(valid), config: otherConfig });
      expect(status.plan.problems).toEqual([]);
      expect(status.plan.pending).toEqual([]);
      expect(status.plan.migrations.every((m) => m.state === "applied")).toBe(true);
    } finally {
      await dropTestDatabase(second);
    }
  }, TIMEOUT_MS);

  it("CLI: status exit codes, migrate, and no secrets in output", async () => {
    const valid = folder("valid");
    const lines: string[] = [];
    const logger = { info: (m: string) => lines.push(m), error: (m: string) => lines.push(m) };
    const deps = { env: { MIGRATION_DATABASE_URL: config.connectionString }, logger, migrationsFolder: valid };

    expect(await runCli(["status"], deps)).toBe(EXIT.pending);
    expect(await runCli(["migrate"], deps)).toBe(EXIT.ok);
    expect(await runCli(["status"], deps)).toBe(EXIT.ok);

    const output = lines.join("\n");
    const parsed = new URL(config.connectionString);
    expect(output).not.toContain(config.connectionString);
    if (parsed.password) expect(output).not.toContain(decodeURIComponent(parsed.password));
  }, TIMEOUT_MS);

  it("reports a wrong password safely", async () => {
    const wrong = new URL(config.connectionString);
    wrong.password = "definitely-not-the-password";
    const wrongConfig = loadMigrationConfig({ MIGRATION_DATABASE_URL: wrong.toString(), NODE_ENV: "test" });

    const error = await failure(getMigrationStatus({ ...options(folder("valid")), config: wrongConfig }));

    expect(error.reason).toBe("connection");
    expect(error.message).toContain("MIGRATION_DATABASE_URL");
    expect(error.message).not.toContain("definitely-not-the-password");
  }, TIMEOUT_MS);

  // ---- ST1-003 identity checks (development rules; production refusals are unit-tested) ----

  /** Runs `fn` with a logger that captures warnings. */
  const capture = () => {
    const lines: string[] = [];
    return { lines, logger: { info: (m: string) => lines.push(m), error: (m: string) => lines.push(m) } };
  };
  const withApp = (env: Record<string, string>) =>
    loadMigrationConfig({ MIGRATION_DATABASE_URL: urlFor(database), NODE_ENV: "test", ...env });
  const setMarker = async (db: string, value: string) => {
    requireDisposable();
    if (!createdDatabases.has(db)) throw new Error("marker only on test databases");
    await admin.query(`ALTER DATABASE "${db}" SET hfa.database_id = '${value}'`);
  };
  const newId = () => randomBytes(16).toString("hex");

  it("identity: same role on the same database is reported as identical (development warning)", async () => {
    const valid = folder("valid");
    const { lines, logger } = capture();
    const cfg = withApp({ DATABASE_URL: urlFor(database) });

    const result = await runMigrations({ ...options(valid), config: cfg, logger });

    expect(result.applied).toHaveLength(3);
    expect(result.status.identity.role).toBe("identical");
    expect(result.status.identity.target).toBe("lineage");
    expect(lines.some((l) => l.includes(WARNINGS.sameRole))).toBe(true);
  }, TIMEOUT_MS);

  it("identity: a different role on the same database is separate", async () => {
    const valid = folder("valid");
    const role = await createTestRole(database);
    try {
      const { lines, logger } = capture();
      const status = await getMigrationStatus({ ...options(valid), config: withApp({ DATABASE_URL: role.url }), logger });

      expect(status.identity.role).toBe("separate");
      expect(status.identity.target).toBe("lineage");
      expect(lines.some((l) => l.includes(WARNINGS.sameRole))).toBe(false);
      expect(lines.some((l) => l.includes(WARNINGS.lineageOnly))).toBe(true);
    } finally {
      await dropTestRole(role.name);
    }
  }, TIMEOUT_MS);

  it("identity: same cluster lineage but a different database is a target mismatch", async () => {
    const valid = folder("valid");
    const other = await createTestDatabase();
    try {
      const { lines, logger } = capture();
      const status = await getMigrationStatus({ ...options(valid), config: withApp({ DATABASE_URL: urlFor(other) }), logger });

      expect(status.identity.target).toBe("different");
      expect(status.identity.targetReasons).toEqual(["different database name"]);
      expect(status.identity.role).toBe("not_compared");
      expect(lines.some((l) => l.includes(WARNINGS.differentTarget))).toBe(true);
    } finally {
      await dropTestDatabase(other);
    }
  }, TIMEOUT_MS);

  it("migrates as a login without database CREATE when an administrator pre-created the schemas (ST1-003A model)", async () => {
    const role = await createTestRole(database);
    const owner = await testClient(); // the test login owns this test database
    try {
      // Simulate the administrator: no database-level CREATE for anyone but the owner,
      // and the migration schemas pre-created for (owned by) the migration login.
      await owner.query(`REVOKE CREATE, TEMPORARY ON DATABASE "${database}" FROM PUBLIC`);
      await owner.query(`GRANT "${role.name}" TO CURRENT_USER`);
      await owner.query(`CREATE SCHEMA "drizzle" AUTHORIZATION "${role.name}"`);
      await owner.query(`CREATE SCHEMA "migtest_owned" AUTHORIZATION "${role.name}"`);

      const custom = fs.mkdtempSync(path.join(os.tmpdir(), "hfa-migtest-owned-"));
      tempFolders.push(custom);
      fs.mkdirSync(path.join(custom, "meta"));
      const tag = "20261201000000_create_owned_table";
      fs.writeFileSync(path.join(custom, `${tag}.sql`), 'CREATE TABLE "migtest_owned"."widget" ("id" integer PRIMARY KEY NOT NULL);\n');
      writeEntries(custom, [{ idx: 0, version: "7", when: 1796083200000, tag, breakpoints: true }]);

      const roleConfig = loadMigrationConfig({ MIGRATION_DATABASE_URL: role.url, NODE_ENV: "test" });
      const asRole = await connectTo(roleConfig.connectionString);
      extraClients.push(asRole);
      const { rows: privilege } = await asRole.query("select has_database_privilege(current_database(), 'CREATE') as c");
      expect(privilege[0]?.c).toBe(false);

      const result = await runMigrations({ ...options(custom), config: roleConfig });

      expect(result.applied).toEqual([tag]);
      const { rows: owners } = await owner.query(
        `select pg_get_userbyid(relowner) as owner from pg_class where oid in ('"drizzle"."__drizzle_migrations"'::regclass, '"migtest_owned"."widget"'::regclass)`,
      );
      expect(owners.map((r: { owner: string }) => r.owner)).toEqual([role.name, role.name]);
    } finally {
      await owner.query(`DROP OWNED BY "${role.name}"`).catch(() => undefined);
      for (const client of extraClients.splice(0)) await client.end().catch(() => undefined);
      await dropTestRole(role.name);
    }
  }, TIMEOUT_MS);

  it("identity: the migration login role is read from PostgreSQL (non-hfa_migrations login warns in development)", async () => {
    const valid = folder("valid");
    const { lines, logger } = capture();
    const status = await getMigrationStatus({ ...options(valid), logger });

    // The disposable cluster's real session_user is hfa_migration_test, not hfa_migrations.
    expect(status.identity.migrationRole).toBe("unexpected");
    expect(lines).toContain(`[migrations] ${WARNINGS.migrationRole}`);
  }, TIMEOUT_MS);

  it("identity: matching markers verify the same logical database/environment", async () => {
    const valid = folder("valid");
    const id = newId();
    await setMarker(database, id);
    const role = await createTestRole(database);
    try {
      const { lines, logger } = capture();
      const status = await getMigrationStatus({
        ...options(valid),
        config: withApp({ DATABASE_URL: role.url, EXPECTED_DATABASE_ID: id }),
        logger,
      });

      // The disposable cluster's login is hfa_migration_test, not hfa_migrations, so the
      // (development-only) migration-role warning is the single expected warning.
      expect(status.identity).toEqual(
        expect.objectContaining({
          target: "same",
          role: "separate",
          targetReasons: [],
          warnings: [WARNINGS.migrationRole],
          migrationRole: "unexpected",
        }),
      );
      expect(lines.filter((l) => l.includes("warning"))).toEqual([`[migrations] ${WARNINGS.migrationRole}`]);
    } finally {
      await dropTestRole(role.name);
    }
  }, TIMEOUT_MS);

  it("identity: a marker that does not match EXPECTED_DATABASE_ID is a target mismatch", async () => {
    const valid = folder("valid");
    await setMarker(database, newId());
    const status = await getMigrationStatus({
      ...options(valid),
      config: withApp({ DATABASE_URL: urlFor(database), EXPECTED_DATABASE_ID: newId() }),
    });

    expect(status.identity.target).toBe("different");
    expect(status.identity.targetReasons).toEqual([
      "migration connection database marker does not match EXPECTED_DATABASE_ID",
      "application connection database marker does not match EXPECTED_DATABASE_ID",
    ]);
  }, TIMEOUT_MS);

  it("identity: a copied database is not verified until its marker is regenerated", async () => {
    const valid = folder("valid");
    const original = newId();
    await setMarker(database, original);
    // A simulated copy. (CREATE DATABASE ... TEMPLATE does not carry database-level
    // settings; cluster-level copies such as restores do. Either way the copy must
    // be re-marked and verified before use.)
    const copy = await createTestDatabase(database);
    try {
      const copyConfig = (expected: string) =>
        loadMigrationConfig({
          MIGRATION_DATABASE_URL: urlFor(copy),
          DATABASE_URL: urlFor(copy),
          EXPECTED_DATABASE_ID: expected,
          NODE_ENV: "test",
        });

      const before = await getMigrationStatus({ ...options(valid), config: copyConfig(original) });
      expect(before.identity.target).not.toBe("same");
      expect(before.identity.targetReasons).toContain("migration connection database marker is missing");

      const regenerated = newId();
      await setMarker(copy, regenerated);
      const after = await getMigrationStatus({ ...options(valid), config: copyConfig(regenerated) });
      expect(after.identity.target).toBe("same");
      // The copy's new marker is not the original's: the original environment's ID no longer matches.
      const stale = await getMigrationStatus({ ...options(valid), config: copyConfig(original) });
      expect(stale.identity.target).toBe("different");
    } finally {
      await dropTestDatabase(copy);
    }
  }, TIMEOUT_MS);
});
