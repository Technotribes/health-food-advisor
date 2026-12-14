/**
 * Architecture-boundary checks between application code and migration-only
 * code (ST1-003). Static: parses the TypeScript sources with the compiler API,
 * builds the import graph (imports, re-exports, require/import() calls) and
 * returns a list of violations. Works on any `src` folder, so tests can prove
 * each rule against a temporary tree without touching the real sources.
 */
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

interface ImportEdge {
  /** Resolved file (absolute), or the bare package specifier. */
  target: string;
  /** Named bindings, or ["*"] for namespace/default/side-effect/re-export-all. */
  names: string[];
}

interface ParsedFile {
  file: string;
  /** Path relative to src, with forward slashes. */
  rel: string;
  source: ts.SourceFile;
  imports: ImportEdge[];
}

const ENV_NAMES = new Set(["DATABASE_URL", "MIGRATION_DATABASE_URL"]);

/** Migration-only modules: never reachable from application code. */
export const isMigrationOnly = (rel: string) => rel.startsWith("db/migrations/") || rel === "config/migration.ts";
/** Drizzle schema modules: shared, and may import only drizzle-orm. */
export const isSchema = (rel: string) => rel.startsWith("db/schema/");
/** Application startup and request handling: never reachable from migration code. */
export const isAppRuntime = (rel: string) =>
  rel === "index.ts" ||
  ["bootstrap/", "routes/", "middlewares/", "models/"].some((dir) => rel.startsWith(dir)) ||
  rel === "config/env.ts" ||
  rel === "config/firebase.ts";
/** Modules allowed to read the database URL variables. */
const ENV_READERS = new Set(["config/database.ts", "config/migration.ts"]);
/** Migration modules allowed to open PostgreSQL connections (migration client, identity probe). */
const CONNECTION_OPENERS = new Set(["db/migrations/runner.ts", "db/migrations/identity.ts"]);
/** What migration code may take from the application's db client module. */
const ALLOWED_FROM_DB_CLIENT = new Set(["toDatabaseConnectionError"]);
/** Application loaders and pool functions migration code must never use. */
const FORBIDDEN_IN_MIGRATIONS = ["loadDatabaseConfig", "initDatabase", "getDatabase", "pingDatabase", "closeDatabase"];

function listFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return listFiles(full);
    return entry.name.endsWith(".ts") && !entry.name.endsWith(".d.ts") ? [full] : [];
  });
}

function resolve(fromFile: string, specifier: string): string {
  if (!specifier.startsWith(".")) return specifier;
  const base = path.resolve(path.dirname(fromFile), specifier);
  for (const candidate of [`${base}.ts`, path.join(base, "index.ts"), base]) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  }
  return `${base}.ts`;
}

function parse(file: string, srcRoot: string): ParsedFile {
  const source = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.ES2022, true);
  const imports: ImportEdge[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const bindings = node.importClause?.namedBindings;
      const names =
        bindings && ts.isNamedImports(bindings) && !node.importClause?.name
          ? bindings.elements.map((e) => (e.propertyName ?? e.name).text)
          : ["*"];
      imports.push({ target: resolve(file, node.moduleSpecifier.text), names });
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      const names =
        node.exportClause && ts.isNamedExports(node.exportClause)
          ? node.exportClause.elements.map((e) => (e.propertyName ?? e.name).text)
          : ["*"];
      imports.push({ target: resolve(file, node.moduleSpecifier.text), names });
    } else if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === "require")) &&
      node.arguments[0] &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      imports.push({ target: resolve(file, node.arguments[0].text), names: ["*"] });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { file, rel: path.relative(srcRoot, file).split(path.sep).join("/"), source, imports };
}

/** Returns every rule violation in `srcRoot`, as readable strings. Empty means all rules hold. */
export function checkBoundaries(srcRoot: string): string[] {
  const files = new Map(listFiles(srcRoot).map((f) => [f, parse(f, srcRoot)]));
  const violations: string[] = [];

  /** Files reachable from `start` (excluding itself) through local imports. */
  const reachable = (start: string): Set<string> => {
    const seen = new Set<string>();
    const stack = [start];
    while (stack.length > 0) {
      const current = files.get(stack.pop() as string);
      for (const edge of current?.imports ?? []) {
        if (files.has(edge.target) && !seen.has(edge.target)) {
          seen.add(edge.target);
          stack.push(edge.target);
        }
      }
    }
    seen.delete(start);
    return seen;
  };
  const relOf = (file: string) => files.get(file)?.rel ?? file;

  for (const parsed of files.values()) {
    const { rel, source } = parsed;
    const reached = [...reachable(parsed.file)].map(relOf);

    // 1. Application code never reaches migration-only modules.
    if (!isMigrationOnly(rel) && !isSchema(rel)) {
      for (const target of reached.filter(isMigrationOnly)) {
        violations.push(`app module ${rel} reaches migration-only module ${target}`);
      }
    }

    if (isMigrationOnly(rel)) {
      // 2. Migration code never reaches application startup or request handling.
      for (const target of reached.filter(isAppRuntime)) {
        violations.push(`migration module ${rel} reaches application module ${target}`);
      }
      // 3. From the app's db client, only the error helper; never pools or loaders.
      for (const edge of parsed.imports) {
        const target = relOf(edge.target);
        if (target === "db/client.ts" || target === "db/index.ts") {
          for (const name of edge.names) {
            if (!ALLOWED_FROM_DB_CLIENT.has(name)) {
              violations.push(`migration module ${rel} imports ${name} from ${target}`);
            }
          }
        }
        if (target === "config/database.ts" && edge.names.some((n) => n === "*" || n === "loadDatabaseConfig")) {
          violations.push(`migration module ${rel} imports the application configuration loader`);
        }
      }
      for (const name of FORBIDDEN_IN_MIGRATIONS) {
        if (new RegExp(`\\b${name}\\s*\\(`).test(source.text)) {
          violations.push(`migration module ${rel} calls ${name}`);
        }
      }
      // 4. Only the approved modules open connections; no pools at all.
      const opensClient = /\bnew\s+(Client|Pool)\s*\(/.exec(source.text);
      if (opensClient && (!CONNECTION_OPENERS.has(rel) || opensClient[1] === "Pool")) {
        violations.push(`migration module ${rel} opens a connection with new ${opensClient[1]}()`);
      }
    }

    // 5. Schema modules import only drizzle-orm.
    if (isSchema(rel)) {
      for (const edge of parsed.imports) {
        const spec = files.has(edge.target) ? relOf(edge.target) : edge.target;
        if (spec !== "drizzle-orm" && !spec.startsWith("drizzle-orm/") && !(files.has(edge.target) && isSchema(spec))) {
          violations.push(`schema module ${rel} imports ${spec}`);
        }
      }
    }

    // 6. Only the configuration modules read the database URL variables.
    const visit = (node: ts.Node) => {
      let name: string | undefined;
      if (ts.isPropertyAccessExpression(node)) name = node.name.text;
      else if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) {
        name = node.argumentExpression.text;
      }
      if (name && ENV_NAMES.has(name) && !ENV_READERS.has(rel)) {
        violations.push(`${rel} reads ${name} directly`);
      }
      // 7. No `any` and no type-check suppression.
      if (node.kind === ts.SyntaxKind.AnyKeyword) {
        violations.push(`${rel} uses the any type`);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    if (/@ts-(ignore|expect-error|nocheck)/.test(source.text)) {
      violations.push(`${rel} suppresses type checking`);
    }
  }
  return violations;
}
