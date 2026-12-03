// Which lessons still cover the records they link.
//
//   node --test supabase/functions/pms-mcp/lessonCoverage.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { lessonCoversItsRecords, isPromotedToAgencyPreference, PROMOTED_NOTE_PREFIX, COVERING_LESSON_STATUSES } from "./lessonCoverage.ts";

test("approved and suggested cover; rejected and plain archived do not", () => {
  assert.equal(lessonCoversItsRecords({ status: "approved" }), true);
  assert.equal(lessonCoversItsRecords({ status: "suggested" }), true);
  assert.equal(lessonCoversItsRecords({ status: "rejected", review_note: "Promoted to Agency Preferences (SCA)" }), false);
  assert.equal(lessonCoversItsRecords({ status: "archived" }), false);
  assert.equal(lessonCoversItsRecords({ status: "archived", review_note: "Superseded" }), false);
  assert.equal(lessonCoversItsRecords(null), false);
});

test("an archived lesson promoted to Agency Preferences still covers", () => {
  assert.equal(isPromotedToAgencyPreference({ status: "archived", review_note: "Promoted to Agency Preferences (SCA)" }), true);
  assert.equal(isPromotedToAgencyPreference({ status: "archived", review_note: "  promoted to agency preferences (DASNY)" }), true);
  assert.equal(lessonCoversItsRecords({ status: "archived", review_note: "Promoted to Agency Preferences (NYC DEP)" }), true);
});

test("the note matches what the Intelligence console writes on promote", () => {
  const page = readFileSync(new URL("../../../SettyIntelligence.html", import.meta.url), "utf8");
  assert.ok(page.includes('review_note: "' + PROMOTED_NOTE_PREFIX + ' ("'),
    "SettyIntelligence.html reallyPromoteLesson must keep writing this review_note, or promoted lessons stop covering their records");
  assert.equal(COVERING_LESSON_STATUSES, "status=in.(approved,suggested,archived)");
});
