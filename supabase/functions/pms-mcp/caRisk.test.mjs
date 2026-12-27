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
  const lvl = (a) => rateCaRisk(a).level;
  const cost = (o = {}) => ({ severity: "cost", ...o });
  assert.equal(lvl({ type: "submittal", redFlags: [], suggestedStamp: "Approved" }), "low");
  // Red (the user, 2026-12-27): "really expensive items that are our issues",
  // where Setty might have liability exposure. It needs designError.
  const top = rateCaRisk({ type: "rfi", redFlags: [cost({ designError: true, costSize: "large" }), cost()] });
  assert.deepEqual([top.level, top.reasons], ["critical", ["1 large cost flag from an error or omission in our documents", "1 small cost flag"]]);
  const lsOurs = rateCaRisk({ type: "submittal", redFlags: [{ severity: "life-safety", designError: true }] });
  assert.deepEqual([lsOurs.level, lsOurs.reasons], ["critical", ["1 life-safety flag from an error or omission in our documents"]]);
  // "Yellow can be life safety if it's not our error."
  const ls = rateCaRisk({ type: "submittal", redFlags: [{ severity: "life-safety" }, { severity: "life-safety", designError: false }, { severity: "polish" }], suggestedStamp: "Approved as Noted" });
  assert.deepEqual([ls.level, ls.reasons], ["elevated", ["2 life-safety red flags", "1 polish red flag"]]);
  // High (orange): large and not ours, moderate and ours, or a delay.
  const big = rateCaRisk({ type: "submittal", redFlags: [cost({ designError: false, costSize: "large" }), cost({ costSize: "large" })] });
  assert.deepEqual([big.level, big.reasons[0]], ["high", "2 large cost flags"]);
  const err = rateCaRisk({ type: "rfi", redFlags: [cost({ designError: true, costSize: "moderate" })] });
  assert.deepEqual([err.level, err.reasons[0]], ["high", "1 moderate cost flag from an error or omission in our documents"]);
  const late = rateCaRisk({ type: "submittal", redFlags: [{ severity: "rfi-bait", scheduleImpact: true }, { severity: "polish", scheduleImpact: false }] });
  assert.deepEqual([late.level, late.reasons[0]], ["high", "1 flag that would delay the job"]);
  assert.equal(lvl({ type: "submittal", suggestedStamp: "Rejected", redFlags: [cost({ designError: true, costSize: "moderate" })] }), "high");
  // Elevated (yellow): a moderate cost, a Rejected stamp. An agency flag alone is blue.
  const mod = rateCaRisk({ type: "rfi", redFlags: [cost({ designError: false, costSize: "moderate" })] });
  assert.deepEqual([mod.level, mod.reasons], ["elevated", ["1 moderate cost flag"]]);
  assert.equal(lvl({ type: "rfi", redFlags: [{ severity: "agency" }] }), "medium");
  assert.equal(lvl({ type: "rfi", redFlags: [{ severity: "agency" }, cost({ costSize: "moderate" })] }), "elevated");
  assert.equal(lvl({ type: "rfi", redFlags: [{ severity: "agency", designError: true, costSize: "large" }] }), "medium", "size and error count on cost flags only");
  assert.equal(lvl({ type: "submittal", suggestedStamp: "Rejected" }), "elevated");
  assert.equal(lvl({ type: "rfi", suggestedStamp: "Rejected" }), "low", "an RFI has no stamp");
  // Moderate (blue): several small costs, or a small one from our own error.
  // A cost flag with no size counts as small (41 of 60 crowded items had none).
  const two = rateCaRisk({ type: "submittal", redFlags: [cost(), cost({ costSize: "small" })], suggestedStamp: "Approved as Noted" });
  assert.deepEqual([two.level, two.reasons], ["medium", ["2 small cost flags"]]);
  const smallErr = rateCaRisk({ type: "rfi", redFlags: [cost({ designError: true, costSize: "small" }), cost({ designError: true })] });
  assert.deepEqual([smallErr.level, smallErr.reasons[0]], ["medium", "2 small cost flags from an error or omission in our documents"]);
  assert.equal(lvl({ type: "rfi", redFlags: [cost({ designError: "true" })] }), "caution", "only a real true counts");
  assert.equal(lvl({ type: "rfi", signals: [{ key: "life-safety-system", label: "x" }] }), "medium", "a signal alone is never above medium");
  // Minor (teal): one small cost, comments, or a Revise and Resubmit alone.
  assert.equal(lvl({ type: "rfi", redFlags: [cost()] }), "caution");
  assert.equal(lvl({ type: "submittal", suggestedStamp: "Revise and Resubmit" }), "caution");
  assert.equal(lvl({ type: "submittal", suggestedStamp: "Revise and Resubmit", redFlags: [cost(), { severity: "rfi-bait" }] }), "caution");
  assert.equal(lvl({ type: "rfi", redFlags: [{ severity: "polish" }] }), "caution");
  assert.equal(lvl({ type: "rfi", redFlags: [{ severity: "rfi-bait" }] }), "caution");
  assert.equal(lvl({ type: "submittal", markedSelection: { confirmed: false } }), "caution");
  assert.equal(lvl({ type: "submittal", markedSelection: { confirmed: true } }), "low");
  assert.equal(lvl({ type: "rfi", signals: [{ key: "field-condition", label: "x" }] }), "caution");
  const raised = rateCaRisk({ type: "rfi", redFlags: [cost()], stated: { level: "high", why: "a wrong answer re-pipes two floors" } });
  assert.deepEqual([raised.level, raised.reasons[0]], ["high", "review: a wrong answer re-pipes two floors"]);
});
test("the review may raise the level, never lower it", () => {
  const up = rateCaRisk({ type: "rfi", stated: { level: "critical", why: "Answer moves a 4 in. main through a rated wall" } });
  assert.deepEqual([up.level, up.reasons[0], up.statedLevel], ["critical", "review: Answer moves a 4 in. main through a rated wall", "critical"]);
  const down = rateCaRisk({ type: "submittal", redFlags: [{ severity: "life-safety" }], stated: { level: "low", why: "routine" } });
  assert.equal(down.level, "elevated");
  assert.ok(down.reasons.includes("the review rated it low; kept at elevated by rule"));
  assert.equal(rateCaRisk({ type: "rfi", stated: { level: "urgent" } }).statedLevel, undefined);
  assert.deepEqual(rateCaRisk({ type: "rfi" }).reasons, ["no red flags and nothing in the item that raises it"]);
  assert.deepEqual([...CA_RISK_LEVELS], ["critical", "high", "elevated", "medium", "caution", "low"]);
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
