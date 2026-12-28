// addServices.js — additional services with the client (Setty's own fee), from
// "someone noticed something" to approved or declined.
//
// The record is project.changeOrders (the "Change Orders" tab key, shown on
// screen as "Add Services"): one entry per add service, with sentToClient,
// dateSent and approved as they always were. This module adds the two ends the
// record lacked:
//
//   project.addServiceLeads   a POSSIBLE add service: one line saying what was
//                             noticed and where. A person starts an add service
//                             from it or says it is not one. Nothing here turns
//                             a lead into an add service by itself.
//   co.declined {at, by, reason}   the client said no, or we dropped it. It
//                             leaves the pending list and never counts as fee.
//
// Stages, the way the pipeline board has them:
//   possible -> draft -> sent -> approved | declined
//
// SettyPMS.html loads this file (window.AddServices). Pure: no DOM, no fetch.
// Bump ADD_SERVICES_VERSION and the ?v= in SettyPMS.html together.

export const ADD_SERVICES_VERSION = "2026-12-28d";

// Where a lead came from. The key is stored; the label is what people see.
// Only "manual" is written today; the others are for the design-side reviews
// (cost estimate, scope) and the rules that will raise leads later. Add
// services are a DESIGN matter (the user, 2026-12-28): an RFI or submittal
// review is not a source, so do not add one.
export const LEAD_SOURCES = [
  { key: "manual", label: "Flagged by a person" },
  { key: "email", label: "Email" },
  { key: "cost-estimate", label: "Cost estimate" },
  { key: "scope", label: "Scope review" },
  { key: "rule", label: "PMS check" },
];
const SOURCE_KEYS = LEAD_SOURCES.map((s) => s.key);

// A sent add service with no answer after this many days is overdue for a
// follow-up (the figure the Pending page has always used).
export const FOLLOW_UP_DAYS = 14;
// A sent add service is due a follow-up this many days after it was sent or
// last followed up; a draft is due to be sent after DRAFT_STALE_DAYS. A
// possible one is due a decision the day it is flagged.
export const NUDGE_DAYS = 7;
export const DRAFT_STALE_DAYS = 5;

export const LEAD_TITLE_MAX = 160;
export const LEAD_NOTE_MAX = 2000;
export const REASON_MAX = 300;

const str = (v, max) => String(v == null ? "" : v).trim().slice(0, max);
const list = (v) => (Array.isArray(v) ? v : []);
const feeOf = (v) => (Number.isFinite(+v) && +v > 0 ? +v : 0);

export function leadSourceLabel(key) {
  const s = LEAD_SOURCES.find((x) => x.key === key);
  return s ? s.label : "Other";
}

export function leadsOf(project) {
  return list(project && project.addServiceLeads).filter((l) => l && l.id);
}
export function openLeads(project) {
  return leadsOf(project).filter((l) => (l.status || "open") === "open");
}

// ctx: { id, today: "YYYY-MM-DD", at: ISO, by: email }. The page makes it, so
// this file never reads a clock or makes an id.
// Returns { project } or { error }.
export function addLead(project, input, ctx) {
  const title = str(input && input.title, LEAD_TITLE_MAX);
  if (!title) return { error: "Say in a few words what was noticed." };
  if (!ctx || !ctx.id) return { error: "No id for the new entry." };
  const source = SOURCE_KEYS.includes(input.source) ? input.source : "manual";
  const lead = {
    id: ctx.id,
    title,
    note: str(input.note, LEAD_NOTE_MAX),
    source,
    ref: str(input.ref, 200),
    estFee: feeOf(input.estFee),
    status: "open",
    at: ctx.at || "",
    by: ctx.by || "",
  };
  return { project: { ...project, addServiceLeads: [...leadsOf(project), lead] }, lead };
}

// "Not an add service": kept on the record so the same thing is not raised
// twice, with who said so and why.
export function dismissLead(project, leadId, reason, ctx) {
  return {
    ...project,
    addServiceLeads: leadsOf(project).map((l) =>
      l.id === leadId ? { ...l, status: "dismissed", closed: { at: (ctx && ctx.at) || "", by: (ctx && ctx.by) || "", reason: str(reason, REASON_MAX) } } : l),
  };
}
export function reopenLead(project, leadId) {
  return {
    ...project,
    addServiceLeads: leadsOf(project).map((l) => {
      if (l.id !== leadId || l.status !== "dismissed") return l;
      const { closed, ...rest } = l;
      return { ...rest, status: "open" };
    }),
  };
}

// The next "CO-n": one past the highest number in use, so deleting CO-2 of
// three does not hand out a second CO-3.
export function nextNumber(cos) {
  let max = 0;
  for (const c of list(cos)) {
    const m = /(\d+)\s*$/.exec(String((c && c.number) || ""));
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  return "CO-" + (Math.max(max, list(cos).length) + 1);
}

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// "Start add service": a DRAFT entry on the record, filled from the lead. Not
// sent, not approved. ctx: { id, milestoneId, today, at, by }.
// Returns { project, co } or { error }.
export function startFromLead(project, leadId, ctx) {
  const lead = leadsOf(project).find((l) => l.id === leadId);
  if (!lead) return { error: "That entry is no longer on the project." };
  if ((lead.status || "open") !== "open") return { error: "That entry was already handled." };
  if (!ctx || !ctx.id || !ctx.milestoneId) return { error: "No id for the new add service." };
  const cos = list(project.changeOrders);
  const fee = feeOf(lead.estFee);
  const co = {
    id: ctx.id,
    number: nextNumber(cos),
    name: lead.title,
    // The scope box holds HTML.
    scope: lead.note ? "<p>" + esc(lead.note).replace(/\n+/g, "</p><p>") + "</p>" : "",
    fee,
    milestones: [{ id: ctx.milestoneId, name: "", fee, dueDate: ctx.today || "" }],
    sentToClient: false,
    approved: false,
    date: ctx.today || "",
    notes: "",
    links: [],
    leadId: lead.id,
  };
  return {
    co,
    project: {
      ...project,
      changeOrders: [...cos, co],
      addServiceLeads: leadsOf(project).map((l) =>
        l.id === leadId ? { ...l, status: "started", coId: co.id, closed: { at: ctx.at || "", by: ctx.by || "", reason: "" } } : l),
    },
  };
}

// What an add service is worth: its milestones when it has them, else its fee.
export function coFee(co) {
  if (!co) return 0;
  const ms = list(co.milestones);
  if (ms.length) return ms.reduce((a, m) => a + feeOf(m && m.fee), 0);
  return feeOf(co.fee);
}

// approved wins over declined (approving a declined one clears the mark).
export function stageOf(co) {
  if (!co) return "draft";
  if (co.approved) return "approved";
  if (co.declined && co.declined.at) return "declined";
  return co.sentToClient ? "sent" : "draft";
}
// How many add services on a project still need someone: possible ones not
// decided, plus drafts and sent ones with no answer. The star on the Fee tab.
export function openCount(project) {
  const cos = list(project && project.changeOrders).filter((co) => {
    const s = stageOf(co);
    return s === "draft" || s === "sent";
  });
  return openLeads(project).length + cos.length;
}
export const STAGE_LABELS = { possible: "Possible", draft: "Draft", sent: "Sent to client", approved: "Approved", declined: "Declined" };

export function declineCo(project, coId, reason, ctx) {
  return {
    ...project,
    changeOrders: list(project.changeOrders).map((c) =>
      c.id === coId && !c.approved
        ? { ...c, declined: { at: (ctx && ctx.at) || (ctx && ctx.today) || "declined", by: (ctx && ctx.by) || "", reason: str(reason, REASON_MAX) } }
        : c),
  };
}
export function reopenCo(project, coId) {
  return {
    ...project,
    changeOrders: list(project.changeOrders).map((c) => {
      if (c.id !== coId || !c.declined) return c;
      const { declined, ...rest } = c;
      return rest;
    }),
  };
}

// The schedule milestones an APPROVED add service bills through: one per
// milestone of the add service (the Change Orders tab's rule, so the Pending
// page and the tab make the same rows). existing = project.milestones.
// makeId() supplies ids for new rows.
export function approvalMilestones(existing, co, makeId) {
  const mine = list(existing).filter((m) => m.coId === co.id);
  const others = list(existing).filter((m) => m.coId !== co.id);
  const label = co.name || co.number || "Add service";
  const parts = list(co.milestones).length
    ? co.milestones
    : [{ id: null, name: "", fee: co.fee || 0, dueDate: co.date }];
  const rows = parts.map((cm) => {
    const had = mine.find((m) => (cm.id ? m.coMilestoneId === cm.id : !m.coMilestoneId));
    const name = "CO: " + label + (cm.name ? " — " + cm.name : "");
    return had
      ? { ...had, name, fee: feeOf(cm.fee), dueDate: cm.dueDate || co.date }
      : {
          id: makeId(), coId: co.id, ...(cm.id ? { coMilestoneId: cm.id } : {}),
          type: "billable", phase: "__CO__", name, fee: feeOf(cm.fee),
          startDate: co.date, dueDate: cm.dueDate || co.date,
          pctComplete: 0, status: "Not Started", notes: co.notes || "",
        };
  });
  return [...others, ...rows];
}

// Approve from the Pending page: the mark, minus any declined mark, plus the
// billable milestones.
export function approveCo(project, coId, makeId) {
  const cos = list(project.changeOrders);
  const co = cos.find((c) => c.id === coId);
  if (!co) return project;
  const { declined, ...rest } = co;
  const next = { ...rest, approved: true };
  return {
    ...project,
    changeOrders: cos.map((c) => (c.id === coId ? next : c)),
    milestones: approvalMilestones(project.milestones, next, makeId),
  };
}

// ── The question at each deliverable ─────────────────────────────────────────
// When a billable milestone of the base contract reaches 100% the page asks
// once: did the client ask for anything outside the scope since the last
// deliverable? "No" is recorded on the milestone; "yes" goes through the
// possible-add-service form. An add service's own milestones and cancelled
// ones never ask.
export function isScopeCheckMilestone(m) {
  return !!m && m.type === "billable" && !m.coId && m.phase !== "__CO__" && !m.cancelled;
}
export function flagScopeCheck(project, milestoneId) {
  const ms = list(project && project.milestones);
  const m = ms.find((x) => x && x.id === milestoneId);
  if (!isScopeCheckMilestone(m) || m.scopeCheckPending || m.scopeCheck) return project;
  return { ...project, milestones: ms.map((x) => (x === m ? { ...x, scopeCheckPending: true } : x)) };
}
export function pendingScopeChecks(project) {
  return list(project && project.milestones).filter((m) => m && m.scopeCheckPending && isScopeCheckMilestone(m));
}
// answer: "none" (nothing outside the scope) or "flagged" (a possible add
// service was put on the list). ctx: { at, by }.
export function answerScopeCheck(project, milestoneId, answer, ctx) {
  const ms = list(project && project.milestones);
  if (!ms.some((m) => m && m.id === milestoneId && m.scopeCheckPending)) return project;
  const mark = { at: (ctx && ctx.at) || null, by: (ctx && ctx.by) || null, answer: answer === "flagged" ? "flagged" : "none" };
  return { ...project, milestones: ms.map((m) => (m && m.id === milestoneId ? { ...m, scopeCheckPending: null, scopeCheck: mark } : m)) };
}

function daysBetween(fromYmd, toYmd) {
  const a = Date.parse(String(fromYmd).slice(0, 10) + "T00:00:00Z");
  const b = Date.parse(String(toYmd).slice(0, 10) + "T00:00:00Z");
  return Number.isFinite(a) && Number.isFinite(b) ? Math.floor((b - a) / 86400000) : null;
}

export function quietDays(co, todayYmd) {
  const last = [co && co.dateSent, co && co.statusCheckSentAt].filter(Boolean).map((d) => String(d).slice(0, 10)).sort().pop();
  return last ? daysBetween(last, todayYmd) : null;
}

// What is waiting on US, for the "to act on" card on My Projects: the page
// hands in the projects the person manages.
//   follow-up  sent, and NUDGE_DAYS with nothing from us (longest first)
//   send       a draft older than DRAFT_STALE_DAYS
//   decide     every possible add service, from the day it is flagged
//   scope-check a deliverable was marked complete and nobody has answered
//              whether anything was asked for outside the scope
// One row per item; `days` is how long it has waited.
export function dueActions(projects, todayYmd) {
  const b = pendingBoard(projects, todayYmd);
  const rows = [];
  for (const r of b.sent) if (r.followUpDue) rows.push({ kind: "follow-up", proj: r.proj, co: r.co, days: r.quiet, overdue: r.overdue });
  for (const r of b.drafts) {
    const d = r.co.date ? daysBetween(r.co.date, todayYmd) : null;
    if (d !== null && d >= DRAFT_STALE_DAYS) rows.push({ kind: "send", proj: r.proj, co: r.co, days: d, overdue: false });
  }
  for (const r of b.possible) rows.push({ kind: "decide", proj: r.proj, lead: r.lead, days: r.lead.at ? daysBetween(r.lead.at, todayYmd) : null, overdue: false });
  for (const proj of list(projects)) {
    if (!proj || proj.archived) continue;
    for (const m of pendingScopeChecks(proj)) rows.push({ kind: "scope-check", proj, milestone: m, days: null, overdue: false });
  }
  return rows;
}

// Everything the Pending page shows, across the projects handed in (the page
// passes the ones it can see). Archived projects are left out.
//   possible  open leads, newest first
//   sent      sent and unanswered, longest out first
//   drafts    not sent yet, newest first
//   declined  newest first
export function pendingBoard(projects, todayYmd) {
  const possible = [], sent = [], drafts = [], declined = [];
  for (const proj of list(projects)) {
    if (!proj || proj.archived) continue;
    for (const lead of openLeads(proj)) possible.push({ lead, proj });
    for (const co of list(proj.changeOrders)) {
      if (!co || !co.id) continue;
      const stage = stageOf(co);
      if (stage === "approved") continue;
      const daysSent = co.dateSent ? daysBetween(co.dateSent, todayYmd) : null;
      // Days with nothing from us: since it was sent or last followed up,
      // whichever is later. A follow-up yesterday quiets the row.
      const quiet = stage === "sent" ? quietDays(co, todayYmd) : null;
      const row = {
        co, proj, stage, fee: coFee(co), daysSent, quiet,
        followUpDue: quiet !== null && quiet >= NUDGE_DAYS,
        overdue: quiet !== null && quiet > FOLLOW_UP_DAYS,
      };
      (stage === "declined" ? declined : stage === "sent" ? sent : drafts).push(row);
    }
  }
  const newest = (get) => (a, b) => (String(get(a) || "") < String(get(b) || "") ? 1 : String(get(a) || "") > String(get(b) || "") ? -1 : 0);
  possible.sort(newest((r) => r.lead.at));
  drafts.sort(newest((r) => r.co.date));
  declined.sort(newest((r) => r.co.declined && r.co.declined.at));
  sent.sort((a, b) => (b.quiet === null ? -1 : b.quiet) - (a.quiet === null ? -1 : a.quiet));
  const sum = (rows) => rows.reduce((a, r) => a + r.fee, 0);
  return {
    possible, sent, drafts, declined,
    totals: {
      possible: possible.length,
      possibleFee: possible.reduce((a, r) => a + feeOf(r.lead.estFee), 0),
      sent: sent.length,
      drafts: drafts.length,
      overdue: sent.filter((r) => r.overdue).length,
      pendingFee: sum(sent) + sum(drafts),
      sentFee: sum(sent),
    },
  };
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
function longDate(ymd) {
  const [y, m, d] = String(ymd || "").slice(0, 10).split("-").map((n) => parseInt(n, 10));
  return y && m && d && MONTHS[m - 1] ? MONTHS[m - 1] + " " + d + ", " + y : "";
}

// The follow-up on an add service that was sent and not answered. Goes to the
// client's project manager contacts (the people the add service itself is
// addressed to). firstName(name) is the page's greetingFirstName. No signature
// line: the sender's mail program adds theirs.
export function followUpEmail(project, co, firstName) {
  const pocs = list(project && project.projectContacts && project.projectContacts.pm).filter((p) => p && (p.name || p.email));
  const toEmails = pocs.map((p) => str(p.email, 200)).filter(Boolean);
  const firsts = pocs.map((p) => (firstName ? firstName(p.name) : "")).filter(Boolean);
  const greeting = firsts.length === 1 ? "Hi " + firsts[0] + "," : "Hello,";
  const proj = (project && project.name) || "the project";
  const num = project && project.projectNumber ? " (" + project.projectNumber + ")" : "";
  const what = co && co.name ? "our additional services request for " + proj + ", " + co.name : "our additional services request for " + proj;
  const when = co && co.dateSent && longDate(co.dateSent) ? ", sent on " + longDate(co.dateSent) : "";
  const body = [
    greeting,
    "I wanted to follow up on " + what + when + ".",
    "Do you have any questions on the scope or fee, or is there anything further you need from us to approve it?",
    "Thank you, and let us know if we can help with anything.",
  ];
  return {
    subject: "Following up on additional services: " + proj + num,
    text: body.join("\n\n"),
    toEmails,
    noContact: pocs.length === 0,
    namedButNoEmail: pocs.length > 0 && toEmails.length === 0,
  };
}

// mailto: recipients comma-separated, everything percent-encoded, CRLF line
// breaks (same form as the pipeline's status check-in).
export function followUpMailto(project, co, firstName) {
  const mail = followUpEmail(project, co, firstName);
  return "mailto:" + encodeURIComponent(mail.toEmails.join(",")).replace(/%40/g, "@").replace(/%2C/g, ",")
    + "?subject=" + encodeURIComponent(mail.subject)
    + "&body=" + encodeURIComponent(mail.text.replace(/\r?\n/g, "\r\n"));
}

export function markFollowUp(project, coId, todayYmd) {
  return {
    ...project,
    changeOrders: list(project.changeOrders).map((c) => (c.id === coId ? { ...c, statusCheckSentAt: todayYmd } : c)),
  };
}
