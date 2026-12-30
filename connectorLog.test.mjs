// Tests for the "Logged for you" block of the Monday email
// (supabase/functions/pms-user-emails/connectorLog.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { connectorLogByPm, connectorLogBlock } from "./supabase/functions/pms-user-emails/connectorLog.ts";
import { planCompletedMilestones } from "./supabase/functions/pms-mcp/nonBillableLog.ts";

const names = new Map([["pat doe", "pat.doe@example.com"]]);
const since = "2026-12-28T13:00:00.000Z";
const ctx = { today: "2027-01-04", at: "2027-01-04T09:40:00.000Z", by: "Kim Lee", newId: () => "n" };
const base = { name: "Job", projectNumber: "SAPX260001.00", projectManager: "Pat Doe", milestones: [
  { type: "non-billable", name: "Site Visit", dueDate: "2026-12-30", pctComplete: 100 },
  { type: "non-billable", name: "Typed by hand", dueDate: "2026-12-29", pctComplete: 100 }] };
const logged = planCompletedMilestones(base, [
  { name: "Bid Set", date: "2026-12-31" }, { name: "Site Visit- Ray", date: "2026-12-30", renameFrom: "Site Visit" }], ctx).project;

test("the PM is told what the connector really wrote, and nothing typed by hand", () => {
  const r = connectorLogByPm([{ team: "NY", project: logged }], names, since);
  assert.deepEqual([...r.keys()], ["pat.doe@example.com"]);
  assert.deepEqual(r.get("pat.doe@example.com").map((l) => [l.kind, l.name, l.from, l.by]),
    [["renamed", "Site Visit- Ray", "Site Visit", "Kim Lee"], ["added", "Bid Set", undefined, "Kim Lee"]]);
});

test("other offices, older entries and projects without a known PM are left out", () => {
  assert.equal(connectorLogByPm([{ team: "DC", project: logged }], names, since).size, 0);
  assert.equal(connectorLogByPm([{ team: "NY", project: logged }], names, "2027-01-05T00:00:00Z").size, 0);
  assert.equal(connectorLogByPm([{ team: "NY", project: { ...logged, projectManager: "" } }], names, since).size, 0);
});

test("the block escapes text and is empty when nothing was logged", () => {
  assert.equal(connectorLogBlock([], "https://x"), "");
  const h = connectorLogBlock([{ kind: "added", name: "<b>Set</b>", date: "2026-12-31", by: "", projectName: "A&B", projectNumber: "1" }], "https://x");
  assert.ok(h.includes("&lt;b&gt;Set") && h.includes("A&amp;B") && h.includes("12/31"));
  assert.ok(h.includes("Added to the PMS as complete"));
  const named = connectorLogBlock([{ kind: "renamed", name: "Site Visit- Kim", from: "Site Visit", date: "2026-12-31", by: "Kim Lee", projectName: "A", projectNumber: "1" }], "https://x");
  assert.ok(named.includes("Renamed from &quot;Site Visit&quot;") && !named.includes("for Kim Lee"));
});

test("the email function reads the team, passes the block, and sends for logged items alone", () => {
  const src = readFileSync(new URL("./supabase/functions/pms-user-emails/index.ts", import.meta.url), "utf8");
  assert.ok(src.includes("/pms_projects?select=id,team,project"));
  assert.ok(src.includes("connectorLogBlock(logged, PMS_URL)"));
  assert.ok(src.includes("kudos.length === 0 && logged.length === 0"));
});

test("a date moved to match the calendar is reported with the old date", () => {
  const p = { ...base, milestones: [{ type: "billable", name: "100% CD", dueDate: "2027-02-20", dateSyncedBy: { via: "connector", by: "Kim Lee", at: ctx.at, from: "2027-02-01" } }] };
  const [l] = connectorLogByPm([{ team: "NY", project: p }], names, since).get("pat.doe@example.com");
  assert.equal(l.kind, "moved");
  assert.match(connectorLogBlock([l], "https://x"), /Date changed from 2\/1 to match the NYC calendar/);
});

test("a milestone it completed is reported with the date it was due", () => {
  const p = { ...base, milestones: [{ type: "non-billable", name: "Energy analysis", dueDate: "2026-12-17", completedBy: { via: "connector", by: "Kim Lee", at: ctx.at, from: "2026-12-09" } }] };
  const [l] = connectorLogByPm([{ team: "NY", project: p }], names, since).get("pat.doe@example.com");
  assert.match(connectorLogBlock([l], "https://x"), /Closed out, date changed from 12\/9/);
});
