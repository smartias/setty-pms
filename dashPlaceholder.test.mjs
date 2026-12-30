// The Team Dashboard never calls a NY placeholder date overdue
// (isPlaceholderDate in SettyPMS.html).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dateStatus, needsConstructionSchedule as connectorRule } from "./supabase/functions/pms-mcp/scheduleDates.ts";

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

test("a CA placeholder asks for the construction schedule, the same on the page and in the connector", () => {
  const page = new Function(["milestoneStatus", "isMilestoneDone", "isPlaceholderDate", "needsConstructionSchedule"].map(grab).join("") + "return needsConstructionSchedule;")();
  const ca = { type: "billable", name: "Construction Administration", dueDate: "2028-10-11", pctComplete: 0 };
  const cases = [
    [ca, true], [{ ...ca, dueDate: "" }, true], [{ ...ca, name: "CA RFIS" }, true], [{ ...ca, name: "Phase 2 Construction" }, true],
    [{ ...ca, name: "CO: Design — CA Hyatt" }, true], [{ ...ca, name: "Construction Support services" }, true],
    [{ ...ca, name: "100% Construction Documents" }, false], [{ ...ca, name: "CO: Design — Post CA Hyatt" }, false],
    [{ ...ca, name: "Pre-Construction Survey" }, false], [{ ...ca, name: "Construction Cost Estimate" }, false],
    [{ ...ca, name: "Workshops BOD", phase: "CA" }, false], [{ ...ca, type: "non-billable" }, false],
    [{ ...ca, calendarEventId: "x" }, false], [{ ...ca, pctComplete: 100 }, false], [{ ...ca, cancelled: true }, false],
  ];
  for (const [x, want] of cases) {
    assert.equal(page(x, "NY"), want, x.name);
    assert.equal(connectorRule(x, "NY"), want, x.name);
    assert.equal(page(x, "DC"), false);
    assert.equal(connectorRule(x, "DC"), false);
  }
});

test("the dashboard's overdue filter and red date both leave placeholders out", () => {
  assert.match(src, /isOverdueItem = m => .*!isWaitingItem\(m\)/);
  assert.match(src, /const isOverdue = m\.dueDate && .*!isWaiting;/);
  assert.ok(src.includes('projectTeam: p.team'));
});
