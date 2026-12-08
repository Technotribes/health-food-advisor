import "./config/firebase";
import { createApp } from "./bootstrap/app";
import { env } from "./config/env";
import { closeDatabase, formatDatabaseError, initDatabase } from "./db";

async function main(): Promise<void> {
  // Refuse to start without a working database: missing or invalid settings,
  // bad credentials and an unreachable server all stop the process here.
  try {
    await initDatabase();
  } catch (error) {
    console.error(`Database startup check failed: ${formatDatabaseError(error)}`);
    process.exit(1);
  }

  const app = createApp();

  const server = app.listen(env.port, (error?: Error) => {
    if (error) {
      console.error("Failed to start server:", error);
      void closeDatabase().finally(() => process.exit(1));
      return;
    }
    console.log(`Server listening on http://localhost:${env.port} (${env.nodeEnv})`);
  });

  const shutdown = (signal: NodeJS.Signals) => {
    console.log(`${signal} received, shutting down`);
    // Stop taking requests first, then release the database connections.
    server.close(() => {
      void closeDatabase().finally(() => process.exit(0));
    });
    // Force exit if open connections keep the server alive.
    setTimeout(() => process.exit(1), 10_000).unref();
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

void main();
