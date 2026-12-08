/**
 * Compatibility with the installed drizzle-orm (0.45.4): our runner must read,
 * hash, order and record migrations exactly as Drizzle's own migrate() does.
 *
 * Drizzle's migrate() is run against a recording session (nothing executes),
 * so the expected SQL and values come from the installed library itself.
 */
import path from "node:path";
import type { SQL } from "drizzle-orm";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { PgDialect } from "drizzle-orm/pg-core";
import fs from "node:fs";
import { readLocalMigrations } from "../src/db/migrations/journal";
import { planMigrations } from "../src/db/migrations/plan";
import { MIGRATION_SQL, MIGRATIONS_SCHEMA, MIGRATIONS_TABLE, runMigrations } from "../src/db/migrations/runner";
import { FakeMigrationClient } from "./helpers/fake-migration-client";

const VALID = path.join(__dirname, "fixtures", "migrations", "valid");

interface Captured {
  sql: string;
  params: unknown[];
}

const normalize = (text: string) => text.replace(/\s+/g, " ").trim();

/** Runs Drizzle's own migrate() logic, recording every query instead of executing it. */
async function drizzleQueries(latestCreatedAt?: number): Promise<Captured[]> {
  const dialect = new PgDialect();
  const captured: Captured[] = [];
  const record = (query: SQL) => {
    const { sql, params } = dialect.sqlToQuery(query);
    captured.push({ sql, params });
  };
  const session = {
    execute: async (query: SQL) => record(query),
    all: async (query: SQL) => {
      record(query);
      return latestCreatedAt === undefined ? [] : [{ id: 1, hash: "x", created_at: String(latestCreatedAt) }];
    },
    transaction: async (fn: (tx: unknown) => Promise<void>) => fn(session),
  };
  await dialect.migrate(readMigrationFiles({ migrationsFolder: VALID }), session as never, {
    migrationsFolder: VALID,
  });
  return captured;
}

const config = {
  connectionString: "postgresql://synthetic@localhost/synthetic",
  database: "synthetic",
  tls: false,
  connectionTimeoutMillis: 1_000,
  lockTimeoutMillis: 1_000,
  applicationName: "test",
};

describe("compatibility with the installed drizzle-orm", () => {
  it("is checked against drizzle-orm 0.45.4", () => {
    // If this fails after an upgrade, re-verify the runner against the new version.
    // drizzle-orm does not export package.json; read it next to the resolved entry.
    const packageJson = path.join(path.dirname(require.resolve("drizzle-orm")), "package.json");
    const { name, version } = JSON.parse(fs.readFileSync(packageJson, "utf8")) as { name: string; version: string };
    expect({ name, version }).toEqual({ name: "drizzle-orm", version: "0.45.4" });
  });

  it("uses Drizzle's default tracking table", async () => {
    const [createSchema, createTable] = await drizzleQueries();
    expect(normalize(createSchema!.sql)).toBe(normalize(MIGRATION_SQL.createSchema));
    expect(normalize(createTable!.sql)).toBe(normalize(MIGRATION_SQL.createTable));
    expect(createTable!.sql).toContain(`"${MIGRATIONS_SCHEMA}"."${MIGRATIONS_TABLE}"`);
  });

  it("parses, splits and hashes files exactly as Drizzle does", () => {
    const ours = readLocalMigrations(VALID);
    const drizzle = readMigrationFiles({ migrationsFolder: VALID });
    expect(ours.map((m) => ({ sql: m.statements, hash: m.hash, folderMillis: m.when }))).toEqual(
      drizzle.map((m) => ({ sql: m.sql, hash: m.hash, folderMillis: m.folderMillis })),
    );
  });

  it("applies a fresh database with the same statements and history rows as Drizzle", async () => {
    const expected = (await drizzleQueries())
      // Drizzle's "latest applied" read; ours reads the history differently (see runner).
      .filter((q) => !/^select id, hash, created_at/i.test(normalize(q.sql)));

    const client = new FakeMigrationClient();
    await runMigrations({ config, migrationsFolder: VALID, createClient: () => client });

    expect(client.statements.map((q) => ({ sql: normalize(q.text), params: q.values ?? [] }))).toEqual(
      expected.map((q) => ({ sql: normalize(q.sql), params: q.params })),
    );
  });

  it("chooses the same pending migrations as Drizzle when the history is consistent", async () => {
    const local = readLocalMigrations(VALID);
    const first = local[0]!;

    const drizzleApplied = (await drizzleQueries(first.when))
      .filter((q) => normalize(q.sql) === normalize(MIGRATION_SQL.insertApplied))
      .map((q) => q.params[1]);

    const plan = planMigrations(local, [{ id: 1, hash: first.hash, createdAt: first.when }]);
    expect(plan.problems).toEqual([]);
    expect(plan.pending.map((m) => m.when)).toEqual(drizzleApplied);
  });
});
