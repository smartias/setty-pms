// The connector runs its own copy of addServices.js (a deployed edge function
// cannot import a file outside its folder). The copy must be byte-identical to
// the repo-root module the PMS loads, or a review in Claude and the Add
// Services page would disagree on what is already on a project's list.
//   Fix a failure with: cp addServices.js supabase/functions/pms-mcp/addServices.js
import { strict as assert } from "node:assert";
import test from "node:test";
import { readFileSync } from "node:fs";

test("supabase/functions/pms-mcp/addServices.js is the repo-root addServices.js", () => {
  const root = readFileSync(new URL("../../../addServices.js", import.meta.url), "utf8");
  const copy = readFileSync(new URL("./addServices.js", import.meta.url), "utf8");
  assert.equal(copy, root, "copy drifted: cp addServices.js supabase/functions/pms-mcp/addServices.js");
});

// Drift anchors on the tool: it only adds a lead, through the fenced write.
test("flag_possible_add_service is registered, fenced, and only adds a possible add service", () => {
  const src = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  const at = src.indexOf('mcp.tool("flag_possible_add_service"');
  assert.ok(at > 0);
  const tool = src.slice(at, src.indexOf("// ─── ADD SERVICE DRAFTS", at));
  assert.ok(tool.includes('c.kind !== "user"'), "signed-in callers only");
  assert.ok(tool.includes('capFor(caps, "projects.edit", pn)'));
  assert.ok(tool.includes("updateProjectRecord(pid"), "goes through the concurrency-safe write");
  assert.ok(tool.includes("addReviewLead("), "the duplicate and cap rules apply");
  assert.ok(!/changeOrders\s*:/.test(tool.replace(/addServices: \(Array[^\n]*/, "")), "never writes an add service");
  assert.ok(/NEVER call it from an RFI or submittal review/.test(tool), "design only");
  assert.ok(!/fee\b.*coFee|estFee: l\.estFee/.test(tool), "the read leaves fees out");
});

// The chat that drafts an add service may log it as a DRAFT only.
test("log_add_service_draft is registered, fenced like fee data, and cannot send or approve", () => {
  const src = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  const at = src.indexOf('mcp.tool("log_add_service_draft"');
  assert.ok(at > 0);
  const tool = src.slice(at, src.indexOf("// ─── COST ESTIMATE REVIEW", at));
  assert.ok(tool.includes('c.kind !== "user"'), "signed-in callers only");
  assert.ok(tool.includes('capFor(caps, "fees.view", pn)') && tool.includes('capFor(caps, "projects.edit", pn)'));
  assert.ok(tool.indexOf('capFor(caps, "fees.view", pn)') < tool.indexOf("addServices: cos.map"), "fees are read only after the fees check");
  assert.ok(tool.includes("updateProjectRecord(pid"), "goes through the concurrency-safe write");
  assert.ok(tool.includes("addDraftFromChat("), "the draft rules apply");
  const schema = tool.slice(tool.indexOf("inputSchema"), tool.indexOf("handler:"));
  for (const k of ["approved", "sentToClient", "dateSent", "declined"]) assert.ok(!new RegExp("\\b" + k + "\\s*:").test(schema), k + " is not an input");
  assert.ok(src.includes("afterDrafting: ADD_SERVICE_LOG_STEP"), "the template tool tells the chat to log the draft");
});
