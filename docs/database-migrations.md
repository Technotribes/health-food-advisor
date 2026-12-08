# Database Migrations (ST1-003)

How the HFA backend creates, checks and applies PostgreSQL schema changes.

**Status: implemented, not yet complete or merge-ready.** See [Status and outstanding
items](#status-and-outstanding-items). In short: the unit and Drizzle-compatibility tests pass, but
the 14 tests against a real PostgreSQL database have **not been run**. The branch also needs the
latest `master` brought in, and Mohan's review and approval are still required.

ST1-003 sets up the framework only. There are **no migrations yet**: `backend/drizzle` holds an empty
journal, and the schema entry point is empty. ST1-004 adds the first real tables.

## Contents

- [Status and outstanding items](#status-and-outstanding-items)
- [Approach](#approach)
- [Files](#files)
- [Configuration](#configuration)
- [Commands](#commands)
- [Creating a migration](#creating-a-migration)
- [Applying migrations](#applying-migrations)
- [What the runner checks](#what-the-runner-checks)
- [Failures and recovery](#failures-and-recovery)
- [Working on branches](#working-on-branches)
- [Deployment](#deployment)
- [Compatibility with Drizzle](#compatibility-with-drizzle)
- [Testing](#testing)
- [Limitations and open items](#limitations-and-open-items)

## Status and outstanding items

Verified on **2026-12-08**, offline (no database was contacted):

| Check | Result |
| --- | --- |
| ST1-003 unit tests (config, journal, plan, runner, CLI) | **54 passed** |
| Drizzle-compatibility tests (against the installed drizzle-orm 0.45.4) | **5 passed** |
| Whole backend `pnpm test` | 124 passed, 0 failed, 16 skipped (the 14 below and the 2 opt-in ST1-002 Neon tests) |
| `pnpm typecheck`, `pnpm build`, `pnpm db:check` | Pass |
| **14 tests against a real PostgreSQL database** (`pnpm test:migrations`) | **NOT RUN**: no local database credentials were available. They are reported as skipped, which does not mean passed |

Before ST1-003 can be called complete:

| # | Outstanding | Who |
| --- | --- | --- |
| 1 | Run the 14 real-database tests on a local throwaway database and get `14 passed` (setup in [Tests against a real database](#tests-against-a-real-database)). Until then, locking, rollback, `init` and the hand-off to Drizzle are proven only against an in-memory stand-in | Reviewer or developer with local PostgreSQL |
| 2 | Bring the latest `origin/master` into this branch. It added the ST1-019 mobile app, and `pnpm-lock.yaml` changed on both sides (8 overlapping places). Resolve that file by running `pnpm install` after integrating, **not** by editing it by hand, then rerun `pnpm test`, `pnpm typecheck`, `pnpm build` and `pnpm db:check`. `origin/master` changes nothing under `backend/` | Developer (git) |
| 3 | Observe the `[55P03]` table-lock timeout message in a real run. It is documented as expected but has not been seen | Reviewer |
| 4 | **Mohan's review and approval** | Mohan Kumar |

## Approach

Approved by Mohan Kumar for ST1-003:

| Decision | Choice |
| --- | --- |
| Tooling | **drizzle-kit 0.31.11** writes the SQL; a small **runner of our own** applies it. Drizzle ORM stays the single source of the schema (ADR-003) |
| Direction | **Forward-only.** There are no down migrations. A failed run rolls back in one transaction; a mistake that was already applied is fixed with a new migration |
| Connection | `MIGRATION_DATABASE_URL`, **required** in every environment, never falling back to `DATABASE_URL`. It must be a **direct** endpoint: Neon `-pooler` hosts are rejected |
| Testing | A local throwaway PostgreSQL database. Never the shared Neon database |

**Why our own runner instead of `drizzle-kit migrate` or Drizzle's `migrate()`:** Drizzle's
`migrate()` treats every migration newer than the last recorded one as pending. It does not check the
recorded hashes, so an edited migration goes unnoticed, and a migration that arrives late with an
older timestamp (for example from a merged branch) is silently skipped. It also takes no lock, and
when a migration fails it does not say which one. The runner adds those checks. It keeps Drizzle's
file format, its hashing and its history table, so Drizzle and drizzle-kit see the same history.

## Files

| Path | Purpose |
| --- | --- |
| `backend/drizzle.config.ts` | drizzle-kit settings: PostgreSQL, schema entry point, output folder `./drizzle`, timestamp file names, Drizzle's history table. **No credentials**: generating SQL never needs a database |
| `backend/src/db/schema/index.ts` | Drizzle schema entry point. Empty until ST1-004 |
| `backend/drizzle/` | **The migration folder**: `<name>.sql` files, plus `meta/_journal.json` (the ordered list) and one `meta/<timestamp>_snapshot.json` per migration. Outside `src/`, so it is not compiled |
| `backend/src/config/migration.ts` | `loadMigrationConfig()`: reads and validates the migration settings |
| `backend/src/db/migrations/journal.ts` | Reads and checks the migration folder (no database) |
| `backend/src/db/migrations/plan.ts` | Compares the folder with the recorded history (no database) |
| `backend/src/db/migrations/runner.ts` | Connects, locks, checks, applies, reports status |
| `backend/src/db/migrations/cli.ts` | Command line: `migrate`, `init`, `status` |
| `backend/tests/fixtures/migrations/` | **Test-only** migrations. Never copied into `backend/drizzle` |

## Configuration

Settings come from the environment. Locally, put them in `backend/.env`, which git ignores. Hosted
environments use the platform's secret settings.

| Variable | Required | Default | Rules |
| --- | --- | --- | --- |
| `MIGRATION_DATABASE_URL` | **Yes**, for `db:status`, `db:migrate`, `db:init` and `db:migrate:dist` | none | Same rules as `DATABASE_URL`: `postgres://` or `postgresql://`, with user, host and database name; in production it must request TLS and must not be local. **Must not be a pooled endpoint** (no `-pooler` in the host). `DATABASE_URL` is never used instead |
| `MIGRATION_LOCK_TIMEOUT_MS` | No | `60000` | Whole number, 1000–600000. How long to wait for another migration run to finish |

The `NODE_ENV=production` rules are the same as for `DATABASE_URL` (see
[database-connection.md](database-connection.md#environment-variables)).

**Why a direct endpoint:** the runner holds a session-level lock for the whole run. Neon's pooler
(transaction pooling) can hand each statement to a different server connection, so the lock would not
protect anything. Use the project's direct host, the one without `-pooler`.

**Which role:** until the separate `migrations` role exists (ST1-006 / ST1-007, RLS-04), use the
development credential approved for this purpose. Once it exists, `MIGRATION_DATABASE_URL` must use
the `migrations` role and `DATABASE_URL` the `app` role, which cannot change the schema.

The URL contains the password. It belongs only in `backend/.env` or a secret manager, never in source
control, logs, tickets or command lines.

## Commands

Run from `backend/`:

| Command | What it does | Database |
| --- | --- | --- |
| `pnpm db:generate <name>` | Writes a migration for the changes in the Drizzle schema | None |
| `pnpm db:generate:custom <name>` | Writes an empty migration for hand-written SQL | None |
| `pnpm db:check` | `drizzle-kit check`: checks the migration folder and snapshots for consistency | None |
| `pnpm db:status` | Lists every migration as applied, pending or in conflict | Reads only |
| `pnpm db:migrate` | Applies all pending migrations | Writes |
| `pnpm db:init` | Like `db:migrate`, but refuses unless the database has no migration history | Writes |
| `pnpm db:migrate:dist` | `node dist/db/migrations/cli.js migrate`: the compiled runner, for deployments. Needs `pnpm build` first | Writes |

`db:status`, `db:migrate` and `db:init` load `backend/.env` (like `pnpm dev`). `db:migrate:dist`
does not: it expects the environment to be set by the platform.

**Exit codes**

| Command | 0 | 1 | 2 |
| --- | --- | --- | --- |
| `db:status` | Up to date | Any problem: settings, folder, connection, or a history conflict | Migrations are pending |
| `db:migrate`, `db:init`, `db:migrate:dist` | Done (including "nothing to apply") | Failed; see the message | — |

**Never use `drizzle-kit push`** (or `drizzle-kit migrate`) on a shared database. `push` changes the
schema without a migration file or a history record. There is no script for either.

## Creating a migration

1. Change the Drizzle schema under `backend/src/db/schema/` (from ST1-004 on).
2. Generate the SQL, giving a short snake_case description:
   ```
   pnpm db:generate add_meal_logs
   ```
   A name is required: without one, drizzle-kit stops with an error and writes nothing.
3. Read the generated SQL. Change it only before it has been applied anywhere shared.
4. Commit **all three** together: the `.sql` file, the updated `meta/_journal.json` and the new
   `meta/<timestamp>_snapshot.json`. drizzle-kit needs the snapshots to work out the next migration.

For a change Drizzle cannot express (data backfill, a function, a custom index), create an empty
migration and write the SQL by hand:

```
pnpm db:generate:custom backfill_meal_totals
```

Separate statements with a line containing `--> statement-breakpoint`, as generated files do.

### Naming and order

- Files are named `YYYYMMDDHHMMSS_<description>.sql`, with the time in UTC, for example
  `20261209103000_add_meal_logs.sql`. drizzle-kit writes this (`migrations.prefix: "timestamp"`).
- The runner rejects any name that does not match `YYYYMMDDHHMMSS_snake_case`, such as drizzle-kit's
  index style (`0000_brave_hulk`) or upper-case letters.
- The **description must say what the migration does**. The runner can check only the format, so
  this is checked in code review. Always pass a name: drizzle-kit's made-up names (for example
  `clear_wrecker`) pass the format check.
- **Order comes from the journal's `when` timestamps**, never from sorting file names. Each must be
  later than the one before; the runner refuses the folder otherwise.

### Rules

- **Never edit, rename or delete a migration that has been applied** to any shared database. The
  runner detects the edit (hash mismatch) and refuses to run. Fix it with a new migration.
- A migration that has never been applied anywhere shared may be edited or regenerated.
- Keep migrations free of real user data. Test-only migrations live in
  `backend/tests/fixtures/migrations/` and never go into `backend/drizzle/`.

## Applying migrations

### A fresh database

1. Create the empty database (for development: the approved development database; never production
   without approval).
2. Set `MIGRATION_DATABASE_URL` to its **direct** endpoint.
3. Run `pnpm db:status`. A fresh database shows every migration as pending (exit code 2).
4. Run `pnpm db:init`. It refuses if any migration is already recorded, so it cannot be run against an
   existing database by mistake.
5. Run `pnpm db:status` again. It should end with `0 pending, 0 problem(s)` and exit with 0.

No manual database changes are needed: the runner creates its history table itself.

### An existing database

Run `pnpm db:status` to see what will happen, then `pnpm db:migrate`. Running `db:migrate` again
does nothing and prints `nothing to apply`.

### Status output

```
[migrations] database "hfa_dev"
  applied             20261209103000_add_meal_logs
  pending             20261210090000_add_meal_totals
[migrations] 1 applied, 1 pending, 0 problem(s)
```

Other states are `CHANGED AFTER APPLY`, `OUT OF ORDER` and `UNKNOWN (no file)`. Each problem is also
printed as an error line. The database name is the only connection detail shown.

## What the runner checks

`migrate` and `init` go through these steps in order. Anything that fails stops the run before
step 6 changes the database.

1. **Read the folder** (no database): `meta/_journal.json` must exist and be valid, `idx` must count
   0, 1, 2…, names must match the format, each `.sql` file must exist, no name may appear twice, and
   `when` must strictly increase. Files are then read, split on `--> statement-breakpoint` and hashed
   (SHA-256) by **Drizzle's own reader**, so the result is exactly what Drizzle itself would apply.
2. **Connect** with one dedicated connection (not the app's pool), reported to PostgreSQL as
   `application_name=hfa-migrations`.
3. **Take the lock**: `pg_try_advisory_lock` on a fixed key, retried every second. If another run
   holds it for longer than `MIGRATION_LOCK_TIMEOUT_MS`, the run stops and changes nothing.
4. **Read the history** from `drizzle.__drizzle_migrations`, if that table exists.
5. **Compare** each recorded row with the local files, matched by `created_at` (the journal `when`):

   | State | Meaning | Result |
   | --- | --- | --- |
   | applied | Recorded, and the file's hash matches | OK |
   | pending | Not recorded, newer than every recorded migration | Will be applied |
   | changed after apply | Recorded with a different hash: the file was edited | **Refused** |
   | out of order | Not recorded, but older than a recorded migration | **Refused** (Drizzle would skip it) |
   | unknown | Recorded, but no local file: the database is ahead of the code | **Refused** |
   | recorded twice | Two history rows for one migration | **Refused** |

   All problems are listed together. `init` also refuses here if any migration is recorded.
6. **Apply** all pending migrations in **one transaction**:
   `BEGIN`, a 10-second limit on waiting for table locks (`SET LOCAL lock_timeout = '10s'`, so a
   migration cannot hold up live queries for long), create the history schema and table if missing,
   then for each migration run its statements in order and record `(hash, created_at)`, then `COMMIT`.
7. **Verify**: read the history again and confirm it matches the files.
8. **Release** the lock and close the connection, also after a failure. If the process dies, PostgreSQL
   releases the lock when the connection ends.

`status` runs steps 1, 2, 4 and 5 only. It takes no lock and creates nothing, not even the history
table, so it is safe on any database.

## Failures and recovery

**A failed run changes nothing.** All pending migrations share one transaction, so if any statement
fails, every migration in that run is rolled back, including the ones before it, and nothing is
recorded. Fix the cause and run `pnpm db:migrate` again. There is nothing to clean up by hand.

Never repair a failure by dropping tables, deleting data, or editing `drizzle.__drizzle_migrations`.
If the history itself looks wrong, stop and ask the reviewer.

| Message (after `[migrations] migrate failed:`) | Cause | What to do |
| --- | --- | --- |
| `Invalid migration configuration: MIGRATION_DATABASE_URL is required` (and other settings problems) | Settings | Set the variable; see [Configuration](#configuration). `DATABASE_URL` is never used instead |
| `… must use a direct (non-pooled) endpoint …` | `-pooler` host | Use the direct host |
| `Invalid migration folder: …` | Journal or files (name, order, missing file) | Fix the folder; never edit applied migrations |
| `PostgreSQL rejected the credentials …`, `Could not reach the PostgreSQL server …`, `Timed out connecting …` and so on | Connection | Same causes as in [database-connection.md](database-connection.md#errors-and-troubleshooting); the messages name `MIGRATION_DATABASE_URL` |
| `Another migration run held the lock for over N ms; nothing was changed` | Another run (deploy, colleague, CI) is migrating | Wait and run again. To see who holds it, look for `application_name = 'hfa-migrations'` in `pg_stat_activity`. Ending another session needs the reviewer's approval |
| `Migration history does not match the migration files; nothing was changed: …` | One of the refused states above | See the next table |
| `Database is not fresh: N migration(s) already recorded. Use db:migrate instead` | `db:init` on an existing database | Use `pnpm db:migrate` |
| `Migration <name> failed at statement X of Y: [code] message. The transaction was rolled back; no migrations were applied` | That SQL statement failed | Fix the migration (allowed, since it was never applied here; but if it was already applied elsewhere, add a new migration instead) and run again |
| `… [55P03] … lock …` in the message above | A table was locked by live traffic for more than 10 seconds (expected; not yet observed in a real run) | Run again at a quieter time |
| `… [22xxx] data exception (message withheld: it can contain row values) …` | A value in existing data could not be converted or stored (class 22, for example `22P02` or `22003`) | Find the offending rows with a query you run yourself, fix the data or the migration, and run again |
| `Could not record migration <name>: …` | Writing the history row failed | Rolled back; check the role's permissions on schema `drizzle` |
| `Migrations were committed but the history does not match the files afterwards; run db:status` | Something changed the history during the run | Run `pnpm db:status` and report it; do not re-run blindly |

**History conflicts**

| Problem | How to recover |
| --- | --- |
| `<name> was changed after it was applied (hash mismatch)` | Restore the applied version of the file from git (`git log -- backend/drizzle/<name>.sql`) and put the change in a new migration |
| `<name> is not applied but is older than the latest applied migration` | This migration was generated before one that is already applied (usually a branch merge). If it has not been applied to any shared database, remove its `.sql` file, its snapshot and its journal entry, then generate it again so it gets a newer timestamp. Then run `pnpm db:check` |
| `N applied migration(s) have no local file (the database is ahead of this code)` | The database was migrated from newer code. Update your branch; do not run older code's migrations against it |
| `<name> is recorded N times in the migration history` | Not expected with this runner, which locks. Report it to the reviewer; do not delete rows yourself |

**Statements that cannot run in a transaction**, such as `CREATE INDEX CONCURRENTLY`, fail with this
runner. Use a normal `CREATE INDEX` while tables are small. For a large table, agree a separate,
reviewed procedure first.

### What error messages never contain

- The connection URL, host, user name or password.
- PostgreSQL's `detail`, `hint` or `where` fields, or any SQL parameter values. From ST1-004 on,
  `detail` can contain row values, including health data. Only the error code and its main message
  are shown.
- The main message of a **class 22 (data exception)** error. Those messages quote the offending value
  (for example `invalid input syntax for type integer: "…"`), which can be row data. Only the code is
  shown.
- The name `DATABASE_URL`: connection errors, including a connection lost part-way through a run,
  name `MIGRATION_DATABASE_URL`, the variable migrations actually use.
- The message of an unexpected (non-database) error: only its type is printed, for example
  `migrate failed with an unexpected TypeError`.

## Working on branches

Two branches that both add migrations conflict in `meta/_journal.json`, which is intended. To
resolve it, keep the other branch's migrations as they are, remove your own **unapplied** migration
(its `.sql` file, snapshot and journal entry), merge, then run `pnpm db:generate <name>` again so your
migration comes last. `pnpm db:check` confirms the folder is consistent. If a late migration slips
through, the runner refuses it as **out of order** rather than skipping it.

## Deployment

- Run migrations **before** starting the new version of the app, as a separate step:
  `pnpm build`, then `pnpm db:migrate:dist` with `MIGRATION_DATABASE_URL` set by the platform. It
  exits 0 on success and 1 on failure, so the deploy can stop on failure. Then start the app.
- The deployed bundle must include the **`backend/drizzle/`** folder next to `dist/`: the runner reads
  it from `dist/db/migrations/../../../drizzle`, which is `backend/drizzle`.
- Several instances or deploys starting at once are safe: the lock lets one run apply and the others
  wait, then find nothing to do.
- Production needs a direct endpoint with TLS (`sslmode=verify-full`) and, once it exists, the
  `migrations` role. Deployment and CI wiring belong to later tasks.

## Compatibility with Drizzle

The runner relies on Drizzle for the parts that must match exactly. It uses Drizzle's own reader
(`readMigrationFiles` from `drizzle-orm/migrator`) for parsing, splitting, hashing and timestamps, and
Drizzle's history table, `drizzle.__drizzle_migrations` (`id`, `hash`, `created_at`).

`backend/tests/migration.drizzle-compat.test.ts` checks this against the installed drizzle-orm. It runs
Drizzle's own migration logic against a recording stand-in (nothing executes) and checks:

- the installed version is drizzle-orm 0.45.4;
- the runner creates the same history schema and table;
- for a fresh database, the runner sends the same statements and records the same `(hash, created_at)`
  values in the same order;
- with a consistent history, the runner picks the same pending migrations Drizzle would.

When upgrading `drizzle-orm` or `drizzle-kit`, the version test fails on purpose. Re-check the
runner against the new version, then update the expected version. Do not adopt drizzle-kit 1.0 (beta at
the time of writing), which changes the migration folder layout, without a review.

## Testing

**Unit and compatibility tests** (part of `pnpm test`, no database). All **passed** on 2026-12-08:

| File | Tests | Covers |
| --- | --- | --- |
| `backend/tests/migration.config.test.ts` | 8 | Required variable with no fallback, pooled endpoints rejected, URL and production rules, lock timeout range, no secrets in messages |
| `backend/tests/migration.journal.test.ts` | 6 | Folder checks: journal, order, numbering, names, duplicates, missing files; Drizzle's hashes |
| `backend/tests/migration.plan.test.ts` | 9 | Every state in [What the runner checks](#what-the-runner-checks) |
| `backend/tests/migration.runner.test.ts` | 20 | One transaction under the lock, rollback and error naming, no `detail`, class 22 message or secret in messages, `init`, lock wait and timeout, connection errors (including part-way), read-only status. Uses an in-memory stand-in for PostgreSQL |
| `backend/tests/migration.cli.test.ts` | 11 | Exit codes and output |
| `backend/tests/migration.drizzle-compat.test.ts` | 5 | See [Compatibility with Drizzle](#compatibility-with-drizzle) |

### Tests against a real database

`backend/tests/migrations.integration.test.ts` runs the framework against a **local throwaway
PostgreSQL database only, never Neon**. **Status: not run yet**, because no local database
credentials were available when it was written. Until someone runs it as below, real-database
behaviour is covered only by the unit and compatibility tests.

| Test | Checks |
| --- | --- |
| initialises a fresh database and records history in journal order | `status` is read-only and shows all pending; `init` applies all; history rows equal the files' hashes and timestamps in order; the synthetic table has every column |
| is safe to run again | A second run applies nothing; history unchanged |
| applies only new migrations to a partly migrated database | Only the missing migration is applied |
| rolls back the whole run when a statement fails, then recovers once fixed | `[42P01]` error naming the migration and statement 2 of 2; no history table and no schema left behind; fixed file then applies |
| refuses to run when an applied migration was edited | `CHANGED AFTER APPLY`; history unchanged |
| refuses a migration that arrives out of order | Refused, not skipped |
| refuses to run when the database is ahead of the code | Refused |
| init refuses a database that already has history | `not_fresh` |
| lets only one of two concurrent runs apply the migrations | One run applies 3, the other 0; no duplicate rows |
| gives up cleanly while another session holds the lock | `lock_timeout`, nothing created; works once the lock is released |
| applies a custom migration that contains only drizzle-kit's comment | The empty `db:generate:custom` template applies and is recorded |
| shares its history with Drizzle's own migrate(), in both directions | Drizzle applies nothing after our runner; our runner sees everything applied after Drizzle |
| CLI: status exit codes, migrate, and no secrets in output | Exit 2, then 0, then 0; no URL or password printed |
| reports a wrong password safely | Names `MIGRATION_DATABASE_URL`, no password |

How the suite protects shared databases:

- It is **skipped** unless `MIGRATION_TEST_DATABASE_URL` is set. Plain `pnpm test` does not load
  `.env`, so there it is always skipped.
- If the URL's host is not `localhost`, `127.0.0.1` or `::1`, it **fails without connecting**.
- Each test creates its own empty database, `hfa_migtest_` followed by 12 random hex characters.
  One helper creates every test database and one helper drops them. It drops a database
  (`DROP DATABASE … WITH (FORCE)`) **only if this test run created it** and its name matches
  `hfa_migtest_` + 12 hex characters exactly; otherwise it refuses. The database named in the URL is
  used only to create and drop those, and is never changed.
- Migrations come from `backend/tests/fixtures/migrations/`, copied to a temporary folder first.
  The real `backend/drizzle` folder is never used.

**Setup**, done once by a developer. The test user needs `CREATEDB`:

1. As the local `postgres` superuser, in `psql`:
   ```sql
   CREATE ROLE hfa_migration_test LOGIN CREATEDB;
   \password hfa_migration_test
   CREATE DATABASE hfa_migration_test OWNER hfa_migration_test;
   ```
   `\password` asks for the password, so it is not saved in shell history.
2. Add to `backend/.env` (no `sslmode`: a local server usually has no TLS):
   ```
   MIGRATION_TEST_DATABASE_URL=postgresql://hfa_migration_test:<password>@localhost:5432/hfa_migration_test
   ```
3. Never point `MIGRATION_TEST_DATABASE_URL` at Neon or any shared database. The tests will refuse
   any host other than `localhost`, `127.0.0.1` or `::1`.

**Run**, from `backend/`:

```
pnpm test:migrations
```

The summary must read `Tests: 14 passed, 14 total`. **If it says `14 skipped`, the tests did not run**:
`MIGRATION_TEST_DATABASE_URL` is missing from `backend/.env`. A failure in every test with
`password authentication failed` means the URL's user or password is wrong.

If you don't know the local `postgres` password, the safest ways to recover it are, in order: check
whether pgAdmin has it saved and create the role there (no configuration change); otherwise, with
administrator rights, add a temporary `host all postgres 127.0.0.1/32 trust` line at the top of
`pg_hba.conf`, reload, set a password with `\password`, then restore the file and reload again.

## Limitations and open items

| Item | Status |
| --- | --- |
| Rollback | **Not supported** (forward-only, approved). Failed runs roll back automatically; applied changes are corrected by new migrations |
| Real-database tests | Written (`pnpm test:migrations`, 14 tests) but **NOT RUN**: no local database credentials were available. Run them before relying on the runner against a real database |
| `[55P03]` table-lock timeout message | Expected from PostgreSQL's `lock_timeout`; not yet observed in a real run |
| Branch behind `origin/master` | `pnpm-lock.yaml` conflicts; integrate, then regenerate with `pnpm install` (see [Status and outstanding items](#status-and-outstanding-items)) |
| Review | Mohan's review and approval required |
| First real migration and first run against the shared Neon database | ST1-004, with approval. ST1-003 has not run any migration against Neon |
| `migrations` and `app` roles | ST1-006 / ST1-007 (RLS-04) |
| Statements that cannot run in a transaction (`CREATE INDEX CONCURRENTLY`) | Not supported; see [Failures and recovery](#failures-and-recovery) |
| Descriptive migration names | Format checked by the runner; meaning checked in code review |
| Pooled vs direct endpoint for the app | Still `[Verify]`, spike 3 ([database-connection.md](database-connection.md#limitations-and-open-items)). Migrations always use a direct endpoint |
| Running migrations in CI and deployment | Later tasks |
