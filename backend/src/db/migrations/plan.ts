/**
 * Compares local migrations with the recorded history (ST1-003). Pure: no I/O.
 *
 * Drizzle records each applied migration as (hash, created_at = journal `when`)
 * and, on its own, treats as pending anything newer than the latest
 * `created_at`, without checking hashes. This plan is stricter: it matches
 * every recorded row to a local file and refuses to proceed on any mismatch.
 */
import type { LocalMigration } from "./journal";

export interface AppliedRow {
  id: number;
  hash: string;
  /** `created_at`: the journal `when` of the migration that was applied. */
  createdAt: number;
}

export type MigrationState = "applied" | "pending" | "hash_mismatch" | "out_of_order";

export interface PlannedMigration {
  migration: LocalMigration;
  state: MigrationState;
}

export interface MigrationPlan {
  /** Every local migration with its state, in journal order. */
  migrations: PlannedMigration[];
  /** Local migrations to apply, in order. Only meaningful when `problems` is empty. */
  pending: LocalMigration[];
  /** Recorded rows with no local migration file (database ahead of the code). */
  unknownApplied: AppliedRow[];
  /** Human-readable problems; non-empty means nothing may be applied. */
  problems: string[];
}

export function planMigrations(local: readonly LocalMigration[], applied: readonly AppliedRow[]): MigrationPlan {
  const problems: string[] = [];

  const rowsByWhen = new Map<number, AppliedRow[]>();
  for (const row of applied) {
    rowsByWhen.set(row.createdAt, [...(rowsByWhen.get(row.createdAt) ?? []), row]);
  }
  const latestApplied = applied.reduce((max, row) => Math.max(max, row.createdAt), -Infinity);

  const migrations: PlannedMigration[] = local.map((migration) => {
    const rows = rowsByWhen.get(migration.when);
    if (!rows) {
      if (migration.when > latestApplied) return { migration, state: "pending" };
      problems.push(
        `${migration.tag} is not applied but is older than the latest applied migration; ` +
          "Drizzle would skip it. Regenerate it so it comes after the applied ones",
      );
      return { migration, state: "out_of_order" };
    }
    if (rows.length > 1) {
      problems.push(`${migration.tag} is recorded ${rows.length} times in the migration history`);
    }
    if (rows.some((row) => row.hash !== migration.hash)) {
      problems.push(
        `${migration.tag} was changed after it was applied (hash mismatch). ` +
          "Restore the applied version and make the change in a new migration",
      );
      return { migration, state: "hash_mismatch" };
    }
    return { migration, state: "applied" };
  });

  const localWhens = new Set(local.map((migration) => migration.when));
  const unknownApplied = applied.filter((row) => !localWhens.has(row.createdAt));
  if (unknownApplied.length > 0) {
    problems.push(
      `${unknownApplied.length} applied migration(s) have no local file ` +
        "(the database is ahead of this code); update the code before migrating",
    );
  }

  return {
    migrations,
    pending: migrations.filter((m) => m.state === "pending").map((m) => m.migration),
    unknownApplied,
    problems,
  };
}
