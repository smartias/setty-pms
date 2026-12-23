// The "answer ready" email to the CA group (pms-user-emails/answerReadyNotice.ts).
//
//   node --test answerReadyNotice.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  readyRecipients, readySkipReason, readySubject, readyNoticeInner, readyItemUrl,
} from "./supabase/functions/pms-user-emails/answerReadyNotice.ts";

const now = new Date("2026-12-23T18:00:00Z");
const item = {
  project_row_id: "p 1", item_type: "submittal", item_id: "abc", project_number: "SAPX196006.00",
  number: "284621.11-002-3", subject: "Addressable Fire-Alarm System PD", status: "Under Review", is_open: true,
  discipline: "Electrical", due_date: "2026-12-28", stamp: "Revise and Resubmit",
  response: "1. Manual station <model> does not match the BOM.", ready_at: "2026-12-23T17:55:00Z", ready_by: "Ana Diaz",
};

test("the CA group is the default; a secret replaces it or switches it off", () => {
  assert.deepEqual(readyRecipients(undefined, "settyca@setty.com"), ["settyca@setty.com"]);
  assert.deepEqual(readyRecipients("", "settyca@setty.com"), ["settyca@setty.com"]);
  assert.deepEqual(readyRecipients("A@setty.com, b@setty.com ,not-an-address", "x@setty.com"), ["a@setty.com", "b@setty.com"]);
  assert.deepEqual(readyRecipients("off", "settyca@setty.com"), []);
  assert.deepEqual(readyRecipients("None", "settyca@setty.com"), []);
});

test("only a fresh hand-off on an open item is announced", () => {
  assert.equal(readySkipReason(item, now), "");
  assert.match(readySkipReason(null, now), /not found/);
  assert.match(readySkipReason({ ...item, ready_at: null }, now), /not marked/);
  assert.match(readySkipReason({ ...item, is_open: false }, now), /issued or closed/);
  assert.match(readySkipReason({ ...item, ready_at: "yesterday-ish" }, now), /unreadable/);
  assert.match(readySkipReason({ ...item, ready_at: "2026-12-22T17:00:00Z" }, now), /more than a day/);
});

test("the subject names the item and the project", () => {
  assert.equal(readySubject(item, "Tabler Quad Red Hall"),
    "Ready to issue: Submittal 284621.11-002-3 · SAPX196006.00 Tabler Quad Red Hall");
  assert.equal(readySubject({ ...item, item_type: "rfi", number: "", project_number: "" }, ""), "Ready to issue: RFI (no number)");
});

test("the email shows who, what and the answer, escaped, with a link to the item", () => {
  const html = readyNoticeInner(item, { projectName: "Tabler Quad", pmsUrl: "https://example.test/SettyPMS.html" });
  assert.match(html, /Submittal 284621\.11-002-3 is ready to issue/);
  assert.match(html, /Ana Diaz marked the answer final/);
  assert.match(html, /has not been sent to the contractor/);
  assert.match(html, /Revise and Resubmit/);
  assert.match(html, /Manual station &lt;model&gt; does not match/);
  assert.ok(!html.includes("<model>"));
  assert.ok(html.includes('href="https://example.test/SettyPMS.html#project:p%201:submittal:284621.11-002-3"'));
  assert.equal(readyItemUrl("u", { ...item, item_type: "rfi", number: "RFI 7" }), "u#project:p%201:rfi:RFI%207");
});

test("an RFI has no stamp row; a long answer is cut; an empty one says so", () => {
  const rfi = readyNoticeInner({ ...item, item_type: "rfi", response: "x".repeat(3000) }, { projectName: "", pmsUrl: "u" });
  assert.ok(!/Stamp/.test(rfi));
  assert.match(rfi, /Response/);
  assert.ok(rfi.includes("x".repeat(1500) + " …") && !rfi.includes("x".repeat(1501)));
  assert.match(readyNoticeInner({ ...item, response: "" }, { projectName: "", pmsUrl: "u" }), /No answer text is saved/);
});

test("the route and the trigger name the same address and fields", () => {
  const index = readFileSync(new URL("./supabase/functions/pms-user-emails/index.ts", import.meta.url), "utf8");
  assert.match(index, /path\.endsWith\("\/answer-ready-notify"\)/);
  assert.match(index, /settyca@setty\.com/);
  const sql = readFileSync(new URL("./supabase/migrations/20261223100000_pms_answer_ready_notify.sql", import.meta.url), "utf8");
  assert.match(sql, /pms-user-emails\/answer-ready-notify/);
  for (const k of ["project_row_id", "item_type", "item_id"]) assert.ok(sql.includes(`'${k}'`) && index.includes(k));
});

test("hand-off emails are capped well under the sender's 100 a day", async () => {
  const { READY_NOTICE_DAILY_MAX } = await import("./supabase/functions/pms-user-emails/answerReadyNotice.ts");
  assert.ok(READY_NOTICE_DAILY_MAX > 0 && READY_NOTICE_DAILY_MAX <= 50);
  const index = readFileSync(new URL("./supabase/functions/pms-user-emails/index.ts", import.meta.url), "utf8");
  assert.match(index, /recent\.length >= READY_NOTICE_DAILY_MAX/);
});
