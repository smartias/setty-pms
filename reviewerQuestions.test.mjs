// The reviewer reads the saved review (item window, Tracker panel, assignment
// email), not the Claude chat. So a review's questions for the reviewer are a
// saved field, aiReview.reviewerQuestions, and every surface shows them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = f => readFileSync(new URL(f, import.meta.url), "utf8");
const pms = read("./SettyPMS.html"), tracker = read("./RFISubmittalSync_Preview.html");
const mcp = read("./supabase/functions/pms-mcp/index.ts"), packet = read("./supabase/functions/pms-mcp/caReviewPacket.ts");
const skill = read("./.claude/skills/submittal-rfi-review/SKILL.md");

test("save_ca_review takes the questions, stores them and keeps them on a merge", () => {
  const save = mcp.slice(mcp.indexOf('mcp.tool("save_ca_review"'), mcp.indexOf('mcp.tool("save_ca_review"') + 30000);
  assert.match(save, /reviewerQuestions: z\.array\(z\.string\(\)\)\.max\(8\)\.optional\(\)/);
  assert.match(save, /\.\.\.\(questions\.length \? \{ reviewerQuestions: questions \} : \{\}\)/);
  assert.match(save, /if \(reviewerQuestions !== undefined\) providedOnly\.reviewerQuestions = questions;/);
  const a = mcp.indexOf("function cleanReviewerQuestions"), b = mcp.indexOf("\n}\n", a) + 3;
  const clean = new Function(mcp.slice(a, b).replace("(list: unknown): string[]", "(list)") + "\nreturn cleanReviewerQuestions;")();
  assert.deepEqual(clean(["  Is  R&R\nright? ", "", null, "Second?"]), ["Is R&R right?", "Second?"]);
  assert.equal(clean(Array.from({ length: 12 }, (_, i) => "q" + i)).length, 8);
  assert.equal(clean(["x".repeat(900)])[0].length, 600);
  assert.deepEqual(clean(undefined), []);
});

test("the tool, the packet, the skill and both Send to Claude requests say the reviewer does not read the chat", () => {
  assert.match(mcp, /THE REVIEWER USUALLY NEVER " \+\s*"SEES THE CHAT/);
  assert.match(packet, /reviewerQuestions, not only in your chat reply/);
  assert.match(skill, /The reviewer does not read this chat\. Pass `reviewerQuestions`/);
  const ask = /const CA_REVIEWER_QUESTIONS_ASK ?= ?"([^"]+)";/;
  assert.ok(ask.exec(pms) && ask.exec(tracker), "both pages define the sentence");
  assert.equal(ask.exec(pms)[1], ask.exec(tracker)[1], "the PMS and the Tracker ask in the same words");
  assert.match(pms, /backload_ca_item\." \+ CA_REVIEWER_QUESTIONS_ASK,/);
  assert.match(tracker, /"\+CA_REVIEWER_QUESTIONS_ASK,\n {2}\]\);\n\}/);
});

test("the item window, the Tracker panel and both assignment emails show them; an outside forward does not", () => {
  assert.match(pms, /<CaRiskReasons ai=\{ai\} \/>\r?\n\s*<CaReviewerQuestions ai=\{ai\} \/>/);
  // The PMS email's Claude section is built in caReviewEmail.js: internal emails only.
  assert.match(pms, /aiSection\(\{ ai, isRFI, internal: !!includeInternalNotes,/);
  assert.match(read("./caReviewEmail.js"), /var qs = o\.internal \? reviewerQuestions\(ai\) : \[\];/);
  assert.match(tracker, /Questions for the reviewer — answer before this goes back/);
  assert.match(tracker, /const qs=includeInternal\?caReviewerQuestions\(ai\):\[\];/);
});
