import path from "node:path";
import { EXIT, MIGRATIONS_FOLDER, runCli } from "../src/db/migrations/cli";
import { readLocalMigrations } from "../src/db/migrations/journal";
import { planMigrations } from "../src/db/migrations/plan";
import { MigrationError, type MigrationStatus } from "../src/db/migrations/runner";
import type { IdentityResult } from "../src/db/migrations/identity";

const separateIdentity: IdentityResult = {
  target: "same",
  role: "separate",
  targetReasons: [],
  warnings: [],
  refusal: undefined,
  migrationRole: "verified",
};

const SECRET = "synthetic-secret-cli";
const env = {
  MIGRATION_DATABASE_URL: `postgresql://synthetic_user:${SECRET}@db.example.test:5432/hfa_test`,
};
const VALID = path.join(__dirname, "fixtures", "migrations", "valid");
const local = readLocalMigrations(VALID);

const statusWith = (appliedCount: number, extra: { hash?: string } = {}): MigrationStatus => ({
  database: "hfa_test",
  identity: separateIdentity,
  historyExists: appliedCount > 0,
  plan: planMigrations(
    local,
    local.slice(0, appliedCount).map((m, i) => ({ id: i + 1, hash: i === 0 && extra.hash ? extra.hash : m.hash, createdAt: m.when })),
  ),
});

function setup() {
  const logger = { info: jest.fn(), error: jest.fn() };
  const run = jest.fn();
  const status = jest.fn();
  const output = () => [...logger.info.mock.calls, ...logger.error.mock.calls].map((c) => String(c[0])).join("\n");
  return { logger, run, status, output, deps: { env, logger, run, status, migrationsFolder: VALID } };
}

describe("migration CLI", () => {
  it("points at backend/drizzle", () => {
    expect(MIGRATIONS_FOLDER).toBe(path.resolve(__dirname, "..", "drizzle"));
  });

  it("rejects a missing or unknown command", async () => {
    const { deps, logger, run } = setup();
    expect(await runCli([], deps)).toBe(EXIT.failed);
    expect(await runCli(["reset"], deps)).toBe(EXIT.failed);
    expect(logger.error).toHaveBeenCalledWith("[migrations] usage: cli <migrate | init | status>");
    expect(run).not.toHaveBeenCalled();
  });

  it("requires MIGRATION_DATABASE_URL and never uses DATABASE_URL", async () => {
    const { deps, logger, run } = setup();
    const code = await runCli(["migrate"], { ...deps, env: { DATABASE_URL: env.MIGRATION_DATABASE_URL } });
    expect(code).toBe(EXIT.failed);
    expect(run).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledWith(
      "[migrations] migrate failed: Invalid migration configuration: MIGRATION_DATABASE_URL is required",
    );
  });

  it("migrate: exit 0 and a summary", async () => {
    const { deps, run, logger, output } = setup();
    run.mockResolvedValue({ applied: ["a", "b"], status: statusWith(3) });

    expect(await runCli(["migrate"], deps)).toBe(EXIT.ok);
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ mode: "migrate", migrationsFolder: VALID }));
    expect(logger.info).toHaveBeenCalledWith("[migrations] done: 2 migration(s) applied");
    expect(output()).not.toContain(SECRET);
  });

  it("init passes init mode", async () => {
    const { deps, run } = setup();
    run.mockResolvedValue({ applied: [], status: statusWith(0) });
    expect(await runCli(["init"], deps)).toBe(EXIT.ok);
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ mode: "init" }));
  });

  it("migrate: exit 1 with the runner's safe message", async () => {
    const { deps, run, logger } = setup();
    run.mockRejectedValue(new MigrationError("migration_failed", "Migration x failed at statement 1 of 1: [42601] syntax error"));

    expect(await runCli(["migrate"], deps)).toBe(EXIT.failed);
    expect(logger.error).toHaveBeenCalledWith(
      "[migrations] migrate failed: Migration x failed at statement 1 of 1: [42601] syntax error",
    );
  });

  it("never prints the message of an unexpected error", async () => {
    const { deps, run, output } = setup();
    run.mockRejectedValue(new TypeError(`boom ${env.MIGRATION_DATABASE_URL}`));

    expect(await runCli(["migrate"], deps)).toBe(EXIT.failed);
    expect(output()).toBe("[migrations] migrate failed with an unexpected TypeError");
  });

  it("status: exit 0 when up to date", async () => {
    const { deps, status, logger } = setup();
    status.mockResolvedValue(statusWith(3));
    expect(await runCli(["status"], deps)).toBe(EXIT.ok);
    expect(logger.info).toHaveBeenCalledWith("[migrations] 3 applied, 0 pending, 0 problem(s)");
  });

  it("status: exit 2 when migrations are pending, listing each", async () => {
    const { deps, status, logger } = setup();
    status.mockResolvedValue(statusWith(1));

    expect(await runCli(["status"], deps)).toBe(EXIT.pending);
    expect(logger.info).toHaveBeenCalledWith(expect.stringMatching(/^ {2}applied +20261201000000_create_test_schema$/));
    expect(logger.info).toHaveBeenCalledWith(expect.stringMatching(/^ {2}pending +20261201000200_add_widget_note$/));
    expect(logger.info).toHaveBeenCalledWith("[migrations] 1 applied, 2 pending, 0 problem(s)");
  });

  it("status: exit 1 and the problem when history conflicts", async () => {
    const { deps, status, logger } = setup();
    status.mockResolvedValue(statusWith(2, { hash: "edited" }));

    expect(await runCli(["status"], deps)).toBe(EXIT.failed);
    expect(logger.info).toHaveBeenCalledWith(expect.stringMatching(/CHANGED AFTER APPLY +20261201000000_create_test_schema/));
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining("was changed after it was applied"));
  });

  it("status: reports an empty migration folder", async () => {
    const { deps, status, logger } = setup();
    status.mockResolvedValue({ database: "hfa_test", identity: separateIdentity, historyExists: false, plan: planMigrations([], []) });
    expect(await runCli(["status"], deps)).toBe(EXIT.ok);
    expect(logger.info).toHaveBeenCalledWith("[migrations] no migrations defined");
  });
});
