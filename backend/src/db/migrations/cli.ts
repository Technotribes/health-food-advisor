/**
 * Migration command line (ST1-003).
 *
 *   migrate  apply pending migrations          exit 0 done, 1 failed
 *   init     migrate a database with no history exit 0 done, 1 failed or not fresh
 *   status   read-only report                   exit 0 up to date, 2 pending, 1 problem
 *
 * Every command first verifies the migration and application connections'
 * actual PostgreSQL identities; in production a failed check exits 1 before
 * anything is read or changed.
 *
 * Settings come from the environment (MIGRATION_DATABASE_URL is required).
 * Output never contains the connection URL, host, user, password or error details.
 */
import path from "node:path";
import { loadMigrationConfig, MigrationConfigError } from "../../config/migration";
import {
  getMigrationStatus,
  MigrationError,
  runMigrations,
  type MigrationLogger,
  type MigrationOptions,
  type MigrationStatus,
} from "./runner";

/** `backend/drizzle`, from both `src/db/migrations` and `dist/db/migrations`. */
export const MIGRATIONS_FOLDER = path.resolve(__dirname, "../../../drizzle");

export const EXIT = { ok: 0, failed: 1, pending: 2 } as const;

export type MigrationCommand = "migrate" | "init" | "status";

const COMMANDS: readonly MigrationCommand[] = ["migrate", "init", "status"];

export interface CliDependencies {
  env?: Readonly<Record<string, string | undefined>>;
  logger?: MigrationLogger;
  migrationsFolder?: string;
  run?: typeof runMigrations;
  status?: typeof getMigrationStatus;
}

const STATE_LABEL = {
  applied: "applied",
  pending: "pending",
  hash_mismatch: "CHANGED AFTER APPLY",
  out_of_order: "OUT OF ORDER",
} as const;

const TARGET_LABEL = {
  same: "Same logical database/environment verified",
  lineage: "same cluster lineage and database name only (live server not proven)",
  different: "DIFFERENT logical database/environment",
  unknown: "not verified",
} as const;

const ROLE_LABEL = {
  separate: "separate",
  identical: "IDENTICAL (or the application role can switch to the migration role)",
  unverified: "not verified",
  not_compared: "not compared",
} as const;

function report(status: MigrationStatus, logger: MigrationLogger): void {
  const { plan, identity } = status;
  logger.info(`[migrations] database "${status.database}"`);
  logger.info(
    `[migrations] migration role: ${identity.migrationRole === "verified" ? "hfa_migrations verified" : "NOT hfa_migrations"}`,
  );
  logger.info(`[migrations] target: ${TARGET_LABEL[identity.target]}`);
  logger.info(`[migrations] roles: ${ROLE_LABEL[identity.role]}`);
  if (plan.migrations.length === 0 && plan.unknownApplied.length === 0) {
    logger.info("[migrations] no migrations defined");
  }
  for (const { migration, state } of plan.migrations) {
    logger.info(`  ${STATE_LABEL[state].padEnd(19)} ${migration.tag}`);
  }
  for (const row of plan.unknownApplied) {
    logger.info(`  ${"UNKNOWN (no file)".padEnd(19)} recorded with created_at ${row.createdAt}`);
  }
  const applied = plan.migrations.filter((m) => m.state === "applied").length;
  logger.info(`[migrations] ${applied} applied, ${plan.pending.length} pending, ${plan.problems.length} problem(s)`);
  for (const problem of plan.problems) logger.error(`[migrations] ${problem}`);
}

/** Runs one command and returns the process exit code. Never throws. */
export async function runCli(args: readonly string[], deps: CliDependencies = {}): Promise<number> {
  const logger = deps.logger ?? console;
  const command = args[0] as MigrationCommand | undefined;
  if (!command || !COMMANDS.includes(command)) {
    logger.error(`[migrations] usage: cli <${COMMANDS.join(" | ")}>`);
    return EXIT.failed;
  }

  try {
    const options: MigrationOptions = {
      config: loadMigrationConfig(deps.env ?? process.env),
      migrationsFolder: deps.migrationsFolder ?? MIGRATIONS_FOLDER,
      logger,
    };

    if (command === "status") {
      const status = await (deps.status ?? getMigrationStatus)(options);
      report(status, logger);
      if (status.plan.problems.length > 0) return EXIT.failed;
      return status.plan.pending.length > 0 ? EXIT.pending : EXIT.ok;
    }

    const result = await (deps.run ?? runMigrations)({ ...options, mode: command });
    logger.info(
      result.applied.length > 0
        ? `[migrations] done: ${result.applied.length} migration(s) applied`
        : "[migrations] done: nothing to apply",
    );
    return EXIT.ok;
  } catch (error) {
    if (error instanceof MigrationConfigError || error instanceof MigrationError) {
      logger.error(`[migrations] ${command} failed: ${error.message}`);
    } else {
      // Unexpected: report the type only, since the message could contain anything.
      const kind = error instanceof Error ? error.name : typeof error;
      logger.error(`[migrations] ${command} failed with an unexpected ${kind}`);
    }
    return EXIT.failed;
  }
}

if (require.main === module) {
  void runCli(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
