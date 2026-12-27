// pursuitStage.js: the proposal step shown on the Marketing Suite's pipeline.
//
//   node --test pursuitStage.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { intakeRedFlags } from "./proposalIntake.js";

const SRC = readFileSync(new URL("./pursuitStage.js", import.meta.url), "utf8");
const sandbox = {};
vm.runInNewContext(SRC, sandbox);
const { pursuitStage, PURSUIT_STAGES, PURSUIT_STAGE_VERSION } = sandbox;
const page = readFileSync(new URL("./SettyMarketing.html", import.meta.url), "utf8");
const pms = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8");

const due = over => Object.assign({ status: "Proposal Due" }, over);
const keyOf = r => pursuitStage(r).key;

test("the steps run in the PMS's order", () => {
  assert.equal(keyOf(due({})), "setup");
  assert.equal(keyOf(due({ intakeAt: "2026-12-27T10:00:00Z" })), "check");
  assert.equal(keyOf(due({ intakeAt: "x", intakeApplied: "y" })), "scope");
  assert.equal(keyOf(due({ intakeAt: "x", intakeApplied: "y", scoped: true })), "fee");
  assert.equal(keyOf(due({ intakeAt: "x", intakeApplied: "y", scoped: true, manualFee: "42000" })), "finalize");
  assert.equal(keyOf(due({ intakeAt: "x", intakeApplied: "y", scoped: true, lockedFee: "42000", finalized: { at: "z" } })), "send");
  assert.equal(keyOf({ status: "Proposal Submitted" }), "sent");
  assert.equal(keyOf({ status: "Lost", intakeAt: "x" }), "closed");
  assert.equal(keyOf({ status: "Cancelled" }), "closed");
});

test("a read that was set aside is not waiting; work begun without a read is past step 1", () => {
  assert.equal(keyOf(due({ intakeAt: "x", intakeDismissed: "y" })), "scope");
  const noRead = pursuitStage(due({ scoped: true }));
  assert.equal(noRead.key, "fee");
  assert.ok(noRead.flags.some(f => f.key === "no-read"));
  assert.ok(!pursuitStage(due({})).flags.some(f => f.key === "no-read"), "step 1 already says it");
});

test("a qualifications-only request skips the fee step and says so", () => {
  const st = pursuitStage(due({ intakeAt: "x", intakeApplied: "y", scoped: true, feeAsked: "no" }));
  assert.equal(st.key, "finalize");
  assert.ok(st.flags.some(f => f.key === "fee-later" && f.text === "Fee not asked for yet"));
  const priced = pursuitStage(due({ intakeAt: "x", intakeApplied: "y", scoped: true, feeAsked: "no", manualFee: 5000 }));
  assert.ok(!priced.flags.some(f => f.key === "fee-later"), "once priced, the note goes");
});

test("the red flag is the PMS's rule, case for case", () => {
  const cases = [
    { intakeAt: "x", intakeBudget: null, cost: null },
    { intakeAt: "x", intakeBudget: "2500000", cost: null },
    { intakeAt: "x", intakeBudget: null, cost: "1800000" },
    { intakeAt: "x", intakeBudget: "0", cost: "" },
    { intakeAt: null, intakeBudget: null, cost: null },
  ];
  for (const c of cases) {
    const want = intakeRedFlags(c.intakeAt ? { project: { constructionBudget: c.intakeBudget } } : null, { manualConstructionCost: c.cost }).map(f => f.key);
    const got = Array.from(pursuitStage(due(c)).flags).filter(f => f.kind === "red").map(f => f.key);
    assert.deepEqual(got, want, JSON.stringify(c));
  }
  assert.ok(pursuitStage({ status: "Proposal Submitted", intakeAt: "x" }).flags.some(f => f.kind === "red"), "still shown once submitted");
  assert.equal(pursuitStage({ status: "Lost", intakeAt: "x" }).flags.length, 0, "a closed pursuit carries no flags");
});

test("open questions are counted; only a waiting read asks for attention", () => {
  const st = pursuitStage(due({ intakeAt: "x", intakeQs: ["a", "b"], intakeBudget: 1 }));
  assert.ok(st.attention);
  assert.ok(st.flags.some(f => f.text === "2 open questions"));
  assert.ok(pursuitStage(due({ intakeAt: "x", intakeQs: ["a"], intakeBudget: 1 })).flags.some(f => f.text === "1 open question"));
  assert.ok(!pursuitStage(due({ intakeAt: "x", intakeApplied: "y" })).attention);
});

test("the step names are the PMS strip's", () => {
  for (const label of ["Set up from the request", "Scope", "Fee", "Finalize", "Send"]) {
    assert.ok(PURSUIT_STAGES.some(s => s.label === label), label);
    assert.ok(pms.includes('label: "' + label + '"'), "SettyPMS.html step: " + label);
  }
});

test("the page loads the script at its version and never loads the scope text", () => {
  assert.ok(page.includes('<script src="pursuitStage.js?v=' + PURSUIT_STAGE_VERSION + '"></script>'));
  assert.ok(page.indexOf("pursuitStage.js") > page.indexOf('src="setty-auth.js"'), "after sign-in code, before page code");
  assert.ok(page.indexOf('src="errorReport.js"') < page.indexOf("pursuitStage.js"));
  assert.ok(!/select=[^"]*scopeContent/.test(page) && !page.includes("project->>scopeContent,") && !page.includes(":project->>scopeContent"), "scope text is never selected");
  assert.ok(page.includes('"&project->>scopeContent=match." + encodeURIComponent(SCOPED_MATCH)'));
  // The match the page sends: text outside tags, not an empty editor.
  const re = new RegExp(page.match(/const SCOPED_MATCH = "([^"]+)";/)[1]);
  assert.ok(re.test("<p>Provide MEP design.</p>"));
  assert.ok(re.test("Plain words"));
  assert.ok(!re.test("<p><br></p>"));
  assert.ok(!re.test("<p>&nbsp;</p>"));
  assert.ok(!re.test(""));
  for (const id of ["plStep", "stCheck", "stFlags"]) assert.ok(page.includes('id="' + id + '"'), id);
});
