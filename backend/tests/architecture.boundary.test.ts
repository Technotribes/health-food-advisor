import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkBoundaries } from "./helpers/boundaries";

const SRC = path.join(__dirname, "..", "src");

describe("architecture boundaries (real sources)", () => {
  it("application and migration-only code respect every boundary rule", () => {
    expect(checkBoundaries(SRC)).toEqual([]);
  });
});

/**
 * Proves each rule catches a violation, using a temporary source tree so the
 * real sources are never modified.
 */
describe("boundary checker catches violations", () => {
  const dirs: string[] = [];
  afterAll(() => {
    for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
  });

  /** A minimal clean tree mirroring the real layout, plus `extra` files. */
  function tree(extra: Record<string, string> = {}): string {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "hfa-boundary-"));
    dirs.push(root);
    const files: Record<string, string> = {
      "index.ts": 'import { initDatabase } from "./db";\nvoid initDatabase;\n',
      "db/index.ts": 'export { initDatabase, toDatabaseConnectionError } from "./client";\n',
      "db/client.ts":
        'import { loadDatabaseConfig } from "../config/database";\nexport const initDatabase = () => loadDatabaseConfig();\nexport const toDatabaseConnectionError = (e: unknown) => e;\n',
      "config/database.ts":
        'export const loadDatabaseConfig = (s: Record<string, string | undefined> = {}) => s.DATABASE_URL;\nexport const parseConnectionUrl = (s: Record<string, string | undefined>, n: string) => s[n];\n',
      "config/migration.ts":
        'import { parseConnectionUrl } from "./database";\nexport const loadMigrationConfig = (s: Record<string, string | undefined>) => parseConnectionUrl(s, "MIGRATION_DATABASE_URL") ?? s.MIGRATION_DATABASE_URL;\n',
      "db/migrations/runner.ts":
        'import { Client } from "pg";\nimport { toDatabaseConnectionError } from "../client";\nimport { loadMigrationConfig } from "../../config/migration";\nexport const run = () => [new Client(), toDatabaseConnectionError, loadMigrationConfig];\n',
      "db/schema/index.ts": 'import { pgTable } from "drizzle-orm/pg-core";\nexport const t = pgTable;\n',
      "bootstrap/app.ts": "export const createApp = () => 1;\n",
      ...extra,
    };
    for (const [rel, content] of Object.entries(files)) {
      const file = path.join(root, rel);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content);
    }
    return root;
  }

  it("a clean tree has no violations", () => {
    expect(checkBoundaries(tree())).toEqual([]);
  });

  it.each([
    [
      "application startup importing migration code",
      { "index.ts": 'import { run } from "./db/migrations/runner";\nvoid run;\n' },
      "app module index.ts reaches migration-only module db/migrations/runner.ts",
    ],
    [
      "application code reaching migration code indirectly",
      { "bootstrap/app.ts": 'export { loadMigrationConfig } from "../config/migration";\n' },
      "app module bootstrap/app.ts reaches migration-only module config/migration.ts",
    ],
    [
      "migration code reaching application startup",
      { "db/migrations/plan.ts": 'import { createApp } from "../../bootstrap/app";\nvoid createApp;\n' },
      "migration module db/migrations/plan.ts reaches application module bootstrap/app.ts",
    ],
    [
      "migration code importing the application pool",
      { "db/migrations/plan.ts": 'import { initDatabase } from "../client";\nvoid initDatabase;\n' },
      "migration module db/migrations/plan.ts imports initDatabase from db/client.ts",
    ],
    [
      "migration code calling the application configuration loader",
      {
        "db/migrations/plan.ts":
          'import { loadDatabaseConfig } from "../../config/database";\nexport const x = () => loadDatabaseConfig();\n',
      },
      "migration module db/migrations/plan.ts calls loadDatabaseConfig",
    ],
    [
      "migration code opening its own pool",
      { "db/migrations/plan.ts": 'import { Pool } from "pg";\nexport const p = new Pool();\n' },
      "migration module db/migrations/plan.ts opens a connection with new Pool()",
    ],
    [
      "a non-approved migration module opening a client",
      { "db/migrations/plan.ts": 'import { Client } from "pg";\nexport const c = new Client();\n' },
      "migration module db/migrations/plan.ts opens a connection with new Client()",
    ],
    [
      "application code reading MIGRATION_DATABASE_URL",
      { "bootstrap/app.ts": "export const u = process.env.MIGRATION_DATABASE_URL;\n" },
      "bootstrap/app.ts reads MIGRATION_DATABASE_URL directly",
    ],
    [
      "application code reading DATABASE_URL outside configuration",
      { "db/client.ts": 'export const u = process.env["DATABASE_URL"];\nexport const toDatabaseConnectionError = (e: unknown) => e;\nexport const initDatabase = () => u;\n' },
      "db/client.ts reads DATABASE_URL directly",
    ],
    [
      "a schema module importing something other than drizzle-orm",
      { "db/schema/index.ts": 'import { Pool } from "pg";\nexport const p = Pool;\n' },
      "schema module db/schema/index.ts imports pg",
    ],
    ["the any type", { "bootstrap/app.ts": "export const x: any = 1;\n" }, "bootstrap/app.ts uses the any type"],
    [
      "type-check suppression",
      { "bootstrap/app.ts": "// @ts-ignore\nexport const x = 1;\n" },
      "bootstrap/app.ts suppresses type checking",
    ],
  ])("detects %s", (_label, extra, expected) => {
    expect(checkBoundaries(tree(extra))).toContain(expected);
  });
});
