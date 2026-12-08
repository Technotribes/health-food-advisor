import { createServer as createNetServer, type AddressInfo, type Server as NetServer } from "node:net";
import type { Server } from "node:http";
import { startServer } from "../src/bootstrap/server";

const app = () => undefined;

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

/**
 * Test doubles. `exit` records every code and resolves `firstExit`.
 * `closeDatabase` resolves at once unless `holdClose` is set, in which case it
 * stays open until `releaseClose()`; `closeStarted` resolves when it is called.
 */
function setup({ holdClose = false } = {}) {
  const logger = { info: jest.fn(), error: jest.fn() };
  const events: string[] = [];

  const firstExit = deferred<number>();
  const exit = jest.fn((code: number) => {
    events.push(`exit ${code}`);
    firstExit.resolve(code);
  });

  const closeStarted = deferred();
  const closeGate = deferred();
  if (!holdClose) closeGate.resolve();
  const closeDatabase = jest.fn(async () => {
    closeStarted.resolve();
    await closeGate.promise;
    events.push("closed");
  });

  return {
    logger,
    events,
    exit,
    firstExit: firstExit.promise,
    closeDatabase,
    closeStarted: closeStarted.promise,
    releaseClose: closeGate.resolve,
  };
}

/** Occupies a free port so a second listen on it fails with EADDRINUSE. */
async function occupyPort(): Promise<{ blocker: NetServer; port: number }> {
  const blocker = createNetServer();
  await new Promise<void>((resolve) => blocker.listen(0, resolve));
  return { blocker, port: (blocker.address() as AddressInfo).port };
}

/**
 * Waits for the `listening` event, so startServer's own listener (registered
 * first) has already run. Call right after startServer: the event is async.
 */
const listening = (server: Server) => new Promise((resolve) => server.once("listening", resolve));

/** Resolves once `exit` has been called `count` times. */
const exitCalls = (exit: jest.Mock, count: number) =>
  new Promise<void>((resolve) => {
    const check = () => (exit.mock.calls.length >= count ? resolve() : setImmediate(check));
    check();
  });

const closeQuietly = (server: Server | NetServer | undefined) =>
  new Promise<void>((resolve) => (server?.listening ? server.close(() => resolve()) : resolve()));

const failure = (code: string) => Object.assign(new Error(`synthetic ${code}`), { code });

describe("startServer", () => {
  let server: Server | undefined;
  let blocker: NetServer | undefined;

  afterEach(async () => {
    await closeQuietly(server);
    await closeQuietly(blocker);
    server = undefined;
    blocker = undefined;
  });

  it("starts listening and leaves the database open", async () => {
    const { closeDatabase, logger, exit } = setup();

    ({ server } = startServer(app, { port: 0, nodeEnv: "test", closeDatabase, exit, logger }));
    await listening(server);

    const { port } = server.address() as AddressInfo;
    expect(port).toBeGreaterThan(0);
    expect(logger.info).toHaveBeenCalledWith(`Server listening on http://localhost:${port} (test)`);
    expect(logger.error).not.toHaveBeenCalled();
    expect(closeDatabase).not.toHaveBeenCalled();
    expect(exit).not.toHaveBeenCalled();
  });

  it("on EADDRINUSE closes the database once and exits with 1", async () => {
    const { closeDatabase, logger, exit, firstExit } = setup();
    const occupied = await occupyPort();
    blocker = occupied.blocker;

    ({ server } = startServer(app, { port: occupied.port, nodeEnv: "test", closeDatabase, exit, logger }));

    await expect(firstExit).resolves.toBe(1);
    expect(closeDatabase).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith(
      `Server error on port ${occupied.port} (EADDRINUSE); shutting down`,
    );
    expect(logger.info).not.toHaveBeenCalled();
  });

  it("exits only after the database has closed", async () => {
    const { closeDatabase, logger, exit, firstExit, events, closeStarted, releaseClose } = setup({
      holdClose: true,
    });
    const occupied = await occupyPort();
    blocker = occupied.blocker;

    ({ server } = startServer(app, { port: occupied.port, nodeEnv: "test", closeDatabase, exit, logger }));

    // The close has started but is held open: no exit may happen yet.
    await closeStarted;
    expect(exit).not.toHaveBeenCalled();

    releaseClose();
    await expect(firstExit).resolves.toBe(1);
    expect(events).toEqual(["closed", "exit 1"]);
  });

  it("handles repeated errors with one cleanup and one exit", async () => {
    const { closeDatabase, logger, exit, firstExit } = setup();

    ({ server } = startServer(app, { port: 0, nodeEnv: "test", closeDatabase, exit, logger }));
    await listening(server);

    server.emit("error", failure("ECONNRESET"));
    server.emit("error", failure("EPIPE"));
    server.emit("error", failure("EMFILE"));

    await expect(firstExit).resolves.toBe(1);
    expect(closeDatabase).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining("(ECONNRESET)"));
  });

  it("logs only the error code, never the error message", async () => {
    const { closeDatabase, logger, exit, firstExit } = setup();

    ({ server } = startServer(app, { port: 0, nodeEnv: "test", closeDatabase, exit, logger }));
    await listening(server);
    server.emit("error", new Error("postgresql://synthetic_user:synthetic-secret@db.example.test"));

    await expect(firstExit).resolves.toBe(1);
    const message = logger.error.mock.calls[0]?.[0] as string;
    expect(message).toContain("(unknown)");
    expect(message).not.toContain("synthetic-secret");
  });

  describe("shutdown", () => {
    it("closes the server, then the database, then exits with 0", async () => {
      const { closeDatabase, logger, exit, firstExit, events } = setup();
      let shutdown: (signal: NodeJS.Signals) => void;

      ({ server, shutdown } = startServer(app, { port: 0, nodeEnv: "test", closeDatabase, exit, logger }));
      await listening(server);
      shutdown("SIGTERM");

      await expect(firstExit).resolves.toBe(0);
      expect(server.listening).toBe(false);
      expect(events).toEqual(["closed", "exit 0"]);
      expect(logger.info).toHaveBeenCalledWith("SIGTERM received, shutting down");
      expect(logger.error).not.toHaveBeenCalled();
    });

    it("never exits with 0 when a server error occurs during shutdown", async () => {
      const { closeDatabase, logger, exit, events, closeStarted, releaseClose } = setup({
        holdClose: true,
      });
      let shutdown: (signal: NodeJS.Signals) => void;

      ({ server, shutdown } = startServer(app, { port: 0, nodeEnv: "test", closeDatabase, exit, logger }));
      await listening(server);

      shutdown("SIGINT");
      await closeStarted; // graceful shutdown is now closing the pool
      server.emit("error", failure("EMFILE"));

      releaseClose();
      // Both paths finish once the shared close resolves; wait for both exits.
      await exitCalls(exit, 2);

      expect(exit.mock.calls.map(([code]) => code)).toEqual([1, 1]);
      expect(events).not.toContain("exit 0");
      expect(logger.error).toHaveBeenCalledTimes(1);
    });

    it("exits with 1 when shut down after a failed start", async () => {
      const { closeDatabase, logger, exit, closeStarted, releaseClose } = setup({ holdClose: true });
      const occupied = await occupyPort();
      blocker = occupied.blocker;
      let shutdown: (signal: NodeJS.Signals) => void;

      ({ server, shutdown } = startServer(app, {
        port: occupied.port,
        nodeEnv: "test",
        closeDatabase,
        exit,
        logger,
      }));
      await closeStarted; // the startup error is closing the pool
      shutdown("SIGINT");

      releaseClose();
      await exitCalls(exit, 2);

      expect(exit.mock.calls.map(([code]) => code)).toEqual([1, 1]);
    });
  });
});
