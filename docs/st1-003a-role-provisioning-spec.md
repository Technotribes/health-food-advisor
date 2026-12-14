# ST1-003A: PostgreSQL Role and Privilege Provisioning

| | |
| --- | --- |
| Assigned to | Esha |
| Mandatory reviewer | Mohan Kumar |
| Priority | Critical |
| Status | **Specification updated with Mohan's review decisions (Q1-Q7). Not yet approved as a whole. No roles, grants, schemas or database changes may be made until Mohan approves this revision.** |
| Depends on | ST1-003 (migration framework and its corrections) approved |
| Blocks | ST1-004 (first tables); used by ST1-007 and ST1-017 |

This document separates three kinds of statement:

- **APPROVED**: decided by Mohan in his review.
- **PROPOSED**: a recommendation in this specification, awaiting approval.
- **PROVISIONAL / [Verify]**: depends on behaviour not yet verified; must not be relied on until it is.

## 1. Decision register

| # | Question | Status | Decision |
| --- | --- | --- | --- |
| Q1 | Database schema | **APPROVED** | Application tables live in a dedicated schema named **`hfa`** (not `public`) |
| Q2 | Grants | **APPROVED** | **Explicit least-privilege grants and revokes** for each role; no broad or default-to-everything privileges |
| Q3 | Better Auth tables | **APPROVED** | The **migrations role owns** the Better Auth tables; `hfa_app` gets **only the minimum runtime permissions** they require |
| Q4 | Worker | **APPROVED** | The worker role **must not have `BYPASSRLS`** |
| Q5 | Neon role provisioning | **Verify first** | Read-only checks run 2026-12-09 (section 7). Provisioning is **not** authorised until the remaining items are resolved and this specification is approved |
| Q6 | pg-boss | **Modified by Mohan** | Queue-schema installation is **separate** from normal migrations, with **separate permissions** (section 8) |
| Q7 | Administrator credential | **Modified by Mohan** | Primary and backup administrators, secret storage, access, rotation and recovery documented (section 9); names to be confirmed |
| — | Database marker (`hfa.database_id`) | **PROVISIONAL** | Kept only as a proposal until Neon verification confirms it can work; current evidence suggests it cannot be set by SQL on Neon (section 6) |
| — | Role names `hfa_migrations`, `hfa_app`, `hfa_worker` | **APPROVED** (`hfa_migrations`, used by ST1-003); others PROPOSED | ST1-003 already requires the migration login to be exactly `hfa_migrations` in production |

## 2. Objective, scope, non-goals, dependencies, deliverables

**Objective.** Create the PostgreSQL roles required by Architecture Specification v1.2 ("Separate
roles: app (no DDL), worker, migrations"), give each one only the privileges it needs, and prove the
boundary with database-level tests, so that from ST1-004 onwards every schema object is created and
owned by the migrations role and neither the application nor the worker can change the schema.

**Scope**: three login roles per environment; the `hfa` and `drizzle` schemas and their ownership;
database-wide hardening of default privileges; explicit grants; idempotent provisioning and
read-only verification scripts; a runbook; database-level permission tests.

**Non-goals**: RLS policies and `ENABLE`/`FORCE ROW LEVEL SECURITY` (ST1-006, ST1-007); RLS security
and isolation testing (ST1-008); application tables (ST1-004 onwards); worker job logic and the queue
itself (ST1-017); Better Auth integration (ST1-013) beyond ownership and grants of its tables. The
scopes of ST1-006, ST1-007 and ST1-008 are not changed by this task.

**Dependencies**

| Task | Relationship |
| --- | --- |
| ST1-003 | Must be approved first. Its migration step requires the login `hfa_migrations` in production, verifies the application role is separate, and supports schemas pre-created by the administrator |
| ST1-003A | This specification must be approved before any provisioning; provisioning must be complete before ST1-004 |
| ST1-004 | Starts after provisioning. Every table migration includes its explicit grants (section 5) |
| ST1-007 | Uses this role and privilege model (the app and worker own nothing and have no `BYPASSRLS`) |
| ST1-008 | Remains responsible for RLS security and isolation testing |
| ST1-013 | Better Auth integration; confirms the Better Auth table list and the exact runtime operations (Q3) |
| ST1-017 | Queue installation and worker-specific permissions (Q6) |

**Deliverables**

1. `backend/db/roles/provision.sql`: idempotent and transactional; **no passwords**.
2. `backend/db/roles/verify.sql`: read-only report of attributes, memberships, ownership and grants.
3. `docs/database-roles.md`: privilege matrix, grant strategy and runbook (provisioning, passwords,
   rotation, recovery).
4. `backend/tests/roles.integration.test.ts`: positive and negative permission tests on a disposable
   local cluster.
5. Updated `.env.example` files and role sections of the database docs.
6. A development provisioning report (no secrets).

## 3. Roles

| Role | Name | Purpose | Owns | Status |
| --- | --- | --- | --- | --- |
| Migrations | `hfa_migrations` | Applies approved schema migrations, only from the migration process | Everything in schemas `hfa` and `drizzle` (including the migration history and the Better Auth tables, Q3) | Name **APPROVED** |
| Application | `hfa_app` | The API server's data access | **Nothing** | PROPOSED name |
| Worker | `hfa_worker` | Background jobs' data access, limited to approved worker responsibilities | **Nothing** | PROPOSED name |
| Queue installer | see section 8 | Installs and upgrades the queue schema, separately from normal migrations | The queue schema | PROPOSED (Q6) |
| Administrator | the provider's owner/administrator role (on Neon today: the project owner role) | Runs provisioning only | The database | Q7 |

Attributes for every application-facing role (`hfa_migrations`, `hfa_app`, `hfa_worker`):
`LOGIN`, `NOSUPERUSER`, `NOCREATEDB`, `NOCREATEROLE`, `NOREPLICATION`, **`NOBYPASSRLS`** (APPROVED for
the worker, Q4; PROPOSED for the others), and a connection limit. **No role is a member of another**,
so `hfa_app` and `hfa_worker` cannot `SET ROLE` into `hfa_migrations`. ST1-003 refuses, in production,
an application role that is a member of the migration role, and any migration login other than
`hfa_migrations` (including a `SET ROLE` on the migration connection).

**Do not use the provider's owner role for any process.** On the development database it was verified
(section 7) to have `CREATEROLE`, `CREATEDB`, `BYPASSRLS` and `REPLICATION` and to be a member of
`neon_superuser`.

## 4. Privilege matrix

Legend: ✅ granted · ❌ not granted or explicitly revoked · *per-table* explicit grant in the migration
that creates the table (section 5) · *ST1-013* / *ST1-017* finalised by that task.

| Area | Privilege | `hfa_migrations` | `hfa_app` | `hfa_worker` | `PUBLIC` |
| --- | --- | --- | --- | --- | --- |
| Role attributes | `SUPERUSER`, `CREATEDB`, `CREATEROLE`, `REPLICATION`, `BYPASSRLS` | ❌ | ❌ | ❌ (`BYPASSRLS` ❌ APPROVED) | — |
| Database | `CONNECT` | ✅ | ✅ | ✅ | ❌ revoked |
| | `CREATE` (new schemas) | ❌ (schemas pre-created by the administrator) | ❌ | ❌ | ❌ |
| | `TEMPORARY` | ❌ | ❌ | ❌ | ❌ revoked |
| | `ALTER DATABASE`, database settings | ❌ | ❌ | ❌ | ❌ |
| Schema `public` | `USAGE`, `CREATE` | ❌ | ❌ | ❌ | ❌ revoked (Q1) |
| Schema `hfa` (APPROVED) | Owner | ✅ | ❌ | ❌ | — |
| | `USAGE` | ✅ | ✅ | ✅ | ❌ |
| | `CREATE` | ✅ | ❌ | ❌ | ❌ |
| Schema `drizzle` (migration history) | Owner and all access | ✅ | ❌ no access | ❌ no access | ❌ |
| Queue schema | see section 8 | ❌ (not part of normal migrations) | ❌ | runtime DML only, *ST1-017* | ❌ |
| Application tables | Owner | ✅ | ❌ | ❌ | — |
| | `SELECT`, `INSERT`, `UPDATE`, `DELETE` | owner | *per-table* | *per-table, ST1-017* | ❌ |
| | `TRUNCATE`, `REFERENCES`, `TRIGGER` | owner | ❌ | ❌ | ❌ |
| Better Auth tables (Q3, APPROVED) | Owner | ✅ | ❌ | ❌ | — |
| | Runtime DML | owner | minimum required by Better Auth only, *ST1-013* | ❌ unless ST1-017 justifies | ❌ |
| Sequences | `USAGE`, `SELECT` | owner | *per-table* (of granted tables) | *per-table* | ❌ |
| | `UPDATE` (`setval`) | owner | ❌ | ❌ | ❌ |
| Functions | `EXECUTE` | owner | only those explicitly granted | only those explicitly granted | ❌ revoked by default |
| DDL | `CREATE`, `ALTER`, `DROP`, `COMMENT`, `CREATE INDEX` | ✅ in `hfa`, `drizzle` | ❌ | ❌ | ❌ |
| Database marker (PROVISIONAL) | Set / read | ❌ / ✅ | ❌ / ✅ | ❌ / ✅ | ❌ / ✅ |

## 5. Explicit GRANT and REVOKE strategy (Q2, APPROVED)

**One-off provisioning** (`provision.sql`, administrator only):

1. `REVOKE ALL ON DATABASE <db> FROM PUBLIC;` then `GRANT CONNECT ON DATABASE <db>` to the three roles.
2. `REVOKE ALL ON SCHEMA public FROM PUBLIC;`
3. `CREATE SCHEMA IF NOT EXISTS hfa AUTHORIZATION hfa_migrations;` and the same for `drizzle`. The
   administrator creates them because `hfa_migrations` has no database `CREATE`. (ST1-003's runner
   creates the `drizzle` schema only if it is missing, because `CREATE SCHEMA IF NOT EXISTS` fails with
   `42501` for a role without database `CREATE` even when the schema exists: verified on PostgreSQL 18.)
4. `GRANT USAGE ON SCHEMA hfa TO hfa_app, hfa_worker;`
5. `ALTER DEFAULT PRIVILEGES FOR ROLE hfa_migrations REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;`
6. **No** default privileges that grant table access: new tables are never readable or writable by
   the application or worker until a migration grants it.
7. `ALTER ROLE ... NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT n`
   on every run, so attributes are reasserted.

**Every migration that adds a table** (ST1-004 onwards) grants, in the same migration, exactly the
privileges `hfa_app` and `hfa_worker` need on that table and its sequences, or states that neither
role may access it. A **permissions manifest** lists the intended grants per table, and a database
test compares real grants and ownership with it, failing on any missing manifest entry, any extra
grant, or any object not owned by `hfa_migrations`. Grants change only through forward migrations.

## 6. Database marker (PROVISIONAL)

The marker lets the ST1-003 migration process prove the same **logical** database/environment
(never the same physical server). It stays **provisional** because of the Neon evidence below.

| Item | Design (if adopted) |
| --- | --- |
| Value | `hfa.database_id`, a random UUID unique per logical environment; `EXPECTED_DATABASE_ID` per environment |
| Set by | The administrator only: `ALTER DATABASE <db> SET hfa.database_id = '<uuid>'` |
| Checked | Both the migration and the application connection must report exactly `EXPECTED_DATABASE_ID` (ST1-003) |
| Copies | After any branch creation, restore or clone, regenerate the copy's marker and verify it before any process uses it. **Duplicates cannot be detected automatically** |

**Evidence against using it on Neon as designed** (read-only, 2026-12-09):

- On PostgreSQL 15+, setting a custom parameter with `ALTER DATABASE ... SET` needs a superuser or
  `GRANT SET ON PARAMETER` (verified on a disposable cluster: the database owner was refused).
- On the Neon development database the owner role is **not** a superuser and
  `has_parameter_privilege('hfa.database_id', 'SET')` is **false**. So the owner role most likely
  cannot set the marker by SQL. **[Verify]** whether Neon support or the console can set it, or
  whether `neon_superuser` can be granted `SET ON PARAMETER`.

**Alternative to evaluate (PROPOSED):** Neon exposes settings named `neon.branch_id`,
`neon.timeline_id`, `neon.endpoint_id` and `neon.project_id` (names verified; values not read). If an
ordinary role (not only the owner) can read `neon.branch_id`, comparing it on both connections with
an expected branch ID per environment would identify the branch **automatically, without a marker
that branching copies**. **[Verify]** readability by a non-owner role. Until one approach is
verified and approved, ST1-003 production migrations refuse (`identity_unverified`), by design.

## 7. Q5: Neon verification (read-only)

**How it was verified.** On 2026-12-09, with the existing development credential (the project owner
role), against the approved **development** database, on both the pooled and the direct endpoint.
Each session was first set to `READ ONLY` (`default_transaction_read_only = on`, confirmed
`transaction_read_only = on`). Only `SELECT` statements were run. The report printed booleans and
setting names only; a scan confirmed no host, role name, identifier or password was output.

| # | Check | Result | Status |
| --- | --- | --- | --- |
| V1 | PostgreSQL version | 18.7 on both endpoints | **Verified** |
| V2 | `pg_control_system()` readable by the owner role | Yes, both endpoints | **Verified** (owner role only) |
| V3 | Pooled and direct endpoints report the same `system_identifier` | **Yes, equal** | **Verified** |
| V4 | `hfa.database_id` marker present | No (absent, as expected) | **Verified** |
| V5 | Owner role can set the marker parameter | **No** (`has_parameter_privilege(..., 'SET')` false) | **Verified** |
| V6 | Owner role attributes | Not superuser; `CREATEROLE`, `CREATEDB`, `BYPASSRLS`, `REPLICATION` true; member of `neon_superuser`; owns the database; has database `CREATE` | **Verified** |
| V7 | Neon identity settings exist | `neon.branch_id`, `neon.timeline_id`, `neon.endpoint_id`, `neon.project_id` exist (names only) | **Verified** (existence, owner role) |
| V8 | Existing `hfa`, `drizzle`, `pgboss` schemas | None | **Verified** |
| V9 | `PUBLIC` has `CONNECT` on the database | Yes (default) | **Verified** |

**Still unverified** (each needs evidence before provisioning):

| # | Question | Evidence needed |
| --- | --- | --- |
| U1 | Can the owner role run `CREATE ROLE` successfully, and do Neon-created roles behave as expected? | `CREATEROLE` is true (V6), but creating a role is a write; needs an authorised provisioning dry run on a **Neon branch made for the purpose**, or Neon documentation |
| U2 | Should roles be created by SQL or through the Neon console / API? | Neon documentation and Mohan's choice |
| U3 | Can non-owner roles (`hfa_app`, `hfa_migrations`) read `pg_control_system()` and `neon.branch_id`? | A read-only check run **as those roles** once they exist |
| U4 | Do different branches of the project share `system_identifier`? | A read-only check on a second, existing branch (creating a branch is not read-only) |
| U5 | Can any available role set `hfa.database_id` (or be granted `SET ON PARAMETER`)? | Neon documentation or support |
| U6 | Does a database-level setting pass through Neon's pooler? | Needs a marker to exist first (U5) |

## 8. Q6: pg-boss queue installation (modified per Mohan)

- **Separate process.** Installing or upgrading the queue schema is a **separate step**, never part of
  `pnpm db:migrate`, and is owned by ST1-017. It is run by the release process as its own command
  (for example `db:queue:install`, defined by ST1-017) with its **own credential**.
- **Separate permissions.** The queue schema (proposed name `pgboss`) is created by the administrator
  and owned by a queue-installation identity, **not** by `hfa_migrations` and not by the worker.
  PROPOSED: a dedicated `hfa_queue_admin` login (`NOSUPERUSER`, `NOCREATEDB`, `NOCREATEROLE`,
  `NOBYPASSRLS`) that owns only the queue schema; or, if Mohan prefers fewer roles, `hfa_migrations`
  running the separate queue command. Decision required.
- **Runtime.** The worker runs pg-boss with schema installation and migration **disabled**, and
  receives only the DML and `EXECUTE` privileges pg-boss needs on the queue schema at runtime. The
  worker never holds `CREATE` on any schema. **[Verify]** with the chosen pg-boss version that
  runtime installation can be disabled and which privileges runtime needs (ST1-017, spike 3).
- **Never on a shared database without approval.** No queue schema is installed by this task.

## 9. Q7: administrator credential (modified per Mohan)

| Item | Requirement |
| --- | --- |
| Primary database administrator | **To be named by Mohan** (recommended: Mohan Kumar). Not assumed |
| Backup database administrator | **To be named by Mohan.** A second person, so provisioning and recovery do not depend on one individual |
| Secret storage | The administrator credential lives **only** in an approved secret manager (or the provider console's access control), never in repositories, `.env` files, tickets, chat or logs. Application, worker and migration credentials are separate secrets |
| Access restrictions | Only the primary and backup administrators can read the administrator credential. No process (API, worker, migration step, CI) receives it. Access is logged by the secret manager where supported |
| Use | Interactive, for provisioning, verification and recovery only; direct endpoint; never for routine migrations (those use `hfa_migrations`) |
| Rotation | Immediately on any suspected exposure or when an administrator leaves; on a schedule (recommended at least every 90 days); after rotation, confirm the old credential is refused and record the date |
| Role passwords | `hfa_migrations`, `hfa_app`, `hfa_worker` passwords are set by the administrator (`\password` or the console), stored in the secret manager, rotated the same way, and the dependent process redeployed |
| Operational responsibilities | Provisioning and re-running `provision.sql`; reviewing `verify.sql` output; approving grant changes; marker or branch-identity maintenance if adopted; break-glass recovery |
| Recovery | If the administrator credential is lost: recover it through the provider's account recovery by the primary or backup administrator. If a role password is lost: set a new one and update the secret store. If a grant is wrong: re-run `provision.sql` (database level) or apply a forward migration (table level). Development-only teardown requires the roles to own nothing; never in production without Mohan's written approval |

## 10. Provisioning procedure (PROPOSED; not authorised until approval and Q5 items resolved)

- `provision.sql` creates roles only if missing (no passwords), reasserts attributes, creates the
  `hfa` and `drizzle` schemas `AUTHORIZATION hfa_migrations`, applies the hardening in section 5, in
  **one transaction**; it is **idempotent**.
- Passwords are set afterwards by the administrator, never in a script.
- `verify.sql` is read-only and reports attributes, memberships, schema and object ownership, and
  grants.
- Hand-over: separate secret sets for the API (`DATABASE_URL`, `hfa_app`) and the migration process
  (`MIGRATION_DATABASE_URL` with login `hfa_migrations`, plus the read-only probe `DATABASE_URL` and
  the identity configuration). Then `pnpm db:status` must report `migration role: hfa_migrations
  verified` and `roles: separate`.

## 11. Tests

On a disposable local cluster (never Neon, never the default PostgreSQL service), provisioned with
`provision.sql`, each check run **as the role under test**:

| # | Check | Expect |
| --- | --- | --- |
| P1 | `hfa_migrations` runs `pnpm db:migrate` with schemas pre-created by the administrator | Success; objects owned by `hfa_migrations` (this case is already covered by an ST1-003 integration test) |
| P2 | `hfa_app` DML on a table granted to it | Success |
| P3 | `hfa_worker` DML on a table granted to it | Success |
| P4 | Each role reads its own `session_user` / `current_user` | Its own name |
| P5 | `provision.sql` run twice | Second run changes nothing |
| N1 | `hfa_app` / `hfa_worker`: `CREATE TABLE`, `CREATE SCHEMA`, `ALTER`, `DROP`, `TRUNCATE`, `CREATE TRIGGER`, `REFERENCES`, `CREATE FUNCTION`, `CREATE TEMP TABLE` | Refused (`42501` or "must be owner") |
| N2 | `hfa_app` on a table not granted | `42501` |
| N3 | `hfa_app` / `hfa_worker` read or write `drizzle.__drizzle_migrations` | `42501` |
| N4 | `hfa_app` / `hfa_worker`: `SET ROLE hfa_migrations`, `CREATE ROLE`, `CREATE DATABASE` | Refused |
| N5 | `pg_roles` attributes of the three roles | No `SUPERUSER`, `CREATEDB`, `CREATEROLE`, `REPLICATION`, `BYPASSRLS` |
| N6 | Ownership: anything in `hfa` / `drizzle` not owned by `hfa_migrations`; `hfa_app` owning a Better Auth table | None |
| N7 | Real grants vs the permissions manifest | Exact match |
| N8 | `hfa_app` / `hfa_worker` execute a function not explicitly granted | `42501` |
| N9 | ST1-003 production check with a migration login other than `hfa_migrations` | `migration_role_invalid` (unit-tested in ST1-003) |
| N10 | Secret scan of the diff, test output and docs | No passwords or connection strings |

## 12. Acceptance criteria

1. **AC1**: `hfa_migrations`, `hfa_app`, `hfa_worker` exist with the attributes in section 3 (N5).
2. **AC2**: no role is a member of another (N4).
3. **AC3**: `PUBLIC` has no `CONNECT` or `TEMPORARY` on the database and no privileges on `public`.
4. **AC4**: schemas `hfa` and `drizzle` and all objects in them, including Better Auth tables, are owned by `hfa_migrations` (P1, N6).
5. **AC5**: `hfa_app` and `hfa_worker` cannot perform any schema change (N1, N4).
6. **AC6**: real grants match the permissions manifest exactly; Better Auth grants to `hfa_app` are the minimum ST1-013 confirms (N2, N7).
7. **AC7**: neither `hfa_app` nor `hfa_worker` can access the migration history (N3).
8. **AC8**: `hfa_worker` has no `BYPASSRLS` (N5).
9. **AC9**: queue installation is a separate command with separate permissions; the worker never holds `CREATE` (section 8).
10. **AC10**: `provision.sql` is idempotent and transactional (P5).
11. **AC11**: primary and backup administrators are named, and the credential storage, access and rotation procedure is in the runbook (section 9).
12. **AC12**: the Q5 unverified items (U1-U6) are resolved or explicitly accepted by Mohan before production use.
13. **AC13**: the identity approach (marker or Neon branch ID) is verified and approved, or production migrations remain refused by design.
14. **AC14**: no secrets in any committed file, log, test output or document (N10).
15. **AC15**: provisioning is complete and approved before ST1-004 starts.
16. **AC16**: Mohan approves the design before implementation and the result before merge.

## 13. Remaining decisions for Mohan

1. Approve this revision of the specification as a whole.
2. Q5: choose SQL vs console provisioning (U2), and authorise either a provisioning dry run on a
   purpose-made Neon branch or rely on Neon documentation (U1).
3. Identity approach: the marker (if Neon can set it, U5) or `neon.branch_id` (if readable by non-owner
   roles, U3), or both.
4. Q6: queue schema owner (`hfa_queue_admin` or `hfa_migrations` via the separate command).
5. Q7: name the primary and backup administrators.
6. Confirm the proposed names `hfa_app` and `hfa_worker`.
