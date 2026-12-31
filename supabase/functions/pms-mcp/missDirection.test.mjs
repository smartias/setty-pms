import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { MISS_DIRECTIONS, missDirectionFor, NOT_A_PMS_USER_NOTE, notAPmsUserNote } from "./missDirection.ts";

const index = readFileSync(new URL("./index.ts", import.meta.url), "utf8");

test("every tool with a direction is a real tool, and each direction is short", () => {
  for (const [tool, text] of Object.entries(MISS_DIRECTIONS)) {
    assert.ok(index.includes(`mcp.tool("${tool}"`), tool + " is a connector tool");
    assert.ok(text.length <= 600, tool + " direction is at most 600 characters (" + text.length + ")");
    assert.equal(/does not exist\.|doesn't exist/i.test(text), false, tool + " never says the thing does not exist");
  }
});

test("a direction is added only to an empty answer that has none of its own", () => {
  assert.equal(missDirectionFor("search_emails", { count: 0, emails: [] }, true), MISS_DIRECTIONS.search_emails);
  assert.equal(missDirectionFor("search_emails", { count: 3, emails: [1, 2, 3] }, false), null, "a hit is left alone");
  assert.equal(missDirectionFor("search_emails", { count: 0, emails: [], nextStep: "Try a name." }, true), null, "an answer with its own next step is left alone");
  assert.equal(missDirectionFor("find_document", { error: "No project matching \"X\"", withoutARecord: "..." }, true), null, "the no-record answer is left alone");
  assert.equal(missDirectionFor("read_rfi_submittal", { error: "No rfi", closestNumbers: ["RFI-2"] }, true), null);
  assert.equal(missDirectionFor("get_project_billing", { count: 0 }, true), null, "a tool with no direction gets none");
  assert.equal(missDirectionFor("search_emails", null, true), null);
  assert.equal(missDirectionFor("search_emails", [], true), null);
  assert.equal(missDirectionFor("search_emails", { count: 0, emails: [], note: "No emails are filed." }, true), MISS_DIRECTIONS.search_emails, "a plain note is not a direction");
});

test("the file tools point at the office drive, and the knowledge tools say empty is normal", () => {
  for (const t of ["list_project_documents", "find_document", "search_drawings"]) assert.match(MISS_DIRECTIONS[t], /office network drive/);
  for (const t of ["search_knowledge", "browse_knowledgebase", "search_engineering_standards", "search_agency_preferences", "search_review_feedback"]) {
    assert.match(MISS_DIRECTIONS[t], /not a failure/);
  }
  assert.match(MISS_DIRECTIONS.search_rfis_submittals, /not in the PMS log/);
  assert.match(MISS_DIRECTIONS.search_emails, /FILED/);
});

test("the wrapper adds the direction after the handler's answer", () => {
  assert.match(index, /missDirectionFor\(name, payload, empty\)/);
  assert.match(index, /ifNothingFound: direction/);
});

test("the not-a-PMS-user note is said only on a miss, only when the lookup said no", () => {
  assert.equal(notAPmsUserNote(true, false), NOT_A_PMS_USER_NOTE);
  assert.equal(notAPmsUserNote(false, false), null, "nothing on a hit");
  assert.equal(notAPmsUserNote(true, true), null, "nothing to a PMS user");
  assert.equal(notAPmsUserNote(true, null), null, "nothing when it could not be checked");
});

test("the note is accurate: it never promises every file, and says what only the PMS has", () => {
  assert.equal(/all (of )?the files|every file/i.test(NOT_A_PMS_USER_NOTE), false);
  assert.match(NOT_A_PMS_USER_NOTE, /files kept only in SharePoint/);
  assert.match(NOT_A_PMS_USER_NOTE, /filed emails/);
  assert.match(NOT_A_PMS_USER_NOTE, /It looks like/);
  assert.match(NOT_A_PMS_USER_NOTE, /Say it once/);
});

test("the connector asks the database only on a miss and treats a failed lookup as unknown", () => {
  assert.match(index, /notAPmsUserNote\(true, await callerUsesPms\(\)\)/);
  assert.match(index, /sbRpc\("pms_caller_uses_pms", \{ p_email: email \}\)/);
  const sql = readFileSync(new URL("../../migrations/20261231190000_caller_uses_pms.sql", import.meta.url), "utf8");
  assert.match(sql, /grant execute on function public\.pms_caller_uses_pms\(text, integer\) to service_role/);
  assert.match(sql, /revoke all on function public\.pms_caller_uses_pms\(text, integer\) from public, anon, authenticated/);
});
