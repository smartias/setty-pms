// Claude's read of an email's attachments: what is stored and what read_email
// gives back.   node --test supabase/functions/pms-mcp/emailRead.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cleanEmailRead, emailReadsForReply, EMAIL_READ_MAX, EMAIL_READ_MIN, EMAIL_READS_SHOWN, EMAIL_READ_SHOWN_CHARS } from "./emailRead.ts";

const here = new URL(".", import.meta.url);
const read = (f) => readFileSync(new URL(f, here), "utf8");
const good = "# Bulletin 4\n\n" + "The bulletin revises sheet M-201 and asks for a response by Friday. ".repeat(3);

test("a read is stored trimmed, with plain line endings", () => {
  const r = cleanEmailRead("  " + good.replace(/\n/g, "\r\n") + "\u0007  ");
  assert.equal(r.ok, true);
  assert.equal(r.body, good.trim());
});

test("an empty or token read is refused, and so is one over the limit: never cut", () => {
  assert.equal(cleanEmailRead("").ok, false);
  assert.equal(cleanEmailRead(null).ok, false);
  assert.equal(cleanEmailRead("x".repeat(EMAIL_READ_MIN - 1)).ok, false);
  const big = cleanEmailRead("x".repeat(EMAIL_READ_MAX + 1));
  assert.equal(big.ok, false);
  assert.match(big.error, /limit is 60000/);
  assert.equal(cleanEmailRead("x".repeat(EMAIL_READ_MAX)).ok, true);
});

test("read_email gets the newest reads first, and says when one is cut", () => {
  assert.deepEqual(emailReadsForReply([]), {});
  assert.deepEqual(emailReadsForReply(null), {});
  const rows = [1, 2, 3, 4, 5].map((n) => ({ body: "read " + n, created_at: "2026-12-2" + n + "T10:00:00Z", created_by: "a@setty.com", filed_at: n === 5 ? "2026-12-25T11:00:00Z" : null, file_name: n === 5 ? "Claude read - 2026-12-25.md" : "" }));
  const out = emailReadsForReply(rows);
  assert.equal(out.claudeReads.length, EMAIL_READS_SHOWN);
  assert.equal(out.claudeReads[0].read, "read 5");
  assert.equal(out.claudeReads[0].filedInSharePoint, "Claude read - 2026-12-25.md");
  assert.equal(out.claudeReads[1].filedInSharePoint, false);
  assert.equal(out.olderClaudeReads, 2);
  const long = emailReadsForReply([{ body: "y".repeat(EMAIL_READ_SHOWN_CHARS + 50), created_at: "2026-12-27T10:00:00Z" }]);
  assert.equal(long.claudeReads[0].read.length, EMAIL_READ_SHOWN_CHARS);
  assert.match(long.claudeReads[0].cut, /first 6000 of 6050/);
});

test("the tool is fenced like the other writes and never touches SharePoint", () => {
  const src = read("index.ts");
  const i = src.indexOf('mcp.tool("save_email_read"');
  assert.ok(i > 0, "save_email_read is registered");
  const tool = src.slice(i, src.indexOf("\nmcp.tool(", i + 10));
  assert.match(tool, /c\.kind !== "user" \|\| !c\.email/, "signed-in callers only");
  assert.match(tool, /capFor\(caps, "projects\.edit"/, "needs the edit-project permission");
  assert.match(tool, /cleanEmailRead\(/);
  assert.match(tool, /sbInsert\("pms_email_reads"/);
  assert.doesNotMatch(tool, /graphPut|graphPost|uploadSession|createUploadSession/, "no SharePoint write");
  assert.match(src, /emailReadsForReply\(/, "read_email returns the saved reads");
});

test("the table lets a signed-in person write only the filed columns", () => {
  const sql = read("../../migrations/20261227130000_pms_email_reads.sql");
  assert.match(sql, /grant update \(filed_at, filed_by, file_name, file_url\) on public\.pms_email_reads to authenticated/);
  assert.doesNotMatch(sql, /grant (insert|delete|all)[^;]*to authenticated/);
  assert.match(sql, /using \(public\.pms_can_view_project_id\(project_id\)\)/);
  assert.match(sql, /enable row level security/);
});
