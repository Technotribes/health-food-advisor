# Database Migrations (ST1-003)

How the HFA backend creates, checks and applies PostgreSQL schema changes, and how migration
credentials are kept separate from the application's.

**Status: ready for Mohan's review, not approved.** See [Status and outstanding
items](#status-and-outstanding-items). ST1-003 sets up the framework only: there are **no
migrations yet** (`backend/drizzle` holds an empty journal and the schema entry point is empty).
ST1-004 adds the first real tables.

## Contents

- [Status and outstanding items](#status-and-outstanding-items)
- [Approach](#approach)
- [Files](#files)
- [Configuration](#configuration)
- [Database roles and credentials](#database-roles-and-credentials)
- [Identity verification](#identity-verification)
- [Commands](#commands)
- [Creating a migration](#creating-a-migration)
- [Applying migrations](#applying-migrations)
- [What the runner checks](#what-the-runner-checks)
- [Failures and recovery](#failures-and-recovery)
- [Working on branches](#working-on-branches)
- [Deployment](#deployment)
- [Compatibility with Drizzle](#compatibility-with-drizzle)
- [Testing](#testing)
- [Neon: verified and unverified behaviour](#neon-verified-and-unverified-behaviour)
- [Limitations and open items](#limitations-and-open-items)

## Status and outstanding items

Verified on **2026-12-09**. No Neon or shared database was contacted.

| Check | Result |
| --- | --- |
| Whole backend `pnpm test` (no database) | **233 passed, 0 failed, 24 skipped**. The skipped tests are the 22 real-database tests below (they need the disposable cluster) and the 2 opt-in ST1-002 Neon tests |
| `pnpm test:migrations` against a **disposable local PostgreSQL 18.4 cluster** | **22 passed, 0 failed, 0 skipped** |
| `pnpm typecheck`, `pnpm build`, `pnpm db:check` | Pass |

Outstanding before ST1-003 can be approved:

| # | Item | Who |
| --- | --- | --- |
| 1 | **Mohan's review and approval** of the ST1-003 corrections | Mohan Kumar |
| 2 | Mohan's decision on the **database marker** (`hfa.database_id` / `EXPECTED_DATABASE_ID`). It is implemented and enforced in production as instructed, but the marker itself must be provisioned by ST1-003A, which is not yet approved. **Until a marker is provisioned, production migrations refuse** with `identity_unverified` | Mohan Kumar |
| 3 | The `[Verify]` items in [Neon: verified and unverified behaviour](#neon-verified-and-unverified-behaviour) need a separately authorised, read-only check | Mohan Kumar to authorise |
| 4 | ST1-003A (role provisioning) specification approval, then provisioning, before ST1-004 | Mohan Kumar, then Esha |

## Approach

Approved by Mohan Kumar for ST1-003:

| Decision | Choice |
| --- | --- |
| Tooling | **drizzle-kit 0.31.11** writes the SQL; a small **runner of our own** applies it. Drizzle ORM stays the single source of the schema (ADR-003) |
| Direction | **Forward-only.** No down migrations. A failed run rolls back in one transaction; a mistake already applied is fixed with a new migration |
| Connection | `MIGRATION_DATABASE_URL`, **required** in every environment, never falling back to `DATABASE_URL`. A **direct** endpoint: Neon `-pooler` hosts are rejected |
| Role separation | Verified from the **actual PostgreSQL identities** of the connections, never from URL strings. **Production rejects** identical migration and application roles; **development allows** them with a clear warning |
| Application isolation | The production application **refuses to start** if `MIGRATION_DATABASE_URL` is in its environment |
| Testing | A disposable local PostgreSQL cluster. Never the shared Neon database |

**Why our own runner instead of `drizzle-kit migrate` or Drizzle's `migrate()`:** Drizzle's
`migrate()` treats every migration newer than the last recorded one as pending. It does not check the
recorded hashes, so an edited migration goes unnoticed, and a migration that arrives late with an
older timestamp is silently skipped. It takes no lock, and does not say which migration failed. The
runner adds those checks and the identity verification, while keeping Drizzle's file format, hashing
and history table, so Drizzle and drizzle-kit see the same history.

## Files

| Path | Purpose |
| --- | --- |
| `backend/drizzle.config.ts` | drizzle-kit settings. **No credentials**: generating SQL never needs a database |
| `backend/src/db/schema/index.ts` | Drizzle schema entry point. Empty until ST1-004 |
| `backend/drizzle/` | **The migration folder**: `<name>.sql` files, `meta/_journal.json` and one `meta/<timestamp>_snapshot.json` per migration. Outside `src/`, so not compiled |
| `backend/src/config/migration.ts` | `loadMigrationConfig()`: migration settings (migration-only) |
| `backend/src/db/migrations/connection.ts` | Shared connection helpers, safe error messages, timeouts and cleanup (migration-only) |
| `backend/src/db/migrations/identity.ts` | Role and target identity verification (migration-only) |
| `backend/src/db/migrations/journal.ts` | Reads and checks the migration folder (no database) |
| `backend/src/db/migrations/plan.ts` | Compares the folder with the recorded history (no database) |
| `backend/src/db/migrations/runner.ts` | Connects, verifies identity, locks, checks, applies, reports status |
| `backend/src/db/migrations/cli.ts` | Command line: `migrate`, `init`, `status` |
| `backend/tests/fixtures/migrations/` | **Test-only** migrations. Never copied into `backend/drizzle` |

## Configuration

**The API and the migration process are configured separately, in every environment, including
development.**

| Process | Local settings file (git-ignored) | Loaded by | Template |
| --- | --- | --- | --- |
| API server | `backend/.env` | `pnpm dev`, `pnpm start`, `pnpm test:integration` | `backend/.env.example` |
| Migration process | `backend/.env.migrations` | `pnpm db:status`, `pnpm db:migrate`, `pnpm db:init`, `pnpm test:migrations` | `backend/.env.migrations.example` |

No script loads both files (enforced by `tests/architecture.boundary.test.ts`). The compiled
`pnpm db:migrate:dist` loads no file: in hosted environments the platform gives the release step and
the API **separate** secret sets.

**Migration process** (`backend/.env.migrations` locally):

| Variable | Development | Production | Purpose and rules |
| --- | --- | --- | --- |
| `MIGRATION_DATABASE_URL` | **Required** | **Required** | The migration connection (migrations role). Same URL rules as `DATABASE_URL`; production needs TLS and a non-local host. **Direct endpoint only** (no `-pooler`). Never replaced by `DATABASE_URL` |
| `DATABASE_URL` | Optional | **Required** | Used by the migration step **only** for a short-lived, read-only probe that reads the application connection's identity. Never used to run migrations |
| `EXPECTED_DATABASE_ID` | Optional | **Required** | The database marker every connection must report (see [Identity verification](#identity-verification)). 8-128 characters of letters, digits, `.`, `_`, `:` or `-`; a UUID is recommended. Not secret |
| `MIGRATION_LOCK_TIMEOUT_MS` | Optional | Optional | Default `60000`, range 1000-600000. How long to wait for another migration run |

**API server** (`backend/.env` locally): uses **only** `DATABASE_URL`. In **every environment**,
including development, it **refuses to start** if `MIGRATION_DATABASE_URL` is present in its
environment. Only the variable's presence is checked: the API never reads, parses, validates or logs
its value, and API code never imports the migration configuration (enforced by the boundary tests).

**Why a direct endpoint:** the runner holds a session-level advisory lock for the whole run. A
transaction-mode pooler can hand each statement to a different server connection, so the lock would
not protect anything.

Connection strings contain passwords. They belong only in the git-ignored settings files above or a
secret manager, never in source control, logs, tickets or command lines.

## Database roles and credentials

The architecture requires separate database roles (Spec v1.2: "app (no DDL), worker, migrations").
ST1-003 **enforces the boundary in configuration, code and the migration step**; the roles themselves
and their database privileges are created by **ST1-003A**, which is not yet approved.

| Role (proposed name, ST1-003A) | Used by | Connection | Responsibilities | Must never |
| --- | --- | --- | --- | --- |
| migrations (`hfa_migrations`, approved name) | The migration step only | `MIGRATION_DATABASE_URL`, direct | Owns the schema objects and the migration history; runs schema changes (DDL) | Be used by the API or worker; be a superuser |
| app (`hfa_app`) | The API server | `DATABASE_URL`, pooled | Reads and writes application data | Hold **any schema-changing privilege** (CREATE, ALTER, DROP, TRUNCATE, REFERENCES, TRIGGER), own objects, access the migration history, or be able to switch to the migrations role |
| worker (`hfa_worker`) | Background jobs (ST1-017) | its own URL (proposed `WORKER_DATABASE_URL`), direct | Only the data its approved jobs need | Hold schema-changing privileges or broad application-wide access |

**Credentials that must never reach the application or worker processes:**
`MIGRATION_DATABASE_URL`, any administrator or owner credential, and (from ST1-003A) the password
of the migrations role. The API enforces the first by refusing to start in every environment.

**What ST1-003 enforces today:**

| Boundary | Enforced by |
| --- | --- |
| `MIGRATION_DATABASE_URL` mandatory, no fallback | `loadMigrationConfig`; tests in `migration.config.test.ts`, `migration.cli.test.ts` |
| The application never uses migration credentials | `loadDatabaseConfig` uses only `DATABASE_URL` and refuses, in every environment, if `MIGRATION_DATABASE_URL` is present; tests in `database.config.test.ts` |
| Separate settings files and scripts for the API and the migration process | `tests/architecture.boundary.test.ts` ("process configuration separation") |
| The migration login is exactly `hfa_migrations` (production) | [Identity verification](#identity-verification) |
| Application code never imports migration code, and migration code never uses the application's loaders or pool | `tests/architecture.boundary.test.ts` |
| The migration and application roles really differ (production) | [Identity verification](#identity-verification) |

## Identity verification

Before taking the lock, reading the history or starting a transaction, every migration command
(`migrate`, `init`, `status`) verifies the **actual PostgreSQL identities** of two connections: its
own migration connection, and a short-lived, read-only probe opened with `DATABASE_URL`. The probe
runs **only in the migration process**; the application never runs it and never receives migration
credentials. URL strings are never compared.

**0. Migration login role.** The migration connection's `session_user` **and** `current_user` must
both be exactly `hfa_migrations`. Any other login is refused in production, including unrelated
privileged roles (for example a superuser or the provider's owner role) and a role that merely
differs from `hfa_app`. Requiring `current_user` as well means a `SET ROLE` on the migration
connection, in either direction, is also refused. This check runs before the application probe is
opened. Development continues with a warning.

Then two **independent** checks are made.

**1. Target identity: do both connections reach the same logical database/environment?**

| Evidence | Query | What it can prove |
| --- | --- | --- |
| Cluster lineage | `select system_identifier::text from pg_control_system()` | **Different values prove different clusters.** Equal values do **not** prove the same live server: replicas, backups, restores and copies share it |
| Database name | `select current_database()` | Different names prove different databases. Equal names prove nothing on their own |
| Database marker | `select current_setting('hfa.database_id', true)` | Each connection must report exactly `EXPECTED_DATABASE_ID`. This is the only evidence for **"Same logical database/environment verified"**, and only while marker uniqueness is maintained (below) |

**2. Role separation**, compared only when the target check allows it: `session_user` (the
authenticated login role) and `current_user` (the effective role, which differs after `SET ROLE`) on
both connections. The roles conflict if any login or effective role is shared between the two sides,
**or** if the application's roles are members of the migration roles
(`pg_has_role(..., 'MEMBER')`), because the application could then `SET ROLE` into them.

**Decisions** (exit code 1 for every production refusal; the message ends "Nothing was changed"):

| Situation | Production | Development |
| --- | --- | --- |
| Configuration: `MIGRATION_DATABASE_URL`, `DATABASE_URL` or `EXPECTED_DATABASE_ID` missing or invalid | Configuration error, before connecting | Only `MIGRATION_DATABASE_URL` is required; the rest produce warnings |
| Migration connection fails, or its identity query fails or times out | `connection` (fatal) | `connection` (fatal) |
| Migration connection's `session_user` or `current_user` is not exactly `hfa_migrations` | **`migration_role_invalid`**, before the probe opens | Warning, continue |
| Application probe fails (cannot connect, query fails or times out) or `DATABASE_URL` absent | **`role_unverified`** | Warning, continue |
| Different cluster identity, different database name, or a marker that does not equal `EXPECTED_DATABASE_ID` | **`target_mismatch`** | Warning, continue |
| Marker missing or unreadable on either connection, or cluster identity unreadable | **`identity_unverified`** | Warning, continue |
| Target verified, roles identical (or the application can switch to the migration role) | **`role_conflict`** | Warning, continue |
| Target verified, role membership could not be checked | **`role_unverified`** | Warning, continue |
| Target verified (markers equal `EXPECTED_DATABASE_ID`), roles separate | **Continue** (the only passing case) | Continue |
| Development only: same cluster lineage and database name, no matching marker | — | Warning ("live server not proven"), continue |

Development continues after a warning, but **production is never weakened by it**. Warnings and
refusals never contain role names, URLs, cluster identifiers or marker values.

**The database marker** (proposal pending Mohan's decision; provisioning belongs to ST1-003A):

- An administrator sets it per environment: `ALTER DATABASE <db> SET hfa.database_id = '<uuid>'`.
  On PostgreSQL 15+ this needs a superuser or a role granted
  `GRANT SET ON PARAMETER hfa.database_id` (verified on the disposable cluster). Every role can read it.
- Each environment's release step is configured with that value as `EXPECTED_DATABASE_ID`.
- **Duplicate markers cannot be detected from the two connections alone.** Branch creation, backup
  restores and clones copy the marker. Uniqueness depends on procedure: **after any branch creation,
  restore or clone, regenerate the copy's marker and verify it before any process uses the copy.**
  A copy that still carries its parent's marker fails the check against its own environment's
  `EXPECTED_DATABASE_ID`.
- In plain PostgreSQL, `CREATE DATABASE ... TEMPLATE` does **not** copy the marker (database-level
  settings are not copied), so such a copy reports it as missing until re-marked (verified).
- The marker establishes the same **logical** database/environment, never the same physical server.

## Commands

Run from `backend/`:

| Command | What it does | Database |
| --- | --- | --- |
| `pnpm db:generate <name>` | Writes a migration for the changes in the Drizzle schema | None |
| `pnpm db:generate:custom <name>` | Writes an empty migration for hand-written SQL | None |
| `pnpm db:check` | `drizzle-kit check`: checks the migration folder and snapshots | None |
| `pnpm db:status` | Identity checks, then lists every migration as applied, pending or in conflict | Reads only |
| `pnpm db:migrate` | Identity checks, then applies all pending migrations | Writes |
| `pnpm db:init` | Like `db:migrate`, but refuses unless the database has no migration history | Writes |
| `pnpm db:migrate:dist` | The compiled runner (`node dist/db/migrations/cli.js migrate`), for deployments. Needs `pnpm build` first | Writes |
| `pnpm test:migrations` | The real-database tests; see [Testing](#testing) | Disposable cluster only |

`db:status`, `db:migrate` and `db:init` load `backend/.env`. `db:migrate:dist` does not: the platform
sets the environment.

| Command | 0 | 1 | 2 |
| --- | --- | --- | --- |
| `db:status` | Up to date | Any problem: settings, folder, connection, identity refusal, history conflict | Migrations pending |
| `db:migrate`, `db:init`, `db:migrate:dist` | Done (including "nothing to apply") | Failed; see the message | — |

**Never use `drizzle-kit push`** (or `drizzle-kit migrate`) on a shared database. There is no script
for either.

## Creating a migration

1. Change the Drizzle schema under `backend/src/db/schema/` (from ST1-004 on).
2. Generate the SQL with a short snake_case description: `pnpm db:generate add_meal_logs`. A name is
   required: without one, drizzle-kit stops with an error and writes nothing.
3. Read the generated SQL. Change it only before it has been applied anywhere shared.
4. Commit **all three** together: the `.sql` file, `meta/_journal.json` and the new
   `meta/<timestamp>_snapshot.json`.

For SQL Drizzle cannot express, `pnpm db:generate:custom <name>` creates an empty migration. Separate
statements with a line containing `--> statement-breakpoint`.

### Naming and order

- Files are named `YYYYMMDDHHMMSS_<description>.sql` (UTC). The runner rejects other formats.
- The **description must say what the migration does**; the format is checked by the runner, the
  meaning in code review.
- **Order comes from the journal's `when` timestamps**, never from file names, and must strictly
  increase.

### Rules

- **Never edit, rename or delete a migration that has been applied** to a shared database. The runner
  detects the edit (hash mismatch) and refuses. Fix it with a new migration.
- Keep migrations free of real user data. Test-only migrations stay in `backend/tests/fixtures/`.

## Applying migrations

**A fresh database:** set `MIGRATION_DATABASE_URL` (direct endpoint) and, in production,
`DATABASE_URL` and `EXPECTED_DATABASE_ID`. Run `pnpm db:status` (all pending, exit 2), then
`pnpm db:init`, then `pnpm db:status` again (`0 pending, 0 problem(s)`, exit 0). No manual database
changes are needed: the runner creates its history table itself.

**An existing database:** `pnpm db:status`, then `pnpm db:migrate`. Running it again prints
`nothing to apply`.

**Status output:**

```
[migrations] database "hfa_dev"
[migrations] target: Same logical database/environment verified
[migrations] roles: separate
  applied             20261209103000_add_meal_logs
  pending             20261210090000_add_meal_totals
[migrations] 1 applied, 1 pending, 0 problem(s)
```

## What the runner checks

`migrate` and `init` go through these steps in order. Anything that fails stops the run before
step 7 changes the database.

1. **Read the folder** (no database): journal valid, `idx` 0, 1, 2…, names in format, files present,
   no duplicates, `when` strictly increasing. Files are read, split and hashed by **Drizzle's own
   reader**.
2. **Connect** with one dedicated connection (`application_name=hfa-migrations`).
3. **Verify identity** ([Identity verification](#identity-verification)). A production refusal happens
   here: **before any lock, history read or transaction**.
4. **Take the lock**: `pg_try_advisory_lock` on a fixed key, retried every second up to
   `MIGRATION_LOCK_TIMEOUT_MS`.
5. **Read the history** from `drizzle.__drizzle_migrations`, if it exists.
6. **Compare** each recorded row with the local files:

   | State | Meaning | Result |
   | --- | --- | --- |
   | applied | Recorded, hash matches | OK |
   | pending | Not recorded, newer than every recorded migration | Will be applied |
   | changed after apply | Recorded with a different hash | **Refused** |
   | out of order | Not recorded, older than a recorded migration | **Refused** (Drizzle would skip it) |
   | unknown | Recorded, no local file (database ahead of the code) | **Refused** |
   | recorded twice | Two history rows for one migration | **Refused** |

7. **Apply** all pending migrations in **one transaction** (`BEGIN`, `SET LOCAL lock_timeout = '10s'`,
   history schema and table if missing, each statement in order, a history row per migration,
   `COMMIT`). The `drizzle` schema is created **only if it does not exist**: PostgreSQL checks the
   database-level `CREATE` privilege *before* `IF NOT EXISTS`, so `CREATE SCHEMA IF NOT EXISTS` fails
   with `42501` for a migrations role that owns a schema pre-created by the administrator but has no
   database `CREATE` (the ST1-003A model; verified on PostgreSQL 18 and covered by an integration test).
8. **Verify** the history matches the files. This happens **after** `COMMIT` (see below).
9. **Clean up on every path**: release the lock only if it was taken, then close the connection.
   Cleanup never throws and is time-limited, so it can neither hide the original error nor hang the
   release step.

`status` runs steps 1, 2, 3, 5 and 6 only: no lock, nothing created.

### Transactions, verification and timeouts

- **Rollback on execution failure.** If any migration statement, or the history insert, fails
  during step 7, the runner issues `ROLLBACK`: every migration in that run is undone and nothing is
  recorded. This relies on PostgreSQL's transactional DDL; statements that cannot run inside a
  transaction (such as `CREATE INDEX CONCURRENTLY`) are not supported.
- **Post-commit verification cannot roll back.** Step 8 runs after `COMMIT`. If it finds the
  history does not match the files (`Migrations were committed but the history does not match …`),
  the migrations **are already committed and stay applied**; there is nothing to roll back
  automatically. Run `pnpm db:status` and report it; any correction is a new forward migration.
- **What is time-limited:** waiting for another run's advisory lock (`MIGRATION_LOCK_TIMEOUT_MS`,
  default 60 s); waiting for a table lock inside the migration transaction
  (`SET LOCAL lock_timeout = '10s'`, error `55P03`); each identity query (5 s); connecting
  (`connectionTimeoutMillis`, 10 s); and closing connections or releasing the lock during cleanup (2 s).
- **What is not time-limited:** there is **no general SQL statement timeout**. No
  `statement_timeout` is set, so a migration statement that keeps running (for example a long data
  backfill) is not cancelled by the runner. Watch long migrations and plan large data changes
  separately.

**Connection cleanup**, based on the installed `pg` 8.23.1 source: `end()` resolves and never rejects;
after a failed connect it resolves at once (socket closed) or when the socket closes; with a query
still running it destroys the socket. The runner wraps every close in a 2-second limit and logs
`warning: a database connection did not close cleanly` if it is hit. Identity queries have a
5-second limit; a timeout on the migration connection stops the run. The probe connection is closed
on every path, including failed connects and timeouts.

## Failures and recovery

**A failed run changes nothing**, as long as it fails before `COMMIT`: all pending migrations share one
transaction and are rolled back together. Fix the cause and run again; there is nothing to clean up by
hand. (A failure in the post-commit verification is different: see
[Transactions, verification and timeouts](#transactions-verification-and-timeouts).) Never repair a failure by dropping tables, deleting data
or editing `drizzle.__drizzle_migrations`.

| Message (after `[migrations] <command> failed:`) | Cause | What to do |
| --- | --- | --- |
| `Invalid migration configuration: …` | Missing or invalid settings | See [Configuration](#configuration). `DATABASE_URL` is never used in place of `MIGRATION_DATABASE_URL` |
| `… must use a direct (non-pooled) endpoint …` | `-pooler` host | Use the direct host |
| `Invalid migration folder: …` | Journal or files | Fix the folder; never edit applied migrations |
| `PostgreSQL rejected the credentials …`, `Could not reach …`, `Timed out connecting …` | Migration connection | See [database-connection.md](database-connection.md#errors-and-troubleshooting); messages name `MIGRATION_DATABASE_URL` |
| `Could not read the migration connection's identity: …` | The migration connection failed or did not respond during identity checks | Check the connection; run again |
| `Could not verify the application's PostgreSQL role (…)` (`role_unverified`) | Production: `DATABASE_URL` probe failed or role membership not checkable | Check `DATABASE_URL` and that the application role can connect |
| `… do not reach the same logical database/environment (…)` (`target_mismatch`) | Different cluster, database or marker | Point both variables at the same database; check `EXPECTED_DATABASE_ID` |
| `Could not verify that … reach the same logical database/environment (…)` (`identity_unverified`) | Marker missing or unreadable, or cluster identity unreadable | Provision or regenerate the marker (ST1-003A); see the Neon items |
| `… use the same PostgreSQL role, or the application role can switch to the migration role …` (`role_conflict`) | Production with one role for both, or the app role a member of the migrations role | Use the dedicated migrations role (ST1-003A) |
| `Another migration run held the lock for over N ms; nothing was changed` | Another run is migrating | Wait and run again |
| `Migration history does not match the migration files; nothing was changed: …` | A refused state | See the next table |
| `Database is not fresh: …` | `db:init` on an existing database | Use `pnpm db:migrate` |
| `Migration <name> failed at statement X of Y: [code] message. The transaction was rolled back; no migrations were applied` | That SQL statement failed | Fix the migration (only if it was never applied elsewhere) and run again |
| `… [22xxx] data exception (message withheld: it can contain row values) …` | Existing data could not be converted | Find the rows yourself, fix data or migration |
| `… [55P03] …` | A table was locked by live traffic for more than 10 seconds (expected; not yet observed in a real run) | Run again later |
| `Could not record migration <name>: …` | Writing the history row failed | Check the role's permissions on schema `drizzle` |
| `Migrations were committed but the history does not match …` | The history changed during the run. **The migrations are already committed; nothing was rolled back** | Run `pnpm db:status` and report it; correct with a new forward migration if needed |
| `The migration connection must log in as hfa_migrations with no SET ROLE …` (`migration_role_invalid`) | Production with any other login, or with `SET ROLE` on the migration connection | Use the dedicated `hfa_migrations` login (ST1-003A) |

| History problem | How to recover |
| --- | --- |
| `<name> was changed after it was applied` | Restore the applied file from git; put the change in a new migration |
| `<name> is not applied but is older than the latest applied migration` | If it was never applied to a shared database, remove its `.sql`, snapshot and journal entry, regenerate it, then run `pnpm db:check` |
| `N applied migration(s) have no local file` | The database was migrated by newer code; update your branch |
| `<name> is recorded N times …` | Not expected; report it, do not delete rows |

**Statements that cannot run in a transaction** (`CREATE INDEX CONCURRENTLY`) are not supported.

**Error messages never contain:** connection URLs, hosts, user names or passwords; role names,
cluster identifiers or marker values; PostgreSQL `detail`, `hint` or `where` fields or SQL parameter
values; the main message of class 22 errors; the message of an unexpected non-database error (only
its type).

## Working on branches

Two branches that both add migrations conflict in `meta/_journal.json`. Keep the other branch's
migrations, remove your own **unapplied** migration, merge, then run `pnpm db:generate <name>` again.
`pnpm db:check` confirms the folder. A late migration is refused as **out of order**, never skipped.

## Deployment

- Run migrations as a **separate release step before** starting the new application version:
  `pnpm build`, then `pnpm db:migrate:dist`.
- The release step's environment: `MIGRATION_DATABASE_URL` (login role exactly `hfa_migrations`,
  direct endpoint, TLS), `DATABASE_URL` (for the read-only role probe) and `EXPECTED_DATABASE_ID`.
- The application's environment: `DATABASE_URL` only, as a **separate secret set** from the release
  step's. **Never** `MIGRATION_DATABASE_URL`: the application refuses to start if it is present, in
  any environment.
- The bundle must include `backend/drizzle/` next to `dist/`.
- Concurrent deploys are safe: the lock lets one run apply; the others wait, then find nothing to do.

## Compatibility with Drizzle

The runner uses Drizzle's own reader (`readMigrationFiles`) and history table
(`drizzle.__drizzle_migrations`). `backend/tests/migration.drizzle-compat.test.ts` checks against the
installed drizzle-orm 0.45.4 that the runner creates the same history table, sends the same
statements, records the same values and picks the same pending migrations. The version test fails on
purpose after an upgrade: re-check, then update it. Do not adopt drizzle-kit 1.0 (beta) without a
review.

## Testing

**Unit, compatibility and architecture tests** (part of `pnpm test`, no database). All passed on
2026-12-09:

| File | Tests | Covers |
| --- | --- | --- |
| `backend/tests/migration.config.test.ts` | 17 | Required `MIGRATION_DATABASE_URL` with no fallback; `DATABASE_URL` only as the probe target; production requirements (`DATABASE_URL`, `EXPECTED_DATABASE_ID`, TLS); development behaviour; no secrets in messages |
| `backend/tests/database.config.test.ts` | 36 | Application settings, including: the application never uses `MIGRATION_DATABASE_URL` and refuses, in every environment, if it is present (presence only; the value is never validated) |
| `backend/tests/migration.identity.test.ts` | 66 | Identity queries; permission-denied `pg_control_system()` and marker (unit-tested, never by changing a real server); target check; `session_user` / `current_user` and `SET ROLE` membership; every production refusal and development warning; probe and migration cleanup on every path; refusal before lock, history read or `BEGIN` | Exact `hfa_migrations` login: unrelated privileged logins and `SET ROLE` in either direction refused, before the probe opens |
| `backend/tests/architecture.boundary.test.ts` | 25 | Import and usage boundaries on the real sources, plus proof that each rule catches a violation in a temporary source tree | Separate API and migration settings files and scripts |
| `backend/tests/migration.journal.test.ts` | 6 | Folder checks; Drizzle's hashes |
| `backend/tests/migration.plan.test.ts` | 9 | Every history state |
| `backend/tests/migration.runner.test.ts` | 21 | One transaction under the lock, rollback, error naming, `init`, lock wait and timeout, connection errors, read-only status |
| `backend/tests/migration.cli.test.ts` | 11 | Exit codes and output |
| `backend/tests/migration.drizzle-compat.test.ts` | 5 | See [Compatibility with Drizzle](#compatibility-with-drizzle) |

### Tests against a real database

`backend/tests/migrations.integration.test.ts`: **22 passed, 0 failed, 0 skipped** on 2026-12-09
against a disposable local PostgreSQL 18.4 cluster (localhost:55432). The original 14 tests cover
fresh initialisation, repeat runs, partial migration, transactional rollback and recovery, edited,
out-of-order and unknown history, `init`, **advisory-lock concurrency**, **lock timeout**, custom
migrations, the hand-off with Drizzle's own `migrate()`, the command line and safe password errors.
Seven identity tests cover: same role on the same database; different roles on the same database;
same cluster lineage but different databases; the migration login role read from PostgreSQL;
matching markers; marker mismatch; marker regeneration after a simulated copy. One more test migrates
as a login **without database `CREATE`** into schemas an administrator pre-created (the ST1-003A model). Production refusals cannot run against a local server
(production rejects local hosts) and are unit-tested.

**How the suite protects other databases.** Once `MIGRATION_TEST_DATABASE_URL` is set, the suite
**fails (never skips, never connects)** unless the host is local, the URL names an explicit port
other than 5432, and `MIGRATION_TEST_DISPOSABLE=1` is set. After connecting, it refuses to create or
drop anything unless the URL's database carries the comment `hfa-disposable-test-cluster`, which only
the disposable-cluster setup writes. It creates and drops only its own `hfa_migtest_<12 hex>`
databases and `hfa_migtest_app_<12 hex>` roles, and never modifies permissions on
`pg_control_system()`. Without the URL, the suite is skipped (plain `pnpm test`).

**Setting up the disposable cluster** (never the existing PostgreSQL service):

1. Create a new cluster in an empty temporary folder, with its own superuser and a password file you
   create yourself:
   `initdb -D <folder>\data -U hfa_disposable_admin --pwfile=<password file> --auth=scram-sha-256 --encoding=UTF8 --no-locale`
2. Start it on a non-default port, localhost only, as a separate process:
   `postgres -D <folder>\data -p 55432 -c listen_addresses=localhost`
   (on Windows, run it from its own terminal, or detached and hidden. If the process that started it
   exits, worker processes can fail with `0xC0000142`.)
3. As `hfa_disposable_admin`:
   ```sql
   CREATE ROLE hfa_migration_test LOGIN CREATEDB CREATEROLE PASSWORD '<random>';
   CREATE DATABASE hfa_migration_test OWNER hfa_migration_test;
   COMMENT ON DATABASE hfa_migration_test IS 'hfa-disposable-test-cluster';
   GRANT SET ON PARAMETER hfa.database_id TO hfa_migration_test;
   ```
4. Put these in `backend/.env.migrations` (git-ignored; `pnpm test:migrations` loads only that file), or set them in the environment:
   `MIGRATION_TEST_DATABASE_URL=postgresql://hfa_migration_test:<password>@localhost:55432/hfa_migration_test`
   and `MIGRATION_TEST_DISPOSABLE=1`, then `pnpm test:migrations`.
5. Expect `Tests: 22 passed, 22 total`. Afterwards stop the server (`pg_ctl -D <folder>\data stop`)
   and delete the folder.

## Neon: verified and unverified behaviour

A read-only check was run on **2026-12-09** against the approved **development** database, on its
pooled and direct endpoints, with every session set `READ ONLY` and only `SELECT` statements
(details in [st1-003a-role-provisioning-spec.md](st1-003a-role-provisioning-spec.md), section 7).

| Item | Result |
| --- | --- |
| `pg_control_system()` readable | **Yes** for the project owner role (non-owner roles: unverified) |
| Pooled and direct endpoints report the same `system_identifier` | **Yes** |
| `hfa.database_id` marker | Absent; and the owner role **cannot** set it (`has_parameter_privilege(..., 'SET')` is false). The marker therefore stays **provisional** |
| Neon identity settings (`neon.branch_id`, `neon.timeline_id`, ...) | **Exist** (names only; readability by non-owner roles unverified). A candidate replacement for the marker |
| Owner role | Not a superuser, but has `CREATEROLE`, `CREATEDB`, `BYPASSRLS`, `REPLICATION`: never to be used by any process |

Still unverified: whether branches share `system_identifier`; whether non-owner roles can read
`pg_control_system()` and `neon.branch_id`; how Neon provisions roles; whether any role can set the
marker. Until the identity approach is verified and approved, production migrations refuse with
`identity_unverified`, by design.

## Limitations and open items

| Item | Status |
| --- | --- |
| Rollback | **Not supported** (forward-only, approved). Failed runs roll back automatically |
| Database marker | Implemented and enforced in production; **proposal pending Mohan's decision**; provisioning in ST1-003A. Production migrations refuse until it is provisioned |
| Duplicate markers | Cannot be detected automatically; uniqueness depends on the provisioning and recovery procedure |
| Neon behaviour | Six `[Verify]` items above |
| `migrations`, `app` and `worker` roles | Specified in ST1-003A (`docs/st1-003a-role-provisioning-spec.md`), pending approval |
| `[55P03]` table-lock timeout message | Expected; not yet observed in a real run |
| Statements that cannot run in a transaction | Not supported |
| First real migration and first run against Neon | ST1-004, with approval. ST1-003 has run nothing against Neon |
| Running migrations in CI and deployment | Later tasks |
