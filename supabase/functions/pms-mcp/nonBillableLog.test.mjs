// Tests for nonBillableLog.ts (the rules behind log_completed_milestones) and
// the fences around the tool in index.ts.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { planCompletedMilestones, isRealDate, LOG_ENTRIES_MAX } from "./nonBillableLog.ts";

let n = 0;
const ctx = { today: "2026-12-30", at: "2026-12-30T15:00:00.000Z", by: "Pat Doe", newId: () => "id" + (++n) };
const billable = { id: "b1", type: "billable", phase: "DD", name: "Site Visit- Lee", fee: 5000, dueDate: "2026-07-28", pctComplete: 40 };
const visit = { id: "v1", type: "non-billable", phase: "NB", name: "Site Visit", dueDate: "2026-07-07", pctComplete: 100, calendarEventId: "cal" };
const proj = () => ({ id: "p", projectNumber: "X1", milestones: [{ ...billable }, { ...visit }] });
const plan = (entries, p = proj()) => planCompletedMilestones(p, entries, ctx);

test("a checked folder link is kept on the entry it was logged from", () => {
  const folder = { label: "2026-12-23_Set", drive: "N", path: "SAP/2026/X/99-X_OUTGOING/2026-12-23_Set" };
  const ctx = { today: "2026-12-30", at: "2026-12-30T10:00:00Z", by: "Pat", newId: () => "n1" };
  const r = planCompletedMilestones({ milestones: [] }, [{ name: "Filing Set", date: "2026-12-23", folder }, { name: "Other", date: "2026-12-22" }], ctx);
  assert.deepEqual(r.project.milestones[0].sourceFolder, folder);
  assert.equal("sourceFolder" in r.project.milestones[1], false);
  const bare = { id: "a", type: "non-billable", name: "Site Visit", dueDate: "2026-12-22", pctComplete: 100 };
  const rn = planCompletedMilestones({ milestones: [bare] }, [{ name: "Site Visit- Joshen", date: "2026-12-22", renameFrom: "Site Visit", folder }], ctx);
  assert.deepEqual(rn.project.milestones[0].sourceFolder, folder);
  const kept = planCompletedMilestones({ milestones: [{ ...bare, sourceFolder: { label: "mine", url: "https://x" } }] }, [{ name: "Site Visit- Joshen", date: "2026-12-22", renameFrom: "Site Visit", folder }], ctx);
  assert.equal(kept.project.milestones[0].sourceFolder.label, "mine", "an existing link is never replaced");
});

test("adds a completed row in the page's shape and leaves the others alone", () => {
  const p = proj(), before = structuredClone(p);
  const r = plan([{ name: " Site Visit-  Lee and Kim ", date: "2026-07-28" }], p);
  assert.equal(r.ok && r.changed, true);
  assert.deepEqual(r.project.milestones.slice(0, 2), before.milestones);
  assert.deepEqual(p, before, "the input is not mutated");
  const { id, loggedBy, ...row } = r.project.milestones[2];
  assert.deepEqual(row, { type: "non-billable", phase: "NB", name: "Site Visit- Lee and Kim", fee: 0, startDate: "2026-07-28", dueDate: "2026-07-28", pctComplete: 100, status: "Completed", notes: "" });
  assert.ok(id);
  assert.deepEqual(loggedBy, { via: "connector", by: "Pat Doe", at: ctx.at });
  // The dialog's fields are all there.
  const page = readFileSync(new URL("../../../SettyPMS.html", import.meta.url), "utf8");
  const at = page.indexOf("const newM = {", page.indexOf("function AddNonBillableModal"));
  const keys = [...page.slice(at + 14, page.indexOf("};", at)).matchAll(/(\w+)(?=:|,)/g)].map((m) => m[1]);
  for (const k of ["id", "type", "phase", "name", "fee", "startDate", "dueDate", "pctComplete", "status", "notes"]) {
    assert.ok(keys.includes(k), "the dialog still writes " + k);
  }
});

test("running the same list twice adds nothing", () => {
  const e = [{ name: "Site Visit- Lee", date: "2026-08-04" }, { name: "Site Visit- Lee", date: "2026-08-05" }];
  const first = plan(e);
  assert.equal(first.added.length, 2);
  const again = plan([{ ...e[0], name: "site visit - lee" }, e[1]], first.project);
  assert.equal(again.changed, false);
  assert.equal(again.project, first.project, "same reference = no write");
  assert.equal(again.alreadyLogged.length, 2);
  // Also inside one call.
  assert.equal(plan([e[0], e[0]]).added.length, 1);
});

test("another entry on that day is asked about, not added", () => {
  const r = plan([{ name: "Site Visit- Kim", date: "2026-07-07" }]);
  assert.equal(r.changed, false);
  assert.deepEqual(r.needsConfirmation[0].onThatDay, ["Site Visit"]);
  assert.equal(plan([{ name: "Site Visit- Kim", date: "2026-07-07", allowSameDay: true }]).added.length, 1);
});

test("renames one completed row in place, and never a billable one", () => {
  const r = plan([{ name: "Site Visit- Kim", date: "2026-07-07", renameFrom: "Site Visit" }]);
  const { renamedBy, ...row } = r.project.milestones[1];
  assert.deepEqual(row, { ...visit, name: "Site Visit- Kim" });
  assert.equal(renamedBy.via, "connector");
  assert.equal(renamedBy.from, "Site Visit");
  assert.equal(r.project.milestones.length, 2);
  // A repeat after the rename changes nothing.
  assert.equal(plan([{ name: "Site Visit- Kim", date: "2026-07-07", renameFrom: "Site Visit" }], r.project).changed, false);
  assert.equal(plan([{ name: "Z", date: "2026-07-28", renameFrom: "Site Visit- Lee" }]).ok, false);
});

test("one bad entry writes nothing", () => {
  const good = { name: "Site Visit- Lee", date: "2026-08-04" };
  for (const bad of [{ name: "", date: "2026-08-04" }, { name: "A", date: "8/4/26" }, { name: "A", date: "2026-02-30" }, { name: "A", date: "2026-12-31" }, { name: "x".repeat(201), date: "2026-08-04" }]) {
    const r = plan([good, bad]);
    assert.equal(r.ok, false);
    assert.equal(r.project, undefined);
  }
  assert.equal(plan([]).ok, false);
  assert.equal(plan(Array(LOG_ENTRIES_MAX + 1).fill(good)).ok, false);
  const open = { projectNumber: "X", milestones: [{ type: "non-billable", name: "Report", dueDate: "2026-08-04", pctComplete: 0 }] };
  assert.equal(plan([{ name: "Report", date: "2026-08-04" }], open).ok, false, "an open row is a person's to complete");
  assert.equal(isRealDate("2026-08-04"), true);
});

test("a cancelled row does not block, and a project with no milestones works", () => {
  const p = { milestones: [{ ...visit, cancelled: true }] };
  assert.equal(plan([{ name: "Site Visit", date: "2026-07-07" }], p).added.length, 1);
  assert.equal(plan([{ name: "Site Visit", date: "2026-07-07" }], {}).project.milestones.length, 1);
});

test("the tool is signed-in only, needs projects.edit, and uses the version-guarded save", () => {
  const src = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  const at = src.indexOf('mcp.tool("log_completed_milestones"');
  assert.ok(at > 0);
  const tool = src.slice(at, src.indexOf("// ── CA items filed on a drive", at));
  assert.ok(tool.includes('c.kind !== "user"'));
  assert.ok(tool.indexOf('capFor(caps, "projects.edit", pn)') > 0);
  assert.ok(tool.indexOf('capFor(caps, "projects.edit", pn)') < tool.indexOf("updateProjectRecord(pid"));
  assert.ok(tool.includes("planCompletedMilestones("));
});

test("completes one open row on the day it was really done, and asks nothing of the old date", () => {
  const open = { id: "o", type: "non-billable", name: "Energy analysis", dueDate: "2026-12-09", pctComplete: 0, notes: "from email", calendarEventId: "cal" };
  const p = { milestones: [{ ...billable, name: "Energy analysis" }, open] };
  const e = { name: "Energy analysis", date: "2026-12-17", completes: "energy analysis" };
  const r = plan([e], p);
  assert.deepEqual(r.completed, [{ name: "Energy analysis", date: "2026-12-17", wasDue: "2026-12-09" }]);
  const { completedBy, ...row } = r.project.milestones[1];
  assert.deepEqual(row, { ...open, dueDate: "2026-12-17", pctComplete: 100, status: "Completed", outlookDateAck: "2026-12-09" });
  assert.equal(completedBy.from, "2026-12-09");
  assert.deepEqual(r.project.milestones[0], p.milestones[0], "a billable one of that name is untouched");
  assert.equal(plan([e], r.project).changed, false);
  assert.equal(plan([e], { milestones: [open, { ...open, id: "o2" }] }).ok, false);
  assert.equal(plan([e], { milestones: [p.milestones[0]] }).ok, false);
});
