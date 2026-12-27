import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { caRiskSignals, caRiskItemText, rateCaRisk, riskTextOf, submittalRound, CA_RISK_LEVELS } from "./caRisk.ts";

const here = new URL(".", import.meta.url);
const keys = (a) => caRiskSignals(a).map((s) => s.key);

test("the office's standing RFI paragraphs are not a reason", () => {
  // The two standing paragraphs as Newforma mails them (a real item, 2026-12).
  const boiler = "Question: Can the unit heater be relocated? General Notations: This RFI, RFI response, and related correspondence, written, verbal, or other; is not an authorization to proceed with work which requires additional costs. If any RFI reply requires a change to the contract documents, the contractor shall issue for review, a Proposed Change Order (PCO). Additional costs are authorized only after a PCO has been reviewed, and formally issued as an Accepted Change Order (ACO). If the contractor believes an RFI response has materially changed the contract documents, or would subsequently create conflicts in work, or conflicts in coordination with their own or an associated trade; the contractor must state such concerns formally and promptly, prior to acting upon the RFI response. Response: ";
  assert.doesNotMatch(riskTextOf([boiler]), /additional costs|change order|conflicts in work/i);
  assert.match(riskTextOf([boiler]), /unit heater be relocated/);
  assert.deepEqual(keys({ type: "rfi", text: boiler }), []);
});

test("signals read off the item", () => {
  assert.deepEqual(keys({ type: "submittal", number: "211313-004-0", specSection: "21 13 13", text: "Wet pipe sprinkler heads" }), ["life-safety-system"]);
  assert.deepEqual(keys({ type: "submittal", number: "232116-003-0", specSection: "23 21 16", text: "Air Separators AS & ASL IOM" }), []);
  assert.deepEqual(keys({ type: "submittal", number: "232116-003-2", specSection: "23 21 16", text: "Air separators, substitution request in lieu of specified" }), ["substitution", "late-round"]);
  assert.deepEqual(keys({ type: "rfi", discipline: "Mechanical", text: "Refrigerant piping conflicts with electrical panels; confirm if this is a change order." }), ["cost", "field-condition"]);
  assert.deepEqual(keys({ type: "rfi", discipline: "Fire Alarm", text: "Device count" }), ["life-safety-system"]);
  assert.deepEqual(keys({ type: "submittal", number: "230553-001-1", text: "Pipe labels" }), [], "one resubmission is ordinary");
  assert.equal(submittalRound("232116-003-2"), 2);
  assert.equal(submittalRound("RFI-135"), null);
});

test("the level is a floor set by what the review found", () => {
  assert.equal(rateCaRisk({ type: "submittal", redFlags: [], suggestedStamp: "Approved" }).level, "low");
  const high = rateCaRisk({ type: "submittal", redFlags: [{ severity: "life-safety" }, { severity: "cost" }, { severity: "polish" }], suggestedStamp: "Approved as Noted" });
  assert.deepEqual([high.level, high.reasons], ["high", ["1 life-safety red flag", "1 cost red flag", "1 polish red flag"]]);
  // Cost and agency flags are on nearly every review (88 of 97 on 2026-12-27): medium, not high.
  const cost = rateCaRisk({ type: "submittal", redFlags: [{ severity: "cost" }, { severity: "cost" }, { severity: "agency" }], suggestedStamp: "Approved as Noted" });
  assert.deepEqual([cost.level, cost.reasons], ["medium", ["1 agency red flag", "2 cost red flags"]]);
  assert.equal(rateCaRisk({ type: "rfi", redFlags: [{ severity: "polish" }] }).level, "caution");
  const raised = rateCaRisk({ type: "rfi", redFlags: [{ severity: "cost" }], stated: { level: "high", why: "a wrong answer re-pipes two floors" } });
  assert.deepEqual([raised.level, raised.reasons[0]], ["high", "review: a wrong answer re-pipes two floors"]);
  // The user's rule (2026-12-27): a cost that comes from an error is high, and the more expensive the higher.
  // ...but a SMALL one is a caution, not high (the user, same day, after a diffuser return with two small ones came out high).
  const err = rateCaRisk({ type: "rfi", redFlags: [{ severity: "cost", designError: true, costSize: "moderate" }] });
  assert.deepEqual([err.level, err.reasons[0]], ["high", "1 moderate or large cost flag from an error or omission in our documents"]);
  assert.equal(rateCaRisk({ type: "rfi", redFlags: [{ severity: "cost", designError: true, costSize: "large" }] }).level, "high");
  const smallErr = rateCaRisk({ type: "rfi", redFlags: [{ severity: "cost", designError: true, costSize: "small" }, { severity: "cost", designError: true }] });
  assert.deepEqual([smallErr.level, smallErr.reasons[0]], ["medium", "2 small cost flags from an error or omission in our documents"]);
  const big = rateCaRisk({ type: "submittal", redFlags: [{ severity: "cost", designError: false, costSize: "large" }, { severity: "cost", costSize: "large" }] });
  assert.deepEqual([big.level, big.reasons[0]], ["high", "2 large cost flags"]);
  assert.equal(rateCaRisk({ type: "rfi", redFlags: [{ severity: "cost", designError: false, costSize: "moderate" }] }).level, "medium");
  assert.equal(rateCaRisk({ type: "rfi", redFlags: [{ severity: "agency", designError: true, costSize: "large" }] }).level, "medium", "the two fields count on cost flags only");
  assert.equal(rateCaRisk({ type: "rfi", redFlags: [{ severity: "cost", designError: "true" }] }).level, "medium", "only a real true counts");
  const late = rateCaRisk({ type: "submittal", redFlags: [{ severity: "rfi-bait", scheduleImpact: true }, { severity: "agency", scheduleImpact: false }] });
  assert.deepEqual([late.level, late.reasons[0]], ["high", "1 flag that would delay the job"]);
  // The user's colours (2026-12-27): a submittal going back for the contractor's reasons is orange, not red.
  assert.equal(rateCaRisk({ type: "submittal", suggestedStamp: "Rejected" }).level, "medium");
  assert.equal(rateCaRisk({ type: "submittal", suggestedStamp: "Rejected", redFlags: [{ severity: "cost", designError: true, costSize: "moderate" }] }).level, "high", "rejected because of our own error stays red");
  assert.equal(rateCaRisk({ type: "submittal", suggestedStamp: "Revise and Resubmit" }).level, "medium");
  assert.equal(rateCaRisk({ type: "rfi", suggestedStamp: "Rejected" }).level, "low", "an RFI has no stamp");
  // Yellow: minor coordination items and comments.
  assert.equal(rateCaRisk({ type: "rfi", redFlags: [{ severity: "rfi-bait" }] }).level, "caution");
  assert.equal(rateCaRisk({ type: "submittal", markedSelection: { confirmed: false } }).level, "caution");
  assert.equal(rateCaRisk({ type: "submittal", markedSelection: { confirmed: true } }).level, "low");
  assert.equal(rateCaRisk({ type: "rfi", signals: [{ key: "field-condition", label: "x" }] }).level, "caution");
  assert.equal(rateCaRisk({ type: "rfi", redFlags: [{ severity: "rfi-bait" }, { severity: "cost" }] }).level, "medium", "orange outranks yellow");
  assert.equal(rateCaRisk({ type: "rfi", signals: [{ key: "life-safety-system", label: "x" }] }).level, "medium", "a signal alone is medium, never high");
});

test("the review may raise the level, never lower it", () => {
  const up = rateCaRisk({ type: "rfi", stated: { level: "high", why: "Answer moves a 4 in. main through a rated wall" } });
  assert.deepEqual([up.level, up.reasons[0], up.statedLevel], ["high", "review: Answer moves a 4 in. main through a rated wall", "high"]);
  const down = rateCaRisk({ type: "submittal", redFlags: [{ severity: "life-safety" }], stated: { level: "low", why: "routine" } });
  assert.equal(down.level, "high");
  assert.ok(down.reasons.includes("the review rated it low; kept at high by rule"));
  assert.equal(rateCaRisk({ type: "rfi", stated: { level: "urgent" } }).statedLevel, undefined);
  assert.deepEqual(rateCaRisk({ type: "rfi" }).reasons, ["no red flags and nothing in the item that raises it"]);
  assert.deepEqual([...CA_RISK_LEVELS], ["high", "medium", "caution", "low"]);
});

test("save_ca_review stores the rated level and the packet offers the signals", () => {
  const src = readFileSync(new URL("index.ts", here), "utf8");
  const save = src.slice(src.indexOf('mcp.tool("save_ca_review"'));
  const tool = save.slice(0, save.indexOf("mcp.tool(", 10));
  assert.match(tool, /risk: z\.object\(/);
  assert.match(tool, /rateCaRisk\(/);
  assert.match(tool, /caRiskSignals\(/);
  const pkt = readFileSync(new URL("caReviewPacket.ts", here), "utf8");
  assert.match(pkt, /caRiskSignals\(/);
  assert.match(pkt, /CA_RISK_NOTE/);
});

test("the question on the office's return form survives the boilerplate strip", () => {
  const form = "General Notations: This RFI, RFI response, and related correspondence, written, verbal, or other; is not an authorization to proceed with work which requires additional costs. If any RFI reply requires a change to the contract documents, the contractor shall issue for review, a Proposed Change Order (PCO). Additional costs are authorized only after a PCO has been reviewed, and formally issued as an Accepted Change Order (ACO). If the contractor believes an RFI response has materially changed the contract documents, or would subsequently create conflicts in work, or conflicts in coordination with their own or an associated trade; the contractor must state such concerns formally and promptly, prior to acting upon the RFI response. Question: The existing conditions do not match the drawings; will this be a change order? Response: ";
  assert.match(riskTextOf([form]), /existing conditions do not match/);
  assert.deepEqual(keys({ type: "rfi", text: form }), ["cost", "field-condition"]);
});

test("the packet and the save tool read the same words of the item", () => {
  const item = { title: "Unit heater", description: "Relocate UH-3", notes: "Duct conflicts with the beam at grid C", response: "See SK-2", comments: "" };
  assert.equal(caRiskItemText(item), "Unit heater \n Relocate UH-3 \n Duct conflicts with the beam at grid C \n See SK-2");
  assert.deepEqual(keys({ type: "rfi", text: caRiskItemText(item) }), ["field-condition"]);
  for (const f of ["index.ts", "caReviewPacket.ts"]) {
    const src = readFileSync(new URL(f, here), "utf8");
    assert.match(src, /caRiskSignals\(\{[^}]*text: caRiskItemText\(/s, f);
  }
});

test("what the review is told to call high matches the narrow rule", () => {
  const here = new URL(".", import.meta.url);
  const idx = readFileSync(new URL("index.ts", here), "utf8");
  const skill = readFileSync(new URL("../../../.claude/skills/submittal-rfi-review/SKILL.md", here), "utf8");
  for (const src of [idx, skill]) assert.doesNotMatch(src.replace(/\s+/g, " "), /high\W{0,6} when a wrong answer costs money|high: a wrong answer costs money/i);
  assert.match(idx, /An ordinary cost is medium, not high/);
  assert.match(skill.replace(/\s+/g, " "), /An ordinary cost is medium/);
});
