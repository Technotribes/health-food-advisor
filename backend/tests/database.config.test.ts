import {
  DATABASE_DEFAULTS,
  DatabaseConfigError,
  describeDatabaseConfig,
  loadDatabaseConfig,
} from "../src/config/database";

// Synthetic values only. The "secret" strings must never appear in any message.
const SECRET = "synthetic-secret-123";
const USER = "synthetic_user";
const HOST = "db.example.test";
const DEV_URL = `postgresql://${USER}:${SECRET}@${HOST}:5432/hfa_dev`;
const PROD_URL = `postgresql://${USER}:${SECRET}@${HOST}:5432/hfa_prod?sslmode=verify-full`;

const configError = (source: Record<string, string | undefined>): DatabaseConfigError => {
  try {
    loadDatabaseConfig(source);
  } catch (error) {
    if (error instanceof DatabaseConfigError) return error;
    throw error;
  }
  throw new Error("expected loadDatabaseConfig to throw");
};

// Checks for the configured values themselves. Messages may still name the
// accepted schemes ("postgres:// or postgresql://"), which is not a value.
const expectNoSecrets = (text: string) => {
  expect(text).not.toContain(SECRET);
  expect(text).not.toContain(USER);
  expect(text).not.toContain(HOST);
  expect(text).not.toContain(`${USER}:${SECRET}@`);
};

describe("loadDatabaseConfig", () => {
  describe("valid configuration", () => {
    it("accepts a development URL and applies the defaults", () => {
      const config = loadDatabaseConfig({ DATABASE_URL: DEV_URL, NODE_ENV: "development" });

      expect(config.connectionString).toBe(DEV_URL);
      expect(config.database).toBe("hfa_dev");
      expect(config.tls).toBe(false);
      expect(config.pool).toEqual({
        max: DATABASE_DEFAULTS.poolMax,
        connectionTimeoutMillis: DATABASE_DEFAULTS.connectionTimeoutMillis,
        idleTimeoutMillis: DATABASE_DEFAULTS.idleTimeoutMillis,
      });
      expect(config.applicationName).toBe("hfa-backend");
    });

    it("treats a missing NODE_ENV as development", () => {
      expect(() => loadDatabaseConfig({ DATABASE_URL: DEV_URL })).not.toThrow();
    });

    it("accepts the postgres:// scheme and trims whitespace", () => {
      const url = DEV_URL.replace("postgresql://", "postgres://");
      expect(loadDatabaseConfig({ DATABASE_URL: `  ${url}  ` }).connectionString).toBe(url);
    });

    it("reads custom pool settings", () => {
      const config = loadDatabaseConfig({
        DATABASE_URL: DEV_URL,
        DATABASE_POOL_MAX: "5",
        DATABASE_CONNECT_TIMEOUT_MS: "3000",
        DATABASE_IDLE_TIMEOUT_MS: "60000",
      });
      expect(config.pool).toEqual({
        max: 5,
        connectionTimeoutMillis: 3000,
        idleTimeoutMillis: 60000,
      });
    });

    it("marks TLS as on when sslmode requests it", () => {
      for (const mode of ["require", "verify-ca", "verify-full"]) {
        const config = loadDatabaseConfig({ DATABASE_URL: `${DEV_URL}?sslmode=${mode}` });
        expect(config.tls).toBe(true);
      }
      expect(loadDatabaseConfig({ DATABASE_URL: `${DEV_URL}?sslmode=disable` }).tls).toBe(false);
    });
  });

  describe("missing configuration", () => {
    it.each([
      ["absent", undefined],
      ["empty", ""],
      ["blank", "   "],
    ])("rejects a %s DATABASE_URL", (_label, value) => {
      const error = configError({ DATABASE_URL: value });
      expect(error.problems).toEqual(["DATABASE_URL is required"]);
    });

    it("has no default URL, even in development", () => {
      expect(configError({ NODE_ENV: "development" }).problems).toContain(
        "DATABASE_URL is required",
      );
    });
  });

  describe("invalid formats", () => {
    it.each([
      ["not a URL", `not a url ${SECRET}`, "DATABASE_URL is not a valid URL"],
      [
        "a non-PostgreSQL scheme",
        `mysql://${USER}:${SECRET}@${HOST}/hfa_dev`,
        "DATABASE_URL must start with postgres:// or postgresql://",
      ],
      [
        "no database name",
        `postgresql://${USER}:${SECRET}@${HOST}:5432/`,
        "DATABASE_URL must include a database name",
      ],
      [
        "no user name",
        `postgresql://${HOST}:5432/hfa_dev`,
        "DATABASE_URL must include a user name",
      ],
    ])("rejects %s", (_label, url, problem) => {
      const error = configError({ DATABASE_URL: url });
      expect(error.problems).toContain(problem);
      expectNoSecrets(error.message);
    });

    it.each([
      ["DATABASE_POOL_MAX", "0"],
      ["DATABASE_POOL_MAX", "101"],
      ["DATABASE_POOL_MAX", "ten"],
      ["DATABASE_CONNECT_TIMEOUT_MS", "500"],
      ["DATABASE_CONNECT_TIMEOUT_MS", "1.5"],
      ["DATABASE_IDLE_TIMEOUT_MS", "-1"],
    ])("rejects %s=%s", (name, value) => {
      const error = configError({ DATABASE_URL: DEV_URL, [name]: value });
      expect(error.problems).toHaveLength(1);
      expect(error.problems[0]).toMatch(new RegExp(`^${name} must be a whole number`));
    });

    it("reports every problem at once", () => {
      const error = configError({ DATABASE_POOL_MAX: "0", DATABASE_IDLE_TIMEOUT_MS: "x" });
      expect(error.problems).toHaveLength(3);
    });
  });

  describe("production", () => {
    it("accepts a TLS URL for a remote host", () => {
      const config = loadDatabaseConfig({ DATABASE_URL: PROD_URL, NODE_ENV: "production" });
      expect(config.tls).toBe(true);
    });

    it("requires TLS", () => {
      const error = configError({
        DATABASE_URL: PROD_URL.replace("?sslmode=verify-full", ""),
        NODE_ENV: "production",
      });
      expect(error.problems).toEqual([
        "DATABASE_URL must enable TLS in production (sslmode=verify-full, verify-ca or require)",
      ]);
      expectNoSecrets(error.message);
    });

    it("rejects sslmode=disable", () => {
      const error = configError({
        DATABASE_URL: PROD_URL.replace("verify-full", "disable"),
        NODE_ENV: "production",
      });
      expect(error.problems[0]).toMatch(/must enable TLS in production/);
    });

    it.each(["localhost", "127.0.0.1", "[::1]"])("rejects the local host %s", (host) => {
      const error = configError({
        DATABASE_URL: PROD_URL.replace(HOST, host),
        NODE_ENV: "production",
      });
      expect(error.problems).toContain(
        "DATABASE_URL must not point at a local database in production",
      );
    });

    it("allows a local database outside production", () => {
      const local = `postgresql://${USER}:${SECRET}@localhost:5432/hfa_dev`;
      expect(() => loadDatabaseConfig({ DATABASE_URL: local, NODE_ENV: "development" })).not.toThrow();
    });
  });

  describe("secret handling", () => {
    it("describeDatabaseConfig omits the URL, host, user and password", () => {
      const summary = describeDatabaseConfig(loadDatabaseConfig({ DATABASE_URL: PROD_URL }));
      expectNoSecrets(summary);
      expect(summary).toContain('database "hfa_prod"');
      expect(summary).toContain("TLS on");
    });
  });

  // ST1-003: the API never receives, loads, validates or exposes migration credentials.
  describe("separation from MIGRATION_DATABASE_URL", () => {
    const MIGRATION_SECRET = "synthetic-migration-secret-999";
    const MIGRATION_URL = `postgresql://synthetic_migrator:${MIGRATION_SECRET}@ep-direct.example.test:5432/hfa_prod?sslmode=verify-full`;
    const REFUSAL =
      "MIGRATION_DATABASE_URL must not be set in the application's environment (it belongs in .env.migrations, for migration commands only)";

    it.each(["development", "test", "production", undefined])(
      "refuses to start when MIGRATION_DATABASE_URL is present (NODE_ENV=%s)",
      (nodeEnv) => {
        const url = nodeEnv === "production" ? PROD_URL : DEV_URL;
        const error = configError({ NODE_ENV: nodeEnv, DATABASE_URL: url, MIGRATION_DATABASE_URL: MIGRATION_URL });
        expect(error.problems).toEqual([REFUSAL]);
        expectNoSecrets(error.message);
        expect(error.message).not.toContain(MIGRATION_SECRET);
      },
    );

    it("refuses even an empty or blank MIGRATION_DATABASE_URL (presence alone is refused)", () => {
      for (const value of ["", "   "]) {
        expect(configError({ DATABASE_URL: DEV_URL, MIGRATION_DATABASE_URL: value }).problems).toEqual([REFUSAL]);
      }
    });

    it("never validates the migration value (an invalid one gives the same single refusal)", () => {
      const error = configError({ DATABASE_URL: DEV_URL, MIGRATION_DATABASE_URL: "not a url" });
      expect(error.problems).toEqual([REFUSAL]);
    });

    it("never uses MIGRATION_DATABASE_URL in place of DATABASE_URL", () => {
      const error = configError({ MIGRATION_DATABASE_URL: MIGRATION_URL });
      expect(error.problems).toEqual(["DATABASE_URL is required", REFUSAL]);
      expect(error.message).not.toContain(MIGRATION_SECRET);
    });

    it("starts with DATABASE_URL alone, in development and production", () => {
      expect(loadDatabaseConfig({ DATABASE_URL: DEV_URL }).connectionString).toBe(DEV_URL);
      expect(loadDatabaseConfig({ NODE_ENV: "production", DATABASE_URL: PROD_URL }).connectionString).toBe(PROD_URL);
    });
  });
});
