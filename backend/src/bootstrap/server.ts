import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export interface ServerLogger {
  info: (message: string) => void;
  error: (message: string) => void;
}

export interface StartServerOptions {
  port: number;
  nodeEnv: string;
  /** Releases the database pool; must not throw (see closeDatabase). */
  closeDatabase: () => Promise<void>;
  /** Injected for tests; defaults to process.exit. */
  exit?: (code: number) => void;
  logger?: ServerLogger;
}

export interface RunningServer {
  server: Server;
  /** Graceful shutdown for SIGINT / SIGTERM. */
  shutdown: (signal: NodeJS.Signals) => void;
}

/** Force exit if open connections keep the server alive during shutdown. */
const FORCE_EXIT_AFTER_MS = 10_000;

/**
 * Starts the HTTP server and handles its errors through the server's own
 * `error` event: a failure to start (port in use, no permission) or any later
 * server error closes the database pool and exits with code 1. Cleanup and
 * exit run once, however many errors follow.
 *
 * `shutdown` stops taking requests, then closes the pool, then exits with 0,
 * or with 1 if a server error has occurred at any point, including while the
 * shutdown is running.
 */
export function startServer(app: RequestListener, options: StartServerOptions): RunningServer {
  const { port, nodeEnv, closeDatabase } = options;
  const exit = options.exit ?? ((code: number) => process.exit(code));
  const logger = options.logger ?? console;

  const server = createServer(app);
  let failed = false;

  server.on("error", (error: NodeJS.ErrnoException) => {
    if (failed) return;
    failed = true;
    // Only the error code: concise, and never anything from configuration.
    logger.error(`Server error on port ${port} (${error.code ?? "unknown"}); shutting down`);
    void closeDatabase().finally(() => exit(1));
  });

  server.once("listening", () => {
    const { port: actualPort } = server.address() as AddressInfo;
    logger.info(`Server listening on http://localhost:${actualPort} (${nodeEnv})`);
  });

  const shutdown = (signal: NodeJS.Signals) => {
    logger.info(`${signal} received, shutting down`);
    // Stop taking requests first, then release the database connections.
    server.close(() => {
      // Read `failed` only now: an error during shutdown must still exit 1.
      void closeDatabase().finally(() => exit(failed ? 1 : 0));
    });
    setTimeout(() => exit(1), FORCE_EXIT_AFTER_MS).unref();
  };

  server.listen(port);
  return { server, shutdown };
}
