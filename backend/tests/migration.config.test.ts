import { loadMigrationConfig, MigrationConfigError } from "../src/config/migration";

// Synthetic values only. Secrets must never appear in any message.
const SECRET = "synthetic-secret-456";
const APP_SECRET = "synthetic-app-secret-321";
const USER = "synthetic_migrator";
const DIRECT = `postgresql://${USER}:${SECRET}@ep-synthetic.example.test:5432/hfa_dev?sslmode=verify-full`;
const POOLED = `postgresql://${USER}:${SECRET}@ep-synthetic-pooler.example.test:5432/hfa_dev?sslmode=verify-full`;
const APP = `postgresql://synthetic_app:${APP_SECRET}@ep-synthetic-pooler.example.test:5432/hfa_dev?sslmode=verify-full`;
const DATABASE_ID = "1f0c3a52-7a9e-4c1b-9d0e-2b7f5a6c8d90";
const PRODUCTION = { NODE_ENV: "production", MIGRATION_DATABASE_URL: DIRECT, DATABASE_URL: APP, EXPECTED_DATABASE_ID: DATABASE_ID };

const problemsOf = (env: Record<string, string | undefined>): string[] => {
  try {
    loadMigrationConfig(env);
  } catch (error) {
    expect(error).toBeInstanceOf(MigrationConfigError);
    const message = (error as Error).message;
    for (const secret of [SECRET, APP_SECRET, `${USER}:`, "synthetic_app:"]) expect(message).not.toContain(secret);
    return [...(error as MigrationConfigError).problems];
  }
  throw new Error("expected loadMigrationConfig to throw");
};

describe("loadMigrationConfig", () => {
  it("accepts a direct endpoint and applies defaults (development)", () => {
    const config = loadMigrationConfig({ MIGRATION_DATABASE_URL: DIRECT });

    expect(config).toEqual({
      connectionString: DIRECT,
      database: "hfa_dev",
      tls: true,
      connectionTimeoutMillis: 10_000,
      lockTimeoutMillis: 60_000,
      applicationName: "hfa-migrations",
      isProduction: false,
      app: undefined,
      expectedDatabaseId: undefined,
      warnings: [],
    });
  });

  describe("MIGRATION_DATABASE_URL is mandatory, with no fallback", () => {
    it("fails without it, even when DATABASE_URL is set", () => {
      expect(problemsOf({ DATABASE_URL: DIRECT })).toEqual(["MIGRATION_DATABASE_URL is required"]);
      expect(problemsOf({ MIGRATION_DATABASE_URL: "   ", DATABASE_URL: DIRECT })).toEqual([
        "MIGRATION_DATABASE_URL is required",
      ]);
    });

    it("never uses DATABASE_URL as the migration connection", () => {
      const config = loadMigrationConfig({ MIGRATION_DATABASE_URL: DIRECT, DATABASE_URL: APP });
      expect(config.connectionString).toBe(DIRECT);
      // DATABASE_URL is kept only as the target of the read-only identity probe.
      expect(config.app).toEqual({ connectionString: APP });
    });

    it("fails in production without it, even with everything else set", () => {
      expect(problemsOf({ ...PRODUCTION, MIGRATION_DATABASE_URL: undefined })).toEqual([
        "MIGRATION_DATABASE_URL is required",
      ]);
    });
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

  describe("production", () => {
    it("accepts a complete production configuration", () => {
      const config = loadMigrationConfig(PRODUCTION);
      expect(config.isProduction).toBe(true);
      expect(config.app).toEqual({ connectionString: APP });
      expect(config.expectedDatabaseId).toBe(DATABASE_ID);
      expect(config.warnings).toEqual([]);
    });

    it("requires TLS and a non-local host", () => {
      const local = `postgresql://${USER}:${SECRET}@localhost:5432/hfa_dev`;
      expect(problemsOf({ ...PRODUCTION, MIGRATION_DATABASE_URL: local })).toEqual([
        "MIGRATION_DATABASE_URL must enable TLS in production (sslmode=verify-full, verify-ca or require)",
        "MIGRATION_DATABASE_URL must not point at a local database in production",
      ]);
    });

    it("requires DATABASE_URL so the migration role check can run", () => {
      expect(problemsOf({ ...PRODUCTION, DATABASE_URL: undefined })).toEqual([
        "DATABASE_URL is required in production so the migration role check can run",
      ]);
    });

    it("rejects an unusable DATABASE_URL, without mixing it into the migration connection", () => {
      const problems = problemsOf({ ...PRODUCTION, DATABASE_URL: APP.replace("?sslmode=verify-full", "") });
      expect(problems).toEqual([
        "DATABASE_URL must enable TLS in production (sslmode=verify-full, verify-ca or require) (needed for the migration role check)",
      ]);
    });

    it("requires EXPECTED_DATABASE_ID", () => {
      expect(problemsOf({ ...PRODUCTION, EXPECTED_DATABASE_ID: undefined })).toEqual([
        "EXPECTED_DATABASE_ID is required in production",
      ]);
      expect(problemsOf({ ...PRODUCTION, EXPECTED_DATABASE_ID: "  " })).toEqual([
        "EXPECTED_DATABASE_ID is required in production",
      ]);
    });

    it("reports every problem at once", () => {
      expect(
        problemsOf({
          NODE_ENV: "production",
          MIGRATION_DATABASE_URL: POOLED.replace("?sslmode=verify-full", ""),
          MIGRATION_LOCK_TIMEOUT_MS: "1",
        }),
      ).toEqual([
        "MIGRATION_DATABASE_URL must enable TLS in production (sslmode=verify-full, verify-ca or require)",
        "MIGRATION_DATABASE_URL must use a direct (non-pooled) endpoint: remove -pooler from the host",
        "MIGRATION_LOCK_TIMEOUT_MS must be a whole number between 1000 and 600000",
        "DATABASE_URL is required in production so the migration role check can run",
        "EXPECTED_DATABASE_ID is required in production",
      ]);
    });
  });

  describe("development", () => {
    it("allows a missing DATABASE_URL and EXPECTED_DATABASE_ID (checks then warn instead)", () => {
      const config = loadMigrationConfig({ MIGRATION_DATABASE_URL: DIRECT });
      expect(config.app).toBeUndefined();
      expect(config.expectedDatabaseId).toBeUndefined();
    });

    it("turns an unusable DATABASE_URL into a warning without a value", () => {
      const config = loadMigrationConfig({ MIGRATION_DATABASE_URL: DIRECT, DATABASE_URL: "not a url" });
      expect(config.app).toBeUndefined();
      expect(config.warnings).toEqual(["DATABASE_URL is not usable, so the application role will not be verified"]);
    });

    it("allows a local database", () => {
      const config = loadMigrationConfig({
        MIGRATION_DATABASE_URL: `postgresql://${USER}:${SECRET}@localhost:5432/hfa_migration_test`,
      });
      expect(config.tls).toBe(false);
      expect(config.database).toBe("hfa_migration_test");
    });
  });

  it("validates the EXPECTED_DATABASE_ID format", () => {
    expect(loadMigrationConfig({ MIGRATION_DATABASE_URL: DIRECT, EXPECTED_DATABASE_ID: DATABASE_ID }).expectedDatabaseId).toBe(
      DATABASE_ID,
    );
    for (const bad of ["short", "has space here", "x".repeat(129), "-leading-dash"]) {
      expect(problemsOf({ MIGRATION_DATABASE_URL: DIRECT, EXPECTED_DATABASE_ID: bad })).toEqual([
        "EXPECTED_DATABASE_ID must be 8-128 characters: letters, digits, '.', '_', ':' or '-'",
      ]);
    }
  });

  it("validates MIGRATION_LOCK_TIMEOUT_MS", () => {
    expect(loadMigrationConfig({ MIGRATION_DATABASE_URL: DIRECT, MIGRATION_LOCK_TIMEOUT_MS: "5000" }).lockTimeoutMillis).toBe(5000);
    for (const bad of ["0", "999", "600001", "1.5", "abc"]) {
      expect(problemsOf({ MIGRATION_DATABASE_URL: DIRECT, MIGRATION_LOCK_TIMEOUT_MS: bad })).toEqual([
        "MIGRATION_LOCK_TIMEOUT_MS must be a whole number between 1000 and 600000",
      ]);
    }
  });
});
