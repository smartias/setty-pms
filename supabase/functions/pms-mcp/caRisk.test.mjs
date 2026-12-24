import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { caRiskSignals, rateCaRisk, riskTextOf, submittalRound, CA_RISK_LEVELS } from "./caRisk.ts";

const here = new URL(".", import.meta.url);
const keys = (a) => caRiskSignals(a).map((s) => s.key);

test("the office's standing RFI paragraphs are not a reason", () => {
  const boiler = "Question: Can the unit heater be relocated? General Notations: This RFI, RFI response, and related correspondence, written, verbal, or other; is not an authorization to proceed with work which requires additional costs. If any RFI reply requires a change to the contract documents, the contractor shall issue a Proposed Change Order (PCO). ... would subsequently create conflicts in work ... Response: ";
  assert.doesNotMatch(riskTextOf([boiler]), /additional costs|change order|conflicts in work/i);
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
  const high = rateCaRisk({ type: "submittal", redFlags: [{ severity: "cost" }, { severity: "cost" }, { severity: "polish" }], suggestedStamp: "Approved as Noted" });
  assert.deepEqual([high.level, high.reasons[0]], ["high", "2 cost red flags"]);
  assert.equal(rateCaRisk({ type: "submittal", suggestedStamp: "Rejected" }).level, "high");
  assert.equal(rateCaRisk({ type: "submittal", suggestedStamp: "Revise and Resubmit" }).level, "medium");
  assert.equal(rateCaRisk({ type: "rfi", suggestedStamp: "Rejected" }).level, "low", "an RFI has no stamp");
  assert.equal(rateCaRisk({ type: "rfi", redFlags: [{ severity: "rfi-bait" }] }).level, "medium");
  assert.equal(rateCaRisk({ type: "submittal", markedSelection: { confirmed: false } }).level, "medium");
  assert.equal(rateCaRisk({ type: "submittal", markedSelection: { confirmed: true } }).level, "low");
  assert.equal(rateCaRisk({ type: "rfi", redFlags: [{ severity: "polish" }] }).level, "low");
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
  assert.deepEqual([...CA_RISK_LEVELS], ["high", "medium", "low"]);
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
