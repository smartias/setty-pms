// Tests for the "On hold" line in the Monday email
// (supabase/functions/pms-user-emails/onHold.ts).
// Run: node --test onHold.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { onHoldBlock, onHoldByPm, siteVisitReminder } from "./supabase/functions/pms-user-emails/onHold.ts";

const names = new Map([["pat lee", "pat@example.com"], ["sam roe", "sam@example.com"]]);
const row = (number, status, pm, extra = {}) => ({ team: "NY", project: { projectNumber: number, name: "Job " + number, status, projectManager: pm, ...extra } });

test("each PM gets only their own on-hold projects, sorted", () => {
  const m = onHoldByPm([
    row("B2", "On Hold", "Pat Lee"), row("A1", "On Hold", "pat lee "), row("C3", "In Progress", "Pat Lee"),
    row("D4", "On Hold", "Sam Roe"), row("E5", "On Hold", "Nobody Known"), row("F6", "On Hold", "Pat Lee", { archived: true }),
  ], names);
  assert.deepEqual(m.get("pat@example.com").map((p) => p.projectNumber), ["A1", "B2"]);
  assert.deepEqual(m.get("sam@example.com").map((p) => p.projectNumber), ["D4"]);
  assert.equal(m.size, 2);
});

test("the line is small print, escaped, and empty when there is nothing on hold", () => {
  assert.equal(onHoldBlock([]), "");
  const html = onHoldBlock([{ projectNumber: "A1", projectName: "R&D <Lab>" }]);
  assert.match(html, /font-size:8pt/);
  assert.match(html, /On hold \(1\)/);
  assert.ok(html.includes("A1 R&amp;D &lt;Lab&gt;"));
});

test("the email draws the line for the recipient", () => {
  const src = readFileSync(new URL("./supabase/functions/pms-user-emails/index.ts", import.meta.url), "utf8");
  assert.ok(src.includes("onHoldBlock(heldByPm.get(r.email) || [])"));
  assert.ok(src.includes("${held}"));
});

test("the site visit reminder shows only when asked, and names the dashboard button the page has", () => {
  assert.equal(siteVisitReminder(false), "");
  const html = siteVisitReminder(true);
  assert.match(html, /Went on a site visit\?/);
  assert.ok(html.includes("+ Non-Billable Milestone"));
  assert.ok(readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8").includes("+ Non-Billable Milestone"));
  const src = readFileSync(new URL("./supabase/functions/pms-user-emails/index.ts", import.meta.url), "utf8");
  assert.ok(src.includes('p.team === "NY" && p.memberEmails.has(r.email)'));
});
