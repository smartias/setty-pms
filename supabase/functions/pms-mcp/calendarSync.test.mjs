// Tests for calendarSync.ts, the rules behind sync_milestones_to_calendar.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { planCalendarSync } from "./calendarSync.ts";
import { dateStatus } from "./scheduleDates.ts";

const nb = (id, name, dueDate, x = {}) => ({ id, type: "non-billable", name, dueDate, pctComplete: 0, ...x });
const project = {
  projectNumber: "SAPX260001.00", name: "Sample Library", phases: [{ code: "CD", endDate: "2027-02-01" }, { code: "DD", endDate: "2027-01-10" }],
  milestones: [
    nb("a", "Specs", "2027-01-05"), nb("b", "Long Lead Specs", "2027-01-11"), nb("c", "Permit", "2027-01-12", { calendarEventId: "E" }),
    { id: "d", type: "billable", phase: "CD", name: "100% CD", dueDate: "2027-02-01", pctComplete: 0, fee: 5 },
    { id: "e", type: "billable", phase: "CD", name: "ASR 1", dueDate: "2027-02-01", pctComplete: 0, fee: 2 },
    { id: "f", type: "billable", phase: "CD", name: "60% CD", dueDate: "2026-12-01", pctComplete: 100, fee: 2 },
  ],
};
let n = 0;
const run = (events, p = project) => planCalendarSync(p, events, { today: "2027-01-02", at: "T", by: "Kim Lee", newId: () => "new" + ++n });
const T = "SAPX260001.00 Sample Library - ";
const ms = (r, id) => r.project.milestones.find((m) => m.id === id);

test("an exact title moves the date, and the longest milestone name wins", () => {
  const r = run([{ eventTitle: T + "Long Lead Specs", date: "2027-01-15" }]);
  assert.deepEqual(r.moved.map((m) => [m.milestone, m.from, m.date]), [["Long Lead Specs", "2027-01-11", "2027-01-15"]]);
  assert.equal(ms(r, "a").dueDate, "2027-01-05");
  assert.equal(ms(r, "b").dateSyncedBy.from, "2027-01-11");
  assert.equal(dateStatus(ms(r, "b"), "NY"), "on calendar");
  assert.equal(dateStatus({ ...ms(r, "b"), dueDate: "2027-01-20" }, "NY"), "placeholder");
});

test("a date that already agrees is confirmed once, then left alone", () => {
  const r = run([{ eventTitle: "SAPX260001.00 Sample Library — Specs", date: "2027-01-05" }]);
  assert.equal(r.confirmed.length, 1);
  assert.equal(run([{ eventTitle: "SAPX260001.00 Sample Library — Specs", date: "2027-01-05" }], r.project).changed, false);
  assert.equal(run([{ eventTitle: T + "Permit", date: "2027-01-12" }]).changed, false);
});

test("a billable date moves with its phase and open siblings, never a finished one, its fee or its percent", () => {
  const r = run([{ eventTitle: T + "100% CD", date: "2027-02-20" }]);
  assert.equal(r.project.phases[0].endDate, "2027-02-20");
  assert.equal(r.project.phases[1].endDate, "2027-01-10");
  assert.deepEqual(r.alsoMoved, [{ milestone: "ASR 1", from: "2027-02-01", to: "2027-02-20" }]);
  assert.deepEqual(ms(r, "f"), project.milestones[5]);
  assert.deepEqual([ms(r, "d").fee, ms(r, "d").pctComplete, ms(r, "d").dueDateManual], [5, 0, true]);
  const two = run([{ eventTitle: T + "100% CD", date: "2027-02-20" }, { eventTitle: T + "ASR 1", date: "2027-03-01" }]);
  assert.equal(two.moved.length, 1);
  assert.equal(two.needsConfirmation.length, 1);
});

test("anything unclear changes nothing and comes back as a question", () => {
  const asks = (e, p) => { const r = run([e], p); assert.equal(r.changed, false); return r.needsConfirmation[0].reason; };
  assert.match(asks({ eventTitle: "Other Job - Specs", date: "2027-01-08" }), /does not name this project/);
  assert.match(asks({ eventTitle: T + "Bulletin 2", date: "2027-01-08" }), /no open milestone/);
  assert.match(asks({ eventTitle: T + "Specs due", milestone: "Specs", date: "2027-01-08" }), /does not end with/);
  assert.match(asks({ eventTitle: T + "Specs", date: "2028-01-05" }), /more than 180 days/);
  const kept = { ...project, milestones: [nb("a", "Specs", "2027-01-05", { outlookDateAck: "2027-01-08" })] };
  assert.match(asks({ eventTitle: T + "Specs", date: "2027-01-08" }, kept), /keep the PMS date/);
  const twice = { ...project, milestones: [nb("a", "Specs", "2027-01-05"), nb("z", "Specs", "2027-03-05")] };
  assert.match(asks({ eventTitle: T + "Specs", date: "2027-01-08" }, twice), /more than one/);
  assert.equal(run([{ eventTitle: T + "Specs due", milestone: "Specs", date: "2027-01-08", confirmed: true }]).moved.length, 1);
});

test("finished work is never moved, and one bad event writes nothing", () => {
  assert.equal(run([{ eventTitle: T + "60% CD", date: "2027-01-08" }]).changed, false);
  assert.equal(run([{ eventTitle: T + "Specs", date: "2027-01-08" }, { eventTitle: T + "Permit", date: "2027-02-30" }]).ok, false);
});

test("a missing milestone is added open only when asked, in the future, on a free day", () => {
  const e = { eventTitle: T + "Bulletin 2", date: "2027-01-08", add: true };
  const r = run([e]);
  assert.deepEqual(r.added.map((a) => a.milestone), ["Bulletin 2"]);
  const m = r.project.milestones.at(-1);
  assert.deepEqual([m.type, m.pctComplete, m.loggedBy.via, dateStatus(m, "NY")], ["non-billable", 0, "connector", "on calendar"]);
  assert.equal(run([e], r.project).changed, false);
  assert.equal(run([{ ...e, date: "2027-01-01" }]).changed, false);
  assert.equal(run([{ ...e, date: "2027-01-12" }]).changed, false);
});

test("the tool is NY only, needs a signed-in editor and saves through the guarded write", () => {
  const src = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  const at = src.indexOf('mcp.tool("sync_milestones_to_calendar"');
  const body = src.slice(at, src.indexOf("\nmcp.tool(", at + 10));
  assert.ok(at > 0);
  for (const s of ['c.kind !== "user"', '"projects.edit"', "CALENDAR_TEAM", "updateProjectRecord"]) assert.ok(body.includes(s), s);
});
