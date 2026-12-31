import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { MISS_DIRECTIONS, missDirectionFor } from "./missDirection.ts";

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
  assert.match(index, /missDirectionFor\(name, payload, classifyResult\(payload\)\.outcome === "empty"\)/);
  assert.match(index, /ifNothingFound: direction/);
});
