// Tests for the RFI / submittal links in the Monday email
// (supabase/functions/pms-user-emails/digestLinks.ts).
// Run: node --test digestLinks.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { caItemUrl } from "./supabase/functions/pms-user-emails/digestLinks.ts";

const PMS = "https://example.com/SettyPMS.html";

test("the link is the address the PMS page opens an item from", () => {
  assert.equal(caItemUrl(PMS, "p1", "rfi", "337"), PMS + "#project:p1:rfi:337");
  assert.equal(caItemUrl(PMS, "p1", "submittal", "23-14.0 / A:1"), PMS + "#project:p1:submittal:23-14.0%20%2F%20A%3A1");
  const page = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8");
  assert.ok(page.includes('parts[2] === "rfi" || parts[2] === "submittal"'));
});

test("no link without a project id or a number", () => {
  assert.equal(caItemUrl(PMS, "", "rfi", "1"), undefined);
  assert.equal(caItemUrl(PMS, "p1", "rfi", ""), undefined);
  assert.equal(caItemUrl(PMS, 'p"1', "rfi", "1"), undefined);
});

test("the email passes the link through to the line it draws", () => {
  const src = readFileSync(new URL("./supabase/functions/pms-user-emails/index.ts", import.meta.url), "utf8");
  assert.equal(src.split("href: i.href").length - 1, 3);
  assert.ok(src.includes('<a href="${esc(i.href)}"'));
});

test("upcoming RFIs and submittals go only to their assignees", () => {
  const src = readFileSync(new URL("./supabase/functions/pms-user-emails/index.ts", import.meta.url), "utf8");
  assert.ok(src.includes('new Set(["action", "rfi", "submittal"])'));
  assert.ok(src.includes('type: "rfi", label, dueDate: r.dueDate, href, ownerEmails: assigneeEmails(r.assignedTo)'));
  assert.ok(src.includes('type: "submittal", label, dueDate: s.dueDate, href, ownerEmails: assigneeEmails(s.assignedTo)'));
  assert.ok(src.includes("!PERSONAL_TYPES.has(i.type) || !i.ownerEmails?.length || i.ownerEmails.includes(email)"));
});
