// The reader behind POST /pms-billing-feed/v1/pms/timesheet-hours.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readTimesheetFeed, isoDay, feedHours, MAX_ENTRIES } from "./supabase/functions/pms-billing-feed/timesheetFeed.js";

const entry = (o = {}) => ({ projectNumber: "SAPX216001.00", date: "2026-12-18", hours: 7.5, employee: "Jane Doe", ...o });

test("isoDay takes only a real day written YYYY-MM-DD", () => {
  assert.equal(isoDay("2026-12-18"), "2026-12-18");
  assert.equal(isoDay(" 2026-12-18 "), "2026-12-18");
  assert.equal(isoDay("2026-02-30"), "");
  assert.equal(isoDay("18/12/2026"), "");
  assert.equal(isoDay("2026-12-18T00:00:00Z"), "");
  assert.equal(isoDay(null), "");
});

test("feedHours takes numbers and plain numeric text", () => {
  assert.equal(feedHours(7.5), 7.5);
  assert.equal(feedHours("7.255"), 7.26);
  assert.equal(feedHours(-2), -2);
  assert.equal(feedHours("1e3"), null);
  assert.equal(feedHours("7:30"), null);
  assert.equal(feedHours(NaN), null);
  assert.equal(feedHours(""), null);
});

test("a good post becomes rows in the database's shape", () => {
  const r = readTimesheetFeed({ entries: [entry({ projectNumber: " sapx216001.00 ", employeeEmail: "Jane.Doe@Setty.com", sovLine: "30% Design", note: " x " })] });
  assert.equal(r.ok, true);
  assert.deepEqual(r.rows, [{
    project_number: "SAPX216001.00", work_date: "2026-12-18", hours: 7.5,
    employee: "Jane Doe", employee_email: "jane.doe@setty.com", sov_line: "30% Design", note: "x",
  }]);
  assert.equal(r.from, ""); assert.equal(r.to, "");
});

test("snake_case names are read too", () => {
  const r = readTimesheetFeed({ entries: [{ project_number: "A1", work_date: "2026-12-01", hours: "4", employee_name: "Sam", employee_email: "s@setty.com", sov_line: "CA" }] });
  assert.equal(r.ok, true);
  assert.deepEqual(r.rows[0], { project_number: "A1", work_date: "2026-12-01", hours: 4, employee: "Sam", employee_email: "s@setty.com", sov_line: "CA", note: "" });
});

test("one bad entry refuses the whole post and says which", () => {
  const r = readTimesheetFeed({ entries: [entry(), entry({ date: "18/12/2026" }), entry({ projectNumber: "" }), entry({ hours: "lots" }), entry({ hours: 5000 }), "x"] });
  assert.equal(r.ok, false);
  assert.equal(r.errorCount, 5);
  assert.deepEqual(r.errors.map(e => [e.index, e.field]), [[1, "date"], [2, "projectNumber"], [3, "hours"], [4, "hours"], [5, ""]]);
  assert.match(r.error, /5 of 6 entries/);
  assert.equal(r.rows, undefined);
});

test("the error list is capped but the count is not", () => {
  const r = readTimesheetFeed({ entries: Array.from({ length: 80 }, () => entry({ hours: null })) });
  assert.equal(r.errorCount, 80);
  assert.equal(r.errors.length, 50);
  assert.equal(r.errors[0].message, "missing");
});

test("zero-hour entries are left out, not refused", () => {
  const r = readTimesheetFeed({ entries: [entry(), entry({ hours: 0 }), entry({ hours: "0.00" })] });
  assert.equal(r.ok, true);
  assert.equal(r.rows.length, 1);
  assert.equal(r.zeroHours, 2);
  assert.equal(readTimesheetFeed({ entries: [entry({ hours: 0 })] }).ok, false);
});

test("a period needs both ends, in order, and holds every entry", () => {
  assert.match(readTimesheetFeed({ from: "2026-12-01", entries: [entry()] }).error, /together/);
  assert.match(readTimesheetFeed({ from: "12/01/2026", to: "2026-12-31", entries: [entry()] }).error, /YYYY-MM-DD/);
  assert.match(readTimesheetFeed({ from: "2026-12-31", to: "2026-12-01", entries: [entry()] }).error, /after/);
  assert.match(readTimesheetFeed({ from: "2025-01-01", to: "2026-12-31", entries: [entry()] }).error, /366 days/);
  const out = readTimesheetFeed({ from: "2026-12-01", to: "2026-12-10", entries: [entry()] });
  assert.equal(out.ok, false);
  assert.match(out.errors[0].message, /outside 2026-12-01 to 2026-12-10/);
  const ok = readTimesheetFeed({ from: "2026-12-01", to: "2026-12-31", entries: [entry()] });
  assert.equal(ok.ok, true);
  assert.equal(ok.from, "2026-12-01"); assert.equal(ok.to, "2026-12-31");
});

test("an empty list clears a period but is refused without one", () => {
  assert.equal(readTimesheetFeed({ entries: [] }).ok, false);
  const r = readTimesheetFeed({ from: "2026-12-20", to: "2026-12-20", entries: [] });
  assert.equal(r.ok, true);
  assert.deepEqual(r.rows, []);
});

test("bodies that are not the contract are refused", () => {
  assert.equal(readTimesheetFeed(null).ok, false);
  assert.equal(readTimesheetFeed([entry()]).ok, false);
  assert.equal(readTimesheetFeed({ rows: [entry()] }).ok, false);
  assert.match(readTimesheetFeed({ entries: new Array(MAX_ENTRIES + 1).fill(entry()) }).error, /at most 20000/);
});

test("the function serves the route and loads through pms_timesheet_load", () => {
  const src = readFileSync(new URL("./supabase/functions/pms-billing-feed/index.ts", import.meta.url), "utf8");
  assert.match(src, /from "\.\/timesheetFeed\.js"/);
  assert.match(src, /timesheet-hours/);
  assert.match(src, /rpc\/pms_timesheet_load/);
});
