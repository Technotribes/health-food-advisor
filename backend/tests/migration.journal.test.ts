import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MigrationJournalError, readLocalMigrations } from "../src/db/migrations/journal";

const VALID = path.join(__dirname, "fixtures", "migrations", "valid");
const REAL = path.join(__dirname, "..", "drizzle");

const tempDirs: string[] = [];

/** Builds a throwaway migration folder from a journal and file contents. */
function folder(entries: unknown[], files: Record<string, string> = {}, journalText?: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hfa-journal-"));
  tempDirs.push(dir);
  fs.mkdirSync(path.join(dir, "meta"));
  fs.writeFileSync(
    path.join(dir, "meta", "_journal.json"),
    journalText ?? JSON.stringify({ version: "7", dialect: "postgresql", entries }),
  );
  for (const [name, content] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), content);
  return dir;
}

const entry = (idx: number, when: number, tag: string) => ({ idx, version: "7", when, tag, breakpoints: true });

const problemsOf = (dir: string): string[] => {
  try {
    readLocalMigrations(dir);
  } catch (error) {
    expect(error).toBeInstanceOf(MigrationJournalError);
    return [...(error as MigrationJournalError).problems];
  }
  throw new Error("expected readLocalMigrations to throw");
};

afterAll(() => {
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

describe("readLocalMigrations", () => {
  it("reads the valid fixture in journal order with Drizzle's hashes and statements", () => {
    const migrations = readLocalMigrations(VALID);

    expect(migrations.map((m) => m.tag)).toEqual([
      "20261201000000_create_test_schema",
      "20261201000100_create_widget",
      "20261201000200_add_widget_note",
    ]);
    expect(migrations.map((m) => m.index)).toEqual([0, 1, 2]);
    expect(migrations.map((m) => m.when)).toEqual([1796083200000, 1796083260000, 1796083320000]);

    const widget = migrations[1]!;
    const content = fs.readFileSync(path.join(VALID, `${widget.tag}.sql`)).toString();
    expect(widget.hash).toBe(crypto.createHash("sha256").update(content).digest("hex"));
    expect(widget.statements).toHaveLength(2);
    expect(widget.statements.join("--> statement-breakpoint")).toBe(content);
  });

  it("reads the real, empty migration folder", () => {
    expect(readLocalMigrations(REAL)).toEqual([]);
  });

  it("rejects a missing or malformed journal", () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), "hfa-journal-"));
    tempDirs.push(empty);
    expect(problemsOf(empty)).toEqual([`${path.join("meta", "_journal.json")} not found`]);
    expect(problemsOf(folder([], {}, "{ not json"))).toEqual([`${path.join("meta", "_journal.json")} is not valid JSON`]);
    expect(problemsOf(folder([], {}, JSON.stringify({ dialect: "mysql", entries: [] })))).toHaveLength(1);
    expect(problemsOf(folder([], {}, JSON.stringify({ dialect: "postgresql" })))).toHaveLength(1);
  });

  it("requires timestamps to strictly increase", () => {
    const dir = folder(
      [entry(0, 2000, "20261201000000_first"), entry(1, 2000, "20261201000100_second"), entry(2, 1000, "20261201000200_third")],
      { "20261201000000_first.sql": "select 1;", "20261201000100_second.sql": "select 1;", "20261201000200_third.sql": "select 1;" },
    );
    expect(problemsOf(dir)).toEqual([
      `20261201000100_second: "when" must be later than the previous migration's`,
      `20261201000200_third: "when" must be later than the previous migration's`,
    ]);
  });

  it("requires sequential idx, valid names, existing files and no duplicates", () => {
    const dir = folder(
      [
        entry(0, 1000, "0000_brave_hulk"),
        entry(5, 2000, "20261201000100_ok"),
        entry(2, 3000, "20261201000200_missing_file"),
        entry(3, 4000, "20261201000100_ok"),
        entry(4, 5000, "20261201000400_Bad_Case"),
      ],
      { "0000_brave_hulk.sql": "select 1;", "20261201000100_ok.sql": "select 1;" },
    );
    expect(problemsOf(dir)).toEqual([
      "0000_brave_hulk: name must look like YYYYMMDDHHMMSS_snake_case_description",
      "20261201000100_ok: idx must be 1",
      "20261201000200_missing_file: file 20261201000200_missing_file.sql not found",
      "20261201000100_ok: listed more than once",
      "20261201000400_Bad_Case: name must look like YYYYMMDDHHMMSS_snake_case_description",
    ]);
  });

  it("rejects a non-numeric or non-positive timestamp", () => {
    const dir = folder(
      [entry(0, 0, "20261201000000_zero"), { idx: 1, when: "soon", tag: "20261201000100_text" }],
      { "20261201000000_zero.sql": "select 1;", "20261201000100_text.sql": "select 1;" },
    );
    expect(problemsOf(dir)).toEqual([
      `20261201000000_zero: "when" must be a positive whole number`,
      `20261201000100_text: "when" must be a positive whole number`,
    ]);
  });
});
