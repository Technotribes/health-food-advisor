import { loadDatabaseConfig } from "../src/config/database";
import {
  closeDatabase,
  DatabaseConnectionError,
  formatDatabaseError,
  getDatabase,
  initDatabase,
  isDatabaseInitialized,
  pingDatabase,
  type DatabaseLogger,
} from "../src/db";

// `pg` and Drizzle are replaced with fakes: these unit tests never open a
// network connection. Real connectivity is covered by database.integration.test.ts.
interface MockPool {
  options: Record<string, unknown>;
  listeners: Record<string, (error: Error) => void>;
  query: jest.Mock;
  end: jest.Mock;
  on: jest.Mock;
}

const mockPools: MockPool[] = [];
let mockQueryError: Error | null = null;
let mockPoolConstructorError: Error | null = null;

jest.mock("pg", () => ({
  Pool: jest.fn().mockImplementation((options: Record<string, unknown>) => {
    if (mockPoolConstructorError) throw mockPoolConstructorError;
    const pool: MockPool = {
      options,
      listeners: {},
      query: jest.fn(() =>
        mockQueryError ? Promise.reject(mockQueryError) : Promise.resolve({ rows: [] }),
      ),
      end: jest.fn(() => Promise.resolve()),
      on: jest.fn(),
    };
    pool.on.mockImplementation((event: string, listener: (error: Error) => void) => {
      pool.listeners[event] = listener;
      return pool;
    });
    mockPools.push(pool);
    return pool;
  }),
}));

jest.mock("drizzle-orm/node-postgres", () => ({
  drizzle: jest.fn(() => ({ synthetic: "drizzle-db" })),
}));

// Synthetic values only.
const SECRET = "synthetic-secret-123";
const USER = "synthetic_user";
const HOST = "db.example.test";
const config = loadDatabaseConfig({
  DATABASE_URL: `postgresql://${USER}:${SECRET}@${HOST}:5432/hfa_dev?sslmode=verify-full`,
  NODE_ENV: "test",
});

const makeLogger = (): DatabaseLogger & { info: jest.Mock; error: jest.Mock } => ({
  info: jest.fn(),
  error: jest.fn(),
});

const pgError = (message: string, code?: string): Error =>
  Object.assign(new Error(message), code ? { code } : {});

const expectSafe = (text: string) => {
  expect(text).not.toContain(SECRET);
  expect(text).not.toContain(USER);
  expect(text).not.toContain(HOST);
  expect(text).not.toContain(config.connectionString);
};

const initError = async (logger = makeLogger()): Promise<DatabaseConnectionError> => {
  try {
    await initDatabase({ config, logger });
  } catch (error) {
    if (error instanceof DatabaseConnectionError) return error;
    throw error;
  }
  throw new Error("expected initDatabase to fail");
};

afterEach(async () => {
  mockQueryError = null;
  mockPoolConstructorError = null;
  await closeDatabase();
  mockPools.length = 0;
});

describe("initDatabase", () => {
  it("opens one pool with the configured settings and verifies it with select 1", async () => {
    const logger = makeLogger();
    const db = await initDatabase({ config, logger });

    expect(mockPools).toHaveLength(1);
    const pool = mockPools[0]!;
    expect(pool.options).toEqual({
      connectionString: config.connectionString,
      max: 10,
      connectionTimeoutMillis: 10_000,
      idleTimeoutMillis: 10_000,
      application_name: "hfa-backend",
    });
    expect(pool.query).toHaveBeenCalledWith("select 1");
    expect(db).toEqual({ synthetic: "drizzle-db" });
    expect(getDatabase()).toBe(db);
    expect(isDatabaseInitialized()).toBe(true);
    expect(logger.info).toHaveBeenCalledTimes(1);
    expectSafe(logger.info.mock.calls[0]![0]);
  });

  it("reuses the same pool on repeated and concurrent calls", async () => {
    const [a, b] = await Promise.all([initDatabase({ config }), initDatabase({ config })]);
    const c = await initDatabase({ config });

    expect(mockPools).toHaveLength(1);
    expect(a).toBe(b);
    expect(b).toBe(c);
  });

  it("refuses to start without DATABASE_URL and opens no pool", async () => {
    const saved = process.env.DATABASE_URL;
    delete process.env.DATABASE_URL;
    try {
      await expect(initDatabase()).rejects.toThrow("DATABASE_URL is required");
    } finally {
      if (saved !== undefined) process.env.DATABASE_URL = saved;
    }
    expect(mockPools).toHaveLength(0);
    expect(isDatabaseInitialized()).toBe(false);
  });

  it.each([
    [
      "invalid credentials",
      pgError(`password authentication failed for user "${USER}"`, "28P01"),
      "invalid_credentials",
    ],
    ["a missing database", pgError('database "hfa_dev" does not exist', "3D000"), "database_not_found"],
    ["a refused connection", pgError(`connect ECONNREFUSED ${HOST}:5432`, "ECONNREFUSED"), "unreachable"],
    ["an unknown host", pgError(`getaddrinfo ENOTFOUND ${HOST}`, "ENOTFOUND"), "unreachable"],
    ["a server shutdown", pgError("terminating connection due to administrator command", "57P01"), "unreachable"],
    ["a connection timeout", pgError("timeout exceeded when trying to connect"), "timeout"],
    [
      "a TLS failure",
      pgError("self-signed certificate in certificate chain", "SELF_SIGNED_CERT_IN_CHAIN"),
      "tls",
    ],
    ["an unexpected error", pgError(`boom ${SECRET}`, "XX000"), "unknown"],
  ])("reports %s safely, closes the pool and stays uninitialised", async (_label, error, reason) => {
    mockQueryError = error;

    const failure = await initError();

    expect(failure.reason).toBe(reason);
    expectSafe(failure.message);
    expect(mockPools[0]!.end).toHaveBeenCalledTimes(1);
    expect(isDatabaseInitialized()).toBe(false);
    expect(() => getDatabase()).toThrow(DatabaseConnectionError);
  });

  it("includes the timeout in the timeout message", async () => {
    mockQueryError = pgError("Connection terminated due to connection timeout");
    expect((await initError()).message).toContain("after 10000 ms");
  });

  it("reports a pool that cannot be created", async () => {
    mockPoolConstructorError = pgError(`invalid connection string ${SECRET}`);

    const failure = await initError();

    expect(failure.reason).toBe("pool_init");
    expectSafe(failure.message);
  });

  it("can succeed after an earlier failure", async () => {
    mockQueryError = pgError("connect ECONNREFUSED", "ECONNREFUSED");
    await initError();

    mockQueryError = null;
    await expect(initDatabase({ config })).resolves.toBeDefined();
    expect(mockPools).toHaveLength(2);
    expect(isDatabaseInitialized()).toBe(true);
  });
});

describe("after initialisation", () => {
  it("logs a lost idle connection safely instead of crashing", async () => {
    const logger = makeLogger();
    await initDatabase({ config, logger });
    const onError = mockPools[0]!.listeners.error;
    expect(onError).toBeDefined();

    expect(() => onError!(pgError(`Connection terminated unexpectedly ${HOST}`, "ECONNRESET"))).not.toThrow();
    expect(logger.error).toHaveBeenCalledTimes(1);
    expectSafe(logger.error.mock.calls[0]![0]);
    expect(isDatabaseInitialized()).toBe(true);
  });

  it("pingDatabase resolves while the database answers", async () => {
    await initDatabase({ config });
    await expect(pingDatabase()).resolves.toBeUndefined();
  });

  it("pingDatabase rejects, never reporting success, once the database stops answering", async () => {
    await initDatabase({ config });
    mockQueryError = pgError("Connection terminated unexpectedly", "ECONNRESET");

    await expect(pingDatabase()).rejects.toMatchObject({ reason: "unreachable" });
  });

  it("pingDatabase and getDatabase reject before initialisation", async () => {
    await expect(pingDatabase()).rejects.toMatchObject({ reason: "not_initialized" });
    expect(() => getDatabase()).toThrow("not initialised");
  });
});

describe("closeDatabase", () => {
  it("ends the pool and forgets it", async () => {
    await initDatabase({ config });
    await closeDatabase();

    expect(mockPools[0]!.end).toHaveBeenCalledTimes(1);
    expect(isDatabaseInitialized()).toBe(false);
    expect(() => getDatabase()).toThrow(DatabaseConnectionError);
  });

  it("is safe to call twice or concurrently", async () => {
    await initDatabase({ config });
    await Promise.all([closeDatabase(), closeDatabase()]);
    await closeDatabase();

    expect(mockPools[0]!.end).toHaveBeenCalledTimes(1);
  });

  it("is a no-op when the database was never initialised", async () => {
    await expect(closeDatabase()).resolves.toBeUndefined();
    expect(mockPools).toHaveLength(0);
  });

  it("does not throw when the pool fails to close, and logs safely", async () => {
    const logger = makeLogger();
    await initDatabase({ config, logger });
    mockPools[0]!.end.mockImplementationOnce(() =>
      Promise.reject(pgError("Called end on pool more than once")),
    );

    await expect(closeDatabase()).resolves.toBeUndefined();
    expect(logger.error).toHaveBeenCalledTimes(1);
    expectSafe(logger.error.mock.calls[0]![0]);
  });

  it("waits for an initialisation in progress, then closes it", async () => {
    const pending = initDatabase({ config });
    const closed = closeDatabase();
    await pending;
    await closed;

    expect(mockPools[0]!.end).toHaveBeenCalledTimes(1);
    expect(isDatabaseInitialized()).toBe(false);
  });
});

describe("formatDatabaseError", () => {
  it("never repeats a raw driver message", () => {
    const message = formatDatabaseError(pgError(`failed for ${USER} at ${HOST} with ${SECRET}`));
    expectSafe(message);
    expect(message).toBe("Could not connect to PostgreSQL");
  });

  it("handles values that are not errors", () => {
    expect(formatDatabaseError("text")).toBe("Could not connect to PostgreSQL");
  });
});
