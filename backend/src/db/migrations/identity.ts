/**
 * Migration-role identity verification (ST1-003). Runs only in the migration
 * process, before any lock, history read or transaction.
 *
 * Two independent checks, both answered by PostgreSQL itself (never by
 * comparing URL strings):
 *
 * 1. Target identity: do the migration connection and the application
 *    connection reach the same logical database/environment?
 *    - `system_identifier` (pg_control_system) identifies cluster *lineage*:
 *      different values prove different clusters, but equal values do not prove
 *      the same live server (replicas, restores and copies share it).
 *    - `current_database()`: different names prove different databases; equal
 *      names prove nothing on their own.
 *    - `hfa.database_id` marker: must equal `EXPECTED_DATABASE_ID` on both
 *      connections. Only this establishes "Same logical database/environment
 *      verified", and only while marker uniqueness is maintained by procedure:
 *      duplicates cannot be detected from the two connections alone.
 *
 * 2. Role separation, compared only once the target check allows it:
 *    `session_user` (login role) and `current_user` (effective role, which can
 *    differ after SET ROLE) on both connections, plus whether the application's
 *    roles are members of (and so can switch to) the migration roles.
 *
 * Production refuses on anything but a verified target with separate roles.
 * Development continues with warnings. Messages never contain role names,
 * URLs, identifiers or marker values.
 */
import { Client } from "pg";
import type { AppProbeConfig, MigrationConfig } from "../../config/migration";
import {
  connectionMessage,
  describeSqlError,
  endQuietly,
  isServerError,
  MigrationError,
  withTimeout,
  type MigrationClient,
  type MigrationFailureReason,
  type MigrationLogger,
} from "./connection";

/**
 * The dedicated migrations login role (ST1-003A, approved name). In production
 * the migration connection's session_user AND current_user must both be
 * exactly this role: any other login, including a privileged one, is refused.
 */
export const MIGRATIONS_ROLE = "hfa_migrations";

/** The database setting holding the marker (set by an administrator; see ST1-003A). */
export const DATABASE_MARKER_SETTING = "hfa.database_id";

/** Per-query limit for identity queries on either connection. */
export const IDENTITY_QUERY_TIMEOUT_MS = 5_000;

export const IDENTITY_SQL = {
  roles:
    "select session_user::text as login_role, current_user::text as effective_role, current_database()::text as database_name",
  cluster: "select system_identifier::text as cluster from pg_control_system()",
  marker: `select current_setting('${DATABASE_MARKER_SETTING}', true) as marker`,
  canSwitch:
    "select (pg_has_role($1, $3, 'MEMBER') or pg_has_role($1, $4, 'MEMBER') or " +
    "pg_has_role($2, $3, 'MEMBER') or pg_has_role($2, $4, 'MEMBER')) as member",
} as const;

export type MarkerReading = { state: "present"; value: string } | { state: "absent" } | { state: "unreadable" };

export interface ConnectionIdentity {
  /** `session_user`: the authenticated login role. */
  loginRole: string;
  /** `current_user`: the effective role. */
  effectiveRole: string;
  /** `current_database()`. */
  database: string;
  /** `system_identifier` as text (64-bit), or null when unreadable. */
  cluster: string | null;
  marker: MarkerReading;
}

export type AppProbeResult =
  | { state: "verified"; identity: ConnectionIdentity }
  | { state: "unverified"; reason: string };

/**
 * same      Same logical database/environment verified (markers equal EXPECTED_DATABASE_ID).
 * lineage   Same cluster lineage and database name only; live server not proven (development).
 * different Proven different cluster, database or marker.
 * unknown   Not enough evidence either way.
 */
export type TargetOutcome = "same" | "lineage" | "different" | "unknown";
export type RoleOutcome = "separate" | "identical" | "unverified" | "not_compared";

export interface IdentityRefusal {
  reason: Extract<
    MigrationFailureReason,
    "role_conflict" | "role_unverified" | "identity_unverified" | "target_mismatch" | "migration_role_invalid"
  >;
  message: string;
}

export interface IdentityResult {
  target: TargetOutcome;
  role: RoleOutcome;
  /** Safe explanations for the target outcome. */
  targetReasons: string[];
  /** Development warnings (empty in production, which refuses instead). */
  warnings: string[];
  /** Set when production must stop. */
  refusal: IdentityRefusal | undefined;
  /** Whether the migration connection is exactly MIGRATIONS_ROLE (session_user and current_user). */
  migrationRole: "verified" | "unexpected";
}

const unchanged = "Nothing was changed";

export const WARNINGS = {
  sameRole:
    "warning: migration and application connections use the same PostgreSQL role, or the application role can switch to the migration role (allowed outside production only; see ST1-003A)",
  differentTarget:
    "warning: migration and application connections do not reach the same logical database/environment; migrations would not change the application's database",
  unknownTarget:
    "warning: could not verify that both connections reach the same logical database/environment, so role separation was not checked",
  lineageOnly:
    "warning: same cluster lineage and database name, but the live server is not proven (no matching database marker)",
  appUnverified: "warning: the application role was not verified",
  migrationRole:
    "warning: the migration connection is not the dedicated hfa_migrations login role (session_user and current_user); allowed outside production only",
} as const;

/** Reads one connection's identity. Server errors on optional parts become "unknown". */
export async function readConnectionIdentity(
  client: MigrationClient,
  timeoutMillis = IDENTITY_QUERY_TIMEOUT_MS,
): Promise<ConnectionIdentity> {
  // Required: any failure here propagates to the caller.
  const { rows } = await withTimeout(client.query(IDENTITY_SQL.roles), timeoutMillis);
  const row = rows[0] ?? {};
  const loginRole = row.login_role;
  const effectiveRole = row.effective_role;
  const database = row.database_name;
  if (typeof loginRole !== "string" || typeof effectiveRole !== "string" || typeof database !== "string") {
    throw new Error("unexpected identity query result");
  }

  // Optional: a server error (e.g. permission denied) means "unknown";
  // a timeout or broken connection propagates.
  let cluster: string | null = null;
  try {
    const result = await withTimeout(client.query(IDENTITY_SQL.cluster), timeoutMillis);
    const value = result.rows[0]?.cluster;
    cluster = typeof value === "string" && value !== "" ? value : null;
  } catch (error) {
    if (!isServerError(error)) throw error;
  }

  let marker: MarkerReading;
  try {
    const result = await withTimeout(client.query(IDENTITY_SQL.marker), timeoutMillis);
    const value = result.rows[0]?.marker;
    marker = typeof value === "string" && value !== "" ? { state: "present", value } : { state: "absent" };
  } catch (error) {
    if (!isServerError(error)) throw error;
    marker = { state: "unreadable" };
  }

  return { loginRole, effectiveRole, database, cluster, marker };
}

const defaultProbeClient = (app: AppProbeConfig, config: MigrationConfig): MigrationClient =>
  new Client({
    connectionString: app.connectionString,
    connectionTimeoutMillis: config.connectionTimeoutMillis,
    application_name: "hfa-migrations-role-check",
    query_timeout: IDENTITY_QUERY_TIMEOUT_MS,
  });

/**
 * Opens a short-lived connection with the application's credentials, reads its
 * identity and always closes it. Never throws: failures become "unverified".
 */
export async function probeApplicationIdentity(
  config: MigrationConfig,
  createProbeClient: (app: AppProbeConfig, config: MigrationConfig) => MigrationClient = defaultProbeClient,
  logger?: MigrationLogger,
  timeouts: { queryMillis?: number; closeMillis?: number } = {},
): Promise<AppProbeResult> {
  const queryMillis = timeouts.queryMillis ?? IDENTITY_QUERY_TIMEOUT_MS;
  if (!config.app) {
    return { state: "unverified", reason: "DATABASE_URL is not set" };
  }
  let client: MigrationClient;
  try {
    client = createProbeClient(config.app, config);
  } catch (error) {
    return { state: "unverified", reason: connectionMessage(error, "DATABASE_URL") };
  }
  client.on("error", () => undefined);
  try {
    try {
      // Bounded by connectionTimeoutMillis in pg; the race also guards injected clients.
      await withTimeout(client.connect(), config.connectionTimeoutMillis + queryMillis);
    } catch (error) {
      return { state: "unverified", reason: connectionMessage(error, "DATABASE_URL", config.connectionTimeoutMillis) };
    }
    try {
      return { state: "verified", identity: await readConnectionIdentity(client, queryMillis) };
    } catch (error) {
      return {
        state: "unverified",
        reason: isServerError(error)
          ? `identity query failed: ${describeSqlError(error)}`
          : "identity query did not complete",
      };
    }
  } finally {
    await endQuietly(client, logger, timeouts.closeMillis);
  }
}

/** The independent target check. Any proven difference wins over missing evidence. */
export function evaluateTarget(
  migration: ConnectionIdentity,
  app: ConnectionIdentity,
  expectedDatabaseId: string | undefined,
  isProduction: boolean,
): { outcome: TargetOutcome; reasons: string[] } {
  const different: string[] = [];
  const missing: string[] = [];

  if (migration.cluster !== null && app.cluster !== null && migration.cluster !== app.cluster) {
    different.push("different cluster identity");
  }
  if (migration.database !== app.database) {
    different.push("different database name");
  }

  const sides = [
    ["migration", migration.marker],
    ["application", app.marker],
  ] as const;
  if (expectedDatabaseId !== undefined) {
    for (const [side, marker] of sides) {
      if (marker.state === "present" && marker.value !== expectedDatabaseId) {
        different.push(`${side} connection database marker does not match EXPECTED_DATABASE_ID`);
      } else if (marker.state !== "present") {
        missing.push(`${side} connection database marker is ${marker.state === "absent" ? "missing" : "unreadable"}`);
      }
    }
  } else if (
    migration.marker.state === "present" &&
    app.marker.state === "present" &&
    migration.marker.value !== app.marker.value
  ) {
    different.push("database markers differ");
  }

  if (migration.cluster === null) missing.push("cluster identity unreadable on the migration connection");
  if (app.cluster === null) missing.push("cluster identity unreadable on the application connection");

  if (different.length > 0) return { outcome: "different", reasons: different };

  const markersVerified =
    expectedDatabaseId !== undefined &&
    migration.marker.state === "present" &&
    app.marker.state === "present" &&
    migration.marker.value === expectedDatabaseId &&
    app.marker.value === expectedDatabaseId;
  const clustersEqual = migration.cluster !== null && app.cluster !== null;

  if (markersVerified && clustersEqual) return { outcome: "same", reasons: [] };
  // Production requires the markers; equal lineage and name alone are never enough there.
  if (isProduction) {
    return { outcome: "unknown", reasons: missing.length > 0 ? missing : ["database markers not verified"] };
  }
  if (clustersEqual) return { outcome: "lineage", reasons: missing };
  return { outcome: "unknown", reasons: missing };
}

/** Role names on either side that overlap: login or effective. */
export function rolesOverlap(migration: ConnectionIdentity, app: ConnectionIdentity): boolean {
  const migrationRoles = new Set([migration.loginRole, migration.effectiveRole]);
  return migrationRoles.has(app.loginRole) || migrationRoles.has(app.effectiveRole);
}

/**
 * Combines the probe, the target check and the role check into the final
 * decision. Pure: `canSwitch` is whether the application's roles are members
 * of the migration roles (null when that could not be checked).
 */
export function decideIdentity(input: {
  isProduction: boolean;
  probe: AppProbeResult;
  target?: { outcome: TargetOutcome; reasons: string[] };
  role?: RoleOutcome;
}): IdentityResult {
  const { isProduction, probe } = input;
  const result = (
    target: TargetOutcome,
    role: RoleOutcome,
    targetReasons: string[],
    warning: string | undefined,
    refusal: IdentityRefusal | undefined,
  ): IdentityResult => ({
    target,
    role,
    targetReasons,
    warnings: isProduction || !warning ? [] : [warning],
    refusal: isProduction ? refusal : undefined,
    migrationRole: "verified",
  });

  if (probe.state === "unverified") {
    return result("unknown", "not_compared", [], `${WARNINGS.appUnverified} (${probe.reason})`, {
      reason: "role_unverified",
      message: `Could not verify the application's PostgreSQL role (${probe.reason}); production requires it. ${unchanged}`,
    });
  }

  const target = input.target ?? { outcome: "unknown" as const, reasons: [] };
  if (target.outcome === "different") {
    return result("different", "not_compared", target.reasons, WARNINGS.differentTarget, {
      reason: "target_mismatch",
      message: `The migration and application connections do not reach the same logical database/environment (${target.reasons.join("; ")}). ${unchanged}`,
    });
  }
  if (target.outcome === "unknown") {
    return result("unknown", "not_compared", target.reasons, WARNINGS.unknownTarget, {
      reason: "identity_unverified",
      message: `Could not verify that the migration and application connections reach the same logical database/environment (${target.reasons.join("; ") || "insufficient evidence"}). ${unchanged}`,
    });
  }

  const role = input.role ?? "unverified";
  const warnings: string[] = [];
  if (target.outcome === "lineage") warnings.push(WARNINGS.lineageOnly);

  if (role === "identical") {
    warnings.push(WARNINGS.sameRole);
    return {
      target: target.outcome,
      role,
      targetReasons: target.reasons,
      warnings: isProduction ? [] : warnings,
      refusal: isProduction
        ? {
            reason: "role_conflict",
            message: `The migration and application connections use the same PostgreSQL role, or the application role can switch to the migration role; production requires a dedicated migrations role. ${unchanged}`,
          }
        : undefined,
      migrationRole: "verified",
    };
  }
  if (role === "unverified") {
    warnings.push(`${WARNINGS.appUnverified} (role membership could not be checked)`);
    return {
      target: target.outcome,
      role,
      targetReasons: target.reasons,
      warnings: isProduction ? [] : warnings,
      refusal: isProduction
        ? {
            reason: "role_unverified",
            message: `Could not verify that the application role cannot switch to the migration role; production requires it. ${unchanged}`,
          }
        : undefined,
      migrationRole: "verified",
    };
  }
  return {
    target: target.outcome,
    role,
    targetReasons: target.reasons,
    warnings: isProduction ? [] : warnings,
    refusal: undefined,
    migrationRole: "verified",
  };
}

export interface VerifyIdentityOptions {
  migrationClient: MigrationClient;
  config: MigrationConfig;
  createProbeClient?: (app: AppProbeConfig, config: MigrationConfig) => MigrationClient;
  logger?: MigrationLogger;
  /** Per-query limit for identity queries (default IDENTITY_QUERY_TIMEOUT_MS). */
  queryTimeoutMillis?: number;
  /** Limit for closing the probe connection (default CLOSE_TIMEOUT_MS). */
  closeTimeoutMillis?: number;
}

/**
 * Runs both checks. Throws `MigrationError("connection")` only when the
 * migration connection itself fails (required query error, timeout, broken
 * connection); every other outcome is returned for the caller to act on.
 */
/** True when the migration connection is exactly the dedicated migrations role. */
export const isMigrationsRole = (identity: ConnectionIdentity): boolean =>
  identity.loginRole === MIGRATIONS_ROLE && identity.effectiveRole === MIGRATIONS_ROLE;

export async function verifyIdentity(options: VerifyIdentityOptions): Promise<IdentityResult> {
  const { migrationClient, config } = options;
  const fatal = (error: unknown): never => {
    throw new MigrationError(
      "connection",
      `Could not read the migration connection's identity: ${
        isServerError(error) ? describeSqlError(error) : "the connection failed or did not respond"
      }`,
    );
  };

  const queryMillis = options.queryTimeoutMillis ?? IDENTITY_QUERY_TIMEOUT_MS;
  let migration: ConnectionIdentity;
  try {
    migration = await readConnectionIdentity(migrationClient, queryMillis);
  } catch (error) {
    return fatal(error);
  }

  // The migration login must be exactly hfa_migrations. In production anything
  // else (including an unrelated privileged role, or SET ROLE to another role)
  // is refused here, before the application probe is even opened.
  const migrationRole = isMigrationsRole(migration) ? "verified" : "unexpected";
  if (migrationRole === "unexpected" && config.isProduction) {
    return {
      target: "unknown",
      role: "not_compared",
      targetReasons: [],
      warnings: [],
      refusal: {
        reason: "migration_role_invalid",
        message: `The migration connection must log in as ${MIGRATIONS_ROLE} with no SET ROLE (session_user and current_user both ${MIGRATIONS_ROLE}); it does not. ${unchanged}`,
      },
      migrationRole,
    };
  }
  const result = await verifySeparation(options, migration, queryMillis);
  return migrationRole === "verified"
    ? result
    : { ...result, migrationRole, warnings: [WARNINGS.migrationRole, ...result.warnings] };
}

/** Target and role-separation checks, after the migration role check. */
async function verifySeparation(
  options: VerifyIdentityOptions,
  migration: ConnectionIdentity,
  queryMillis: number,
): Promise<IdentityResult> {
  const { migrationClient, config } = options;
  const fatal = (error: unknown): never => {
    throw new MigrationError(
      "connection",
      `Could not read the migration connection's identity: ${
        isServerError(error) ? describeSqlError(error) : "the connection failed or did not respond"
      }`,
    );
  };

  const probe = await probeApplicationIdentity(config, options.createProbeClient, options.logger, {
    queryMillis,
    ...(options.closeTimeoutMillis !== undefined ? { closeMillis: options.closeTimeoutMillis } : {}),
  });
  if (probe.state === "unverified") {
    return decideIdentity({ isProduction: config.isProduction, probe });
  }

  const target = evaluateTarget(migration, probe.identity, config.expectedDatabaseId, config.isProduction);
  if (target.outcome !== "same" && target.outcome !== "lineage") {
    return decideIdentity({ isProduction: config.isProduction, probe, target });
  }

  let role: RoleOutcome;
  if (rolesOverlap(migration, probe.identity)) {
    role = "identical";
  } else {
    try {
      const { rows } = await withTimeout(
        migrationClient.query(IDENTITY_SQL.canSwitch, [
          probe.identity.loginRole,
          probe.identity.effectiveRole,
          migration.loginRole,
          migration.effectiveRole,
        ]),
        queryMillis,
      );
      const member = rows[0]?.member;
      role = member === true ? "identical" : member === false ? "separate" : "unverified";
    } catch (error) {
      if (!isServerError(error)) return fatal(error);
      role = "unverified";
    }
  }
  return decideIdentity({ isProduction: config.isProduction, probe, target, role });
}
