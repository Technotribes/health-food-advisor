import "./config/firebase";
import { createApp } from "./bootstrap/app";
import { startServer } from "./bootstrap/server";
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

  // Server errors (including a failed start) close the pool and exit with 1.
  // `shutdown` closes the server, then the pool; it exits with 1 if a server
  // error occurred, otherwise 0.
  const { shutdown } = startServer(createApp(), {
    port: env.port,
    nodeEnv: env.nodeEnv,
    closeDatabase,
  });

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

void main();
