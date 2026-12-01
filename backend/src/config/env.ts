const parsePort = (value: string | undefined, fallback: number): number => {
  const port = Number.parseInt(value ?? "", 10);
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : fallback;
};

const nodeEnv = process.env.NODE_ENV ?? "development";

export const env = {
  nodeEnv,
  isProduction: nodeEnv === "production",
  port: parsePort(process.env.PORT, 3000),
  /** Comma-separated list of allowed origins, or "*" for any. */
  corsOrigins: (process.env.CORS_ORIGIN ?? "*")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
  /** Optional: falls back to the project in the credentials / runtime. */
  firebaseProjectId: process.env.FIREBASE_PROJECT_ID,
} as const;
