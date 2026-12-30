// Tests for the "placeholder date" tag in the Monday email
// (supabase/functions/pms-user-emails/placeholderDate.ts).
// Run: node --test placeholderDate.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isPlaceholderDate, PLACEHOLDER_TAG } from "./supabase/functions/pms-user-emails/placeholderDate.ts";

test("a NY date is a placeholder unless it is on the NYC calendar", () => {
  assert.equal(isPlaceholderDate({ dueDate: "2027-01-08" }, "NY"), true);
  assert.equal(isPlaceholderDate({ dueDate: "2027-01-08", calendarEventId: "abc" }, "NY"), false);
  assert.equal(isPlaceholderDate({ dueDate: "2027-01-08", calendarMatch: { date: "2027-01-08" } }, "NY"), false);
  assert.equal(isPlaceholderDate({ dueDate: "2027-01-08", calendarMatch: { date: "2027-01-15" } }, "NY"), true);
});

test("other offices are never tagged", () => {
  assert.equal(isPlaceholderDate({ dueDate: "2027-01-08" }, "DC"), false);
  assert.equal(isPlaceholderDate({ dueDate: "2027-01-08" }, ""), false);
});

test("the email tags milestones only, and passes the project's office in", () => {
  const src = readFileSync(new URL("./supabase/functions/pms-user-emails/index.ts", import.meta.url), "utf8");
  assert.ok(src.includes("placeholder: isPlaceholderDate(m, team)"));
  assert.ok(src.includes('String(row.team || ""));'));
  assert.equal(src.split("placeholder: i.placeholder").length - 1, 3);
  assert.match(PLACEHOLDER_TAG, /placeholder date/);
});
