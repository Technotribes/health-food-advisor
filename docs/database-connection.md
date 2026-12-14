# Database Connection (ST1-002)

How the HFA backend connects to PostgreSQL. Status: **implemented, pending Mohan's review**.
The success path was verified against the approved NeonDB development database on 2026-12-08: both
integration tests ran and passed (see [Verified Neon result](#verified-neon-result)).

## Approach

| Item | Choice | Basis |
| --- | --- | --- |
| Database | PostgreSQL on **NeonDB** | AD-01; Spec v1.2 via `database-schema-mapping.md` §4 |
| ORM | **Drizzle ORM** (`drizzle-orm`) | AD-02; ADR-003 |
| Driver | **node-postgres** (`pg`) via `drizzle-orm/node-postgres` | Chosen for ST1-002 (the architecture does not name a driver). Provisionally approved by Mohan Kumar for ST1-002; final approval remains subject to PR review. |
| Connections | One `pg.Pool` per process, shared by everything | ST1-002 |

**Why `pg`:**
- It supports the interactive transactions needed for `SET LOCAL app.user_id` (RLS-03).
- It works with both Neon's pooled and direct endpoints.
- It is the driver used by pg-boss, the likely job queue (ADR-007), so the API and the worker can share one driver.

Code:

| File | Purpose |
| --- | --- |
| `backend/src/config/database.ts` | Reads and validates the settings (`loadDatabaseConfig`) |
| `backend/src/db/client.ts` | Pool and Drizzle lifecycle: `initDatabase`, `getDatabase`, `pingDatabase`, `closeDatabase` |
| `backend/src/db/index.ts` | Public entry point: import from `src/db` |
| `backend/src/index.ts` | Startup: checks the database before listening, then calls `startServer` and wires `SIGINT` / `SIGTERM` to its shutdown |
| `backend/src/bootstrap/server.ts` | `startServer`: starts the HTTP server, handles its `error` event and provides the graceful shutdown |

## Environment variables

| Variable | Required | Default | Rules |
| --- | --- | --- | --- |
| `DATABASE_URL` | **Yes, in every environment** | none | `postgres://` or `postgresql://`, with user, host and database name. In production it must request TLS (`sslmode=verify-full`, `verify-ca` or `require`) and must not point at `localhost` / `127.0.0.1` / `::1` |
| `DATABASE_POOL_MAX` | No | `10` | Whole number, 1–100 |
| `DATABASE_CONNECT_TIMEOUT_MS` | No | `10000` | Whole number, 1000–60000 |
| `DATABASE_IDLE_TIMEOUT_MS` | No | `10000` | Whole number, 1000–600000 |
| `MIGRATION_DATABASE_URL` | **Must never be set for the API** (any environment) | — | Never read by the application. If it is present at all, in any environment, the application refuses to start. Only its presence is checked; its value is never read or validated. It belongs in `backend/.env.migrations` (migration commands only). See [database-migrations.md](database-migrations.md#database-roles-and-credentials) |

`NODE_ENV=production` turns on the production rules. There is **no default connection URL** in any
environment, so production can never fall back to a development database. The pool defaults are
provisional (the `pg` defaults, plus a connect timeout so a dead host cannot hang startup). Tune them
after spike 3.

`DATABASE_URL` contains the password. It belongs only in `backend/.env` (ignored by git) or the host's
secret manager, never in source control, logs or tickets.

**Migration credentials are separate (ST1-003).** The application uses only `DATABASE_URL`; it never
falls back to, reads or receives `MIGRATION_DATABASE_URL`, which belongs to the separate migration
process and its own settings file (`backend/.env.migrations`). Once ST1-003A provisions the roles,
`DATABASE_URL` must use the `hfa_app` role, which has no schema-changing privileges. In production the
migration process verifies, from PostgreSQL itself, that its login is exactly `hfa_migrations` and
that it is separate from the application's role (see
[database-migrations.md](database-migrations.md#identity-verification)).

## Development setup

The API and the migration process are **configured and run separately, including in development**.
Each has its own git-ignored settings file, and no script loads both.

**API process** (`backend/.env`):

1. Get the connection string for the **approved Neon development database** through a secure channel. Never use production.
2. Copy `backend/.env.example` to `backend/.env` and set `DATABASE_URL`. Use `sslmode=verify-full`.
   **Do not put `MIGRATION_DATABASE_URL` in this file:** the API refuses to start if it is present.
3. Start the API with `pnpm dev` or `pnpm start` (from `backend/`). Both load only `backend/.env`. The log shows
   `[database] connected (database "…", TLS on, pool max 10, …)`. It never prints the host, user or password.

**Migration process** (`backend/.env.migrations`):

1. Copy `backend/.env.migrations.example` to `backend/.env.migrations`.
2. Set `MIGRATION_DATABASE_URL` (direct endpoint, migrations role) and, to let the role check run,
   the application's `DATABASE_URL` (read only by the migration process's identity probe).
3. Run `pnpm db:status` or `pnpm db:migrate` (from `backend/`). These load only `backend/.env.migrations`.
   See [database-migrations.md](database-migrations.md#configuration).

If `DATABASE_URL` is missing or wrong, the server exits with code 1 and a one-line reason (see below).

## How it works

### Initialisation and startup validation

`initDatabase()` is called once by `src/index.ts`, before the HTTP server starts listening:

1. **Validate the configuration** (`loadDatabaseConfig`). Every problem is collected and reported at once as a `DatabaseConfigError`.
2. **Create the pool** (`new pg.Pool`). If this fails, it throws `DatabaseConnectionError` with reason `pool_init`.
3. **Prove the database answers** with `select 1`. If that fails, the pool is closed again and a `DatabaseConnectionError` is thrown.
4. Wrap the pool with Drizzle and keep it for `getDatabase()`.

If any step fails, `src/index.ts` prints `Database startup check failed: <reason>` and exits with code 1,
so the server never runs without a working database. Repeated or concurrent calls to `initDatabase()`
share one pool.

Other modules use `getDatabase()`, which throws if initialisation has not succeeded. `pingDatabase()`
runs `select 1` on the open pool, for the readiness endpoint in ST1-010.

### Pooling

- **One pool per process.** No module may create its own `Pool` or `Client`.
- The pool opens connections on demand, up to `DATABASE_POOL_MAX`, and closes idle ones after `DATABASE_IDLE_TIMEOUT_MS`.
- Drizzle queries check a connection out and return it automatically. Code that calls `pool.connect()` directly (none exists yet) must call `client.release()` in a `finally` block.
- A connection that drops while idle (server restart, network loss) is logged as `[database] idle connection lost (<reason>); it will be replaced`. The process does not crash.
- Queries made while the database is down fail with an error. They never report success.

### Shutdown

`closeDatabase()` ends the pool and waits for checked-out connections to be released. It is safe to
call before initialisation, twice, or concurrently, and it never throws. A failure while closing is
logged. On `SIGINT` / `SIGTERM`, the shutdown from `startServer` (`src/bootstrap/server.ts`) stops the
HTTP server first, then calls `closeDatabase()`, then exits with code 0. If open connections keep the
server alive, it forces exit with code 1 after 10 seconds.

**HTTP server errors:** `startServer` handles the server's `error` event. Any server error, whether
the server failed to start (for example `EADDRINUSE`, port already in use) or failed later, logs
`Server error on port <port> (<error code>); shutting down`, closes the database pool, and exits with
code 1 once the pool is closed. Only the first error triggers this; later errors are ignored. If a
server error occurs while a graceful shutdown is already running, the process still exits with code 1,
never 0.

**For future code:** a new entry point (Fastify in ST1-009, the worker in ST1-017, test harnesses)
must call `initDatabase()` at start and `await closeDatabase()` during its own shutdown, after it stops
accepting work.

## Errors and troubleshooting

Messages never contain the connection URL, host, user name or password. The driver's own error text
is not repeated, because it can contain those values.

| Message (after `Database startup check failed:`) | Reason code | What to check |
| --- | --- | --- |
| `Invalid database configuration: DATABASE_URL is required` | — | `DATABASE_URL` missing from `backend/.env` |
| `… DATABASE_URL is not a valid URL` / `must start with postgres://…` / `must include a …` | — | Format of the connection string |
| `… must enable TLS in production …` | — | Add `sslmode=verify-full` |
| `… must not point at a local database in production` | — | Production is using a development URL |
| `… DATABASE_POOL_MAX must be a whole number between 1 and 100` (and similar) | — | Pool settings |
| `… MIGRATION_DATABASE_URL must not be set in the application's environment (it belongs in .env.migrations, for migration commands only)` | — | Remove it from `backend/.env` (or the API's secret set); put it in `backend/.env.migrations` |
| `PostgreSQL rejected the credentials …` | `invalid_credentials` | User and password; rotated credentials |
| `The database named in DATABASE_URL does not exist` | `database_not_found` | Database name in the URL |
| `Could not reach the PostgreSQL server …` | `unreachable` | Host and port, DNS, whether the server or Neon project is running |
| `Timed out connecting to PostgreSQL after N ms …` | `timeout` | Network access, firewall, Neon cold start; raise `DATABASE_CONNECT_TIMEOUT_MS` if needed |
| `TLS negotiation with PostgreSQL failed …` | `tls` | `sslmode`; the server's TLS support |
| `Could not connect to PostgreSQL (code X)` | `unknown` | Look up the PostgreSQL / Node error code |

**`SECURITY WARNING` about `sslmode=require`:** `pg` 8.x treats `require` as `verify-full` and prints
this warning. Use `sslmode=verify-full` explicitly to avoid it.

## Tests

| File | What it covers |
| --- | --- |
| `backend/tests/database.config.test.ts` | Valid and invalid settings, missing URL, production rules, no secrets in messages |
| `backend/tests/database.client.test.ts` | Pool creation, `select 1` verification, error classification, single pool, idle-connection errors, ping, idempotent shutdown (`pg` and Drizzle mocked) |
| `backend/tests/database.integration.test.ts` | **Opt-in** real-database test. Skipped unless `TEST_DATABASE_URL` is set to the development database |

To run the opt-in test, add `TEST_DATABASE_URL` (the development database URL) to `backend/.env`,
which git ignores, and run `pnpm test:integration`. Do not pass the URL on the command line, because it
would be saved in shell history. Plain `pnpm test` does not load `.env`, so there the test stays
skipped. The test only runs `select 1` and a deliberate wrong-password attempt. It creates no tables and no data.

**A successful exit does not mean the test ran.** If `backend/.env` is missing or `TEST_DATABASE_URL`
is not set, both tests are skipped and `pnpm test:integration` still exits with code 0. Check the Jest
summary: it must read `Tests: 2 passed, 2 total`, with no `skipped` count.

### Verified Neon result

On **2026-12-08**, `pnpm test:integration --verbose` (run from `backend/`) executed both tests against
the approved Neon development database. Result: **2 passed, 0 failed, 0 skipped**.

| Test | Result |
| --- | --- |
| connects, answers select 1 and closes | Passed |
| rejects a wrong password with a safe error | Passed |

The tests are read-only: they run only `select 1` and a connection attempt with a wrong password. They
did not modify database data or schema.

## Limitations and open items

| Item | Status |
| --- | --- |
| Success path (connect, `select 1`, graceful close) against the approved Neon development database | **Verified on 2026-12-08**: 2 passed, 0 failed, 0 skipped (see [Verified Neon result](#verified-neon-result)) |
| Driver choice (`pg`) | Provisionally approved by Mohan Kumar for ST1-002; final approval remains subject to PR review. |
| Pooled vs direct Neon endpoint for the API; the worker uses a direct connection (Spec v1.2: "Direct database connection (not pooled)") | `[Verify]`, spike 3 (V-05, V-07). Decide before ST1-007 / ST1-017 |
| `SET LOCAL app.user_id` through the Neon pooler | `[Verify]`, spike 3. Implemented in ST1-007, not here |
| Database roles (`app`, `worker`, `migrations`) | Specified in ST1-003A (`docs/st1-003a-role-provisioning-spec.md`), pending Mohan's approval; provisioning before ST1-004. Until then `DATABASE_URL` is a development credential; once roles exist it must be the least-privilege `app` role. The boundary is already enforced in configuration and code (ST1-003) |
| Migrations (`drizzle-kit`) and tables | Migration framework: ST1-003, see [database-migrations.md](database-migrations.md). Tables: ST1-004 |
| Legacy Firebase initialisation in `src/index.ts` | Unchanged (AD-07). Removed in later tasks (`database-schema-mapping.md` Appendix A) |
| `channel_binding=require` in Neon's default connection strings | The verified development URL includes it and the connection succeeds. Whether `pg` actually enforces channel binding has **not** been independently verified |
