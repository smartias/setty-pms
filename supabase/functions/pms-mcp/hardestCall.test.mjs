// aiReview.hardestCall: the call a review was least sure of, argued the other
// way by the same model. It must never be presented as a second opinion.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cleanHardestCall, CA_HARDEST_CALL_ASK } from "./caHardestCall.ts";

const read = (f) => readFileSync(new URL(f, import.meta.url), "utf8");

test("it is stored whole or not at all", () => {
  assert.deepEqual(cleanHardestCall({ call: " R&R,\nnot AAN ", counter: "The switch meets 26 27 26", held: true, change: "" }),
    { call: "R&R, not AAN", counter: "The switch meets 26 27 26", held: true });
  assert.deepEqual(cleanHardestCall({ call: "a", counter: "b", held: false, change: "Stamp now AAN" }), { call: "a", counter: "b", held: false, change: "Stamp now AAN" });
  assert.equal(cleanHardestCall({ call: "a", counter: "b" }), null, "held must be a real yes or no");
  assert.equal(cleanHardestCall({ call: "a", counter: "", held: true }), null);
  assert.equal(cleanHardestCall(null), null);
  assert.equal(cleanHardestCall({ call: "x".repeat(900), counter: "y", held: true }).call.length, 400);
});

test("the tool stores it, keeps it on a merge, and the packet asks for it on RFIs and submittals", () => {
  const mcp = read("./index.ts");
  const a = mcp.indexOf('mcp.tool("save_ca_review"'), save = mcp.slice(a, a + 36000);
  assert.match(save, /hardestCall: z\.object\(\{/);
  assert.match(save, /\.\.\.\(hardest \? \{ hardestCall: hardest \} : \{\}\)/);
  assert.match(save, /if \(hardestCall !== undefined\) providedOnly\.hardestCall = hardest;/);
  assert.match(read("./caReviewPacket.ts"), /\.\.\.\(isRFI \? \[\] : \[CA_COMPLIANCE_ASK\]\),\n\s+CA_HARDEST_CALL_ASK,/);
});

test("nothing calls it a second opinion", () => {
  assert.match(CA_HARDEST_CALL_ASK, /you checking yourself, not a second opinion/);
  const js = read("../../../caReviewEmail.js");
  assert.match(js, /HARDEST_CALL_NOTE = "Claude checking its own review, not a second reviewer\."/);
  const skill = read("../../../.claude/skills/submittal-rfi-review/SKILL.md");
  assert.match(skill, /It is not a second opinion and must\s+not be described as one/);
  assert.match(skill, /the `hardestCall`/);
});
