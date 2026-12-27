// The end-of-day high-risk email to the project manager
// (pms-user-emails/highRiskDigest.ts).
//
//   node --test highRiskDigest.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  riskSkipReason, riskReasons, pmEmailsOf, groupByRecipient, riskDigestSubject, riskDigestInner,
  HIGH_RISK_MAX_EMAILS,
} from "./supabase/functions/pms-user-emails/highRiskDigest.ts";

const now = new Date("2026-12-28T22:07:00Z");
const item = {
  project_row_id: "p1", item_type: "rfi", item_id: "a", project_number: "SAPX196006.00", number: "RFI-336",
  subject: "Smoke damper <control>", status: "Open", is_open: true, discipline: "Mechanical", due_date: "2026-12-30",
  level: "high", reasons: ["1 life-safety red flag", "1 flag that would delay the job"], review_at: "2026-12-28T15:00:00Z",
};

test("only a recent high-risk review on an open item is announced", () => {
  assert.equal(riskSkipReason(item, now), "");
  assert.match(riskSkipReason(null, now), /not found/);
  assert.equal(riskSkipReason({ ...item, level: "critical" }, now), "", "red and orange both go out");
  assert.match(riskSkipReason({ ...item, level: "elevated" }, now), /not high/);
  assert.match(riskSkipReason({ ...item, level: "medium" }, now), /not high/);
  assert.match(riskSkipReason({ ...item, level: null }, now), /not high/);
  assert.match(riskSkipReason({ ...item, is_open: false }, now), /issued or closed/);
  assert.match(riskSkipReason({ ...item, review_at: "" }, now), /unreadable/);
  assert.match(riskSkipReason({ ...item, review_at: "2026-12-25T15:00:00Z" }, now), /two days/);
});

test("reasons are a short clean list whatever was stored", () => {
  assert.deepEqual(riskReasons(item), item.reasons);
  assert.deepEqual(riskReasons({ ...item, reasons: "not a list" }), []);
  assert.deepEqual(riskReasons({ ...item, reasons: [" a ", "", null, "b"] }), ["a", "b"]);
  assert.equal(riskReasons({ ...item, reasons: Array.from({ length: 20 }, (_, i) => "r" + i) }).length, 6);
});

test("the PM is the team's Project Manager, by their own email or the staff directory", () => {
  const dir = new Map([["ana diaz", "ana@setty.com"], ["bo lee", "bo@setty.com"]]);
  assert.deepEqual(pmEmailsOf({ teamMembers: [{ name: "Ana Diaz", role: "Project Manager" }, { name: "Bo Lee", role: "Deputy Project Manager" }] }, dir), ["ana@setty.com"]);
  assert.deepEqual(pmEmailsOf({ teamMembers: [{ name: "X", role: "Project Manager", email: "X@Setty.com " }] }, dir), ["x@setty.com"]);
  assert.deepEqual(pmEmailsOf({ teamMembers: [{ name: "", role: "Project Manager" }], projectManager: "Bo Lee" }, dir), ["bo@setty.com"]);
  assert.deepEqual(pmEmailsOf({ teamMembers: [{ name: "Nobody Known", role: "Project Manager" }] }, dir), []);
  assert.deepEqual(pmEmailsOf(null, dir), []);
});

test("each PM gets their own projects; a project with no PM goes to the fallback", () => {
  const b = { ...item, project_row_id: "p2", item_id: "b" }, c = { ...item, project_row_id: "p3", item_id: "c" };
  const g = groupByRecipient([item, b, c], new Map([["p1", ["ana@setty.com"]], ["p2", ["ana@setty.com", "bo@setty.com"]]]), ["ca@setty.com"]);
  assert.deepEqual(g.get("ana@setty.com").map((i) => i.item_id), ["a", "b"]);
  assert.deepEqual(g.get("bo@setty.com").map((i) => i.item_id), ["b"]);
  assert.deepEqual(g.get("ca@setty.com").map((i) => i.item_id), ["c"]);
  assert.equal(groupByRecipient([c], new Map(), []).size, 0, "no fallback, nobody to tell");
});

test("the subject says how many", () => {
  assert.equal(riskDigestSubject([item]), "High risk: RFI RFI-336 · SAPX196006.00");
  assert.equal(riskDigestSubject([item, { ...item, item_id: "b" }]), "High risk: 2 RFIs and submittals to read hard");
  assert.equal(riskDigestSubject([item, { ...item, project_row_id: "p2" }]), "High risk: 2 RFIs and submittals to read hard on 2 projects");
});

test("the email lists each item under its project, with reasons and a link, escaped", () => {
  const html = riskDigestInner([item, { ...item, item_type: "submittal", item_id: "s", number: "230923-001-0", subject: "", reasons: [] }],
    { pmsUrl: "https://x/SettyPMS.html", projectNames: new Map([["p1", "Tabler & Quad"]]) });
  assert.match(html, /2 high-risk items to read hard/);
  assert.match(html, /SAPX196006\.00 · Tabler &amp; Quad/);
  assert.match(html, /RFI RFI-336 · Smoke damper &lt;control&gt;/);
  assert.match(html, /<li>1 life-safety red flag<\/li>/);
  assert.match(html, /Submittal 230923-001-0/);
  assert.match(html, /gave no reason/);
  assert.match(html, /href="https:\/\/x\/SettyPMS\.html#project:p1:rfi:RFI-336"/);
  assert.match(html, /Nothing has been sent to the contractor/);
  assert.doesNotMatch(html, /no project manager/);
  assert.match(riskDigestInner([item], { pmsUrl: "u", projectNames: new Map(), noPm: true }), /no project manager with an email address/);
});

test("the route is wired: cron key or an admin preview, claimed once, capped, scheduled daily", () => {
  const idx = readFileSync("supabase/functions/pms-user-emails/index.ts", "utf8");
  assert.match(idx, /path\.endsWith\("\/high-risk-digest"\)/);
  assert.match(idx, /cronKeyValid\(req\)\) && !\(dryRun && \(await callerIsAdmin\(req\)\)\)/);
  assert.match(idx, /pms_high_risk_notices\?on_conflict=project_row_id,item_type,item_id,review_at/);
  assert.match(idx, /HIGH_RISK_MAX_EMAILS/);
  assert.ok(HIGH_RISK_MAX_EMAILS <= 30, "leave room in the 100-a-day sending limit");
  const mig = readFileSync("supabase/migrations/20261228100000_pms_high_risk_digest.sql", "utf8");
  assert.match(mig, /'pms-high-risk-digest'/);
  assert.match(mig, /pms-user-emails\/high-risk-digest/);
  assert.match(mig, /unique \(project_row_id, item_type, item_id, review_at\)/);
  assert.match(mig, /enable row level security/);
});

test("a review past tonight's cap of emails is not claimed, so a later run sends it", () => {
  const src = readFileSync(new URL("./supabase/functions/pms-user-emails/index.ts", import.meta.url), "utf8");
  const fn = src.slice(src.indexOf("async function runHighRiskDigest"), src.indexOf("Deno.serve("));
  assert.match(fn, /const inPlan = new Set\(plan\.flatMap\(\(p\) => p\.items\.map\(key\)\)\);/);
  assert.match(fn, /const toClaim = todo\.filter\(\(i\) => inPlan\.has\(key\(i\)\)\);/);
  assert.match(fn, /\n    toClaim\.map\(\(i\) => \(\{ project_row_id/, "only tonight's items are written to pms_high_risk_notices");
  assert.doesNotMatch(fn, /\n    todo\.map\(\(i\) => \(\{ project_row_id/);
});
