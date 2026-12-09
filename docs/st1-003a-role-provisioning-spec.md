# ST1-003A: PostgreSQL Role and Privilege Provisioning

| | |
| --- | --- |
| Assigned to | Esha |
| Mandatory reviewer | Mohan Kumar |
| Priority | Critical |
| Status | **Specification for review. Not approved. No roles, grants, scripts or database changes may be made until Mohan approves it.** |
| Depends on | ST1-003 (migration framework and its corrections) approved |
| Blocks | ST1-004 (first tables); used by ST1-007 and ST1-017 |

Every item marked **Decision** below is a recommendation, not an approved decision. Every item
marked **[Verify]** depends on provider behaviour that has not been checked.

## 1. Objective, scope, non-goals, dependencies, deliverables

**Objective.** Create the PostgreSQL roles required by the Architecture Specification v1.2
("Separate roles: app (no DDL), worker, migrations"), give each one only the privileges it needs, and
prove the boundary with database-level tests, so that from ST1-004 onwards every schema object is
created and owned by the migrations role and neither the application nor the worker can change the
schema.

**Scope**

- Three login roles per environment (development first; production when it exists).
- Database-wide hardening of default (`PUBLIC`) privileges.
- Ownership of the application schema and the migration-history schema.
- The grant strategy for tables added later.
- An idempotent provisioning script, a read-only verification script and a runbook.
- The database marker (`hfa.database_id`), if approved (section 6).
- Database-level permission tests.
- Hand-over of the new connection strings.

**Non-goals**

- RLS policies, `ENABLE`/`FORCE ROW LEVEL SECURITY` and ownership policies (ST1-006, ST1-007).
- RLS security and isolation testing (ST1-008).
- Application tables and their per-table grants (ST1-004 onwards).
- Worker job logic and job-queue setup (ST1-017).
- Better Auth integration beyond deciding which role owns and accesses its tables (Q3).
- Deployment and CI wiring.

The scopes of ST1-006, ST1-007 and ST1-008 are not changed by this task.

**Dependencies**

| Task | Relationship |
| --- | --- |
| ST1-003 | Its corrections must be approved first. Its migration step already verifies, from PostgreSQL, that the migration and application roles differ (production refuses otherwise) and checks the database marker |
| ST1-003A | This specification must be approved before any provisioning; provisioning must be complete before ST1-004 |
| ST1-004 | Starts after ST1-003A provisioning. Its first migration runs as the migrations role and includes per-table grants (section 4) |
| ST1-007 | Must use the approved role and privilege model (the app and worker own nothing and have no `BYPASSRLS`) |
| ST1-008 | Remains responsible for RLS security and isolation testing |
| ST1-017 | Finalises the worker's table-specific permissions and its connection |

**Deliverables**

1. `backend/db/roles/provision.sql`: idempotent and transactional; contains **no passwords**.
2. `backend/db/roles/verify.sql`: read-only report of role attributes, memberships, ownership,
   grants and (if approved) the marker.
3. `backend/db/roles/mark-database.sql` (only if the marker is approved, section 6).
4. `docs/database-roles.md`: privilege matrix, grant strategy and runbook (provisioning, passwords,
   rotation, marker, recovery).
5. `backend/tests/roles.integration.test.ts`: positive and negative permission tests on a disposable
   local cluster.
6. Updated `backend/.env.example` and role sections of `docs/database-migrations.md` and
   `docs/database-connection.md`.
7. A development provisioning report: `verify.sql` output (no secrets) and the ST1-003 identity check
   reporting `target: Same logical database/environment verified` and `roles: separate`.

## 2. Roles

| Role | Proposed name | Purpose | Owns |
| --- | --- | --- | --- |
| Migrations | `hfa_migrations` | Applies approved schema migrations (DDL), only from the migration release step | The application schema (Q1), the `drizzle` schema and its history table, and every table, sequence, type and function in them. The job-queue schema if migrations create it (Q6) |
| Application | `hfa_app` | The API server's data access | **Nothing** |
| Worker | `hfa_worker` | Background jobs' data access, limited to approved worker responsibilities | **Nothing** |

- **Administrator**: not a new role. The provider's owner or administrator role, used only by the
  administrator to run the provisioning scripts. Never given to any application process.
- **No memberships**: no role is a member of another. In particular `hfa_app` and `hfa_worker` are
  not members of `hfa_migrations`, so they cannot `SET ROLE` into it. (ST1-003 already refuses, in
  production, an application role that is a member of the migration role.)
- **Migrations role limits**: not a superuser; no `CREATEDB`, `CREATEROLE`, `REPLICATION` or
  `BYPASSRLS`; no cluster-wide administrative privileges.
- **Application role limits**: data access only; no schema ownership; no `CREATE`, `ALTER`, `DROP`,
  `TRUNCATE`, `REFERENCES` or `TRIGGER` unless Mohan approves a specific exception; no superuser,
  `CREATEROLE`, `CREATEDB`, `REPLICATION` or `BYPASSRLS`; no access to the migration history.
- **Worker role limits**: no schema-changing privileges and no broad application-wide access. Its
  table-specific permissions are **not** final until the worker design (ST1-017) is approved.

## 3. Privilege matrix

**Already decided** (Architecture Spec v1.2 and Mohan's ST1-003 decisions): separate app, worker and
migrations roles; the app role has no DDL; production rejects identical migration and application
roles; the application never receives migration credentials.

**Proposed** (needs Mohan's confirmation): everything else in this table.

Legend: ✅ granted · ❌ not granted or explicitly revoked · *per-table* granted table by table through
migrations (section 4) · *ST1-017* decided with the worker design.

| Area | Privilege or attribute | `hfa_migrations` | `hfa_app` | `hfa_worker` | `PUBLIC` |
| --- | --- | --- | --- | --- | --- |
| Role attributes | `LOGIN` | ✅ | ✅ | ✅ | — |
| | `SUPERUSER`, `CREATEDB`, `CREATEROLE`, `REPLICATION`, `BYPASSRLS` | ❌ | ❌ | ❌ | — |
| | `CONNECTION LIMIT` | small (e.g. 3) | per pool size | per worker concurrency | — |
| Database | `CONNECT` | ✅ | ✅ | ✅ | ❌ revoked |
| | `CREATE` (new schemas) | ❌ (schemas created by the administrator and handed over) | ❌ | ❌ | ❌ |
| | `TEMPORARY` | ❌ | ❌ | ❌ | ❌ revoked |
| Database administration | `ALTER DATABASE`, `ALTER DATABASE ... SET`, grants on the database | ❌ | ❌ | ❌ | ❌ |
| Schema `public` | `USAGE` / `CREATE` | only if Q1 chooses `public` | ❌ unless Q1 chooses `public` (then `USAGE` only) | as `hfa_app` | ❌ revoked |
| Application schema (Q1) | Owner | ✅ | ❌ | ❌ | — |
| | `USAGE` | ✅ | ✅ | ✅ | ❌ |
| | `CREATE` | ✅ | ❌ | ❌ | ❌ |
| Migration history (`drizzle` schema and `__drizzle_migrations`) | Owner, all access | ✅ | ❌ no access | ❌ no access | ❌ |
| Tables | Owner | ✅ | ❌ | ❌ | — |
| | `SELECT` | owner | *per-table* | *per-table, ST1-017* | ❌ |
| | `INSERT`, `UPDATE`, `DELETE` | owner | *per-table* | *per-table, ST1-017* | ❌ |
| | `TRUNCATE` | owner | ❌ | ❌ | ❌ |
| | `REFERENCES` | owner | ❌ | ❌ | ❌ |
| | `TRIGGER` | owner | ❌ | ❌ | ❌ |
| Sequences | `USAGE`, `SELECT` | owner | *per-table* (sequences of granted tables) | *per-table* | ❌ |
| | `UPDATE` (`setval`) | owner | ❌ | ❌ | ❌ |
| Functions and procedures | `EXECUTE` | owner | only those explicitly granted | only those explicitly granted | ❌ revoked by default (section 4) |
| Types and domains | `USAGE` | owner | where needed by granted tables | where needed | default |
| DDL | `CREATE`, `ALTER`, `DROP`, `COMMENT`, `CREATE INDEX` | ✅ in its schemas | ❌ | ❌ | ❌ |
| RLS-related | Bypass row-level security | owner bypasses unless `FORCE ROW LEVEL SECURITY` (ST1-007) | ❌ no `BYPASSRLS` | ❌ no `BYPASSRLS` (cross-user jobs: Q4) | — |
| Marker parameter `hfa.database_id` (if approved) | Set | ❌ | ❌ | ❌ | ❌ (administrator only) |
| | Read (`current_setting`) | ✅ | ✅ | ✅ | ✅ |

## 4. GRANT and REVOKE strategy

**One-off hardening** (`provision.sql`, run by the administrator):

1. `REVOKE ALL ON DATABASE <db> FROM PUBLIC;` then `GRANT CONNECT ON DATABASE <db>` to the three roles.
2. `REVOKE ALL ON SCHEMA public FROM PUBLIC;`
3. Create the application and `drizzle` schemas if missing, `AUTHORIZATION hfa_migrations`; grant
   `USAGE` on the application schema to `hfa_app` and `hfa_worker`.
4. `ALTER DEFAULT PRIVILEGES FOR ROLE hfa_migrations REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;`
   (PostgreSQL otherwise lets every role execute new functions).
5. **No** default privileges granting table access to `hfa_app` or `hfa_worker` (Q2).
6. Role attributes are set explicitly on every run:
   `ALTER ROLE hfa_app NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT n`.

**Every migration that adds a table** (ST1-004 onwards) must, in the same migration, grant the
privileges the app and worker need on that table and its sequences, or state explicitly that neither
role may access it.

**Keeping permissions correct as the schema grows**

- A **permissions manifest** (proposed `backend/src/db/permissions.ts`) lists, per table, the
  privileges `hfa_app` and `hfa_worker` must have.
- A **database-level test** compares the real grants (`information_schema.role_table_grants`,
  `role_usage_grants`) and ownership (`pg_class.relowner`) with the manifest. It fails on a table
  missing from the manifest, a grant beyond it, or an object not owned by `hfa_migrations`.
- The migration-review checklist gains "grants included and manifest updated".
- Grants are changed only by forward migrations, never by hand.

## 5. Provisioning, administrators and passwords

| Question | Proposal |
| --- | --- |
| How roles are created | SQL in `provision.sql`: `DO` blocks that create each role only if missing (`CREATE ROLE ... LOGIN`, no password), then `ALTER ROLE` attributes, ownership and grants. If Neon requires its console or API to create roles (Q5, **[Verify]**), the runbook covers that step and the script applies attributes, ownership and grants only |
| SQL or provider-specific | SQL-based; provider-specific only where Q5 requires |
| Who runs it | An administrator named by Mohan (Q7), never an application process |
| Credentials needed | The provider's owner or administrator credential, used interactively (`psql` or the console), direct endpoint. Never stored in the repository or given to the API, worker or migration step |
| Idempotent | Yes: safe to run repeatedly; a second run changes nothing |
| Transactional | Yes: one transaction (role creation and grants are transactional in PostgreSQL). A failure changes nothing |
| Passwords | Set after provisioning by the administrator with `\password <role>` or the provider console; **never** in scripts, commits, tickets, logs or chat. Stored only in the secret store and developers' local `backend/.env` |
| Rotation | New password, update the secret store, redeploy, confirm the old password fails. On staff changes, on any exposure, and on a schedule (Q7) |
| Verifying ownership and privileges | `verify.sql` (read-only) plus the permission tests (section 8) |
| Recovery | A wrong grant: re-run `provision.sql` (database-level) or a forward migration (table-level). Lost password: set a new one. Development-only teardown (`teardown-dev.sql`): revoke grants, move ownership back to the administrator, drop the roles only if they own nothing; never in production without Mohan's written approval; drops no data |

**Hand-over**: set each environment's `DATABASE_URL` (pooled, `hfa_app`), `MIGRATION_DATABASE_URL`
(direct, `hfa_migrations`), the worker's URL (direct, `hfa_worker`, ST1-017) and, if approved,
`EXPECTED_DATABASE_ID`. Then run `pnpm db:status` from the release step and confirm it reports
`target: Same logical database/environment verified` and `roles: separate`.

**Connection responsibilities**

| Process | Variable | Role | Endpoint |
| --- | --- | --- | --- |
| API server | `DATABASE_URL` | `hfa_app` | pooled |
| Worker (ST1-017) | `WORKER_DATABASE_URL` (proposed) | `hfa_worker` | direct |
| Migration release step | `MIGRATION_DATABASE_URL`, plus `DATABASE_URL` (read-only identity probe) and `EXPECTED_DATABASE_ID` | `hfa_migrations` | direct |
| Provisioning | administrator credential, interactive only | administrator | direct |

The API and worker never receive `MIGRATION_DATABASE_URL` or any administrator credential. The
production API refuses to start if `MIGRATION_DATABASE_URL` is present (ST1-003).

## 6. Database marker (proposal; requires Mohan's approval)

ST1-003's migration step can prove the same **logical** database/environment only with a marker that
both connections report. Without it, production migrations refuse (`identity_unverified`).

| Item | Proposal |
| --- | --- |
| What | A database-level setting `hfa.database_id` holding a random UUID, unique per logical environment |
| Set or changed by | The administrator only: `ALTER DATABASE <db> SET hfa.database_id = '<uuid>'` (`mark-database.sql`). **PostgreSQL 15+ requires a superuser or a role granted `GRANT SET ON PARAMETER hfa.database_id`** (observed on the disposable test cluster). None of the three application roles may set it |
| Read by | All three roles: `current_setting('hfa.database_id', true)` |
| Expected value | Each environment's release step has `EXPECTED_DATABASE_ID` (not secret). Both the migration connection and the application connection must report exactly that value; comparing them only with each other is not enough |
| Branch, restore, clone | **The copy must be re-marked with a new UUID and verified with `verify.sql` before any process uses it.** Until then it carries the parent's marker (cluster copies) or none (`CREATE DATABASE ... TEMPLATE`, which does not copy database settings; observed), and the ST1-003 check refuses it |
| Duplicates | **Cannot be detected from the two connections alone.** Uniqueness is guaranteed only by this procedure; `verify.sql` lists the marker (and a Neon branch identifier if one is readable, **[Verify]**) so a reviewer can spot duplicates |
| Recovery | Missing or wrong marker: the administrator re-runs `mark-database.sql` and updates `EXPECTED_DATABASE_ID`. Re-marking is always explicit, never automatic |
| What it proves | The same logical database/environment. Never the same physical server |

## 7. Neon open questions

All **[Verify]**; none has been checked, and no Neon connection is authorised by this specification.

1. Whether roles must be created through the console or API, or by SQL `CREATE ROLE`.
2. Whether the Neon owner role can run `CREATE ROLE`, `ALTER DATABASE ... SET` and
   `GRANT SET ON PARAMETER hfa.database_id`.
3. Whether a database-level setting is visible through Neon's pooler.
4. Whether pooled and direct endpoints of one branch report the same `system_identifier`, and whether
   different branches do.
5. Whether ordinary roles may execute `pg_control_system()`.
6. Whether a branch or timeline identifier is readable by ordinary roles.
7. How the marker behaves on branch creation and restore (expected: copied, so must be regenerated).

The read-only checks that would settle most of these are listed in `docs/database-migrations.md`
(section "Neon: unverified behaviour"); they need Mohan's separate authorisation.

## 8. Tests

On a disposable local cluster (never the existing PostgreSQL service, never Neon), provisioned with
`provision.sql`, with fixture migrations applied as `hfa_migrations`, each check run **as the role
under test**:

**Positive**

| # | As | Action | Expect |
| --- | --- | --- | --- |
| P1 | `hfa_migrations` | `pnpm db:migrate` on fixture migrations | Success; history table and objects owned by `hfa_migrations` |
| P2 | `hfa_app` | `SELECT`/`INSERT`/`UPDATE`/`DELETE` on a granted table | Success |
| P3 | `hfa_app` | Insert using the table's sequence | Success |
| P4 | `hfa_worker` | DML on a table granted to it | Success |
| P5 | each role | `select session_user, current_user` | Its own name |
| P6 | release step | ST1-003 identity check | `Same logical database/environment verified`, `roles: separate` |
| P7 | administrator | Run `provision.sql` again | Success; `verify.sql` output unchanged |
| P8 | each role | Read `hfa.database_id` (if approved) | The same marker |
| P9 | administrator | Copy a database, then run the ST1-003 check before and after re-marking | Refused before, verified after |

**Negative**

| # | As | Action | Expect |
| --- | --- | --- | --- |
| N1 | `hfa_app` | `CREATE TABLE` in the application schema and in `public` | `42501` |
| N2 | `hfa_app` | `CREATE SCHEMA`, `CREATE INDEX`, `CREATE FUNCTION`, `CREATE TEMP TABLE` | `42501` |
| N3 | `hfa_app` | `ALTER TABLE`, `DROP TABLE`, `TRUNCATE`, `COMMENT ON TABLE`, `CREATE TRIGGER`, a foreign key referencing a table (`REFERENCES`) | refused |
| N4 | `hfa_app` | `SELECT` on a table not granted | `42501` |
| N5 | `hfa_app`, `hfa_worker` | Read or write `drizzle.__drizzle_migrations` | `42501` |
| N6 | `hfa_app` | `SET ROLE hfa_migrations`, `CREATE ROLE`, `CREATE DATABASE` | refused |
| N7 | catalog | `pg_roles` attributes for all three roles | no `SUPERUSER`, `CREATEDB`, `CREATEROLE`, `REPLICATION`, `BYPASSRLS` |
| N8 | `hfa_worker` | N1-N6 equivalents; DML on a table not granted to it | refused |
| N9 | migration step | Run with `MIGRATION_DATABASE_URL` set to the `hfa_app` credential | fails (permission denied creating migration objects, or `role_conflict` in production) |
| N10 | any role | Execute a fixture function not explicitly granted | `42501` |
| N11 | catalog | Any object in the application, `drizzle` or queue schemas not owned by `hfa_migrations` | none |
| N12 | catalog | Real grants vs the permissions manifest | exact match |
| N13 | `hfa_app`, `hfa_worker`, `hfa_migrations` | `ALTER DATABASE ... SET hfa.database_id` (if approved) | refused |
| N14 | repository | Secret scan of the diff, test output and docs | no passwords or connection strings |

**Evidence required**: the exact commands, the Jest summary with **0 skipped**, the `verify.sql` output
(no secrets) and the secret-scan result.

## 9. Acceptance criteria

1. **AC1**: `hfa_migrations`, `hfa_app` and `hfa_worker` exist in development with `LOGIN` and without
   `SUPERUSER`, `CREATEDB`, `CREATEROLE`, `REPLICATION` or `BYPASSRLS` (N7).
2. **AC2**: no role is a member of another (`pg_auth_members`), so the app and worker cannot switch to
   the migrations role (N6).
3. **AC3**: `PUBLIC` has no `CONNECT` or `TEMPORARY` on the database and no `CREATE` or `USAGE` on
   `public` (`verify.sql`).
4. **AC4**: the application schema, the `drizzle` schema and all objects in them are owned by
   `hfa_migrations` (P1, N11).
5. **AC5**: `hfa_app` cannot run any DDL, `TRUNCATE`, `REFERENCES` or `TRIGGER` operation, or create
   objects anywhere (N1-N3, N6).
6. **AC6**: `hfa_app` and `hfa_worker` have DML only on the tables listed for them in the permissions
   manifest; real grants match it exactly (P2-P4, N4, N8, N12). Worker entries are provisional until
   ST1-017 is approved.
7. **AC7**: neither `hfa_app` nor `hfa_worker` can access the migration history (N5).
8. **AC8**: migrations succeed only as `hfa_migrations`; with the application credential they fail
   (P1, N9).
9. **AC9**: functions are not executable by `PUBLIC` by default (N10).
10. **AC10**: `provision.sql` is idempotent and transactional (P7, plus an injected-failure test that
    changes nothing).
11. **AC11**: in development, the ST1-003 identity check reports a verified target and separate roles
    with no warnings (P6).
12. **AC12**: no password or connection string appears in any committed file, log, test output or
    document (N14).
13. **AC13** (if the marker is approved): each environment has a unique marker equal to its
    `EXPECTED_DATABASE_ID`; only the administrator can set it (N13); the branch, restore and clone
    procedure re-marks and verifies before use (P9).
14. **AC14**: the runbook covers provisioning, passwords, rotation, the marker, development teardown
    and the Neon-specific steps, and Mohan has reviewed it.
15. **AC15**: provisioning is complete and approved before ST1-004 starts, and ST1-004's first
    migration includes grants and a manifest update.
16. **AC16**: Mohan approves the design (including Q1-Q7 and the marker) before implementation and the
    result before merge.

## 10. Open design questions (each needs Mohan's decision)

### Q1. Public schema or a dedicated application schema?

- **Problem**: `public` is created by default with broad default privileges; mixing application tables
  there with extensions and defaults makes privileges harder to reason about.
- **Options**: (a) keep tables in `public`, locked down; (b) a dedicated schema (e.g. `hfa`) owned by
  `hfa_migrations`, with `public` locked down.
- **Recommendation**: (b).
- **Risks**: (b) needs `search_path` and Drizzle schema configuration and affects every table name;
  (a) relies on keeping `public` hardened forever.
- **Dependency**: ST1-004 (hard to change afterwards), ST1-007 (RLS), Better Auth (Q3).
- **Decision required**: which schema holds application tables.

### Q2. Explicit per-table grants or default privileges?

- **Problem**: new tables need privileges for the app and worker.
- **Options**: (a) explicit `GRANT` in each migration, checked by the permissions manifest test;
  (b) `ALTER DEFAULT PRIVILEGES` granting DML on every future table.
- **Recommendation**: (a).
- **Risks**: (a) is more work per migration and a forgotten grant breaks a feature (caught by the
  test); (b) silently exposes every new table, including sensitive ones, to the app.
- **Dependency**: ST1-004 onwards; ST1-007.
- **Decision required**: per-table grants or default privileges.

### Q3. Better Auth table ownership and access role (OQ-37)

- **Problem**: authentication tables have a different sensitivity and access pattern.
- **Options**: (a) owned by `hfa_migrations` (generated into Drizzle migrations), `hfa_app` granted only
  what Better Auth needs; (b) a separate auth role and schema.
- **Recommendation**: (a), with the exact grants confirmed against Better Auth's queries.
- **Risks**: (a) gives the app role access to credential tables; (b) adds a fourth role and
  connection.
- **Dependency**: Better Auth integration task, ST1-006 (whether these tables are under RLS).
- **Decision required**: owner and access role for Better Auth tables.

### Q4. Worker cross-user jobs and the RLS boundary (OQ-38)

- **Problem**: jobs such as account deletion or asset purging act across users.
- **Options**: (a) `hfa_worker` without `BYPASSRLS`, setting the user context per job; (b) narrowly
  scoped security-definer functions for cross-user operations; (c) `BYPASSRLS` for the worker.
- **Recommendation**: ST1-003A provisions `hfa_worker` **without** `BYPASSRLS`; ST1-006/007 choose
  between (a) and (b). (c) is not recommended.
- **Risks**: (c) removes RLS protection for all worker queries; (a) and (b) need careful design.
- **Dependency**: ST1-006, ST1-007, ST1-017.
- **Decision required**: confirm no `BYPASSRLS` for the worker in ST1-003A.

### Q5. Neon role provisioning and administrative capabilities

- **Problem**: provisioning depends on what Neon allows (section 7, all **[Verify]**).
- **Options**: (a) SQL `CREATE ROLE` and grants with the owner role; (b) roles created in the console or
  API, then SQL for attributes and grants.
- **Recommendation**: decide after the read-only checks are authorised and run; the script supports
  both.
- **Risks**: if the owner role cannot `GRANT SET ON PARAMETER`, the marker cannot be set by SQL and an
  alternative (provider support or a different marker design) is needed.
- **Dependency**: Mohan's authorisation of the read-only Neon checks.
- **Decision required**: authorise the checks, then the provisioning method.

### Q6. Job-queue (pg-boss) schema ownership and worker permissions

- **Problem**: pg-boss (ADR-007, likely) normally creates and migrates its own schema, which would
  require `CREATE` for the worker.
- **Options**: (a) the migrations role pre-creates the queue schema and pg-boss runs without its own
  schema creation, if supported; (b) the worker gets `CREATE` on the queue schema only.
- **Recommendation**: (a), **[Verify]** pg-boss support, together with spike 3.
- **Risks**: (b) weakens the boundary for the worker; (a) may not be supported by the chosen version.
- **Dependency**: ST1-017, spike 3.
- **Decision required**: queue schema owner and worker privileges on it.

### Q7. Administrator credential ownership and password rotation

- **Problem**: someone must hold the administrator credential and rotate passwords.
- **Options**: (a) Mohan holds it; (b) a named delegate; rotation (i) on events only, (ii) on events and
  on a schedule.
- **Recommendation**: Mohan or a named delegate; rotate on staff changes, on any exposure, and at least
  every 90 days.
- **Risks**: a single holder is a bottleneck; a shared credential weakens accountability.
- **Dependency**: none technical.
- **Decision required**: holder and rotation policy.

### Database marker

- **Problem**: without a marker, the ST1-003 migration step cannot prove the same logical
  database/environment, so production migrations refuse.
- **Options**: (a) the `hfa.database_id` marker with `EXPECTED_DATABASE_ID` (section 6); (b) a Neon
  branch identifier, if readable (**[Verify]**); (c) both.
- **Recommendation**: (a), adding (b) if the Neon check shows it is available.
- **Risks**: duplicates cannot be detected automatically; the procedure must re-mark copies.
- **Dependency**: Q5, ST1-003 production migrations.
- **Decision required**: adopt the marker, and confirm the "re-mark after copy" procedure.

## 11. Decisions Mohan must make

1. Approve or amend this specification (required before any provisioning).
2. Q1-Q7 above.
3. The database marker proposal and its re-marking procedure.
4. Authorise the read-only Neon checks (or decide not to).
5. Confirm the proposed role names, connection limits and the `WORKER_DATABASE_URL` name.
6. Any exception to the application role's prohibited privileges (none is proposed).
