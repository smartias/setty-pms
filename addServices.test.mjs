// node --test addServices.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as A from "./addServices.js";

const ctx = (n) => ({ id: "id" + n, milestoneId: "ms" + n, today: "2026-12-28", at: "2026-12-28T15:00:00.000Z", by: "pm@setty.com" });
const base = () => ({ id: "p1", name: "Pier 9", projectNumber: "SAPX1.00", changeOrders: [], milestones: [] });

test("a lead needs a title and starts open", () => {
  assert.ok(A.addLead(base(), { title: "  " }, ctx(1)).error);
  const r = A.addLead(base(), { title: "Third site visit asked for", note: "Owner asked on the call", estFee: "4500", source: "nope" }, ctx(1));
  assert.equal(r.lead.status, "open");
  assert.equal(r.lead.source, "manual");
  assert.equal(r.lead.estFee, 4500);
  assert.equal(A.openLeads(r.project).length, 1);
  assert.deepEqual(base().addServiceLeads, undefined, "the input project is not changed");
});

test("dismissing keeps the lead on the record and reopen brings it back", () => {
  let p = A.addLead(base(), { title: "Extra visit" }, ctx(1)).project;
  p = A.dismissLead(p, "id1", "in the base scope", ctx(2));
  assert.equal(A.openLeads(p).length, 0);
  assert.equal(A.leadsOf(p)[0].closed.reason, "in the base scope");
  p = A.reopenLead(p, "id1");
  assert.equal(A.openLeads(p).length, 1);
  assert.equal(A.leadsOf(p)[0].closed, undefined);
});

test("starting from a lead makes a DRAFT, never sent or approved", () => {
  let p = A.addLead(base(), { title: "CA extension", note: "12 to 30 months\n<b>bold</b>", estFee: 9000 }, ctx(1)).project;
  const r = A.startFromLead(p, "id1", ctx(2));
  assert.equal(r.co.sentToClient, false);
  assert.equal(r.co.approved, false);
  assert.equal(r.co.name, "CA extension");
  assert.equal(r.co.fee, 9000);
  assert.equal(r.co.milestones[0].fee, 9000);
  assert.ok(r.co.scope.includes("&lt;b&gt;"), "the note is escaped before it goes in the HTML scope box");
  assert.equal(A.stageOf(r.co), "draft");
  assert.equal(A.openLeads(r.project).length, 0);
  assert.equal(A.leadsOf(r.project)[0].coId, "id2");
  assert.equal(r.project.milestones.length, 0, "a draft adds nothing to the schedule");
  assert.ok(A.startFromLead(r.project, "id1", ctx(3)).error, "a lead cannot be started twice");
});

test("the next number is one past the highest in use", () => {
  assert.equal(A.nextNumber([]), "CO-1");
  assert.equal(A.nextNumber([{ number: "CO-1" }, { number: "CO-3" }]), "CO-4");
  assert.equal(A.nextNumber([{ number: "x" }, { number: "y" }]), "CO-3");
});

test("stages: approved wins, declined leaves pending", () => {
  assert.equal(A.stageOf({}), "draft");
  assert.equal(A.stageOf({ sentToClient: true }), "sent");
  assert.equal(A.stageOf({ sentToClient: true, declined: { at: "x" } }), "declined");
  assert.equal(A.stageOf({ approved: true, declined: { at: "x" } }), "approved");
});

test("decline, reopen, and an approved one is never declined", () => {
  let p = { ...base(), changeOrders: [{ id: "a", sentToClient: true }, { id: "b", approved: true }] };
  p = A.declineCo(p, "a", "client will do it in house", ctx(1));
  p = A.declineCo(p, "b", "x", ctx(1));
  assert.equal(p.changeOrders[0].declined.reason, "client will do it in house");
  assert.equal(p.changeOrders[1].declined, undefined);
  p = A.reopenCo(p, "a");
  assert.equal(A.stageOf(p.changeOrders[0]), "sent");
});

test("approving makes one billable milestone per add-service milestone and clears declined", () => {
  let n = 0;
  const mk = () => "new" + ++n;
  const co = { id: "a", number: "CO-1", name: "Visits", date: "2026-12-01", declined: { at: "x" },
    milestones: [{ id: "m1", name: "First", fee: 1000, dueDate: "2027-01-10" }, { id: "m2", name: "", fee: 500 }] };
  let p = A.approveCo({ ...base(), changeOrders: [co], milestones: [{ id: "keep", name: "SD" }] }, "a", mk);
  assert.equal(p.changeOrders[0].approved, true);
  assert.equal(p.changeOrders[0].declined, undefined);
  const mine = p.milestones.filter((m) => m.coId === "a");
  assert.deepEqual(mine.map((m) => [m.name, m.fee, m.dueDate, m.phase, m.type]), [
    ["CO: Visits — First", 1000, "2027-01-10", "__CO__", "billable"],
    ["CO: Visits", 500, "2026-12-01", "__CO__", "billable"],
  ]);
  assert.equal(p.milestones[0].id, "keep");
  // Approving again keeps the rows (and their progress), it does not double them.
  p.milestones = p.milestones.map((m) => (m.coMilestoneId === "m1" ? { ...m, pctComplete: 50 } : m));
  const again = A.approveCo(p, "a", mk);
  assert.equal(again.milestones.filter((m) => m.coId === "a").length, 2);
  assert.equal(again.milestones.find((m) => m.coMilestoneId === "m1").pctComplete, 50);
});

test("an add service with no milestones bills as one row", () => {
  const p = A.approveCo({ ...base(), changeOrders: [{ id: "a", number: "CO-2", fee: 700, date: "2026-12-01" }] }, "a", () => "n");
  assert.equal(p.milestones.length, 1);
  assert.equal(p.milestones[0].fee, 700);
  assert.equal(p.milestones[0].name, "CO: CO-2");
});

test("the board sorts each stage and counts fee once", () => {
  const projects = [
    { id: "p1", name: "A", addServiceLeads: [{ id: "l1", title: "x", status: "open", at: "2026-12-01", estFee: 100 }, { id: "l2", title: "y", status: "dismissed" }],
      changeOrders: [
        { id: "c1", sentToClient: true, dateSent: "2026-12-20", fee: 1000 },
        { id: "c2", sentToClient: true, dateSent: "2026-12-01", milestones: [{ fee: 200 }, { fee: 300 }], fee: 9999 },
        { id: "c3", fee: 50, date: "2026-12-02" },
        { id: "c4", approved: true, fee: 7777 },
        { id: "c5", sentToClient: true, declined: { at: "2026-12-10" }, fee: 400 },
      ] },
    { id: "p2", name: "B", archived: true, changeOrders: [{ id: "z", fee: 5 }], addServiceLeads: [{ id: "l9", title: "z", status: "open" }] },
  ];
  const b = A.pendingBoard(projects, "2026-12-28");
  assert.deepEqual(b.possible.map((r) => r.lead.id), ["l1"]);
  assert.deepEqual(b.sent.map((r) => r.co.id), ["c2", "c1"], "longest out first");
  assert.equal(b.sent[0].overdue, true);
  assert.equal(b.sent[1].overdue, false);
  assert.deepEqual(b.drafts.map((r) => r.co.id), ["c3"]);
  assert.deepEqual(b.declined.map((r) => r.co.id), ["c5"]);
  assert.equal(b.totals.pendingFee, 1000 + 500 + 50, "milestones win over the fee field; declined and approved are out");
  assert.equal(b.totals.overdue, 1);
  assert.equal(b.totals.possibleFee, 100);
});

test("a follow-up quiets the row, and the to-act list names what waits on us", () => {
  const mk = (cos, leads) => [{ id: "p", name: "A", changeOrders: cos, addServiceLeads: leads || [] }];
  // Sent 27 days ago, followed up 2 days ago: not due, not overdue.
  let b = A.pendingBoard(mk([{ id: "c", sentToClient: true, dateSent: "2026-12-01", statusCheckSentAt: "2026-12-26" }]), "2026-12-28");
  assert.equal(b.sent[0].quiet, 2);
  assert.equal(b.sent[0].followUpDue, false);
  assert.equal(b.totals.overdue, 0);
  const rows = A.dueActions(mk([
    { id: "s1", sentToClient: true, dateSent: "2026-12-21" },   // 7 days quiet: due
    { id: "s2", sentToClient: true, dateSent: "2026-12-24" },   // 4 days: not yet
    { id: "s3", sentToClient: true, dateSent: "2026-12-01" },   // 27 days: overdue
    { id: "d1", date: "2026-12-23" },                           // draft 5 days old: due
    { id: "d2", date: "2026-12-27" },                           // new draft
    { id: "x", approved: true, sentToClient: true, dateSent: "2026-11-01" },
  ], [{ id: "l1", title: "t", status: "open", at: "2026-12-28T10:00:00Z" }, { id: "l2", title: "u", status: "dismissed" }]), "2026-12-28");
  assert.deepEqual(rows.map((r) => [r.kind, (r.co || r.lead).id, r.days, r.overdue]), [
    ["follow-up", "s3", 27, true], ["follow-up", "s1", 7, false], ["send", "d1", 5, false], ["decide", "l1", 0, false],
  ]);
});

test("the follow-up greets one person by first name and names the add service", () => {
  const first = (n) => String(n || "").split(" ")[0];
  const proj = { name: "Pier 9", projectNumber: "SAPX1.00", projectContacts: { pm: [{ name: "Dana Reyes", email: "dana@client.com" }] } };
  const m = A.followUpEmail(proj, { name: "Added site visits", dateSent: "2026-12-05" }, first);
  assert.equal(m.subject, "Following up on additional services: Pier 9 (SAPX1.00)");
  assert.ok(m.text.startsWith("Hi Dana,"));
  assert.ok(m.text.includes("Pier 9, Added site visits, sent on December 5, 2026."));
  assert.deepEqual(m.toEmails, ["dana@client.com"]);
  const two = A.followUpEmail({ ...proj, projectContacts: { pm: [{ name: "A B", email: "a@x.com" }, { name: "C D", email: "c@x.com" }] } }, {}, first);
  assert.ok(two.text.startsWith("Hello,"));
  assert.equal(A.followUpEmail({ name: "X" }, {}, first).noContact, true);
  const url = A.followUpMailto(proj, { name: "Added site visits" }, first);
  assert.ok(url.startsWith("mailto:dana@client.com?subject="));
  assert.ok(url.includes("%0D%0A%0D%0A"));
});

test("SettyPMS.html loads this version and keeps the stored tab key", () => {
  const html = readFileSync(new URL("./SettyPMS.html", import.meta.url), "latin1");
  assert.ok(html.includes('./addServices.js?v=' + A.ADD_SERVICES_VERSION + '"'), "bump the ?v= with ADD_SERVICES_VERSION");
  assert.ok(html.includes("window.AddServices = AddServices"));
  // The tab NAME is a key (deep links, tab === "..."): only its label changes.
  assert.ok(html.includes('tab === "Change Orders"'));
  assert.ok(/TAB_LABELS\s*=\s*\{[^}]*"Change Orders":\s*"Add Services"/.test(html));
  assert.ok(html.includes('"addServiceLeads"'), "leads merge by id on a concurrent save (ARRAY_FIELDS_BY_ID_V2)");
});

test("openCount: possible, draft and sent count; approved and declined do not", () => {
  const p = {
    addServiceLeads: [{ id: "a", status: "open" }, { id: "b", status: "dismissed" }],
    changeOrders: [
      { id: "1" },
      { id: "2", sentToClient: true },
      { id: "3", sentToClient: true, approved: true },
      { id: "4", declined: { at: "2026-12-01" } },
    ],
  };
  assert.equal(A.openCount(p), 3);
  assert.equal(A.openCount({}), 0);
  assert.equal(A.openCount(null), 0);
});

test("scope check: asked once when a base-contract deliverable completes", () => {
  const p = { milestones: [
    { id: "a", type: "billable", name: "50% DD" },
    { id: "b", type: "billable", phase: "__CO__", coId: "x" },
    { id: "c", type: "billable", cancelled: true },
    { id: "d", type: "internal" },
  ] };
  for (const id of ["b", "c", "d", "nope"]) assert.equal(A.flagScopeCheck(p, id), p);
  const f = A.flagScopeCheck(p, "a");
  assert.deepEqual(A.pendingScopeChecks(f).map(m => m.id), ["a"]);
  assert.equal(A.flagScopeCheck(f, "a"), f, "already asked");
  assert.equal(A.dueActions([f], "2026-12-28").filter(r => r.kind === "scope-check").length, 1);
  assert.equal(A.dueActions([{ ...f, archived: true }], "2026-12-28").length, 0);
  const done = A.answerScopeCheck(f, "a", "none", { at: "2026-12-28T10:00:00Z", by: "pm@setty.com" });
  assert.equal(A.pendingScopeChecks(done).length, 0);
  assert.deepEqual(done.milestones[0].scopeCheck, { at: "2026-12-28T10:00:00Z", by: "pm@setty.com", answer: "none" });
  assert.equal(A.flagScopeCheck(done, "a"), done, "answered once, not asked again when the % is re-entered");
  assert.equal(A.answerScopeCheck(done, "a", "none", {}), done);
  assert.equal(A.answerScopeCheck(f, "a", "flagged", {}).milestones[0].scopeCheck.answer, "flagged");
});

test("SettyPMS.html asks the scope question from the same place as the cost check", () => {
  const html = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8");
  assert.ok(/function costCheckOnComplete[\s\S]{0,700}flagScopeCheck/.test(html));
  assert.ok(html.includes("<ScopeCheckNotice project={project} onChange={onChange} />"));
});

// ── Construction cost growth and review leads ───────────────────────────────
test("costGrowth asks when the cost on record is 10% past the Fee Calculator's figure", () => {
  const base = { status: "In Progress", manualConstructionCost: 1000000 };
  const log = (v, at) => ({ value: v, at, source: "cost-estimate", document: "DD Estimate.pdf" });
  assert.equal(A.costGrowth({ ...base, constructionCostLog: [log(1090000, "2026-12-01T10:00:00Z")] }), null, "9% is under the line");
  const g = A.costGrowth({ ...base, constructionCostLog: [log(1350000, "2026-12-01T10:00:00Z")] });
  assert.deepEqual({ pct: g.pct, basis: g.basis, latest: g.latest, from: g.basisFrom }, { pct: 35, basis: 1000000, latest: 1350000, from: "fee-calculator" });
  assert.match(A.costGrowthText(g), /up 35%: \$1,350,000 on 2026-12-01, against \$1,000,000/);
  // No Fee Calculator figure: the first entry is the basis, and one entry alone says nothing.
  assert.equal(A.costGrowth({ status: "In Progress", constructionCostLog: [log(5e6, "2026-01-01T00:00:00Z")] }), null);
  assert.equal(A.costGrowth({ status: "In Progress", constructionCostLog: [log(5e6, "2026-01-01T00:00:00Z"), log(6e6, "2026-06-01T00:00:00Z")] }).basisFrom, "first-estimate");
  // Left out: pursuits, archived projects, hourly fees.
  const grown = { ...base, constructionCostLog: [log(2e6, "2026-12-01T10:00:00Z")] };
  assert.equal(A.costGrowth({ ...grown, status: "Proposal Submitted" }), null);
  assert.equal(A.costGrowth({ ...grown, archived: true }), null);
  assert.equal(A.costGrowth({ ...grown, feeType: "Hourly" }), null);
});

test("either answer to the cost question is kept, and it comes back only when the cost grows again", () => {
  const ctx = { id: "l1", at: "2026-12-28T12:00:00Z", by: "pm@setty.com" };
  const proj = { status: "In Progress", manualConstructionCost: 1000000, constructionCostLog: [{ value: 1350000, at: "2026-12-01T10:00:00Z" }] };
  const no = A.dismissCostGrowth(proj, "Owner's finishes, not MEP", ctx);
  assert.equal(no.addServiceLeads[0].status, "dismissed");
  assert.equal(no.addServiceLeads[0].costAt, 1350000);
  assert.equal(no.addServiceLeads[0].source, "cost-estimate");
  assert.equal(A.costGrowth(no), null, "answered: not asked again");
  assert.equal(A.openCount(no), 0);
  const inp = A.costGrowthLeadInput(proj);
  const yes = A.addLead(proj, inp, ctx).project;
  assert.equal(A.costGrowth(yes), null);
  assert.equal(A.openLeads(yes).length, 1);
  const later = { ...no, constructionCostLog: [...no.constructionCostLog, { value: 1600000, at: "2027-02-01T10:00:00Z" }] };
  assert.equal(A.costGrowth(later).basisFrom, "last-answer");
  assert.equal(A.costGrowth(later).pct, 19);
  // On the PM's card and the Add Services page until answered.
  assert.equal(A.dueActions([proj], "2026-12-28").filter((r) => r.kind === "cost-growth").length, 1);
  assert.equal(A.pendingBoard([proj, no], "2026-12-28").costGrowth.length, 1);
});

test("a review in Claude can add a possible add service once, never a dismissed one again", () => {
  const ctx = (id) => ({ id, at: "2026-12-28T12:00:00Z", by: "pm@setty.com (Claude review)" });
  let r = A.addReviewLead({}, { title: "Owner added a generator after DD", note: "Email 12/3", source: "scope" }, ctx("a"));
  assert.equal(r.lead.source, "scope");
  assert.equal(r.lead.status, "open");
  const again = A.addReviewLead(r.project, { title: "owner added a generator, after DD.", source: "scope" }, ctx("b"));
  assert.match(again.error, /already on the project's list/);
  const dismissed = A.dismissLead(r.project, "a", "In the base scope", ctx("x"));
  assert.match(A.addReviewLead(dismissed, { title: "Owner added a generator after DD", source: "email" }, ctx("c")).error, /not an add service \(In the base scope\)/);
  // Design only: a review cannot name an RFI or submittal as the source.
  assert.match(A.addReviewLead({}, { title: "x", source: "rfi" }, ctx("d")).error, /source must be one of/);
  assert.match(A.addReviewLead({}, { title: "x", source: "manual" }, ctx("d")).error, /source must be one of/);
  assert.ok(!A.LEAD_SOURCES.some((s) => /rfi|submittal/i.test(s.key)));
  // A review cannot bury the list.
  let p = {};
  for (let i = 0; i < A.REVIEW_LEADS_OPEN_MAX; i++) p = A.addReviewLead(p, { title: "Item " + i, source: "scope" }, ctx("i" + i)).project;
  assert.match(A.addReviewLead(p, { title: "One more", source: "scope" }, ctx("z")).error, /waiting for a decision/);
});

test("the scope review request names the project, the tool, and leaves construction out", () => {
  const q = A.scopeReviewPrompt({ projectNumber: "SAPX196006.00", name: "Tabler" });
  assert.match(q, /project SAPX196006\.00/);
  assert.match(q, /flag_possible_add_service/);
  assert.match(q, /Leave RFIs and submittals out/);
  assert.match(q, /Do not draft or send an add service/);
  // It looks past added scope items: schedule, counts, size and standards.
  for (const w of [/THE BASELINE/, /Schedule and duration/, /construction period longer than the scope assumed/, /more submissions, resubmissions, review rounds, meetings, site visits/, /building area, program or construction cost/, /code edition/, /only where the scope or proposal states the figure/, /Never flag the cost of fixing our own error/]) assert.match(q, w);
  assert.ok(encodeURIComponent(q).length < 14000, "short enough to travel in the link");
  const html = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8");
  assert.ok(html.includes("AS.scopeReviewPrompt(project)"), "the Add Services tab opens it");
  assert.ok(html.includes("claudeAddService(AS.scopeReviewPrompt(project))"), "opened through the helper that copies a long request");
  assert.ok(html.includes('setReviewSent("review")') && html.includes("this page does not show it until it is refreshed"), "pressing it reminds the person to refresh");
  // Every button that opens an add service chat raises the same reminder.
  const opens = html.match(/claudeAddService\(AS\.[a-zA-Z]+\([^;]*\); set(ReviewSent|ChatSent)\(/g) || [];
  assert.equal(opens.length, 4, "scope review, one possible, several possible, a draft's card");
  assert.equal((html.match(/claudeAddService\(AS\./g) || []).length, 4);
  assert.ok(html.includes("<CostGrowthNotice project={project} onChange={onChange} />"));
});

// ── A draft logged by the chat that wrote the agreement ─────────────────────
test("a Claude chat logs a drafted add service as a draft, never sent or approved", () => {
  let n = 0;
  const ctx = () => ({ id: "co" + ++n, newId: () => "m" + ++n, today: "2026-12-29", at: "2026-12-29T15:00:00Z", by: "Dana PM" });
  const base = {
    changeOrders: [{ id: "a", number: "CO-1", name: "ASR 1 - Early work", fee: 5000, approved: true }],
    addServiceLeads: [{ id: "l1", title: "Owner added a generator", status: "open" }],
  };
  const r = A.addDraftFromChat(base, {
    name: "ASR 2 - Generator relocation", scope: "Relocate the generator.\nRevise <one-line> & riser.",
    feeLines: [{ name: "Design", fee: 9000, dueDate: "2027-02-01" }, { name: "CA", fee: 3000, dueDate: "soon" }],
    subNumber: ".02", notes: "Agreement: ASR 2.docx", fromPossible: "owner added a generator",
  }, ctx());
  assert.equal(r.co.number, "CO-2");
  assert.equal(A.stageOf(r.co), "draft");
  assert.equal(r.co.sentToClient, false);
  assert.equal(r.co.approved, false);
  assert.equal(A.coFee(r.co), 12000);
  assert.deepEqual(r.co.milestones.map((m) => m.dueDate), ["2027-02-01", ""], "a date that is not a date is dropped");
  assert.equal(r.co.scope, "<p>Relocate the generator.</p><p>Revise &lt;one-line&gt; &amp; riser.</p>");
  assert.equal(r.co.subNumber, ".02");
  assert.equal(r.co.loggedBy.via, "connector");
  assert.match(r.co.notes, /^Draft logged from a Claude chat by Dana PM on 2026-12-29\. Not sent.*Agreement: ASR 2\.docx$/);
  // The possible add service it answers is marked started, as "Start add service" does.
  assert.equal(r.project.addServiceLeads[0].status, "started");
  assert.equal(r.project.addServiceLeads[0].coId, r.co.id);
  assert.equal(r.co.leadId, "l1");
  // No billing milestone, no change to the approved one.
  assert.equal(r.project.milestones, undefined);
  assert.deepEqual(r.project.changeOrders[0], base.changeOrders[0]);
  // The PM is reminded once it has sat unsent.
  assert.equal(A.dueActions([r.project], "2027-01-05").filter((x) => x.kind === "send").length, 1);

  // Never the same title twice, unless the earlier one was declined.
  assert.match(A.addDraftFromChat(r.project, { name: "asr 2: generator relocation", fee: 100 }, ctx()).error, /already on the project as CO-2 \(draft\)/);
  const declined = { changeOrders: [{ ...r.co, declined: { at: "2027-01-01" } }] };
  assert.ok(A.addDraftFromChat(declined, { name: "ASR 2 - Generator relocation", fee: 100 }, ctx()).co);
  // A fee is required and comes from the caller: nothing is estimated here.
  assert.match(A.addDraftFromChat({}, { name: "ASR 1" }, ctx()).error, /Give the fee/);
  assert.match(A.addDraftFromChat({}, { name: "ASR 1", feeLines: [{ name: "x", fee: 0 }] }, ctx()).error, /fee above zero/);
  assert.match(A.addDraftFromChat({}, { fee: 100 }, ctx()).error, /name/);
  assert.equal(A.addDraftFromChat({}, { name: "ASR 1", fee: 2500, subNumber: "01" }, ctx()).co.subNumber, undefined);
});

test("the Add Services page filters by project manager", () => {
  const team = (name, role) => ({ teamMembers: [{ name: "Deputy Dan", role: "Deputy Project Manager" }, ...(name ? [{ name, role: role || "Project Manager" }] : [])] });
  const lead = { id: "l", title: "x", status: "open", at: "2026-12-01T00:00:00Z" };
  const ps = [
    { id: "1", ...team("Zoe Park"), addServiceLeads: [lead] },
    { id: "2", ...team("Al Reyes"), changeOrders: [{ id: "c", number: "CO-1", fee: 100, sentToClient: true, dateSent: "2026-12-01" }] },
    { id: "3", ...team("Al Reyes"), addServiceLeads: [lead] },
    { id: "4", teamMembers: [], addServiceLeads: [lead] },
    { id: "5", ...team("Quiet Quinn") },
    { id: "6", ...team("Gone Gail"), archived: true, addServiceLeads: [lead] },
  ];
  assert.equal(A.pmOf(ps[0]), "Zoe Park", "the PM, not the deputy listed first");
  assert.equal(A.pmOf({ teamMembers: [{ name: "Deputy Dan", role: "Deputy Project Manager" }] }), "Deputy Dan", "a deputy when there is no PM");
  assert.deepEqual(A.pmChoices(ps, "2026-12-29"), [{ name: "Al Reyes", count: 2 }, { name: "Zoe Park", count: 1 }, { name: A.NO_PM, count: 1 }],
    "only PMs with something on the page; archived projects left out");
  const al = A.pendingBoard(A.projectsOfPM(ps, "Al Reyes"), "2026-12-29");
  assert.deepEqual([al.totals.possible, al.totals.sent], [1, 1]);
  assert.equal(A.pendingBoard(A.projectsOfPM(ps, A.NO_PM), "2026-12-29").totals.possible, 1);
  assert.equal(A.projectsOfPM(ps, "").length, ps.length);
  const html = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8");
  assert.ok(html.includes('id="as-pm-filter"'));
});

test("minutes and design review comments can raise a possible add service; RFIs and submittals still cannot", () => {
  assert.deepEqual(A.REVIEW_LEAD_SOURCES, ["scope", "cost-estimate", "email", "minutes", "review-comments"]);
  for (const k of A.REVIEW_LEAD_SOURCES) assert.ok(A.LEAD_SOURCES.some((s) => s.key === k), k + " has a label");
  let n = 0;
  const ctx = () => ({ id: "l" + ++n, at: "2026-12-29T15:00:00Z", by: "Dana PM" });
  const a = A.addReviewLead({}, { title: "Owner asked for a second generator", source: "minutes", ref: "Design meeting 4, 2026-12-28" }, ctx());
  assert.equal(a.lead.source, "minutes");
  const b = A.addReviewLead(a.project, { title: "DASNY asks for an energy model", source: "review-comments", ref: "60% DD log, comment 14" }, ctx());
  assert.equal(b.project.addServiceLeads.length, 2);
  assert.match(A.addReviewLead({}, { title: "x", source: "rfi" }, ctx()).error, /source must be one of/);
  assert.match(A.addReviewLead({}, { title: "x", source: "submittal" }, ctx()).error, /source must be one of/);
  for (const ask of [A.MINUTES_ADD_SERVICE_ASK, A.COMMENTS_ADD_SERVICE_ASK]) {
    assert.match(ask, /flag_possible_add_service with only the project first/);
    assert.match(ask, /DESIGN work/);
  }
  assert.match(A.MINUTES_ADD_SERVICE_ASK, /source 'minutes'/);
  assert.match(A.MINUTES_ADD_SERVICE_ASK, /Flag nothing from a contractor's request, an RFI, a submittal or a construction change/);
  assert.match(A.COMMENTS_ADD_SERVICE_ASK, /source 'review-comments'/);
  assert.match(A.COMMENTS_ADD_SERVICE_ASK, /error or omission in Setty's own drawings is never an add service/);
});

// ── An add service with its own project record ───────────────────────────
test("recordChoices: same related group or same base number, never itself or archived", () => {
  const parent = { id: "p1", projectNumber: "SAPX256009.00", relatedGroup: " MADE " };
  const all = [parent,
    { id: "a", projectNumber: "SAPX256009.03", name: "Task 4" },
    { id: "b", projectNumber: "SIPX1.00", name: "Other job", relatedGroup: "made" },
    { id: "c", projectNumber: "SAPX256009.02", name: "Archived", archived: true },
    { id: "d", projectNumber: "SAPX999.00", name: "Unrelated" },
    null];
  assert.deepEqual(A.recordChoices(parent, all).map((x) => x.id), ["a", "b"]);
  assert.deepEqual(A.recordChoices({ id: "x" }, all), []);
});

test("setCoRecord sets and clears the pointer and changes nothing else", () => {
  const proj = { id: "p1", changeOrders: [{ id: "c1", fee: 500, approved: true }, { id: "c2", fee: 7 }] };
  assert.ok(A.setCoRecord(proj, "c1", "p1").error);
  assert.ok(A.setCoRecord(proj, "nope", "r1").error);
  const linked = A.setCoRecord(proj, "c1", "r1").project;
  assert.deepEqual(linked.changeOrders, [{ id: "c1", fee: 500, approved: true, linkedProjectId: "r1" }, { id: "c2", fee: 7 }]);
  assert.deepEqual(A.setCoRecord(linked, "c1", "").project, proj);
});

test("linkedRecord and feeOnBoth", () => {
  const all = [
    { id: "r1", projectNumber: "SAPX1.03", name: "Trailer", status: "In Progress", phases: [{ fee: 100 }] },
    { id: "r2", projectNumber: "SAPX1.04", name: "No fee", milestones: [{ type: "billable", fee: 50, cancelled: true }, { type: "non-billable", fee: 9 }] },
  ];
  assert.equal(A.linkedRecord({ id: "c" }, all), null);
  assert.deepEqual(A.linkedRecord({ linkedProjectId: "gone" }, all), { id: "gone", found: false });
  const r1 = A.linkedRecord({ linkedProjectId: "r1" }, all);
  assert.deepEqual(r1, { id: "r1", found: true, number: "SAPX1.03", name: "Trailer", status: "In Progress", archived: false, hasOwnFee: true });
  const r2 = A.linkedRecord({ linkedProjectId: "r2" }, all);
  assert.equal(r2.hasOwnFee, false);
  assert.equal(A.feeOnBoth({ fee: 500 }, r1), true);
  assert.equal(A.feeOnBoth({ fee: 0 }, r1), false);
  assert.equal(A.feeOnBoth({ fee: 500 }, r2), false);
  assert.equal(A.feeOnBoth({ fee: 500, declined: { at: "x" } }, r1), false);
  assert.equal(A.feeOnBoth({ fee: 500 }, { id: "gone", found: false }), false);
});

test("parentAddServices finds the lines that name a record", () => {
  const rec = { id: "r1" };
  const all = [rec, { id: "p1", changeOrders: [{ id: "c1", linkedProjectId: "r1" }, { id: "c2" }] }, { id: "p2", changeOrders: [{ id: "c3", linkedProjectId: "zz" }] },
    { id: "r1", changeOrders: [{ id: "self", linkedProjectId: "r1" }] }];
  assert.deepEqual(A.parentAddServices(rec, all).map((x) => x.proj.id + "/" + x.co.id), ["p1/c1"]);
  assert.deepEqual(A.parentAddServices({}, all), []);
});

test("the Add Services page shows the own-record link in all three lists", () => {
  const html = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8");
  const a = html.indexOf("function PendingCOsView("), b = html.indexOf("\nfunction ", a + 10);
  const view = html.slice(a, b);
  assert.equal(view.split("{ownRecord(co)}").length - 1, 3);
  assert.ok(/const ownRecord = co =>[\s\S]*AS\.linkedRecord\(co, projects\)/.test(view), "look the record up in all projects");
});

test("the Add Services page lists possible ones under one heading per project", () => {
  const html = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8");
  const a = html.indexOf("function AddServiceLeadRows("), b = html.indexOf("\nfunction ", a + 10);
  const view = html.slice(a, b);
  assert.match(view, /groups\.find\(x => x\.proj\.id === row\.proj\.id\)/);
  assert.match(view, /\{showProject && \(\s*<tr data-lead-project=/, "headings on the page, not on a project's own tab");
  assert.match(view, /useState\(\{ projId: "", ids: \[\] \}\)/, "none ticked to start");
  assert.match(view, /g\.rows\.length <= combineMax/, "Tick all never offers more than can be combined");
});

test("an add service with its own record is not in the parent's contract total", () => {
  assert.equal(A.countsInContract({ approved: true }), true);
  assert.equal(A.countsInContract({ approved: true, linkedProjectId: "r1" }), false);
  assert.equal(A.countsInContract({ approved: true, linkedProjectId: "  " }), true);
  assert.equal(A.countsInContract({ sentToClient: true }), false);
  assert.equal(A.countsInContract(null), false);
  const withFee = { id: "r1", found: true, hasOwnFee: true }, noFee = { id: "r1", found: true, hasOwnFee: false };
  assert.equal(A.linkedFeeNote({ fee: 500 }, withFee), null, "not linked");
  assert.equal(A.linkedFeeNote({ fee: 0, linkedProjectId: "r1" }, noFee), null, "no fee");
  assert.equal(A.linkedFeeNote({ fee: 500, linkedProjectId: "r1", declined: { at: "x" } }, noFee), null);
  assert.equal(A.linkedFeeNote({ fee: 500, linkedProjectId: "r1" }, withFee).kind, "record");
  assert.equal(A.linkedFeeNote({ fee: 500, linkedProjectId: "r1" }, noFee).kind, "nowhere");
  assert.equal(A.linkedFeeNote({ fee: 500, linkedProjectId: "r1" }, { id: "r1", found: false }).kind, "nowhere");
  assert.equal(A.linkedFeeNote({ fee: 500, linkedProjectId: "r1" }, null).kind, "nowhere");
});

test("every contract total on the page asks coCountsInContract", () => {
  const html = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8");
  assert.equal((html.match(/\.filter\(coCountsInContract\)/g) || []).length, 11);
  // No total left on the old rule (the Add Services tab's own count of linked lines is the one other use).
  assert.equal(/changeOrders( \|\| \[\])?\)?\.filter\((c => c\.approved|function\(c\)\{ return c\.approved; \})\)/.test(html), false);
  assert.match(html, /AS\.countsInContract \? AS\.countsInContract\(c\)/);
});

// The SETTYfy feed is deployed from its own folder, so it repeats the rule.
// This runs the feed's copy against countsInContract on every kind of line.
test("the SETTYfy feed counts the same add services as countsInContract", () => {
  const feed = readFileSync(new URL("./supabase/functions/pms-billing-feed/index.ts", import.meta.url), "utf8");
  const m = /\/\/ contract-rule:start\n([\s\S]*?)\/\/ contract-rule:end/.exec(feed);
  assert.ok(m, "the feed keeps its rule between the contract-rule marks");
  const js = m[1].replace(/: any\b/g, "").replace(/\): boolean/g, ")");
  const feedRule = new Function(js + "\nreturn countsInContract;")();
  // The contract value is summed through that rule and nothing else.
  assert.match(feed, /const coTotal = [^\n]*\n\s*\.filter\(countsInContract\)\n\s*\.reduce\(/);

  const lines = [null, undefined, 0, "", "x", {}];
  for (const approved of [undefined, null, false, true, "true", 1])
    for (const linkedProjectId of [undefined, null, "", "  ", "r1", " r1 ", 7])
      for (const extra of [{}, { sentToClient: true, dateSent: "2026-12-01" }, { declined: { at: "2026-12-02", by: "x", reason: "" } },
        { status: "Void" }, { cancelled: true }])
        lines.push({ id: "c", fee: 1000, approved, linkedProjectId, ...extra });
  for (const co of lines) {
    assert.equal(feedRule(co), A.countsInContract(co), "feed and countsInContract disagree on " + JSON.stringify(co));
  }
  // What the feed used to send: a draft, a sent one and a declined one counted.
  assert.equal(feedRule({ fee: 1000 }), false, "draft");
  assert.equal(feedRule({ fee: 1000, sentToClient: true }), false, "sent, not approved");
  assert.equal(feedRule({ fee: 1000, sentToClient: true, declined: { at: "2026-12-02" } }), false, "declined");
  assert.equal(feedRule({ fee: 1000, approved: true }), true, "approved");
  assert.equal(feedRule({ fee: 1000, approved: true, linkedProjectId: "r1" }), false, "approved, own record");
});

test("a chat fills in a draft that is already on the project, and only a draft", () => {
  const ctx = () => { let n = 0; return { id: "newco", newId: () => "m" + (++n), today: "2026-12-29", at: "2026-12-29T10:00:00Z", by: "Pat" }; };
  const base = {
    projectNumber: "P1",
    changeOrders: [
      { id: "d1", number: "CO-1", name: "Underground filing", scope: "<p>old note</p>", fee: 0, milestones: [{ id: "keep", name: "", fee: 0, dueDate: "" }], notes: "From the list.", leadId: "L1", linkedProjectId: "rec9" },
      { id: "s1", number: "CO-2", name: "Sent one", fee: 500, sentToClient: true },
    ],
    addServiceLeads: [{ id: "L1", title: "Underground filing", status: "started", coId: "d1" }],
  };
  const r = A.addDraftFromChat(base, { pmsNumber: "co-1", name: "ASR 1 - Underground plumbing filing", scope: "New DOB job.\nSplit set.", feeLines: [{ name: "Design", fee: 4000 }, { name: "Filing", fee: 1500 }], notes: "File ASR1.docx" }, ctx());
  assert.equal(r.error, undefined);
  assert.equal(r.updated, true);
  assert.equal(r.project.changeOrders.length, 2);
  const co = r.project.changeOrders[0];
  assert.equal(co.id, "d1");
  assert.equal(co.number, "CO-1");
  assert.equal(co.name, "ASR 1 - Underground plumbing filing");
  assert.equal(co.fee, 5500);
  assert.equal(co.milestones[0].id, "keep");
  assert.equal(co.scope, "<p>New DOB job.</p><p>Split set.</p>");
  assert.equal(co.leadId, "L1");
  assert.equal(co.linkedProjectId, "rec9");
  assert.match(co.notes, /^From the list\. Filled in from a Claude chat by Pat on 2026-12-29\..*File ASR1\.docx$/);
  assert.notEqual(co.sentToClient, true);
  assert.notEqual(co.approved, true);
  assert.equal(A.stageOf(co), "draft");
  // No scope given: the scope already there stays.
  assert.equal(A.addDraftFromChat(base, { pmsNumber: "CO-1", name: "Underground filing", fee: 10 }, ctx()).co.scope, "<p>old note</p>");
  // A sent one is never touched; an unknown number is refused; a fee is still required.
  assert.match(A.addDraftFromChat(base, { pmsNumber: "CO-2", name: "Sent one", fee: 10 }, ctx()).error, /CO-2 is sent, not a draft/);
  assert.match(A.addDraftFromChat(base, { pmsNumber: "CO-9", name: "x", fee: 10 }, ctx()).error, /No add service numbered CO-9/);
  assert.match(A.addDraftFromChat(base, { pmsNumber: "CO-1", name: "Underground filing" }, ctx()).error, /Give the fee/);
  // Renaming it onto another line's title is refused; the same title with no number says how to fill the draft.
  assert.match(A.addDraftFromChat(base, { pmsNumber: "CO-1", name: "Sent one", fee: 10 }, ctx()).error, /already on the project as CO-2/);
  assert.match(A.addDraftFromChat(base, { name: "Underground filing", fee: 10 }, ctx()).error, /call again with pmsNumber "CO-1"/);
});

test("the Create-in-Claude request names the right save for a possible one and for a draft", () => {
  const proj = { projectNumber: "P1", name: "Job" };
  const a = A.draftPrompt(proj, { lead: { title: "Extra filing" } });
  assert.match(a, /project P1/);
  assert.match(a, /possible add services as: "Extra filing"/);
  assert.match(a, /fromPossible set to the title above/);
  assert.doesNotMatch(a, /pmsNumber/);
  const b = A.draftPrompt(proj, { co: { number: "CO-3", name: "Extra filing" } });
  assert.match(b, /already in the PMS as CO-3: "Extra filing"/);
  assert.match(b, /pmsNumber "CO-3"/);
  assert.doesNotMatch(b, /fromPossible/);
  for (const s of [a, b]) {
    assert.match(s, /Do not estimate a fee/);
    assert.match(s, /Do not mark anything sent or approved/);
    assert.ok(s.length < 3000);
  }
  const page = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8");
  // One possible one, a draft's card, and several possible ones combined.
  assert.equal((page.match(/AS\.draftPrompt\(/g) || []).length, 3);
});

test("several possible add services combine into one draft, by hand or from a chat", () => {
  const leads = [
    { id: "a", title: "Sprinkler narrative", note: "Asked 12/10.\nExclusion 4.", estFee: 1000, status: "open" },
    { id: "b", title: "A2L refrigerant work", note: "", estFee: 2500, status: "open" },
    { id: "c", title: "Extra meetings", status: "open" },
    { id: "d", title: "Old one", status: "dismissed" },
  ];
  const base = { projectNumber: "P1", changeOrders: [], addServiceLeads: leads };
  const hctx = { id: "co1", milestoneId: "m1", today: "2026-12-29", at: "2026-12-29T10:00:00Z", by: "pm@x.com" };
  const r = A.startFromLeads(base, ["a", "b"], hctx);
  assert.equal(r.error, undefined);
  assert.equal(r.project.changeOrders.length, 1);
  assert.equal(r.co.name, "Sprinkler narrative");
  assert.equal(r.co.fee, 3500);
  assert.deepEqual(r.co.leadIds, ["a", "b"]);
  assert.equal(r.co.scope, "<p><strong>Sprinkler narrative</strong></p><p>Asked 12/10.</p><p>Exclusion 4.</p><p><strong>A2L refrigerant work</strong></p>");
  assert.equal(A.stageOf(r.co), "draft");
  assert.deepEqual(r.project.addServiceLeads.map((l) => l.status + ":" + (l.coId || "")), ["started:co1", "started:co1", "open:", "dismissed:"]);
  assert.equal(A.openLeads(r.project).length, 1);
  assert.equal(A.startFromLeads(base, ["a", "b"], { ...hctx, name: "Combined FP and HVAC" }).co.name, "Combined FP and HVAC");
  assert.match(A.startFromLeads(base, ["a"], hctx).error, /at least two/);
  assert.match(A.startFromLeads(base, ["a", "a"], hctx).error, /at least two/);
  assert.match(A.startFromLeads(base, ["a", "d"], hctx).error, /already handled/);
  assert.match(A.startFromLeads(base, ["a", "zz"], hctx).error, /no longer on the project/);

  // From a chat: one draft, every named possible one marked started.
  const cctx = () => { let n = 0; return { id: "co2", newId: () => "m" + (++n), today: "2026-12-29", at: "t", by: "Pat" }; };
  const c = A.addDraftFromChat(base, { name: "ASR 1 - FP and HVAC revisions", fee: 9000, fromPossible: "Sprinkler narrative", alsoFromPossible: ["a2l refrigerant work", "Sprinkler narrative", "Not on the list"] }, cctx());
  assert.equal(c.error, undefined);
  assert.equal(c.project.changeOrders.length, 1);
  assert.deepEqual(c.co.leadIds, ["a", "b"]);
  assert.equal(c.co.leadId, "a");
  assert.deepEqual(c.unmatched, ["Not on the list"]);
  assert.deepEqual(c.project.addServiceLeads.map((l) => l.status), ["started", "started", "open", "dismissed"]);
  // One possible one only: as before, no leadIds list.
  const one = A.addDraftFromChat(base, { name: "ASR 1", fee: 10, fromPossible: "Extra meetings" }, cctx());
  assert.equal(one.co.leadId, "c");
  assert.equal(one.co.leadIds, undefined);
  // Filling an existing draft can take more possible ones in.
  const f = A.addDraftFromChat(r.project, { pmsNumber: "CO-1", name: "Sprinkler narrative", fee: 5000, alsoFromPossible: ["Extra meetings"] }, cctx());
  assert.deepEqual(f.co.leadIds, ["a", "b", "c"]);
  assert.equal(A.openLeads(f.project).length, 0);

  const p = A.draftPrompt({ projectNumber: "P1" }, { leads: leads.slice(0, 3) });
  assert.match(p, /Draft ONE additional services agreement for project P1/);
  assert.match(p, /1\. "Sprinkler narrative"\n2\. "A2L refrigerant work"\n3\. "Extra meetings"/);
  assert.match(p, /alsoFromPossible set to the other 2/);
  assert.match(p, /Do not estimate one/);
  assert.match(p, /Do not log each item separately/);
  assert.match(A.draftPrompt({ projectNumber: "P1" }, { leads: [leads[0]] }), /fromPossible set to the title above/);
});
