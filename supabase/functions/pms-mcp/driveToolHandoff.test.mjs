// A miss in the PMS connector must not read as "the file cannot be reached":
// staff also have IT's drive connectors, which need no PMS record. These
// checks keep the hand-off wording on the tools people hit first.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "index.ts"), "utf8");
const toolBlock = (name) => {
  const a = src.indexOf(`mcp.tool("${name}"`);
  assert.ok(a > 0, name);
  const b = src.indexOf("\nmcp.tool(", a + 10);
  return src.slice(a, b > 0 ? b : undefined);
};

test("the hand-off says the PMS has no record, and never names a tool it cannot see", () => {
  const m = /const DRIVE_TOOL_HANDOFF =([\s\S]*?);\n/.exec(src);
  assert.ok(m);
  assert.match(m[1], /PMS has no record/);
  assert.match(m[1], /If another connector/);
});

test("an empty project search and an empty file search carry the hand-off", () => {
  assert.ok((toolBlock("search_projects").match(/DRIVE_TOOL_HANDOFF/g) || []).length >= 2);
  assert.ok((toolBlock("find_document").match(/otherTools: DRIVE_TOOL_HANDOFF/g) || []).length >= 3);
});

test("the file tools say which connector is for what", () => {
  for (const name of ["find_document", "list_project_documents"]) {
    assert.match(toolBlock(name), /PMS_VS_DRIVE_DESC/, name);
  }
});

test("the drive connector is the first stop for live folder browsing, the PMS for what is current", () => {
  const m = /const PMS_VS_DRIVE_DESC =([\s\S]*?);\n/.exec(src);
  assert.ok(m);
  assert.match(m[1], /better first stop/);
  assert.match(m[1], /current or superseded/);
  assert.match(m[1], /SharePoint/);
});

test("a file search result says where it came from", () => {
  assert.match(toolBlock("find_document"), /kind: "pms_documents", indexedAt: table\.indexedAt, note:/);
});
