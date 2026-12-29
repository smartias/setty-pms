// The locked Fee Calculator lets a person enter the construction cost at the
// time of the proposal without moving the locked fee.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8");
const at = page.indexOf("function setLockedConstructionCost(raw) {");
const src = page.slice(at, page.indexOf("function setDisciplineOverride(", at));

function run(project, raw, baseFee) {
  let saved = null;
  const f = new Function("project", "onChange", "auditLog", "baseFee", "uid", "getCurrentUser", "fmt",
    src + "; setLockedConstructionCost(" + JSON.stringify(raw) + ");");
  f(project, (p) => { saved = p; }, project.feeAuditLog || [], baseFee, () => "id1", () => "Tester", (n) => "$" + n);
  return saved;
}

test("a calculated locked fee is pinned before the cost changes", () => {
  const p = run({ manualSettyFee: 0, lockedSettyFee: 80000, manualConstructionCost: 0 }, "2500000", 79000);
  assert.equal(p.manualConstructionCost, 2500000);
  assert.equal(p.manualSettyFee, 80000);
  assert.equal(p.feeAuditLog.length, 1);
  assert.equal(p.feeAuditLog[0].action, "construction-cost");
});

test("a manual fee is left as it is, and the same value saves nothing", () => {
  const p = run({ manualSettyFee: 50000, lockedSettyFee: 50000, manualConstructionCost: 1 }, 3000000, 50000);
  assert.equal(p.manualSettyFee, 50000);
  assert.equal(run({ manualSettyFee: 50000, manualConstructionCost: 3000000 }, "3000000", 50000), null);
});

test("with no locked figure on record the fee shown now is the one pinned", () => {
  assert.equal(run({ manualSettyFee: 0, manualConstructionCost: 0 }, 100, 41000).manualSettyFee, 41000);
});

test("the locked view has the field and the audit label", () => {
  assert.match(page, /data-locked-construction-cost/);
  assert.match(page, /onCommit=\{setLockedConstructionCost\}/);
  assert.match(page, /action === "construction-cost"\) return/);
});
