import { defineConfig } from "drizzle-kit";

/**
 * drizzle-kit settings (ST1-003). Used only to generate and check migration
 * SQL, which never needs a database, so there are deliberately no credentials
 * here. Migrations are applied by our own runner (src/db/migrations), not by
 * `drizzle-kit migrate` or `drizzle-kit push`. See docs/database-migrations.md.
 */
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema/index.ts",
  out: "./drizzle",
  migrations: {
    // YYYYMMDDHHMMSS_<name>.sql; the runner checks the format.
    prefix: "timestamp",
    // Drizzle's defaults, written out: the runner uses the same table.
    schema: "drizzle",
    table: "__drizzle_migrations",
  },
});
