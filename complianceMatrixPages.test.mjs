// The spec check a submittal review saves (aiReview.compliance) is drawn by
// caReviewEmail.js for the PMS item window and the Tracker panel, and the
// INTERNAL assignment email carries one summary line. An email that leaves
// Setty carries none of it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (f) => readFileSync(new URL(f, import.meta.url), "utf8");
globalThis.window = globalThis;
await import("./caReviewEmail.js");
const C = globalThis.CaReviewEmail;

const ai = { suggestedStamp: "Revise and Resubmit", suggestedResponse: "1. Resubmit.", compliance: [
  { requirement: "Hose <stainless>", specRef: "22 05 16, 2.2.A.5", submitted: "bronze, p.3", status: "does-not-comply", note: "all sizes" },
  { requirement: "NSF 61 certificate", status: "not-submitted", earlier: "still-open" },
  { requirement: "Dew point 35 F", status: "cannot-verify" },
  { requirement: "UL 20", submitted: "stated, p.1", status: "complies", earlier: "resolved" },
  { requirement: "Bad row", status: "maybe" }, null,
] };

test("the summary counts the four results and skips a row it does not know", () => {
  assert.equal(C.complianceSummary(ai), "4 requirements checked: 1 does not comply, 1 could not be verified, 1 not submitted, 1 complies");
  assert.equal(C.complianceSummary({}), "");
  assert.equal(C.complianceSummary({ compliance: [{ requirement: "x", status: "complies" }] }), "1 requirement checked: 1 complies");
});

test("the table shows the open rows first, folds the ones that comply and escapes every value", () => {
  const h = C.complianceHtml(ai);
  assert.ok(h.indexOf("Does not comply") < h.indexOf("<details"), "open rows are above the fold");
  assert.ok(h.indexOf("<details") < h.indexOf("UL 20"), "a row that complies is inside it");
  assert.match(h, /Hose &lt;stainless&gt;/);
  assert.doesNotMatch(h, /<stainless>/);
  assert.match(h, /Open last round, still open/);
  assert.match(h, /Open last round, resolved/);
  assert.match(h, /Show the 1 that complies/);
  assert.doesNotMatch(h, /Bad row/);
  assert.equal(C.complianceHtml({ compliance: [] }), "");
  assert.match(C.complianceHtml({ compliance: [{ requirement: "x", status: "complies" }] }), /<details style='margin-top:6px' open>.*All 1 comply/);
});

test("the internal email carries one line, an outside forward and an RFI carry none", () => {
  assert.match(C.aiSection({ ai, isRFI: false, internal: true }), /Spec check: 4 requirements checked: .* The table is on the item in the PMS\./);
  assert.doesNotMatch(C.aiSection({ ai, isRFI: false, internal: true }), /<table style='border-collapse/);
  assert.doesNotMatch(C.aiSection({ ai, isRFI: false, internal: false }), /Spec check|NSF 61/);
  assert.doesNotMatch(C.aiSection({ ai, isRFI: true, internal: true }), /Spec check/);
});

test("both pages draw it with the shared file, right after the reviewer's questions", () => {
  const pms = read("./SettyPMS.html"), tracker = read("./RFISubmittalSync_Preview.html");
  assert.match(pms, /<CaReviewerQuestions ai=\{ai\} \/>\r?\n\s*\{!isRFI && <CaComplianceMatrix ai=\{ai\} \/>\}/);
  assert.match(pms, /window\.CaReviewEmail\.complianceHtml\(ai\)/);
  assert.match(tracker, /window\.CaReviewEmail\.complianceHtml\(ai\)/);
  for (const page of [pms, tracker]) assert.doesNotMatch(page, /does-not-comply/, "the statuses live in caReviewEmail.js only");
});

test("the skill tells the review to make the rows, save them and carry the open ones forward", () => {
  const skill = read("./.claude/skills/submittal-rfi-review/SKILL.md");
  assert.match(skill, /\*\*The spec check, requirement by requirement \(submittals\)\.\*\*/);
  for (const s of ["complies", "does-not-comply", "cannot-verify", "not-submitted"]) assert.ok(skill.includes("- `" + s + "`:"), s);
  assert.match(skill, /Never pass an\s+item you could not check/);
  assert.match(skill, /`compliance` rows from the spec check/);
  assert.match(skill, /`openRequirements`[\s\S]{0,260}`resolved` or `still-open`/);
  assert.match(skill, /the contractor never sees it/);
});

test("the hardest call shows in both panels and the internal email only, labelled as Claude checking itself", () => {
  const hc = { ...ai, hardestCall: { call: "R&R <not> AAN", counter: "The switch meets 26 27 26", held: false, change: "Stamp now AAN" } };
  const h = C.hardestCallHtml(hc);
  assert.match(h, /R&amp;R &lt;not&gt; AAN/);
  assert.match(h, /the review was changed\. Stamp now AAN/);
  assert.match(h, /Claude checking its own review, not a second reviewer\./);
  assert.match(C.hardestCallHtml({ hardestCall: { call: "a", counter: "b", held: true } }), /the call stood\./);
  assert.equal(C.hardestCallHtml({ hardestCall: { call: "a", counter: "b" } }), "");
  assert.match(C.aiSection({ ai: hc, isRFI: true, internal: true }), /Hardest call, argued the other way/);
  assert.doesNotMatch(C.aiSection({ ai: hc, isRFI: true, internal: false }), /Hardest call|26 27 26/);
  const pms = read("./SettyPMS.html"), tracker = read("./RFISubmittalSync_Preview.html");
  assert.match(pms, /<CaComplianceMatrix ai=\{ai\} \/>\}\r?\n\s*<CaHardestCall ai=\{ai\} \/>/);
  assert.match(tracker, /window\.CaReviewEmail\.hardestCallHtml\(ai\)/);
});
