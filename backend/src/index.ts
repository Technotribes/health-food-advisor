import "./config/firebase";
import { createApp } from "./bootstrap/app";
import { env } from "./config/env";

const app = createApp();

const server = app.listen(env.port, (error?: Error) => {
  if (error) {
    console.error("Failed to start server:", error);
    process.exit(1);
  }
  console.log(`Server listening on http://localhost:${env.port} (${env.nodeEnv})`);
});

const shutdown = (signal: NodeJS.Signals) => {
  console.log(`${signal} received, shutting down`);
  server.close(() => process.exit(0));
  // Force exit if open connections keep the server alive.
  setTimeout(() => process.exit(1), 10_000).unref();
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
