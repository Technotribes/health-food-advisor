import { loadMigrationConfig, MigrationConfigError } from "../src/config/migration";

// Synthetic values only. The secret must never appear in any message.
const SECRET = "synthetic-secret-456";
const USER = "synthetic_migrator";
const DIRECT = `postgresql://${USER}:${SECRET}@ep-synthetic.example.test:5432/hfa_dev?sslmode=verify-full`;
const POOLED = `postgresql://${USER}:${SECRET}@ep-synthetic-pooler.example.test:5432/hfa_dev?sslmode=verify-full`;

const problemsOf = (env: Record<string, string | undefined>): string[] => {
  try {
    loadMigrationConfig(env);
  } catch (error) {
    expect(error).toBeInstanceOf(MigrationConfigError);
    const message = (error as Error).message;
    expect(message).not.toContain(SECRET);
    expect(message).not.toContain(`${USER}:`);
    return [...(error as MigrationConfigError).problems];
  }
  throw new Error("expected loadMigrationConfig to throw");
};

describe("loadMigrationConfig", () => {
  it("accepts a direct endpoint and applies defaults", () => {
    const config = loadMigrationConfig({ MIGRATION_DATABASE_URL: DIRECT });

    expect(config).toEqual({
      connectionString: DIRECT,
      database: "hfa_dev",
      tls: true,
      connectionTimeoutMillis: 10_000,
      lockTimeoutMillis: 60_000,
      applicationName: "hfa-migrations",
    });
  });

  it("is required, and never falls back to DATABASE_URL", () => {
    expect(problemsOf({ DATABASE_URL: DIRECT })).toEqual(["MIGRATION_DATABASE_URL is required"]);
    expect(problemsOf({ MIGRATION_DATABASE_URL: "   ", DATABASE_URL: DIRECT })).toEqual([
      "MIGRATION_DATABASE_URL is required",
    ]);
  });

  it("rejects Neon pooled endpoints", () => {
    expect(problemsOf({ MIGRATION_DATABASE_URL: POOLED })).toEqual([
      "MIGRATION_DATABASE_URL must use a direct (non-pooled) endpoint: remove -pooler from the host",
    ]);
  });

  it("applies the same URL rules as DATABASE_URL, naming the migration variable", () => {
    expect(problemsOf({ MIGRATION_DATABASE_URL: "not a url" })).toEqual([
      "MIGRATION_DATABASE_URL is not a valid URL",
    ]);
    expect(problemsOf({ MIGRATION_DATABASE_URL: `mysql://${USER}:${SECRET}@db.example.test/x` })).toEqual([
      "MIGRATION_DATABASE_URL must start with postgres:// or postgresql://",
    ]);
    expect(problemsOf({ MIGRATION_DATABASE_URL: `postgresql://${USER}:${SECRET}@db.example.test:5432/` })).toEqual([
      "MIGRATION_DATABASE_URL must include a database name",
    ]);
  });

  it("requires TLS and a non-local host in production", () => {
    const local = `postgresql://${USER}:${SECRET}@localhost:5432/hfa_dev`;
    expect(problemsOf({ NODE_ENV: "production", MIGRATION_DATABASE_URL: local })).toEqual([
      "MIGRATION_DATABASE_URL must enable TLS in production (sslmode=verify-full, verify-ca or require)",
      "MIGRATION_DATABASE_URL must not point at a local database in production",
    ]);
    expect(() =>
      loadMigrationConfig({ NODE_ENV: "production", MIGRATION_DATABASE_URL: DIRECT }),
    ).not.toThrow();
  });

  it("allows a local database outside production", () => {
    const config = loadMigrationConfig({
      MIGRATION_DATABASE_URL: `postgresql://${USER}:${SECRET}@localhost:5432/hfa_migration_test`,
    });
    expect(config.tls).toBe(false);
    expect(config.database).toBe("hfa_migration_test");
  });

  it("validates MIGRATION_LOCK_TIMEOUT_MS", () => {
    expect(loadMigrationConfig({ MIGRATION_DATABASE_URL: DIRECT, MIGRATION_LOCK_TIMEOUT_MS: "5000" }).lockTimeoutMillis).toBe(5000);
    for (const bad of ["0", "999", "600001", "1.5", "abc"]) {
      expect(problemsOf({ MIGRATION_DATABASE_URL: DIRECT, MIGRATION_LOCK_TIMEOUT_MS: bad })).toEqual([
        "MIGRATION_LOCK_TIMEOUT_MS must be a whole number between 1000 and 600000",
      ]);
    }
  });

  it("reports every problem at once", () => {
    expect(
      problemsOf({ NODE_ENV: "production", MIGRATION_DATABASE_URL: POOLED.replace("?sslmode=verify-full", ""), MIGRATION_LOCK_TIMEOUT_MS: "1" }),
    ).toHaveLength(3);
  });
});
