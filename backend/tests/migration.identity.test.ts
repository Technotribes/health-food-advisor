import path from "node:path";
import type { MigrationConfig } from "../src/config/migration";
import {
  decideIdentity,
  evaluateTarget,
  IDENTITY_SQL,
  probeApplicationIdentity,
  readConnectionIdentity,
  rolesOverlap,
  verifyIdentity,
  WARNINGS,
  type ConnectionIdentity,
} from "../src/db/migrations/identity";
import { getMigrationStatus, MIGRATION_SQL, MigrationError, runMigrations } from "../src/db/migrations/runner";
import { devConfig, FakeMigrationClient, pgError } from "./helpers/fake-migration-client";

const VALID = path.join(__dirname, "fixtures", "migrations", "valid");
const DATABASE_ID = "1f0c3a52-7a9e-4c1b-9d0e-2b7f5a6c8d90";
const OTHER_ID = "9b8a7c6d-0000-4000-8000-000000000001";
const APP_SECRET = "synthetic-app-secret-555";
const appConnection = { connectionString: `postgresql://synthetic_app:${APP_SECRET}@db.example.test:5432/hfa_test` };
const permissionDenied = () => pgError("42501", "permission denied for function pg_control_system");

const config = (overrides: Partial<MigrationConfig> = {}): MigrationConfig => ({
  ...devConfig,
  app: appConnection,
  ...overrides,
});
const production = (overrides: Partial<MigrationConfig> = {}) =>
  config({ isProduction: true, expectedDatabaseId: DATABASE_ID, ...overrides });

const identity = (overrides: Partial<ConnectionIdentity> = {}): ConnectionIdentity => ({
  loginRole: "hfa_migrations",
  effectiveRole: "hfa_migrations",
  database: "hfa_test",
  cluster: "7400000000000000001",
  marker: { state: "present", value: DATABASE_ID },
  ...overrides,
});

/** Migration and application fake clients that pass every check by default. */
function clients() {
  const migration = new FakeMigrationClient({ marker: DATABASE_ID });
  const app = new FakeMigrationClient({ loginRole: "app", effectiveRole: "app", marker: DATABASE_ID });
  return { migration, app };
}

const verify = (migration: FakeMigrationClient, app: FakeMigrationClient, cfg: MigrationConfig) =>
  verifyIdentity({ migrationClient: migration, config: cfg, createProbeClient: () => app, queryTimeoutMillis: 50, closeTimeoutMillis: 50 });

const texts = (client: FakeMigrationClient) => client.queries.map((q) => q.text);

async function failure(promise: Promise<unknown>): Promise<MigrationError> {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(MigrationError);
  return error as MigrationError;
}

describe("readConnectionIdentity", () => {
  it("reads login role, effective role, database, cluster identity and marker", async () => {
    const client = new FakeMigrationClient({ loginRole: "login", effectiveRole: "effective", marker: DATABASE_ID });
    expect(await readConnectionIdentity(client, 50)).toEqual({
      loginRole: "login",
      effectiveRole: "effective",
      database: "hfa_test",
      cluster: "7400000000000000001",
      marker: { state: "present", value: DATABASE_ID },
    });
  });

  it("keeps the 64-bit cluster identity as text", async () => {
    const client = new FakeMigrationClient({ cluster: "7400123456789012345" });
    expect((await readConnectionIdentity(client, 50)).cluster).toBe("7400123456789012345");
  });

  it("treats permission denied on pg_control_system() as unknown, not as an error", async () => {
    const client = new FakeMigrationClient({ cluster: permissionDenied() });
    expect((await readConnectionIdentity(client, 50)).cluster).toBeNull();
  });

  it("distinguishes an absent marker from an unreadable one", async () => {
    expect((await readConnectionIdentity(new FakeMigrationClient({ marker: null }), 50)).marker).toEqual({ state: "absent" });
    expect(
      (await readConnectionIdentity(new FakeMigrationClient({ marker: pgError("42501", "permission denied") }), 50)).marker,
    ).toEqual({ state: "unreadable" });
  });

  it("propagates a timeout or broken connection on optional queries", async () => {
    const hung = new FakeMigrationClient();
    hung.hangOn = (text) => text === IDENTITY_SQL.cluster;
    await expect(readConnectionIdentity(hung, 20)).rejects.toThrow("Timed out after 20 ms");

    const broken = new FakeMigrationClient({ marker: new Error("Connection terminated unexpectedly") });
    await expect(readConnectionIdentity(broken, 20)).rejects.toThrow("Connection terminated unexpectedly");
  });
});

describe("evaluateTarget (independent of roles)", () => {
  it("different cluster identities are a definite mismatch, whatever the roles", () => {
    expect(evaluateTarget(identity(), identity({ cluster: "999" }), DATABASE_ID, true)).toEqual({
      outcome: "different",
      reasons: ["different cluster identity"],
    });
  });

  it("different database names are a definite mismatch", () => {
    expect(evaluateTarget(identity(), identity({ database: "other" }), DATABASE_ID, true).outcome).toBe("different");
  });

  it("requires both markers to equal EXPECTED_DATABASE_ID, not merely each other", () => {
    const other = { state: "present", value: OTHER_ID } as const;
    const result = evaluateTarget(identity({ marker: other }), identity({ marker: other }), DATABASE_ID, true);
    expect(result.outcome).toBe("different");
    expect(result.reasons).toEqual([
      "migration connection database marker does not match EXPECTED_DATABASE_ID",
      "application connection database marker does not match EXPECTED_DATABASE_ID",
    ]);
  });

  it("verifies the same logical database/environment only with matching markers and equal lineage", () => {
    expect(evaluateTarget(identity(), identity({ loginRole: "app" }), DATABASE_ID, true)).toEqual({ outcome: "same", reasons: [] });
  });

  it("production: equal lineage and name without markers is unknown, never 'same'", () => {
    const noMarker = { marker: { state: "absent" } as const };
    const result = evaluateTarget(identity(noMarker), identity(noMarker), DATABASE_ID, true);
    expect(result.outcome).toBe("unknown");
    expect(result.reasons).toContain("migration connection database marker is missing");
  });

  it("production: an unreadable marker or cluster identity is unknown", () => {
    expect(evaluateTarget(identity({ marker: { state: "unreadable" } }), identity(), DATABASE_ID, true).outcome).toBe("unknown");
    expect(evaluateTarget(identity({ cluster: null }), identity(), DATABASE_ID, true).outcome).toBe("unknown");
  });

  it("development: equal lineage and name is 'lineage' (live server not proven)", () => {
    const noMarker = { marker: { state: "absent" } as const };
    expect(evaluateTarget(identity(noMarker), identity(noMarker), undefined, false).outcome).toBe("lineage");
  });

  it("development: differing markers without an expected value are still a mismatch", () => {
    const result = evaluateTarget(identity(), identity({ marker: { state: "present", value: OTHER_ID } }), undefined, false);
    expect(result.outcome).toBe("different");
  });

  it("a proven difference wins over missing evidence", () => {
    expect(evaluateTarget(identity({ cluster: null }), identity({ database: "other" }), DATABASE_ID, true).outcome).toBe(
      "different",
    );
  });
});

describe("rolesOverlap (session_user and current_user)", () => {
  const app = (loginRole: string, effectiveRole = loginRole) => identity({ loginRole, effectiveRole });
  it.each([
    ["same login and effective role", identity(), app("hfa_migrations"), true],
    ["app SET ROLE to the migration login", identity(), app("app", "hfa_migrations"), true],
    ["migration SET ROLE to the app login", identity({ effectiveRole: "app" }), app("app"), true],
    ["app login equals the migration effective role", identity({ loginRole: "admin", effectiveRole: "app" }), app("app", "x"), true],
    ["different on both", identity(), app("app"), false],
  ])("%s", (_label, migration, appIdentity, expected) => {
    expect(rolesOverlap(migration, appIdentity)).toBe(expected);
  });
});

describe("decideIdentity", () => {
  const same = { outcome: "same" as const, reasons: [] };

  it("production passes only a verified target with separate roles", () => {
    const result = decideIdentity({ isProduction: true, probe: { state: "verified", identity: identity() }, target: same, role: "separate" });
    expect(result).toEqual({
      target: "same",
      role: "separate",
      targetReasons: [],
      warnings: [],
      refusal: undefined,
      migrationRole: "verified",
    });
  });

  it.each([
    ["unverified app role", { probe: { state: "unverified" as const, reason: "DATABASE_URL is not set" } }, "role_unverified"],
    ["target mismatch", { target: { outcome: "different" as const, reasons: ["different cluster identity"] } }, "target_mismatch"],
    ["target unknown", { target: { outcome: "unknown" as const, reasons: ["x"] } }, "identity_unverified"],
    ["identical roles", { target: same, role: "identical" as const }, "role_conflict"],
    ["membership not checkable", { target: same, role: "unverified" as const }, "role_unverified"],
  ])("production refuses on %s, saying nothing was changed", (_label, input, reason) => {
    const result = decideIdentity({
      isProduction: true,
      probe: { state: "verified", identity: identity() },
      ...input,
    });
    expect(result.refusal?.reason).toBe(reason);
    expect(result.refusal?.message).toMatch(/Nothing was changed$/);
    expect(result.warnings).toEqual([]);
  });

  it.each([
    ["unverified app role", { probe: { state: "unverified" as const, reason: "DATABASE_URL is not set" } }, WARNINGS.appUnverified],
    ["target mismatch", { target: { outcome: "different" as const, reasons: [] } }, WARNINGS.differentTarget],
    ["target unknown", { target: { outcome: "unknown" as const, reasons: [] } }, WARNINGS.unknownTarget],
    ["identical roles", { target: same, role: "identical" as const }, WARNINGS.sameRole],
    ["lineage only", { target: { outcome: "lineage" as const, reasons: [] }, role: "separate" as const }, WARNINGS.lineageOnly],
  ])("development continues on %s with a warning", (_label, input, warning) => {
    const result = decideIdentity({
      isProduction: false,
      probe: { state: "verified", identity: identity() },
      ...input,
    });
    expect(result.refusal).toBeUndefined();
    expect(result.warnings.some((w) => w.startsWith(warning))).toBe(true);
  });

  it("never compares roles unless the target check allows it", () => {
    const result = decideIdentity({
      isProduction: false,
      probe: { state: "verified", identity: identity() },
      target: { outcome: "different", reasons: [] },
      role: "identical",
    });
    expect(result.role).toBe("not_compared");
  });
});

describe("verifyIdentity", () => {
  it("production: separate roles on the verified target pass, and the probe is closed", async () => {
    const { migration, app } = clients();
    const result = await verify(migration, app, production());
    expect(result.refusal).toBeUndefined();
    expect(result.target).toBe("same");
    expect(result.role).toBe("separate");
    expect(app.ended).toBe(true);
    // Membership checked with the app's login/effective and the migration's login/effective roles.
    expect(migration.queries.find((q) => q.text === IDENTITY_SQL.canSwitch)?.values).toEqual([
      "app",
      "app",
      "hfa_migrations",
      "hfa_migrations",
    ]);
  });

  it("production: the same role is a role_conflict", async () => {
    const { migration } = clients();
    const app = new FakeMigrationClient({ marker: DATABASE_ID });
    expect((await verify(migration, app, production())).refusal?.reason).toBe("role_conflict");
  });

  it("production: an app login that can switch to the migration role (SET ROLE) is a role_conflict", async () => {
    const { migration, app } = clients();
    migration.identity.canSwitch = true;
    expect((await verify(migration, app, production())).refusal?.reason).toBe("role_conflict");
  });

  it("production: a membership check refused by the server is role_unverified", async () => {
    const { migration, app } = clients();
    migration.identity.canSwitch = pgError("42704", 'role "app" does not exist');
    expect((await verify(migration, app, production())).refusal?.reason).toBe("role_unverified");
  });

  it("production: pg_control_system() denied on one side means identity_unverified", async () => {
    const { migration, app } = clients();
    app.identity.cluster = permissionDenied();
    expect((await verify(migration, app, production())).refusal?.reason).toBe("identity_unverified");
  });

  it("production: a missing marker is identity_unverified; a wrong one is target_mismatch", async () => {
    const missing = clients();
    missing.app.identity.marker = null;
    expect((await verify(missing.migration, missing.app, production())).refusal?.reason).toBe("identity_unverified");

    const wrong = clients();
    wrong.app.identity.marker = OTHER_ID;
    expect((await verify(wrong.migration, wrong.app, production())).refusal?.reason).toBe("target_mismatch");
  });

  it("production: different clusters are a target_mismatch even with different roles", async () => {
    const { migration, app } = clients();
    app.identity.cluster = "123";
    const result = await verify(migration, app, production());
    expect(result.refusal?.reason).toBe("target_mismatch");
    expect(texts(migration)).not.toContain(IDENTITY_SQL.canSwitch);
  });

  it("production: DATABASE_URL absent or the probe failing is role_unverified", async () => {
    const { migration } = clients();
    expect((await verify(migration, new FakeMigrationClient(), production({ app: undefined }))).refusal?.reason).toBe("role_unverified");

    const failing = new FakeMigrationClient();
    failing.connectError = Object.assign(new Error(`password authentication failed ${APP_SECRET}`), { code: "28P01" });
    const result = await verify(migration, failing, production());
    expect(result.refusal?.reason).toBe("role_unverified");
    expect(result.refusal?.message).toContain("PostgreSQL rejected the credentials: check the user and password in DATABASE_URL");
    expect(result.refusal?.message).not.toContain(APP_SECRET);
    expect(failing.ended).toBe(true);
  });

  it("development: identical roles continue with the same-role warning", async () => {
    const migration = new FakeMigrationClient();
    const app = new FakeMigrationClient();
    const result = await verify(migration, app, config());
    expect(result.refusal).toBeUndefined();
    expect(result.role).toBe("identical");
    expect(result.warnings).toEqual([WARNINGS.lineageOnly, WARNINGS.sameRole]);
  });

  it("a failing migration-side identity query is fatal (the run cannot continue)", async () => {
    const { migration, app } = clients();
    migration.failOn = (text) => (text === IDENTITY_SQL.roles ? pgError("57P01", "terminating connection") : undefined);
    const error = await failure(verify(migration, app, config()));
    expect(error.reason).toBe("connection");
  });

  it("a hung migration-side identity query is fatal", async () => {
    const { migration, app } = clients();
    migration.hangOn = (text) => text === IDENTITY_SQL.marker;
    const error = await failure(verify(migration, app, config()));
    expect(error.reason).toBe("connection");
    expect(error.message).toContain("did not respond");
  });

  it("messages never contain role names, identifiers or marker values", async () => {
    const { migration, app } = clients();
    app.identity.marker = OTHER_ID;
    app.identity.cluster = "123456789";
    const message = (await verify(migration, app, production())).refusal?.message ?? "";
    for (const value of ["hfa_migrations", "app\"", OTHER_ID, DATABASE_ID, "123456789", "7400000000000000001"]) {
      expect(message).not.toContain(value);
    }
  });
});

describe("probeApplicationIdentity cleanup", () => {
  const probe = (app: FakeMigrationClient, closeMillis = 30) =>
    probeApplicationIdentity(config(), () => app, undefined, { queryMillis: 30, closeMillis });

  it.each([
    ["successful verification", (_c: FakeMigrationClient) => undefined, "verified"],
    ["failed connect", (c: FakeMigrationClient) => { c.connectError = new Error("connect ECONNREFUSED"); }, "unverified"],
    ["hung connect", (c: FakeMigrationClient) => { c.connectHangs = true; }, "unverified"],
    ["query error", (c: FakeMigrationClient) => { c.failOn = () => pgError("42501", "permission denied"); }, "unverified"],
    ["hung query", (c: FakeMigrationClient) => { c.hangOn = (t) => t === IDENTITY_SQL.roles; }, "unverified"],
  ])("closes the probe after %s", async (_label, arrange, state) => {
    const app = new FakeMigrationClient();
    arrange(app);
    expect((await probe(app)).state).toBe(state);
    expect(app.endCalls).toBe(1);
  });

  it("does not hang when closing the probe hangs, and still returns the probe result", async () => {
    const app = new FakeMigrationClient();
    app.endBehaviour = "hang";
    expect((await probe(app)).state).toBe("verified");
  });
});

describe("runner integration of the identity check (fake clients)", () => {
  function run(mode: "migrate" | "status", migration: FakeMigrationClient, app: FakeMigrationClient, cfg: MigrationConfig) {
    const logger = { info: jest.fn(), error: jest.fn() };
    const options = {
      config: cfg,
      migrationsFolder: VALID,
      logger,
      createClient: () => migration,
      createProbeClient: () => app,
      lockRetryMillis: 10,
      identityTimeoutMillis: 30,
      closeTimeoutMillis: 30,
    };
    return { logger, promise: mode === "migrate" ? runMigrations(options) : getMigrationStatus(options) };
  }
  const beforeIdentity = [MIGRATION_SQL.tryLock, MIGRATION_SQL.historyExists, MIGRATION_SQL.readHistory, "BEGIN"];

  it.each(["migrate", "status"] as const)(
    "%s: a production refusal happens before any lock, history read or BEGIN, and closes both connections",
    async (mode) => {
      const { migration } = clients();
      const app = new FakeMigrationClient({ marker: DATABASE_ID }); // same role
      const error = await failure(run(mode, migration, app, production()).promise);
      expect(error.reason).toBe("role_conflict");
      for (const text of beforeIdentity) expect(texts(migration)).not.toContain(text);
      expect(migration.ended).toBe(true);
      expect(app.ended).toBe(true);
    },
  );

  it("a failed probe does not leak the migration connection", async () => {
    const { migration } = clients();
    const app = new FakeMigrationClient();
    app.connectError = new Error("connect ECONNREFUSED");
    await failure(run("migrate", migration, app, production()).promise);
    expect(migration.endCalls).toBe(1);
    expect(app.endCalls).toBe(1);
  });

  it("a hung migration-side identity query stops the run and closes the connection", async () => {
    const { migration, app } = clients();
    migration.hangOn = (text) => text === IDENTITY_SQL.cluster;
    const error = await failure(run("migrate", migration, app, config()).promise);
    expect(error.reason).toBe("connection");
    expect(migration.endCalls).toBe(1);
    expect(texts(migration)).not.toContain(MIGRATION_SQL.tryLock);
  });

  it("cleanup that hangs or fails never replaces the original error", async () => {
    for (const behaviour of ["hang", "reject"] as const) {
      const { migration } = clients();
      const app = new FakeMigrationClient({ marker: DATABASE_ID });
      migration.endBehaviour = behaviour;
      const { promise, logger } = run("migrate", migration, app, production());
      const error = await failure(promise);
      expect(error.reason).toBe("role_conflict");
      expect(logger.info).toHaveBeenCalledWith("[migrations] warning: a database connection did not close cleanly");
    }
  });

  it("a failure after the lock releases it once, then closes the connection", async () => {
    const { migration, app } = clients();
    migration.failOn = (text) => (text === MIGRATION_SQL.historyExists ? pgError("42501", "permission denied") : undefined);
    await failure(run("migrate", migration, app, production()).promise);
    expect(texts(migration).filter((t) => t === MIGRATION_SQL.unlock)).toHaveLength(1);
    expect(migration.endCalls).toBe(1);
  });

  it("development: identical roles still migrate, with the warning logged", async () => {
    const migration = new FakeMigrationClient();
    const app = new FakeMigrationClient();
    const { promise, logger } = run("migrate", migration, app, config());
    const result = (await promise) as Awaited<ReturnType<typeof runMigrations>>;
    expect(result.applied).toHaveLength(3);
    expect(logger.info).toHaveBeenCalledWith(`[migrations] ${WARNINGS.sameRole}`);
  });

  it("status reports the identity result, read-only", async () => {
    const { migration, app } = clients();
    const status = (await run("status", migration, app, production()).promise) as Awaited<ReturnType<typeof getMigrationStatus>>;
    expect(status.identity.target).toBe("same");
    expect(status.identity.role).toBe("separate");
    expect(texts(migration)).not.toContain(MIGRATION_SQL.tryLock);
    expect(texts(migration)).not.toContain("BEGIN");
  });
});

describe("exact migration login role (hfa_migrations)", () => {
  const unrelated = [
    ["an unrelated privileged login (superuser-style name)", { loginRole: "postgres", effectiveRole: "postgres" }],
    ["the provider owner role", { loginRole: "provider_owner_role", effectiveRole: "provider_owner_role" }],
    ["a role that merely differs from hfa_app", { loginRole: "hfa_admin", effectiveRole: "hfa_admin" }],
    ["hfa_migrations login with SET ROLE to another role", { loginRole: "hfa_migrations", effectiveRole: "postgres" }],
    ["another login with SET ROLE to hfa_migrations", { loginRole: "postgres", effectiveRole: "hfa_migrations" }],
  ] as const;

  it.each(unrelated)("production rejects %s before opening the application probe", async (_label, roles) => {
    const { app } = clients();
    const migration = new FakeMigrationClient({ ...roles, marker: DATABASE_ID });
    let probeOpened = false;
    const result = await verifyIdentity({
      migrationClient: migration,
      config: production(),
      createProbeClient: () => {
        probeOpened = true;
        return app;
      },
      queryTimeoutMillis: 50,
      closeTimeoutMillis: 50,
    });

    expect(result.refusal?.reason).toBe("migration_role_invalid");
    expect(result.refusal?.message).toBe(
      "The migration connection must log in as hfa_migrations with no SET ROLE (session_user and current_user both hfa_migrations); it does not. Nothing was changed",
    );
    expect(result.migrationRole).toBe("unexpected");
    expect(probeOpened).toBe(false);
    expect(texts(migration)).not.toContain(IDENTITY_SQL.canSwitch);
    // The actual (unrelated) role name is never echoed.
    expect(result.refusal?.message).not.toContain(roles.loginRole === "hfa_migrations" ? roles.effectiveRole : roles.loginRole);
  });

  it("production accepts exactly hfa_migrations, and still runs the membership (SET ROLE) check", async () => {
    const { migration, app } = clients();
    const result = await verify(migration, app, production());
    expect(result.refusal).toBeUndefined();
    expect(result.migrationRole).toBe("verified");
    expect(texts(migration)).toContain(IDENTITY_SQL.canSwitch);
  });

  it("production still refuses hfa_migrations when the app login can switch to it", async () => {
    const { migration, app } = clients();
    migration.identity.canSwitch = true;
    const result = await verify(migration, app, production());
    expect(result.migrationRole).toBe("verified");
    expect(result.refusal?.reason).toBe("role_conflict");
  });

  it("production refuses through runMigrations and getMigrationStatus alike, before any lock or history read", async () => {
    for (const run of [runMigrations, getMigrationStatus]) {
      const { app } = clients();
      const migration = new FakeMigrationClient({ loginRole: "postgres", effectiveRole: "postgres", marker: DATABASE_ID });
      const error = await failure(
        run({
          config: production(),
          migrationsFolder: VALID,
          createClient: () => migration,
          createProbeClient: () => app,
          identityTimeoutMillis: 30,
          closeTimeoutMillis: 30,
        }),
      );
      expect(error.reason).toBe("migration_role_invalid");
      expect(texts(migration)).not.toContain(MIGRATION_SQL.tryLock);
      expect(texts(migration)).not.toContain(MIGRATION_SQL.historyExists);
      expect(migration.ended).toBe(true);
      expect(app.connectCalls).toBe(0);
    }
  });

  it("development continues with an unexpected migration role, with a warning", async () => {
    const migration = new FakeMigrationClient({ loginRole: "provider_owner_role", effectiveRole: "provider_owner_role" });
    const app = new FakeMigrationClient({ loginRole: "app", effectiveRole: "app" });
    const result = await verify(migration, app, config());
    expect(result.refusal).toBeUndefined();
    expect(result.migrationRole).toBe("unexpected");
    expect(result.warnings[0]).toBe(WARNINGS.migrationRole);
  });
});
