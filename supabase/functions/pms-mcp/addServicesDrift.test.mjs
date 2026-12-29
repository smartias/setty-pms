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

test("filing minutes and saving comment responses ask the chat to flag possible add services", () => {
  const src = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  const tool = (name, next) => { const at = src.indexOf('mcp.tool("' + name + '"'); assert.ok(at > 0, name); return src.slice(at, src.indexOf('mcp.tool("', at + 20)); };
  const minutes = tool("file_meeting_minutes");
  assert.ok(minutes.includes('(a.meetingType !== "site" ? { possibleAddService: MINUTES_ADD_SERVICE_ASK }'), "not after a site visit");
  assert.ok(tool("save_comment_responses").includes("possibleAddService: COMMENTS_ADD_SERVICE_ASK"));
  // The RFI / submittal review must not carry it.
  assert.ok(!tool("save_ca_review").includes("possibleAddService"));
  const skill = (n) => readFileSync(new URL("../../../.claude/skills/" + n + "/SKILL.md", import.meta.url), "utf8");
  assert.match(skill("meeting-minutes"), /source: "minutes"/);
  assert.match(skill("review-comment-responses"), /source: "review-comments"/);
  assert.ok(!/flag_possible_add_service/.test(skill("submittal-rfi-review")));
});

test("the connector reads an add service's own record in both directions", () => {
  const src = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  // From the record: get_project and get_project_billing name the parent line.
  assert.equal((src.match(/await addServiceOfRecord\(p\)/g) || []).length, 2);
  // From the parent: the billing view and both add-service lists name the record.
  assert.equal((src.match(/\.\.\.ownRecordOfLine\(co, recLabels\)/g) || []).length, 2);
  // Both go through the visible-projects list, so a hidden project is never named.
  const helper = src.slice(src.indexOf("async function addServiceOfRecord"), src.indexOf("// Search text only (projectSearch.ts)"));
  assert.equal((helper.match(/await getProjects\(\)/g) || []).length, 2);
  assert.equal(/getProjectsUnfiltered/.test(helper), false);
});

test("a declined parent line is not described as an add service in force", () => {
  const src = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  assert.match(src, /addServiceStageOf\(co\) === "declined" \? \{ note: ADD_SERVICE_OF_DECLINED_NOTE \}/);
  // Both callers go through the one function that decides whether the top note applies.
  assert.equal((src.match(/addServiceOfOut\(addServiceOf\)/g) || []).length, 2);
  assert.equal((src.match(/addServiceOfNote: ADD_SERVICE_OF_NOTE/g) || []).length, 1);
});
