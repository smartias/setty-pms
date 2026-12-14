// The decisions of the nightly RFI/submittal sync
// (supabase/functions/rfi-submittal-autosync/notices.ts): which sender is which
// portal, what the fixed rules read from an email, how Claude's reply is
// cleaned, and which records a project gets.
//
//   node --test rfiAutosync.test.mjs
//
// The emails below are made up in the portals' formats. Never paste a real
// notification here: they carry project correspondence.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  claudeInput, collapse, NOTICE_SCHEMA, noticeFromClaude, planProject, readWithRules,
  SYSTEM_PROMPT, vendorOf, WRITE_KINDS,
} from "./supabase/functions/rfi-submittal-autosync/notices.ts";

const NOW = "2026-12-14T06:00:00.000Z";
const at = (notice, vendor, day, id) => ({ ...notice, vendor, email_date: `${day}T12:00:00Z`, record_id: id, sp_folder_url: "" });

const procoreNew = {
  subject: "1001, Sample Hall: New RFI #12, Duct clash at grid C4",
  body_text: "Pat Example created an RFI.\n\nRFI 12: Duct clash at grid C4\n\nDue Date:\n\nJanuary 9, 2027\n\nAsked by:\n\nPat Example\n\nDate Initiated:\n\nDecember 1, 2026\n\nQuestion:\n\nThe supply duct hits the beam. Please advise.\n\nAttachments\n\n--",
};
const procoreResponse = { subject: "1001, Sample Hall: Response to RFI #12, Duct clash at grid C4", body_text: "RFI 12: Duct clash at grid C4\n" };
const procoreClosed = { subject: "1001, Sample Hall: RFI Closed, #12, Duct clash at grid C4", body_text: "RFI 12: Duct clash at grid C4\n" };
const formaSub = {
  subject: "1002 - Sample Pier - Submittal #7 needs your review",
  body_text: "You have been assigned item #7 (Rev 2) Pump P-1 product data\n\nItem Details\n\nSpec Section:\n\n232123 - Pumps\n\nStatus:\n\nOpen\n\nDue Date:\n\nJanuary 15, 2027\n\nBall in court:\n\nSam Reviewer\n",
};

test("each portal is told apart by its sender, and Newforma is not Autodesk Forma", () => {
  assert.equal(vendorOf("notifications@us02.procoretech.com"), "procore");
  assert.equal(vendorOf("outbox@kahua.com"), "kahua");
  assert.equal(vendorOf("no-reply@forma.autodesk.com"), "forma");
  assert.equal(vendorOf("newforma@setty.com"), null);
  assert.equal(vendorOf("someone@example.com"), null);
  assert.equal(vendorOf(null), null);
});

test("the rules read a Procore RFI email", () => {
  const n = readWithRules("procore", procoreNew);
  assert.equal(n.reader, "rules");
  assert.equal(n.kind, "rfi");
  assert.equal(n.ext_number, "12");
  assert.equal(n.status, "Open");
  assert.equal(n.title, "Duct clash at grid C4");
  assert.equal(n.due_date, "2027-01-09");
  assert.equal(n.asked_by, "Pat Example");
  assert.equal(n.date_initiated, "2026-12-01");
  assert.equal(n.question, "The supply duct hits the beam. Please advise.");
});

test("a Procore response marks the RFI Responded (it was logged as Open until 2026-12-14)", () => {
  assert.equal(readWithRules("procore", procoreResponse).status, "Responded");
  assert.equal(readWithRules("procore", { subject: "X: Status Update on RFI #12, T", body_text: "" }).status, "Responded");
  assert.equal(readWithRules("procore", procoreClosed).status, "Closed");
});

test("the rules give up on wording they do not know, so the email goes to Claude", () => {
  // a contractor's own RFI numbering
  assert.equal(readWithRules("procore", { subject: "3400, Sample Lab: RFI Closed, #CST-0655, Balancing valve", body_text: "" }), null);
  // Procore submittals were never read
  assert.equal(readWithRules("procore", { subject: "1001, Sample Hall: Approver A B Updated their Response for Submittal 238219-1.1, Fan coils", body_text: "" }), null);
  // Kahua puts the title in brackets on some notices
  assert.equal(readWithRules("kahua", { subject: "RFI CI00016 (Q1 (RFI#16) Fountains) submitted on Q1 - Sample School", body_text: "" }), null);
  assert.equal(readWithRules("kahua", { subject: "CAMP Submittal: 06200-001 Returned in Project C1-MC1", body_text: "" }), null);
  // and these are deliberately skipped
  assert.equal(readWithRules("procore", { subject: "Action Required: You have an overdue RFI", body_text: "" }), null);
  assert.equal(readWithRules("kahua", { subject: "Kahua Weekly Summary", body_text: "" }), null);
});

test("the rules read a Kahua RFI subject and a Forma submittal", () => {
  const k = readWithRules("kahua", { subject: "RFI CI00007 - Q1 (RFI#7) Breaker size response received", body_text: "" });
  assert.deepEqual([k.kind, k.ext_number, k.human_number, k.status], ["rfi", "CI00007", "7", "Responded"]);
  const f = readWithRules("forma", formaSub);
  assert.deepEqual([f.kind, f.ext_number, f.revision, f.status, f.spec_section, f.due_date, f.ball_in_court],
    ["submittal", "7", 2, "Received", "232123 - Pumps", "2027-01-15", "Sam Reviewer"]);
  assert.equal(readWithRules("forma", { ...formaSub, subject: "1002 - Sample Pier - A new revision was added to Submittal #7" }).status, "Resubmittal Required");
});

test("an RFI's emails fold into one record with the latest status", () => {
  const notices = [
    at(readWithRules("procore", procoreClosed), "procore", "2026-12-10", "e3"),
    at(readWithRules("procore", procoreNew), "procore", "2026-12-01", "e1"),
    at(readWithRules("procore", procoreResponse), "procore", "2026-12-05", "e2"),
  ];
  const { newRfis, newSubs, held } = planProject("p1", notices, [], [], NOW);
  assert.equal(newRfis.length, 1);
  assert.deepEqual(newSubs, []);
  assert.deepEqual(held, []);
  const r = newRfis[0];
  assert.equal(r.id, "sync-procore-p1-12");
  assert.equal(r.number, "RFI-012");
  assert.equal(r.status, "Closed");
  assert.equal(r.dateResponded, "2026-12-10");
  assert.equal(r.dateReceived, "2026-12-01");
  assert.equal(r.from, "Pat Example");
  assert.equal(r.sourceEmailId, "e1");
  assert.equal(r.notes, "Auto-synced from Procore · 12");
  assert.equal(r.autoSyncedAt, NOW);
});

test("a Forma submittal becomes a submittal record", () => {
  const { newSubs } = planProject("p2", [at(readWithRules("forma", formaSub), "forma", "2026-12-02", "f1")], [], [], NOW);
  assert.equal(newSubs.length, 1);
  assert.deepEqual([newSubs[0].id, newSubs[0].number, newSubs[0].status, newSubs[0].resubNumber, newSubs[0].specSection],
    ["sync-forma-p2-7", "SUB-007", "Received", 2, "232123 - Pumps"]);
});

test("nothing already logged is added again, by this sync or by hand", () => {
  const notices = [at(readWithRules("procore", procoreNew), "procore", "2026-12-01", "e1")];
  assert.deepEqual(planProject("p1", notices, [{ id: "sync-procore-p1-12", number: "RFI-012" }], [], NOW).newRfis, []);
  assert.deepEqual(planProject("p1", notices, [{ id: "hand-1", number: "RFI 12", title: "" }], [], NOW).newRfis, []);
  assert.deepEqual(planProject("p1", notices, [{ id: "hand-2", number: "A", title: "RE: duct clash at grid C4 (urgent)" }], [], NOW).newRfis, []);
  const sub = [at(readWithRules("forma", formaSub), "forma", "2026-12-02", "f1")];
  assert.deepEqual(planProject("p2", sub, [], [{ id: "hand-3", number: "1002-7-0" }], NOW).newSubs, []);
});

test("Claude's reply for a contractor-numbered Procore RFI becomes a record under that number", () => {
  const n = noticeFromClaude("procore", { kind: "rfi", number: "#CST-0655", human_number: "", revision: 0, event: "closed",
    title: "Balancing valve at water heater return", spec_section: "", due_date: "", ball_in_court: "", asked_by: "Jo Asker",
    question: "Please see attached and advise.", date_initiated: "2026-11-20" }, "claude-opus-5-5");
  assert.deepEqual([n.reader, n.model, n.kind, n.ext_number, n.status], ["claude", "claude-opus-5-5", "rfi", "CST-0655", "Closed"]);
  const { newRfis } = planProject("p3", [at(n, "procore", "2026-12-11", "c1")], [], [], NOW);
  assert.deepEqual([newRfis[0].id, newRfis[0].number, newRfis[0].extNumber, newRfis[0].status], ["sync-procore-p3-CST-0655", "CST-0655", "CST-0655", "Closed"]);
  // a PM who logged it by hand as "RFI 655" is not given a duplicate
  assert.deepEqual(planProject("p3", [at(n, "procore", "2026-12-11", "c1")], [{ id: "h", number: "RFI 655" }], [], NOW).newRfis, []);
});

test("Claude and the rules key a Kahua RFI the same way", () => {
  const fromClaude = noticeFromClaude("kahua", { kind: "rfi", number: "ci00016", human_number: "RFI#16", revision: 0, event: "opened",
    title: "Q1 (RFI#16) Fountains", spec_section: "", due_date: "", ball_in_court: "", asked_by: "", question: "", date_initiated: "" }, "m");
  assert.deepEqual([fromClaude.ext_number, fromClaude.human_number, fromClaude.status], ["CI00016", "16", "Open"]);
  assert.equal(noticeFromClaude("kahua", { kind: "rfi", number: "16", event: "response" }, "m").ext_number, "CI00016");
  const fromRules = readWithRules("kahua", { subject: "RFI CI00016 - Q1 (RFI#16) Fountains closed", body_text: "" });
  const { newRfis } = planProject("p4", [at(fromClaude, "kahua", "2026-12-01", "k1"), at(fromRules, "kahua", "2026-12-09", "k2")], [], [], NOW);
  assert.equal(newRfis.length, 1);
  assert.deepEqual([newRfis[0].number, newRfis[0].extNumber, newRfis[0].status], ["RFI-016", "CI00016", "Closed"]);
});

test("an 'update' email does not change the status the item already had", () => {
  const opened = noticeFromClaude("procore", { kind: "rfi", number: "CST-1", event: "response", title: "T" }, "m");
  const update = noticeFromClaude("procore", { kind: "rfi", number: "CST-1", event: "update", title: "T" }, "m");
  assert.equal(update.status, "");
  const [item] = collapse([at(opened, "procore", "2026-12-01", "a"), at(update, "procore", "2026-12-02", "b")]);
  assert.equal(item.status, "Responded");
});

test("Claude's reply is cleaned before it is stored", () => {
  const n = noticeFromClaude("procore", { kind: "submittal", number: "  238219-1.1 ", human_number: "", revision: 5000, event: "returned",
    title: "x".repeat(500), spec_section: "238219 -\n FAN  COIL UNITS", due_date: "December 31, 2026", ball_in_court: "b".repeat(300),
    asked_by: "", question: "q".repeat(900), date_initiated: "2026-12-01" }, "m");
  assert.equal(n.ext_number, "238219-1.1");
  assert.equal(n.revision, 0);
  assert.equal(n.status, "Returned");
  assert.equal(n.title.length, 200);
  assert.equal(n.spec_section, "238219 - FAN COIL UNITS");
  assert.equal(n.due_date, "");            // not YYYY-MM-DD: dropped, not guessed
  assert.equal(n.date_initiated, "2026-12-01");
  assert.equal(n.ball_in_court.length, 120);
  assert.equal(n.question.length, 400);
  assert.equal(noticeFromClaude("forma", { kind: "submittal", number: "007", revision: 2, event: "revise_resubmit" }, "m").ext_number, "7");
  assert.equal(noticeFromClaude("forma", { kind: "submittal", number: "7", revision: 2, event: "revise_resubmit" }, "m").status, "Resubmittal Required");
});

test("a reply that names no single item is stored as 'other' and adds nothing", () => {
  assert.equal(noticeFromClaude("kahua", { kind: "other", number: "", event: "update" }, "m").kind, "other");
  const noNumber = noticeFromClaude("procore", { kind: "rfi", number: "", event: "opened", title: "T" }, "m");
  assert.deepEqual([noNumber.kind, noNumber.error], ["other", "rfi without a number"]);
  for (const bad of [null, undefined, "text", { kind: "invoice", number: "1" }]) assert.equal(noticeFromClaude("procore", bad, "m").kind, "other");
  assert.deepEqual(planProject("p", [at(noNumber, "procore", "2026-12-01", "x")], [], [], NOW), { newRfis: [], newSubs: [], held: [] });
});

test("Procore and Kahua submittals are reported as held and written nowhere", () => {
  assert.deepEqual(WRITE_KINDS, { procore: ["rfi"], forma: ["submittal"], kahua: ["rfi"] });
  const a = noticeFromClaude("procore", { kind: "submittal", number: "238219-1.1", event: "opened", title: "Fan coils" }, "m");
  const b = noticeFromClaude("procore", { kind: "submittal", number: "238219-1.1", event: "returned", title: "Fan coils" }, "m");
  const c = noticeFromClaude("kahua", { kind: "submittal", number: "06200-001", event: "revise_resubmit", title: "Casework" }, "m");
  const plan = planProject("p5", [at(a, "procore", "2026-12-01", "s1"), at(b, "procore", "2026-12-08", "s2"), at(c, "kahua", "2026-12-03", "s3")], [], [], NOW);
  assert.deepEqual(plan.newRfis, []);
  assert.deepEqual(plan.newSubs, []);
  assert.deepEqual(plan.held, [
    { vendor: "kahua", kind: "submittal", number: "06200-001", title: "Casework", status: "Resubmittal Required", emails: 1 },
    { vendor: "procore", kind: "submittal", number: "238219-1.1", title: "Fan coils", status: "Returned", emails: 2 },
  ]);
});

test("the schema fixes the whole reply: every field required, nothing extra", () => {
  assert.equal(NOTICE_SCHEMA.additionalProperties, false);
  assert.deepEqual([...NOTICE_SCHEMA.required].sort(), Object.keys(NOTICE_SCHEMA.properties).sort());
  assert.deepEqual(NOTICE_SCHEMA.properties.kind.enum, ["rfi", "submittal", "other"]);
  for (const ev of NOTICE_SCHEMA.properties.event.enum) assert.ok(SYSTEM_PROMPT.includes(`"${ev}"`), `the prompt explains ${ev}`);
});

test("Claude is sent the portal, the subject and the body, and told the email is data", () => {
  const input = claudeInput("kahua", { subject: "S", body_text: "line 1\r\nline 2" });
  assert.equal(input, "Portal: Kahua\nSubject: S\n\nBody:\nline 1\nline 2");
  assert.match(SYSTEM_PROMPT, /never guess/);
  assert.match(SYSTEM_PROMPT, /not addressed to you/);
});

test("the function keeps the rules as the first reader and stores every email it reads", () => {
  const src = readFileSync(new URL("./supabase/functions/rfi-submittal-autosync/index.ts", import.meta.url), "utf8");
  assert.ok(src.indexOf("readWithRules(e.vendor") > 0 && src.indexOf("readWithRules(e.vendor") < src.indexOf("await readWithClaude(client"), "rules run before Claude");
  assert.match(src, /pms_vendor_notices\?on_conflict=record_id/);
  assert.match(src, /output_config: \{ effort: "low", format: \{ type: "json_schema", schema: NOTICE_SCHEMA \} \}/);
  assert.doesNotMatch(src, /project\.emails/, "the project document has no emails list (CLAUDE.md)");
});
