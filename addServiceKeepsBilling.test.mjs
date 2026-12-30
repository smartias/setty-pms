// Editing an add service must keep the billing milestones it already has
// (SettyPMS.html, "ADD SERVICE KEEPS BILLING LINES"). Sliced out of the page
// and evaluated, so the test cannot drift from the shipped code.
//
//   node --test addServiceKeepsBilling.test.mjs
import { strict as assert } from "node:assert";
import test from "node:test";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8");
const a = html.indexOf("// ── ADD SERVICE KEEPS BILLING LINES: pure helper ──");
const b = html.indexOf("// ── end ADD SERVICE KEEPS BILLING LINES helper ──");
assert.ok(a > 0 && b > a, "helper block markers not found in SettyPMS.html");
const src = html.slice(a, b) + "\nexport { addServiceMilestones };";
const { addServiceMilestones } = await import("data:text/javascript;base64," + Buffer.from(src, "utf8").toString("base64"));

let n = 0;
const makeId = () => "new" + (++n);
const ms = (id, fee, extra) => ({ id, coId: "co1", type: "billable", phase: "__CO__", name: "CO: Survey", fee, pctComplete: 0, dueDate: "2026-05-01", ...extra });
const co = extra => ({ id: "co1", number: "CO-1", name: "Survey", fee: 74800, date: "2026-03-10", approved: true, ...extra });
const mine = list => list.filter(m => m.coId === "co1");

test("no saved fee lines: the billed milestone survives any number of edits", () => {
  let p = { invoices: [{ milestoneId: "m1" }], milestones: [ms("m1", 74800, { pctComplete: 37.7, notes: "kept" })] };
  for (let i = 0; i < 3; i++) p = { ...p, milestones: addServiceMilestones(p, co({ notes: "edit " + i }), makeId) };
  assert.equal(p.milestones.length, 1);
  assert.equal(p.milestones[0].id, "m1");
  assert.equal(p.milestones[0].pctComplete, 37.7);
  assert.equal(p.milestones[0].notes, "kept");
  assert.equal(p.milestones[0].dueDate, "2026-05-01");
});

test("one fee line and one unlinked milestone are tied together", () => {
  const out = addServiceMilestones({ milestones: [ms("m1", 74800, { pctComplete: 10 })] }, co({ milestones: [{ id: "l1", name: "", fee: 74800 }] }), makeId);
  assert.deepEqual(out.map(m => [m.id, m.coMilestoneId, m.name]), [["m1", "l1", "CO: Survey"]]);
});

test("several unlinked milestones find their lines by name, then by fee", () => {
  const lines = [{ id: "l1", name: "Mech", fee: 100 }, { id: "l2", name: "Plumb", fee: 100 }, { id: "l3", name: "Fire", fee: 300 }];
  const p = { milestones: [ms("f", 300, { name: "Sprinkler" }), ms("p", 100, { name: "CO: Old — Plumb" }), ms("m", 100, { name: "CO: Old — Mech" })] };
  const out = addServiceMilestones(p, co({ milestones: lines }), makeId);
  assert.deepEqual(Object.fromEntries(out.map(m => [m.id, m.coMilestoneId])), { f: "l3", p: "l2", m: "l1" });
});

test("one billed milestone standing for several lines is kept, and the fee is not counted twice", () => {
  const p = { invoices: [{ milestoneId: "m1" }], milestones: [ms("m1", 400)] };
  const out = addServiceMilestones(p, co({ milestones: [{ id: "l1", name: "A", fee: 100 }, { id: "l2", name: "B", fee: 300 }] }), makeId);
  assert.deepEqual(out.map(m => [m.id, m.fee]), [["m1", 400]]);
});

test("a line added after billing gets its own milestone; the billed one is untouched", () => {
  const p = { invoices: [{ milestoneId: "m1" }], milestones: [ms("m1", 100, { coMilestoneId: "l1", pctComplete: 100 })] };
  const out = addServiceMilestones(p, co({ milestones: [{ id: "l1", name: "A", fee: 100 }, { id: "l2", name: "B", fee: 300 }] }), makeId);
  assert.deepEqual(out.map(m => [m.id.startsWith("new") ? "new" : m.id, m.fee, m.pctComplete]), [["m1", 100, 100], ["new", 300, 0]]);
});

test("unticking Approved drops only the lines with no billing, and re-approving finds the rest", () => {
  const lines = [{ id: "l1", name: "A", fee: 100 }, { id: "l2", name: "B", fee: 300 }];
  const p = { invoices: [{ milestoneId: "m1" }], milestones: [{ id: "sd", phase: "SD" }, ms("m1", 100, { coMilestoneId: "l1" }), ms("m2", 300, { coMilestoneId: "l2" }), ms("z", 5, { coId: "co2" })] };
  const off = addServiceMilestones(p, co({ approved: false, milestones: lines }), makeId);
  assert.deepEqual(off.map(m => m.id), ["sd", "m1", "z"]);
  const on = addServiceMilestones({ ...p, milestones: off }, co({ milestones: lines }), makeId);
  assert.equal(mine(on).length, 2);
  assert.ok(on.some(m => m.id === "m1") && on.some(m => m.id === "z") && on.some(m => m.id === "sd"));
});

test("a first approval makes one milestone per line", () => {
  const out = addServiceMilestones({}, co({ milestones: [{ id: "l1", name: "A", fee: 100, dueDate: "2026-06-01" }, { id: "l2", name: "B", fee: 300 }] }), makeId);
  assert.deepEqual(out.map(m => [m.name, m.fee, m.dueDate, m.coMilestoneId]), [["CO: Survey — A", 100, "2026-06-01", "l1"], ["CO: Survey — B", 300, "2026-03-10", "l2"]]);
});

test("the add service card uses the helper", () => {
  assert.match(html, /addServiceMilestones\(project, co, uid\)/);
});
