import { loadDatabaseConfig } from "../src/config/database";
import {
  closeDatabase,
  DatabaseConnectionError,
  initDatabase,
  isDatabaseInitialized,
  pingDatabase,
} from "../src/db";

/**
 * Opt-in test against a real PostgreSQL database. It is skipped unless
 * TEST_DATABASE_URL points at the approved *development* database (never
 * production). It only runs `select 1`: no tables, no data.
 *
 * Put TEST_DATABASE_URL in backend/.env (git-ignored) and run
 *   pnpm test:integration
 * Never pass the URL on the command line: it would end up in shell history.
 */
const url = process.env.TEST_DATABASE_URL;
const describeWithDatabase = url ? describe : describe.skip;

const silent = { info: () => undefined, error: () => undefined };

// Longer than the 10 s connect timeout: a suspended Neon compute can take
// several seconds to wake, which exceeds Jest's 5 s default.
const REAL_DATABASE_TIMEOUT_MS = 30_000;

describeWithDatabase("database integration (TEST_DATABASE_URL)", () => {
  afterEach(async () => {
    await closeDatabase();
  });

  it("connects, answers select 1 and closes", async () => {
    const config = loadDatabaseConfig({ DATABASE_URL: url, NODE_ENV: "test" });

    await initDatabase({ config, logger: silent });
    await expect(pingDatabase()).resolves.toBeUndefined();

    await closeDatabase();
    expect(isDatabaseInitialized()).toBe(false);
    await expect(closeDatabase()).resolves.toBeUndefined();
  }, REAL_DATABASE_TIMEOUT_MS);

  it("rejects a wrong password with a safe error", async () => {
    const wrong = new URL(url!);
    wrong.password = "definitely-not-the-password";
    const config = loadDatabaseConfig({ DATABASE_URL: wrong.toString(), NODE_ENV: "test" });

    const failure = await initDatabase({ config, logger: silent }).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(DatabaseConnectionError);
    expect((failure as DatabaseConnectionError).reason).toBe("invalid_credentials");
    expect((failure as DatabaseConnectionError).message).not.toContain(wrong.password);
  }, REAL_DATABASE_TIMEOUT_MS);
});
