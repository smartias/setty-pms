import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { caRiskSignals, caRiskItemText, rateCaRisk, riskTextOf, submittalRound, CA_RISK_LEVELS, caStageEvidence, caCheckedStage } from "./caRisk.ts";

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

test("errors and omissions in our own documents sort the levels", () => {
  const lvl = (a) => rateCaRisk(a).level;
  const cost = (o = {}) => ({ severity: "cost", ...o });
  const ours = { designError: true };
  assert.equal(lvl({ type: "submittal", redFlags: [], suggestedStamp: "Approved" }), "low");
  // Red: "really expensive items that are our issues", or life safety that is ours.
  const top = rateCaRisk({ type: "rfi", redFlags: [cost({ ...ours, costSize: "large" }), cost()] });
  assert.deepEqual([top.level, top.reasons], ["critical", ["1 large cost flag from an error or omission in our documents", "1 small cost flag"]]);
  assert.deepEqual(rateCaRisk({ type: "submittal", redFlags: [{ severity: "life-safety", ...ours }] }).reasons, ["1 life-safety flag from an error or omission in our documents"]);
  assert.equal(lvl({ type: "submittal", redFlags: [{ severity: "life-safety", ...ours }] }), "critical");
  // Orange: ours and moderate, or ours and a delay.
  const err = rateCaRisk({ type: "rfi", redFlags: [cost({ ...ours, costSize: "moderate" })] });
  assert.deepEqual([err.level, err.reasons[0]], ["high", "1 moderate cost flag from an error or omission in our documents"]);
  const late = rateCaRisk({ type: "submittal", redFlags: [{ severity: "rfi-bait", ...ours, scheduleImpact: true }] });
  assert.deepEqual([late.level, late.reasons[0]], ["high", "1 flag from our documents that would delay the job"]);
  // Yellow: ours and small.
  const smallErr = rateCaRisk({ type: "rfi", redFlags: [cost({ ...ours, costSize: "small" }), cost({ ...ours })] });
  assert.deepEqual([smallErr.level, smallErr.reasons[0]], ["elevated", "2 small cost flags from an error or omission in our documents"]);
  assert.equal(lvl({ type: "rfi", redFlags: [{ severity: "agency", ...ours }] }), "elevated");
  assert.equal(lvl({ type: "rfi", redFlags: [cost({ designError: "true", costSize: "large" })] }), "medium", "only a real true counts");
  // Not ours: never above Moderate (blue), however big.
  for (const f of [{ severity: "life-safety" }, { severity: "life-safety", designError: false }, cost({ costSize: "large" }), cost({ costSize: "moderate", designError: false }), { severity: "polish", scheduleImpact: true }]) {
    assert.equal(lvl({ type: "submittal", redFlags: [f] }), "medium", JSON.stringify(f));
  }
  assert.equal(lvl({ type: "submittal", suggestedStamp: "Rejected" }), "medium");
  assert.equal(lvl({ type: "rfi", suggestedStamp: "Rejected" }), "low", "an RFI has no stamp");
  // Not ours and small: Minor (teal). The TAB qualifications return of
  // 2026-12-27: two "agency" flags that were the contractor's missing certificates.
  const tab = rateCaRisk({ type: "submittal", suggestedStamp: "Approved as Noted", markedSelection: { confirmed: false },
    redFlags: [{ severity: "agency" }, { severity: "agency" }, { severity: "rfi-bait" }, { severity: "polish" }] });
  assert.deepEqual([tab.level, tab.reasons[0]], ["caution", "2 agency red flags"]);
  assert.equal(lvl({ type: "rfi", redFlags: [cost(), cost({ costSize: "small" }), cost()] }), "caution", "small costs that are not ours do not add up");
  assert.equal(lvl({ type: "submittal", suggestedStamp: "Revise and Resubmit", redFlags: [cost(), { severity: "rfi-bait" }] }), "caution");
  assert.equal(lvl({ type: "submittal", markedSelection: { confirmed: false } }), "caution");
  assert.equal(lvl({ type: "submittal", markedSelection: { confirmed: true } }), "low");
  for (const key of ["life-safety-system", "substitution", "cost", "field-condition", "late-round"]) {
    assert.equal(lvl({ type: "rfi", signals: [{ key, label: "x" }] }), "caution", key + ": the item's wording alone is never above Minor");
  }
  const raised = rateCaRisk({ type: "rfi", redFlags: [cost()], stated: { level: "high", why: "a wrong answer re-pipes two floors" } });
  assert.deepEqual([raised.level, raised.reasons[0]], ["high", "review: a wrong answer re-pipes two floors"]);
});
test("the review may raise the level, never lower it", () => {
  const up = rateCaRisk({ type: "rfi", stated: { level: "critical", why: "Answer moves a 4 in. main through a rated wall" } });
  assert.deepEqual([up.level, up.reasons[0], up.statedLevel], ["critical", "review: Answer moves a 4 in. main through a rated wall", "critical"]);
  const down = rateCaRisk({ type: "submittal", redFlags: [{ severity: "life-safety" }], stated: { level: "low", why: "routine" } });
  assert.equal(down.level, "medium");
  assert.ok(down.reasons.includes("the review rated it low; kept at medium by rule"));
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
  // The top three levels are for our own errors and omissions.
  assert.match(idx, /A problem that is not ours is never above medium/);
  assert.match(skill.replace(/\s+/g, " "), /A problem that is not ours is never above medium/);
});

test("the cost sizes have dollar lines, the same in the tools and both skills", async () => {
  const { CA_COST_SIZE_GUIDE, CA_COST_SIZE_LIMITS, CA_RISK_NOTE } = await import("./caRisk.ts");
  const { readFileSync } = await import("node:fs");
  assert.deepEqual({ ...CA_COST_SIZE_LIMITS }, { moderateFrom: 5000, largeOver: 50000 });
  const money = (n) => "$" + n.toLocaleString("en-US");
  const lines = ["under " + money(CA_COST_SIZE_LIMITS.moderateFrom), money(CA_COST_SIZE_LIMITS.moderateFrom) + " to " + money(CA_COST_SIZE_LIMITS.largeOver), "over " + money(CA_COST_SIZE_LIMITS.largeOver)];
  const flat = (s) => s.replace(/\s+/g, " ");
  for (const l of lines) assert.ok(CA_COST_SIZE_GUIDE.includes(l), "guide: " + l);
  assert.ok(CA_RISK_NOTE.includes(CA_COST_SIZE_GUIDE), "the packet note carries the guide");
  assert.match(CA_COST_SIZE_GUIDE, /state the estimate/);
  const index = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  assert.equal(index.split("CA_COST_SIZE_GUIDE +").length - 1, 2, "save_ca_review and record_qa_findings both read the guide");
  for (const skill of ["submittal-rfi-review", "pms-checker"]) {
    const text = flat(readFileSync(new URL("../../../.claude/skills/" + skill + "/SKILL.md", import.meta.url), "utf8"));
    for (const l of lines) assert.ok(text.includes(l), skill + ": " + l);
    assert.ok(text.includes("state the estimate"), skill + " asks for the estimate");
  }
});

test("the construction stage moves the level one step, on its own side of the line", () => {
  const ours = (costSize) => [{ severity: "cost", designError: true, costSize }];
  const at = (redFlags, status, extra = {}) => rateCaRisk({ type: "rfi", redFlags, stage: status ? { status, why: "w" } : null, ...extra }).level;
  assert.equal(at(ours("moderate")), "high");
  assert.equal(at(ours("moderate"), "not-ordered"), "elevated");
  assert.equal(at(ours("moderate"), "ordered"), "high");
  assert.equal(at(ours("moderate"), "installed"), "critical");
  assert.equal(at(ours("moderate"), "unknown"), "high");
  assert.equal(at(ours("small"), "not-ordered"), "elevated", "our error stays on our side");
  const theirs = [{ severity: "cost", costSize: "moderate" }];
  assert.equal(at(theirs, "installed"), "medium", "not ours is never above medium");
  assert.equal(at(theirs, "not-ordered"), "caution");
  assert.equal(at([], "installed"), "low", "nothing to raise stays routine");
  assert.equal(at([{ severity: "life-safety", designError: true }], "not-ordered"), "critical");
  assert.equal(at([], "not-ordered", { signals: [{ key: "life-safety-system" }] }), "caution");
  assert.equal(at(ours("moderate"), "not-ordered", { stated: { level: "high", why: "x" } }), "elevated");
  assert.match(rateCaRisk({ type: "rfi", redFlags: ours("moderate"), stage: { status: "installed", why: "piping run" } }).reasons[0], /^stage: installed \(piping run\): raised one level$/);
});

test("stage evidence is the trade's approved submittals, and an empty log cannot prove nothing was ordered", () => {
  const log = [{ number: "238129-001-0", stamp: "Approved as Noted", status: "Returned" }, { number: "233113-001-0", stamp: "Revise and Resubmit" }, { number: "260000-001-0", stamp: "Approved" }];
  const e = caStageEvidence(log, { discipline: "Mechanical" });
  assert.equal(e.loggedInTrade, 2);
  assert.deepEqual(e.approved.map((s) => s.number), ["238129-001-0"]);
  assert.equal(caStageEvidence(log, {}).loggedInTrade, 3);
  assert.equal(caCheckedStage({ status: "not-ordered", why: "w" }, { loggedInTrade: 0 }).status, "unknown");
  assert.equal(caCheckedStage({ status: "installed", why: "w" }, { loggedInTrade: 0 }).status, "installed");
  assert.equal(caCheckedStage(null, e), null);
});
