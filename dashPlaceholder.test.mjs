// The Team Dashboard never calls a NY placeholder date overdue
// (isPlaceholderDate in SettyPMS.html).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dateStatus } from "./supabase/functions/pms-mcp/scheduleDates.ts";

const src = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const grab = (n) => src.match(new RegExp(`function ${n}\\([\\s\\S]*?\\n}\\n`))[0];
const isPlaceholderDate = new Function(
  `${grab("milestoneStatus")}${grab("isMilestoneDone")}${grab("isPlaceholderDate")}return isPlaceholderDate;`)();
const m = { type: "billable", name: "100% CD", dueDate: "2026-12-01", pctComplete: 0 };

test("only an open, dated NY milestone that is not on the calendar is a placeholder", () => {
  assert.equal(isPlaceholderDate(m, "NY"), true);
  assert.equal(isPlaceholderDate({ ...m, calendarEventId: "x" }, "NY"), false);
  assert.equal(isPlaceholderDate(m, "DC"), false);
  assert.equal(isPlaceholderDate(m, null), false);
  assert.equal(isPlaceholderDate({ ...m, pctComplete: 100 }, "NY"), false);
  assert.equal(isPlaceholderDate({ ...m, dueDate: "" }, "NY"), false);
  assert.equal(isPlaceholderDate({ ...m, type: "rfi" }, "NY"), false);
});

test("the page and the connector agree", () => {
  for (const x of [m, { ...m, calendarMatch: { date: m.dueDate } }, { ...m, calendarMatch: { date: "2026-11-01" } }, { ...m, calendarEventId: "x" }, { ...m, dueDate: "" }])
    for (const team of ["NY", "DC"])
      assert.equal(isPlaceholderDate(x, team), dateStatus(x, team) === "placeholder");
});

test("the dashboard's overdue filter and red date both leave placeholders out", () => {
  assert.match(src, /isOverdueItem = m => .*!isWaitingItem\(m\)/);
  assert.match(src, /const isOverdue = m\.dueDate && .*!isWaiting;/);
  assert.ok(src.includes('projectTeam: p.team'));
});
