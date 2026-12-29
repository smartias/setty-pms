// Locking the fee schedule must keep the milestones a phase already has
// (SettyPMS.html, "FEE LOCK KEEPS MILESTONES"). Until 2026-12-29 every lock
// made new milestones with new ids at 0%, so an unlock and re-lock cut each
// invoice loose from its phase and the phase was billed again. Sliced out of
// the page and evaluated, so the test cannot drift from the shipped code.
//
//   node --test feeLockKeepsMilestones.test.mjs
import { strict as assert } from "node:assert";
import test from "node:test";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8");
const a = html.indexOf("// ── FEE LOCK KEEPS MILESTONES: pure helper ──");
const b = html.indexOf("// ── end FEE LOCK KEEPS MILESTONES helper ──");
assert.ok(a > 0 && b > a, "helper block markers not found in SettyPMS.html");
const src = html.slice(a, b) + "\nexport { feeLockMilestones };";
const { feeLockMilestones } = await import("data:text/javascript;base64," + Buffer.from(src, "utf8").toString("base64"));

let n = 0;
const makeId = () => "new" + (++n);
const ph = (code, name, fee, extra) => ({ code, name, fee, billable: true, startDate: "2027-01-04", endDate: "2027-02-12", ...extra });
const sched = [ph("SD", "Schematic Design", 12000), ph("DD", "Design Development", 20000), { code: "RE", name: "Reimbursables", fee: 0, billable: false }];
const project = {
  invoices: [{ id: "i1", milestoneId: "m-sd", amount: 10000 }, { id: "i2", milestoneId: "m-old", amount: 500 }],
  milestones: [
    { id: "x1", type: "deliverable", name: "Kickoff" },
    { id: "m-sd", type: "billable", phase: "SD", name: "Schematic Design", fee: 10000, pctComplete: 100, notes: "done", startDate: "2026-03-01", dueDate: "2026-04-10", dueDateManual: true, status: "Completed" },
    { id: "m-co", type: "billable", phase: "__CO__", coId: "co1", name: "CO-1", fee: 5000, pctComplete: 50 },
    { id: "m-old", type: "billable", phase: "PV", name: "Program Verification", fee: 500, pctComplete: 100 },
    { id: "m-gone", type: "billable", phase: "BS", name: "Bid", fee: 900, pctComplete: 0 },
  ],
};
const out = feeLockMilestones(project, sched, makeId);
const byId = Object.fromEntries(out.milestones.map(m => [m.id, m]));

test("a re-lock keeps the invoiced milestone: same id, percent, notes and dates, new fee", () => {
  const m = byId["m-sd"];
  assert.ok(m, "the milestone the invoice points at is gone");
  assert.equal(m.pctComplete, 100);
  assert.equal(m.notes, "done");
  assert.equal(m.status, "Completed");
  assert.equal(m.dueDate, "2026-04-10");
  assert.equal(m.fee, 12000);
  // Every invoice still finds its milestone.
  for (const i of project.invoices) assert.ok(byId[i.milestoneId], i.id);
});

test("the phase follows the kept milestone's dates and pin", () => {
  const sd = out.phases.find(p => p.code === "SD");
  assert.equal(sd.startDate, "2026-03-01");
  assert.equal(sd.endDate, "2026-04-10");
  assert.equal(sd.endDateManual, true);
});

test("a phase with no milestone gets a new one at 0%, as on a first lock", () => {
  const dd = out.milestones.filter(m => m.phase === "DD");
  assert.equal(dd.length, 1);
  assert.equal(dd[0].pctComplete, 0);
  assert.equal(dd[0].fee, 20000);
  assert.equal(dd[0].dueDate, "2027-02-12");
  assert.match(dd[0].id, /^new/);
  const first = feeLockMilestones({ milestones: [] }, sched, makeId);
  assert.deepEqual(first.milestones.map(m => m.phase), ["SD", "DD"]);
});

test("add-service and non-billable milestones are untouched", () => {
  assert.deepEqual(byId["m-co"], project.milestones[2]);
  assert.deepEqual(byId["x1"], project.milestones[0]);
});

test("a milestone whose phase left the schedule stays when invoiced, goes when unused", () => {
  assert.ok(byId["m-old"]);
  assert.equal(byId["m-gone"], undefined);
});

test("a phase split over several milestones keeps them all as they are", () => {
  const split = { milestones: [
    { id: "a", type: "billable", phase: "SD", fee: 4000, pctComplete: 100 },
    { id: "b", type: "billable", phase: "SD", fee: 6000, pctComplete: 20 } ] };
  const r = feeLockMilestones(split, [ph("SD", "Schematic Design", 12000)], makeId);
  assert.deepEqual(r.milestones, split.milestones);
});

test("locking twice changes nothing the second time", () => {
  const again = feeLockMilestones({ ...project, milestones: out.milestones }, out.phases, makeId);
  assert.deepEqual(again.milestones, out.milestones);
});

test("the lock button uses the helper and no longer rebuilds milestones", () => {
  const at = html.indexOf("function doLock()");
  const body = html.slice(at, html.indexOf("function doUnlock()", at));
  assert.match(body, /feeLockMilestones\(project, scheduled, uid\)/);
  assert.doesNotMatch(body, /pctComplete: 0/);
});
