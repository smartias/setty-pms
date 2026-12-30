// Tests for scheduleDates.ts and the two NY tools in index.ts that use it.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dateStatus, placeholderReport, parsePackageName, packageOf, unloggedOutgoing, driveFolderId, calendarMilestones, isOnHold } from "./scheduleDates.ts";

const today = "2026-12-30";
const ms = (name, dueDate, o = {}) => ({ name, type: "billable", dueDate, pctComplete: 0, ...o });
const proj = (o = {}) => ({ projectNumber: "SAPX260001.00", name: "Job", team: "NY", status: "In Progress", projectManager: "Pat Doe", milestones: [], ...o });

test("a NY date is real only when it is on the calendar", () => {
  assert.equal(dateStatus(ms("DD", "2026-12-21"), "NY"), "placeholder");
  assert.equal(dateStatus(ms("DD", "2026-12-21", { calendarEventId: "e" }), "NY"), "on calendar");
  assert.equal(dateStatus(ms("DD", ""), "NY"), "no date");
  assert.equal(dateStatus(ms("DD", "2026-12-21", { dueDateManual: true }), "NY"), "placeholder", "a pin is not a schedule");
  for (const [m, team] of [[ms("DD", "2026-12-21"), "DC"], [ms("DD", "2026-12-21"), null], [ms("DD", "2026-12-21", { pctComplete: 100 }), "NY"], [ms("DD", "2026-12-21", { cancelled: true }), "NY"]]) {
    assert.equal(dateStatus(m, team), null);
  }
});

test("placeholders are listed apart from what is truly overdue", () => {
  const p = proj({ milestones: [ms("DD", "2026-12-20"), ms("CD", "2027-01-15"), ms("CA", "2028-01-01"),
    ms("Specs", "2027-01-08", { calendarEventId: "e" }), ms("Draft", "2026-12-21", { calendarEventId: "f" })] });
  const r = placeholderReport([p], { today, withinDays: 30 });
  assert.deepEqual(r.waiting[0].waiting.map((w) => [w.name, w.daysPast]), [["DD", 10], ["CD", 0]]);
  assert.equal(r.waiting[0].laterPlaceholders, 1);
  assert.deepEqual(r.waiting[0].nextOnCalendar, { name: "Specs", due: "2027-01-08" });
  assert.deepEqual(r.overdue.map((o) => o.milestone), ["Draft"]);
});

test("a construction phase with no confirmed schedule is listed however far out", () => {
  const ca = ms("Construction Administration", "2028-10-11");
  const r = placeholderReport([
    proj({ projectNumber: "A", milestones: [ca] }),
    proj({ projectNumber: "B", status: "In Construction Administration", milestones: [ms("CA", "")] }),
    proj({ projectNumber: "C", milestones: [{ ...ca, calendarEventId: "e" }] }),
    proj({ projectNumber: "D", status: "On Hold", milestones: [ca] }),
  ], { today, withinDays: 14 });
  assert.deepEqual(r.construction.map((c) => [c.project, c.inConstruction, c.milestones[0].placeholderDate]), [["B", true, null], ["A", false, "2028-10-11"]]);
  assert.ok(!r.waiting.some((w) => w.project === "A"), "not in the near-term list");
});

test("only active NY work waits on a schedule, and a manager filter applies", () => {
  const m = [ms("DD", "2026-12-20")];
  const list = [proj({ milestones: m, team: "DC" }), proj({ milestones: m, status: "On Hold" }), proj({ milestones: m, status: "Proposal Submitted" }), proj({ milestones: m, archived: true })];
  assert.equal(placeholderReport(list, { today, withinDays: 30 }).waiting.length, 0);
  assert.equal(placeholderReport([proj({ milestones: m })], { today, withinDays: 30, projectManager: "lee" }).waiting.length, 0);
  assert.equal(placeholderReport([proj({ milestones: m })], { today, withinDays: 30, projectManager: "doe" }).waiting.length, 1);
});

test("hand-typed folder names are read", () => {
  assert.deepEqual(parsePackageName("2026-12-23_Updated Filing Set"), { date: "2026-12-23", title: "Updated Filing Set" });
  assert.deepEqual(parsePackageName("2026_12_22 Draft Field Report"), { date: "2026-12-22", title: "Draft Field Report" });
  assert.deepEqual(parsePackageName("2026-12-3 Updated Drawings"), { date: "2026-12-03", title: "Updated Drawings" });
  for (const bad of ["xxxx-xx-xx_DESCRIPTION", "2026-13-01 X", "2026-02-30 X", "Drawings"]) assert.equal(parsePackageName(bad), null);
  assert.deepEqual(packageOf("99-SAPX260001.00_OUT/2026-12-16_Set/M"), { folder: "2026-12-16_Set", number: "SAPX260001.00", path: "99-SAPX260001.00_OUT/2026-12-16_Set" });
  assert.deepEqual(packageOf("99 📤 Outgoing/2026-12-16_Set"), { folder: "2026-12-16_Set", number: null, path: "99 📤 Outgoing/2026-12-16_Set" });
  assert.equal(packageOf("01-SAPX260001.00_INCOMING/2026-12-16_Set"), null);
});

const row = (folder, prefix = "sapx260001.00") => ({ project_prefix: prefix, folder_path: `99-${prefix.toUpperCase()}_OUTGOING/${folder}` });
const nb = (name, dueDate, o = {}) => ({ name, dueDate, type: "non-billable", pctComplete: 100, ...o });
const check = (rows, projects) => unloggedOutgoing(rows, projects, { today, since: "2026-12-23" });

test("a drive package carries the id of its folder; a SharePoint one carries none", () => {
  const az = "az:NY.N:SAP/2026/SAPX260001.00/99-SAPX260001.00_OUTGOING/2026-12-23_Filing Set/M/a.pdf";
  assert.equal(driveFolderId(az, "99-SAPX260001.00_OUTGOING/2026-12-23_Filing Set"), "az:NY.N:SAP/2026/SAPX260001.00/99-SAPX260001.00_OUTGOING/2026-12-23_Filing Set");
  assert.equal(driveFolderId("b!drive|01ITEM", "99-SAPX260001.00_OUTGOING/2026-12-23_Filing Set"), null);
  const r = check([{ ...row("2026-12-23_Filing Set/M"), item_id: az }, { ...row("2026-12-24_Other"), item_id: "b!drive|01ITEM" }], [proj()]);
  assert.equal(r.notLogged.find((x) => x.date === "2026-12-23").entry.folderId, "az:NY.N:SAP/2026/SAPX260001.00/99-SAPX260001.00_OUTGOING/2026-12-23_Filing Set");
  assert.equal("folderId" in r.notLogged.find((x) => x.date === "2026-12-24").entry, false);
});

test("a package with nothing near it is not logged; its files count once", () => {
  const r = check([row("2026-12-23_Filing Set"), row("2026-12-23_Filing Set/M"), row("2026-12-01_Old Set")], [proj({ milestones: [ms("CD", "2026-12-23")] })]);
  assert.equal(r.packages, 1);
  assert.equal(r.notLogged[0].files, 2);
  assert.deepEqual(r.notLogged[0].entry, { name: "Filing Set", date: "2026-12-23", notes: "From Outgoing folder: 2026-12-23_Filing Set" });
});

test("the same entry, with or without a sender's name, is already logged", () => {
  for (const name of ["Filing Set", "filing set- Pat Doe"]) {
    const r = check([row("2026-12-23_Filing Set")], [proj({ milestones: [nb(name, "2026-12-22")] })]);
    assert.deepEqual([r.alreadyLogged, r.notLogged.length, r.needsLook.length], [1, 0, 0]);
  }
});

test("anything a person should decide is held back with the reason", () => {
  const why = (rows, p) => { const r = check(rows, p); assert.equal(r.notLogged.length, 0); return r.needsLook[0].reasons.join(";"); };
  assert.match(why([row("2026-12-23_Filing Set")], [proj({ milestones: [nb("DOB package", "2026-12-24")] })]), /may already be/);
  assert.match(why([row("2026-12-23_Filing Set")], [proj({ milestones: [nb("Filing Set", "2026-12-23", { pctComplete: 0 })] })]), /may already be/);
  assert.match(why([row("2026-12-23_Site Visit")], [proj()]), /who went/);
  assert.match(why([row("2026-12-23")], [proj()]), /no description/);
  assert.match(why([row("2026-12-23_Filing Set")], [proj({ status: "On Hold" })]), /On Hold/);
  assert.match(why([row("2026-12-23_Tap Letter")], [proj({ archived: true }), proj({ projectNumber: "SAPX260001.04" })]), /shared/);
});

test("other offices are never listed", () => {
  assert.equal(check([row("2026-12-23_Set")], [proj({ team: "DC" })]).notLogged.length, 0);
});

test("both tools are read-only and read projects through the visibility gate", () => {
  const src = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  for (const t of ["list_placeholder_dates", "list_unlogged_outgoing"]) {
    const at = src.indexOf(`mcp.tool("${t}"`), tool = src.slice(at, src.indexOf("\n});", at));
    assert.ok(at > 0 && tool.includes("await getProjects()"));
    assert.ok(!/updateProjectRecord|sbInsert|sbUpsert|getProjectsUnfiltered/.test(tool));
  }
});

test("the portfolio read keeps the project manager these lists are sorted by", () => {
  const src = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  const read = src.slice(src.indexOf('sbGetAllRpcOr("pms_projects_slim"'), src.indexOf("_projCache = { at: now, data }"));
  assert.match(read, /projectManager: r\.projectManager/);
});

test("calendarMilestones lists every on-calendar NY milestone in the window, on-hold and done included", () => {
  const ms = [
    { name: "A", type: "billable", dueDate: "2026-12-28", calendarEventId: "e1", pctComplete: 100 },
    { name: "B", type: "non-billable", dueDate: "2027-01-05", calendarMatch: { date: "2027-01-05" } },
    { name: "Placeholder", type: "billable", dueDate: "2027-01-05" },
    { name: "Far", type: "billable", dueDate: "2027-03-01", calendarEventId: "e2" },
    { name: "Gone", type: "billable", dueDate: "2027-01-06", calendarEventId: "e3", cancelled: true },
  ];
  const mk = (o) => ({ projectNumber: "SAPX260001.00", name: "Job", team: "NY", status: "In Progress", projectManager: "Pat Doe", milestones: ms, ...o });
  const r = calendarMilestones([mk({}), mk({ projectNumber: "SAPX260002.00", status: "On Hold" }), mk({ team: "DC" }), mk({ archived: true })], { from: "2026-12-23", to: "2027-01-13" });
  assert.deepEqual(r.map((x) => [x.project, x.milestone, x.complete, x.onHold]), [
    ["SAPX260001.00", "A", true, false], ["SAPX260002.00", "A", true, true],
    ["SAPX260001.00", "B", false, false], ["SAPX260002.00", "B", false, true]]);
  assert.equal(isOnHold("On Hold"), true); assert.equal(isOnHold("In Progress"), false);
});

test("index.ts: the sync refuses an on-hold project unless told, before any write", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  const tool = src.slice(src.indexOf('mcp.tool("sync_milestones_to_calendar"'));
  assert.ok(tool.indexOf("isOnHold(p.status) && !allowOnHold") > 0);
  assert.ok(tool.indexOf("isOnHold(p.status) && !allowOnHold") < tool.indexOf("updateProjectRecord("));
});

test("unloggedOutgoing: the three lists add up to packages, and folders with no NY project are counted apart", () => {
  const rows = [
    { folder_path: "Outgoing/2026-12-22_Set A/a.pdf", project_prefix: "sapx260001.00", item_id: "x" },
    { folder_path: "Outgoing/2026-12-23_Set B/b.pdf", project_prefix: "sadc260009.00", item_id: "y" },
  ];
  const ny = [{ projectNumber: "SAPX260001.00", name: "Job", team: "NY", status: "In Progress", milestones: [] }];
  const r = unloggedOutgoing(rows, ny, { today: "2026-12-30", since: "2026-12-23" });
  assert.equal(r.packages, 1);
  assert.equal(r.alreadyLogged + r.notLogged.length + r.needsLook.length, r.packages);
  assert.deepEqual(r.noNyProject, [{ number: "SADC260009.00", folder: "2026-12-23_Set B", date: "2026-12-23" }]);
});
