/**
 * Reads and validates the local migration folder (ST1-003). No database access.
 *
 * Parsing, statement splitting, hashing and timestamps come from Drizzle's own
 * `readMigrationFiles` (drizzle-orm/migrator), so they match exactly what
 * Drizzle itself would apply and record. This module only adds stricter checks
 * on the journal before that: entry numbering, naming and timestamp order.
 */
import fs from "node:fs";
import path from "node:path";
import { readMigrationFiles } from "drizzle-orm/migrator";

/** `YYYYMMDDHHMMSS_snake_case_description`, as drizzle-kit writes with `prefix: "timestamp"`. */
export const MIGRATION_TAG_PATTERN = /^\d{14}_[a-z0-9]+(?:_[a-z0-9]+)*$/;

export interface LocalMigration {
  /** Position in the journal (0-based). */
  index: number;
  /** File name without `.sql`. */
  tag: string;
  /** Journal `when` (ms). Drizzle stores it as `created_at`; it defines the order. */
  when: number;
  /** SHA-256 of the file, exactly as Drizzle computes and stores it. */
  hash: string;
  /** The file split on `--> statement-breakpoint`, exactly as Drizzle splits it. */
  statements: string[];
}

/** Raised when the migration folder is unusable. Messages contain only file names. */
export class MigrationJournalError extends Error {
  constructor(readonly problems: readonly string[]) {
    super(`Invalid migration folder: ${problems.join("; ")}`);
    this.name = "MigrationJournalError";
  }
}

interface JournalEntry {
  idx: unknown;
  when: unknown;
  tag: unknown;
}

const JOURNAL = path.join("meta", "_journal.json");

/**
 * Loads every migration listed in `meta/_journal.json`, in journal order.
 * Throws `MigrationJournalError` listing every problem found.
 */
export function readLocalMigrations(migrationsFolder: string): LocalMigration[] {
  const journalPath = path.join(migrationsFolder, JOURNAL);
  if (!fs.existsSync(journalPath)) {
    throw new MigrationJournalError([`${JOURNAL} not found`]);
  }

  let journal: { dialect?: unknown; entries?: unknown };
  try {
    journal = JSON.parse(fs.readFileSync(journalPath, "utf8")) as typeof journal;
  } catch {
    throw new MigrationJournalError([`${JOURNAL} is not valid JSON`]);
  }
  if (journal.dialect !== "postgresql") {
    throw new MigrationJournalError([`${JOURNAL} must have "dialect": "postgresql"`]);
  }
  if (!Array.isArray(journal.entries)) {
    throw new MigrationJournalError([`${JOURNAL} must have an "entries" array`]);
  }

  const entries = journal.entries as JournalEntry[];
  const problems: string[] = [];
  const tags = new Set<string>();
  let previousWhen = -Infinity;

  entries.forEach((entry, position) => {
    const label = typeof entry.tag === "string" ? entry.tag : `entry ${position}`;
    if (entry.idx !== position) {
      problems.push(`${label}: idx must be ${position}`);
    }
    if (typeof entry.tag !== "string" || !MIGRATION_TAG_PATTERN.test(entry.tag)) {
      problems.push(`${label}: name must look like YYYYMMDDHHMMSS_snake_case_description`);
    } else if (tags.has(entry.tag)) {
      problems.push(`${label}: listed more than once`);
    } else {
      tags.add(entry.tag);
      if (!fs.existsSync(path.join(migrationsFolder, `${entry.tag}.sql`))) {
        problems.push(`${label}: file ${entry.tag}.sql not found`);
      }
    }
    if (typeof entry.when !== "number" || !Number.isSafeInteger(entry.when) || entry.when <= 0) {
      problems.push(`${label}: "when" must be a positive whole number`);
    } else {
      if (entry.when <= previousWhen) {
        problems.push(`${label}: "when" must be later than the previous migration's`);
      }
      previousWhen = entry.when;
    }
  });

  if (problems.length > 0) {
    throw new MigrationJournalError(problems);
  }

  // Drizzle's own reader: same journal order, statement split and hash.
  const metas = readMigrationFiles({ migrationsFolder });
  if (metas.length !== entries.length) {
    throw new MigrationJournalError([
      `Drizzle read ${metas.length} migrations but the journal lists ${entries.length}`,
    ]);
  }

  return metas.map((meta, index) => {
    const entry = entries[index] as JournalEntry;
    if (meta.folderMillis !== entry.when) {
      throw new MigrationJournalError([`${String(entry.tag)}: Drizzle read a different "when"`]);
    }
    return {
      index,
      tag: entry.tag as string,
      when: meta.folderMillis,
      hash: meta.hash,
      statements: meta.sql,
    };
  });
}
