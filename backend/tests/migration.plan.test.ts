import type { LocalMigration } from "../src/db/migrations/journal";
import { planMigrations, type AppliedRow } from "../src/db/migrations/plan";

const local = (when: number, tag = `2026120100${String(when).padStart(4, "0")}_m${when}`): LocalMigration => ({
  index: 0,
  tag,
  when,
  hash: `hash-${when}`,
  statements: ["select 1;"],
});

const row = (id: number, createdAt: number, hash = `hash-${createdAt}`): AppliedRow => ({ id, hash, createdAt });

const states = (plan: ReturnType<typeof planMigrations>) => plan.migrations.map((m) => m.state);

describe("planMigrations", () => {
  const files = [local(100), local(200), local(300)];

  it("fresh database: everything pending, in order", () => {
    const plan = planMigrations(files, []);
    expect(states(plan)).toEqual(["pending", "pending", "pending"]);
    expect(plan.pending.map((m) => m.when)).toEqual([100, 200, 300]);
    expect(plan.problems).toEqual([]);
  });

  it("partly applied: the rest pending", () => {
    const plan = planMigrations(files, [row(1, 100), row(2, 200)]);
    expect(states(plan)).toEqual(["applied", "applied", "pending"]);
    expect(plan.pending.map((m) => m.when)).toEqual([300]);
    expect(plan.problems).toEqual([]);
  });

  it("fully applied: nothing pending", () => {
    const plan = planMigrations(files, [row(1, 100), row(2, 200), row(3, 300)]);
    expect(plan.pending).toEqual([]);
    expect(plan.problems).toEqual([]);
  });

  it("no migrations at all", () => {
    expect(planMigrations([], [])).toEqual({ migrations: [], pending: [], unknownApplied: [], problems: [] });
  });

  it("detects a migration changed after it was applied", () => {
    const plan = planMigrations(files, [row(1, 100), row(2, 200, "different")]);
    expect(states(plan)).toEqual(["applied", "hash_mismatch", "pending"]);
    expect(plan.problems).toEqual([expect.stringContaining(`${files[1]!.tag} was changed after it was applied`)]);
  });

  it("detects an unapplied migration older than the latest applied one", () => {
    const plan = planMigrations(files, [row(1, 100), row(2, 300)]);
    expect(states(plan)).toEqual(["applied", "out_of_order", "applied"]);
    expect(plan.pending).toEqual([]);
    expect(plan.problems).toEqual([expect.stringContaining(`${files[1]!.tag} is not applied but is older`)]);
  });

  it("detects recorded migrations with no local file", () => {
    const plan = planMigrations(files.slice(0, 2), [row(1, 100), row(2, 200), row(3, 300)]);
    expect(plan.unknownApplied).toEqual([row(3, 300)]);
    expect(plan.problems).toEqual([expect.stringContaining("1 applied migration(s) have no local file")]);
  });

  it("detects a migration recorded twice", () => {
    const plan = planMigrations(files, [row(1, 100), row(2, 100)]);
    expect(plan.problems).toEqual([expect.stringContaining("recorded 2 times")]);
  });

  it("reports several problems together", () => {
    const plan = planMigrations(files, [row(1, 100, "x"), row(2, 300), row(3, 999)]);
    expect(plan.problems).toHaveLength(3);
  });
});
