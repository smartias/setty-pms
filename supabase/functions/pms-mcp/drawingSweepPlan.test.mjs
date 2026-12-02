// Tests for drawingSweepPlan.ts: the background drawing sweep's candidates.
import { strict as assert } from "node:assert";
import test from "node:test";
import { readFileSync } from "node:fs";
import { planSweepCandidates, interleave2to1, rotate, SWEEP_ACTIVE_STATUSES } from "./drawingSweepPlan.ts";

const active = (n, status = "In Progress") => ({ number: n, status });

test("interleave takes two queried, then one other, and uses both up", () => {
  assert.deepEqual(interleave2to1(["q1", "q2", "q3", "q4", "q5"], ["o1", "o2", "o3", "o4"]),
    ["q1", "q2", "o1", "q3", "q4", "o2", "q5", "o3", "o4"]);
  assert.deepEqual(interleave2to1([], ["o1", "o2"]), ["o1", "o2"]);
  assert.deepEqual(interleave2to1(["q1"], []), ["q1"]);
});

test("rotate moves the start point and wraps", () => {
  assert.deepEqual(rotate(["a", "b", "c"], 1), ["b", "c", "a"]);
  assert.deepEqual(rotate(["a", "b", "c"], 5), ["c", "a", "b"]);
  assert.deepEqual(rotate([], 3), []);
});

test("part-read projects come first, then queried and other active projects interleaved", () => {
  const out = planSweepCandidates({
    pendingFirst: ["p1"],
    queried: ["q1", "q2", "q3"],
    active: [active("a1"), active("q1"), active("a2", "In Construction Administration")],
    noDrawings: new Set(), slot: 0,
  });
  assert.deepEqual(out, ["p1", "q1", "q2", "a1", "q3", "a2"]);
});

test("a project appears once, in its highest tier", () => {
  const out = planSweepCandidates({
    pendingFirst: ["q1"], queried: ["q1", "q2"], active: [active("q2"), active("a1")],
    noDrawings: new Set(), slot: 0,
  });
  assert.deepEqual(out, ["q1", "q2", "a1"]);
});

test("inactive phases and projects known to have no drawings are left out", () => {
  const out = planSweepCandidates({
    pendingFirst: [], queried: ["q1", "qx"],
    active: [active("h", "On Hold"), active("c", "Completed"), active("x", "Cancelled"), active("n", "Not Started"),
      active("a1", "top priority"), active("ax")],
    noDrawings: new Set(["qx", "ax"]), slot: 0,
  });
  assert.deepEqual(out, ["q1", "a1"]);
  assert.ok(!SWEEP_ACTIVE_STATUSES.has("on hold"));
});

test("a part-read project is visited even when marked as having no drawings", () => {
  const out = planSweepCandidates({ pendingFirst: ["p1"], queried: [], active: [], noDrawings: new Set(["p1"]), slot: 0 });
  assert.deepEqual(out, ["p1"]);
});

test("the sweep uses the plan and remembers empty projects; live search never reads the marker", () => {
  const shipped = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  assert.ok(shipped.includes("cands = planSweepCandidates({"));
  assert.ok(shipped.includes("await treeToDb(prefix + NO_DRAWINGS_KEY_SUFFIX, { files: [], libraries: [], truncated: false });"));
  const fn = shipped.slice(shipped.indexOf("async function drawingScopeFiles("), shipped.indexOf("// ── NYSharesite cross-site scope"));
  assert.ok(!fn.includes("NO_DRAWINGS_KEY_SUFFIX"), "search_drawings' scope lookup ignores the sweep's marker");
  const mig = readFileSync(new URL("../../migrations/20261201170000_drawings_sweep_every_5_min.sql", import.meta.url), "utf8");
  assert.match(mig, /cron\.alter_job\(\s*v_job,\s*schedule\s*=>\s*'3-59\/5 \* \* \* \*'/);
});
