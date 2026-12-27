// The connector runs its own copy of proposalIntake.js (a deployed edge
// function cannot import a file outside its folder). The copy must be
// byte-identical to the repo-root module the PMS loads, or Claude would be
// told one set of field rules by the PMS prompt and another by the tool.
//   Fix a failure with: cp proposalIntake.js supabase/functions/pms-mcp/proposalIntake.js
import { strict as assert } from "node:assert";
import test from "node:test";
import { readFileSync } from "node:fs";

test("supabase/functions/pms-mcp/proposalIntake.js is the repo-root proposalIntake.js", () => {
  const root = readFileSync(new URL("../../../proposalIntake.js", import.meta.url), "utf8");
  const copy = readFileSync(new URL("./proposalIntake.js", import.meta.url), "utf8");
  assert.equal(copy, root, "copy drifted: cp proposalIntake.js supabase/functions/pms-mcp/proposalIntake.js");
});

// Drift anchors on the tool registration: the write only STAGES the read, and
// is fenced like the other writes into the project record.
test("save_proposal_intake is registered, fenced, and stages without touching record fields", () => {
  const src = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  const at = src.indexOf('mcp.tool("save_proposal_intake"');
  assert.ok(at > 0, "tool not registered");
  const tool = src.slice(at, src.indexOf("\nmcp.tool(", at + 10));
  assert.ok(tool.includes('c.kind !== "user"'), "signed-in callers only");
  assert.ok(tool.includes('capFor(caps, "projects.edit", pn)'), "needs the edit-project permission");
  assert.ok(tool.includes("updateProjectRecord(pid"), "goes through the concurrency-safe write");
  assert.ok(tool.includes("cleanIntake(") && tool.includes("stageIntake("), "the shared module cleans and stages the read");
  assert.ok(tool.includes('via: "connector"'));
  // The only key the handler may set is rfpIntake (through stageIntake).
  assert.ok(!/proj\.[A-Za-z]+\s*=[^=]/.test(tool), "the tool must not assign record fields");
  assert.ok(/"constructionbudget"/.test(src), "a construction budget in the staged read is redacted with the other fee keys");
});
