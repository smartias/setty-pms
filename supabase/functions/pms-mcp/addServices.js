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

export const ADD_SERVICES_VERSION = "2026-12-29h";

// Where a lead came from. The key is stored; the label is what people see.
// "manual" and "email" are written by a person (the pages, the Outlook pane);
// "cost-estimate" by the construction cost check (costGrowth) or a cost
// estimate review in Claude; "scope" by a scope review in Claude
// (flag_possible_add_service in the connector). Add
// services are a DESIGN matter (the user, 2026-12-28): an RFI or submittal
// review is not a source, so do not add one.
export const LEAD_SOURCES = [
  { key: "manual", label: "Flagged by a person" },
  { key: "email", label: "Email" },
  { key: "cost-estimate", label: "Cost estimate" },
  { key: "scope", label: "Scope review" },
  { key: "minutes", label: "Meeting minutes" },
  { key: "review-comments", label: "Review comments" },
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
    ...(feeOf(input.costAt) ? { costAt: Math.round(feeOf(input.costAt)) } : {}),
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

// The same thing is not raised twice: a lead (open, started or dismissed)
// whose title reads the same, ignoring case, spacing and punctuation.
const titleKey = (s) => String(s == null ? "" : s).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
export function findLeadByTitle(project, title) {
  const k = titleKey(title);
  if (!k) return null;
  return leadsOf(project).find((l) => titleKey(l.title) === k) || null;
}

// A lead from a review in a Claude chat (the connector's
// flag_possible_add_service). Same rules as a person's flag, plus: never the
// same title twice, and at most REVIEW_LEADS_OPEN_MAX open on one project, so
// a review cannot bury the list. Returns { project, lead } or { error, existing }.
export const REVIEW_LEADS_OPEN_MAX = 15;
export const REVIEW_LEAD_SOURCES = ["scope", "cost-estimate", "email", "minutes", "review-comments"];
// What the connector tells a chat after it files meeting minutes or saves
// responses to design review comments: where a request for more DESIGN work
// is first written down. Both end in flag_possible_add_service; neither
// creates an add service.
export const MINUTES_ADD_SERVICE_ASK =
  "Add service check: if these minutes record the client, owner or architect asking Setty for DESIGN work that may be " +
  "outside the contracted scope (an added area or system, a redesign of work already approved, extra meetings, site " +
  "visits or submissions beyond the contract), call flag_possible_add_service with only the project first, then once " +
  "per request with source 'minutes', ref = the meeting title and date, and a note saying who asked and what for. If " +
  "you have not read the contracted scope (get_project: scopeContent), say in the note that it was not checked " +
  "against the scope. Tell the user what you flagged: it is a line under Possible for the PM to decide, nothing more. " +
  "Flag nothing from a contractor's request, an RFI, a submittal or a construction change, and nothing when the " +
  "minutes record no such request.";
export const COMMENTS_ADD_SERVICE_ASK =
  "Add service check: where answering a comment has Setty doing DESIGN work that may be outside the contracted scope " +
  "(the reviewer or owner asks for a system, area, study or submission the contract does not include, or a change to " +
  "work the owner already approved), call flag_possible_add_service with only the project first, then once per item " +
  "with source 'review-comments', ref = the comment log and comment number, and a note saying what was asked and " +
  "which part of the scope it falls outside. Fixing an error or omission in Setty's own drawings is never an add " +
  "service: do not flag those. A 'not-in-scope' response that hands the comment to another firm is not one either. " +
  "Tell the user what you flagged; the PM decides.";
export function addReviewLead(project, input, ctx) {
  const inp = input || {};
  if (!REVIEW_LEAD_SOURCES.includes(inp.source)) return { error: "source must be one of: " + REVIEW_LEAD_SOURCES.join(", ") + "." };
  const existing = findLeadByTitle(project, inp.title);
  if (existing) {
    const st = existing.status || "open";
    return {
      existing,
      error: st === "dismissed"
        ? "This was already raised and a person marked it not an add service" + (existing.closed && existing.closed.reason ? " (" + existing.closed.reason + ")" : "") + ". Do not raise it again."
        : "This is already on the project's list (" + st + ").",
    };
  }
  if (openLeads(project).length >= REVIEW_LEADS_OPEN_MAX) {
    return { error: "This project already has " + REVIEW_LEADS_OPEN_MAX + " possible add services waiting for a decision. Tell the user to decide those first." };
  }
  return addLead(project, inp, ctx);
}

// ── Construction cost grown past the figure the fee was set on ──────────────
// A lump-sum fee is priced on a construction cost. When the cost on record
// (project.constructionCostLog, the newest entry) is COST_GROWTH_PCT or more
// above that figure, the page asks whether it is an add service. It only asks:
// a person flags it or says it is not one, and either answer is kept as a lead
// carrying costAt, the cost it answered for, so the question comes back only
// when the cost grows by the same share again.
//   basis: the Fee Calculator's construction cost, else the first entry of the
//   history (then at least two entries are needed), else the last answer.
// Hourly and unit-price fees do not ride on the cost and are left out.
export const COST_GROWTH_PCT = 10;
const COST_GROWTH_FEE_TYPES = ["Lump Sum", "Hourly Not-to-Exceed"];
const NOT_AWARDED = ["Proposal Due", "Proposal Submitted", "Lost", "Cancelled"];
export function costGrowth(project) {
  if (!project || project.archived || NOT_AWARDED.includes(project.status)) return null;
  if (!COST_GROWTH_FEE_TYPES.includes(project.feeType || "Lump Sum")) return null;
  const log = list(project.constructionCostLog)
    .filter((e) => e && feeOf(e.value) && e.at)
    .slice().sort((a, b) => (String(a.at) < String(b.at) ? -1 : String(a.at) > String(b.at) ? 1 : 0));
  if (!log.length) return null;
  const last = log[log.length - 1];
  const latest = feeOf(last.value);
  let basis = feeOf(project.manualConstructionCost), basisFrom = "fee-calculator";
  if (!basis) {
    if (log.length < 2) return null;
    basis = feeOf(log[0].value); basisFrom = "first-estimate";
  }
  for (const l of leadsOf(project)) {
    if (l.source === "cost-estimate" && feeOf(l.costAt) > basis) { basis = feeOf(l.costAt); basisFrom = "last-answer"; }
  }
  if (!(latest >= basis * (1 + COST_GROWTH_PCT / 100))) return null;
  return {
    basis, basisFrom, latest, at: String(last.at).slice(0, 10),
    document: last.document || null,
    pct: Math.round(((latest - basis) / basis) * 100),
  };
}
const dollars = (n) => "$" + Math.round(n).toLocaleString("en-US");
const BASIS_WORDS = {
  "fee-calculator": "the construction cost in the Fee Calculator",
  "first-estimate": "the first construction cost on record",
  "last-answer": "the cost when this was last looked at",
};
export function costGrowthText(g) {
  return "Construction cost is up " + g.pct + "%: " + dollars(g.latest) + " on " + g.at + ", against " + dollars(g.basis) + " (" + BASIS_WORDS[g.basisFrom] + ").";
}
// What the flag form starts from. null when there is nothing to ask.
export function costGrowthLeadInput(project) {
  const g = costGrowth(project);
  if (!g) return null;
  return {
    title: "Construction cost up " + g.pct + "% since the fee was set",
    note: costGrowthText(g) + (g.document ? " From: " + g.document + "." : "") + " Check whether the added cost is added scope for us.",
    source: "cost-estimate",
    ref: "cost " + g.at,
    costAt: g.latest,
  };
}
// "Not an add service" on the question: kept as a dismissed lead so it is not
// asked again for this cost. ctx: { id, at, by }.
export function dismissCostGrowth(project, reason, ctx) {
  const inp = costGrowthLeadInput(project);
  if (!inp) return project;
  const r = addLead(project, inp, ctx);
  return r.error ? project : dismissLead(r.project, r.lead.id, reason || "Cost growth is not added scope", ctx);
}

// ── Scope review, sent to Claude ─────────────────────────────────────────────
// The request the Add Services tab opens in a Claude chat. The chat reads the
// contract scope and what has been asked since, and puts what it finds on the
// Possible list with flag_possible_add_service; a person decides each one.
export function scopeReviewPrompt(project) {
  const pn = (project && (project.projectNumber || project.name)) || "";
  return [
    "Run an add-service scope review on project " + pn + " with the Setty PMS connector. Look at everything that could justify an added fee, not only added scope items.",
    "",
    "1. THE BASELINE. Read the project (get_project): scopeContent is our contracted scope. Read the proposal or agreement it came from if it is filed (find_document, read_document), and the request read under rfpIntake if there is one. Write down what the fee was based on: the areas, systems and disciplines; the phases and deliverables; the number of submissions, review rounds, meetings and site visits; the design schedule and construction duration it assumed; the construction cost or building area the fee was set on; the exclusions and assumptions. Read the fee by phase if you can see it (get_project_billing).",
    "2. WHAT IS ON RECORD. Call flag_possible_add_service with only the project number to see the add services and possible add services already on record. Do not raise any of those again, including the ones a person dismissed.",
    "3. WHAT HAPPENED. Read the filed emails (search_emails, summarize_project_emails), meeting minutes, review comments and our responses (search_review_feedback), project notes, the schedule and milestones (list_milestones), the construction cost history and estimates (get_cost_estimates), and the transmittals or drawing sets issued (find_latest_drawing_sets).",
    "4. COMPARE, one by one:",
    "   - Scope: added areas, floors, rooms, systems or disciplines; work the scope excludes; added filings, agencies or permits; added studies, calculations, narratives or cost estimates.",
    "   - Redesign: changes after an approved deliverable; owner or architect changes of direction; value engineering and redrawing accepted VE items; more design options than the scope gives.",
    "   - Schedule and duration: a design phase running longer than the schedule the fee assumed; holds, pauses and restarts; a phase split into more packages or bid sets; a construction period longer than the scope assumed; a start pushed far enough that rates have changed. Give the planned and actual dates and the difference in months.",
    "   - Quantity: more submissions, resubmissions, review rounds, meetings, site visits or presentations than the number in the scope. Count them and say where each count comes from.",
    "   - Size: growth in building area, program or construction cost since the fee was set. Give both figures and the percentage.",
    "   - Delivery and standards: a change of delivery method, phasing or early packages; a code edition, agency standard or owner standard that changed after the fee was set; added BIM, coordination or documentation requirements; a consultant we now carry or coordinate that the scope did not include.",
    "5. For each one that holds up, call flag_possible_add_service with source \"scope\": a short title, who asked and when, the numbers (planned against actual), which scope clause or assumption it falls outside, and the email or document it came from. Give a rough fee only if the record supports one.",
    "6. Tell me what you flagged, what you looked at and left out and why, what is close to a limit but not past it yet, and what you could not read.",
    "",
    "Leave RFIs and submittals out as items: an individual RFI or submittal is construction-phase work under the contract, and the contractor's changes are not our add services. A construction period or a number of site visits beyond what our scope assumed is different: that is our fee with our client, so check it.",
    "Flag only what the record supports. A longer schedule or a higher count is a flag only where the scope or proposal states the figure it was based on; where it states none, tell me and do not flag it. If you are unsure whether something is in scope, tell me and do not flag it. Never flag the cost of fixing our own error. Do not draft or send an add service: a person decides each flag in the PMS.",
  ].join("\n");
}

// "Create add service in Claude": the request a Claude chat starts from. Pass
// { lead } for a possible add service still on the list, or { co } for a draft
// already on the project. The chat writes the agreement and saves the title,
// scope summary and fee back with log_add_service_draft; the fee comes from
// the person, never from the chat.
export function draftPrompt(project, what) {
  const pn = (project && (project.projectNumber || project.name)) || "";
  const leads = list(what && what.leads);
  const lead = (what && what.lead) || (leads.length === 1 ? leads[0] : null);
  const co = what && what.co;
  if (!co && leads.length > 1) {
    // Several possible add services combined into ONE agreement.
    return [
      "Draft ONE additional services agreement for project " + pn + " with the Setty PMS connector. It combines these " + leads.length + " items from the project's list of possible add services:",
      "",
      ...leads.map((l, i) => (i + 1) + ". \"" + l.title + "\""),
      "",
      "1. Call log_add_service_draft with only the project number to read the add services and possible add services on record. The note on each possible one says who asked, when, and which scope clause it falls outside.",
      "2. Call get_add_service_template with the project number for Setty's agreement template and the project's details. Read the contract or proposal it refers to and the emails behind each request, so the scope and exclusions are right.",
      "3. Work out the add-service number for the title (ASR 2, Add Service 3 ...) from the titles on record and the project's emails. The PMS's CO number is only its own count.",
      "4. Propose one title for the combined agreement. Keep each item as its own scope item, and ask me whether the fee is one figure or a line per item. Ask me for the fee. Do not estimate one.",
      "5. Write the agreement and show it to me. Change it until I accept it.",
      "6. When I accept it, call log_add_service_draft ONCE: fromPossible set to the first title above and alsoFromPossible set to the other " + (leads.length - 1) + ", each exactly as written; the title as on the agreement, a short plain-text scope summary, and the fee or fee lines from the agreement.",
      "7. Tell me what you saved and what I still have to do: send it to the client and mark it sent in the PMS.",
      "",
      "This saves ONE draft. Do not log each item separately, and do not mark anything sent or approved.",
    ].join("\n");
  }
  const title = (lead && lead.title) || (co && co.name) || "";
  const save = co
    ? "log_add_service_draft with pmsNumber \"" + co.number + "\" (that draft is already on the project: fill it in, do not add a second one)"
    : "log_add_service_draft with fromPossible set to the title above, exactly as written";
  return [
    "Draft an additional services agreement for project " + pn + " with the Setty PMS connector.",
    "",
    (co ? "The draft is already in the PMS as " + co.number + ": " : "It is on the project's list of possible add services as: ") + "\"" + title + "\"",
    "",
    "1. Call log_add_service_draft with only the project number to read the add services and possible add services on record. " +
      (co ? "Then call get_project_billing with scopeChars 4000 to read what is written under " + co.number + "." : "The note on that possible add service says who asked, when, and which scope clause it falls outside."),
    "2. Call get_add_service_template with the project number for Setty's agreement template and the project's details. Read the contract or proposal it refers to and the emails behind the request, so the scope and exclusions are right.",
    "3. Work out the add-service number for the title (ASR 2, Add Service 3 ...) from the titles on record and the project's emails. The PMS's CO number is only its own count.",
    "4. Ask me for the fee and how it breaks down, and for anything else the record does not answer. Do not estimate a fee.",
    "5. Write the agreement and show it to me. Change it until I accept it.",
    "6. When I accept it, call " + save + ": the title as on the agreement, a short plain-text scope summary, and the fee or fee lines from the agreement.",
    "7. Tell me what you saved and what I still have to do: send it to the client and mark it sent in the PMS.",
    "",
    "This saves a DRAFT only. Do not mark anything sent or approved.",
  ].join("\n");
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

// "Start one add service" from SEVERAL possible ones a person ticked: one
// DRAFT whose scope lists each item (title, then its note) and whose fee is
// the sum of their rough fees. Every one of them is marked started and points
// at the draft. ctx as startFromLead, plus optional ctx.name for the title.
export const COMBINE_LEADS_MAX = 10;
export function startFromLeads(project, leadIds, ctx) {
  const ids = [...new Set(list(leadIds))];
  if (ids.length < 2) return { error: "Tick at least two to combine." };
  if (ids.length > COMBINE_LEADS_MAX) return { error: "At most " + COMBINE_LEADS_MAX + " in one add service." };
  const all = leadsOf(project);
  const picked = ids.map((id) => all.find((l) => l.id === id));
  if (picked.some((l) => !l)) return { error: "One of those entries is no longer on the project." };
  if (picked.some((l) => (l.status || "open") !== "open")) return { error: "One of those entries was already handled." };
  if (!ctx || !ctx.id || !ctx.milestoneId) return { error: "No id for the new add service." };
  const cos = list(project.changeOrders);
  const fee = picked.reduce((a, l) => a + feeOf(l.estFee), 0);
  const co = {
    id: ctx.id,
    number: nextNumber(cos),
    name: str(ctx.name, LEAD_TITLE_MAX) || picked[0].title,
    scope: picked.map((l) => "<p><strong>" + esc(l.title) + "</strong></p>" + (l.note ? "<p>" + esc(l.note).replace(/\n+/g, "</p><p>") + "</p>" : "")).join(""),
    fee,
    milestones: [{ id: ctx.milestoneId, name: "", fee, dueDate: ctx.today || "" }],
    sentToClient: false,
    approved: false,
    date: ctx.today || "",
    notes: "Combines " + picked.length + " possible add services: " + picked.map((l) => l.title).join("; ") + ".",
    links: [],
    leadId: picked[0].id,
    leadIds: picked.map((l) => l.id),
  };
  return {
    co,
    project: {
      ...project,
      changeOrders: [...cos, co],
      addServiceLeads: all.map((l) =>
        ids.includes(l.id) ? { ...l, status: "started", coId: co.id, closed: { at: ctx.at || "", by: ctx.by || "", reason: "" } } : l),
    },
  };
}

// ── A draft logged by the Claude chat that wrote the add service ────────────
// The connector's log_add_service_draft: when a chat drafts an add service
// agreement it records it here as a DRAFT, so the Add Services page hears
// about it. Never sent, never approved: a person does both in the PMS.
//   input { name, scope, fee | feeLines: [{ name, fee, dueDate }], subNumber,
//           notes, fromPossible }
//     scope         plain text; the scope box holds HTML, so it is escaped
//     fromPossible  the title of an open possible add service this draft is
//                   for; that lead is then marked started
//   ctx   { id, newId(), today, at, by }
//     alsoFromPossible  titles of MORE open possible add services the same
//                   draft covers (several combined into one agreement); each
//                   is marked started too. A title that matches none is
//                   returned in `unmatched`, and nothing else is refused.
//     pmsNumber     "CO-n" of a DRAFT already on the project (a person pressed
//                   "Start add service", or an earlier chat logged it): that
//                   draft is filled in place, keeping its id and number. A
//                   sent, approved or declined one is refused.
// The same name is not logged twice (a declined one may be drafted again).
// Returns { project, co, updated? } or { error, existing }.
export const DRAFT_FEE_LINES_MAX = 12;
export function addDraftFromChat(project, input, ctx) {
  const inp = input || {};
  const name = str(inp.name, LEAD_TITLE_MAX);
  if (!name) return { error: "Give the add service a name, as it is titled in the agreement." };
  if (!ctx || !ctx.id || typeof ctx.newId !== "function") return { error: "No id for the new add service." };
  const cos = list(project && project.changeOrders);
  const pmsNumber = str(inp.pmsNumber, 20);
  let target = null;
  if (pmsNumber) {
    target = cos.find((c) => c && String(c.number || "").toLowerCase() === pmsNumber.toLowerCase()) || null;
    if (!target) return { error: "No add service numbered " + pmsNumber + " is on this project. Read the list first." };
    if (stageOf(target) !== "draft") return { existing: target, error: target.number + " is " + stageOf(target) + ", not a draft, so it was left as it is. Tell the user to edit it in the PMS." };
  }
  const same = cos.find((c) => c && c !== target && titleKey(c.name) === titleKey(name) && stageOf(c) !== "declined");
  if (same) {
    return {
      existing: same,
      error: "This add service is already on the project as " + same.number + " (" + stageOf(same) + "). " +
        (stageOf(same) === "draft" ? "To fill in that draft, call again with pmsNumber \"" + same.number + "\"." : "Tell the user; edit it in the PMS if the draft changed."),
    };
  }
  const rawLines = list(inp.feeLines);
  if (rawLines.length > DRAFT_FEE_LINES_MAX) return { error: "At most " + DRAFT_FEE_LINES_MAX + " fee lines. Combine the smaller ones." };
  for (const l of rawLines) if (!l || !feeOf(l.fee)) return { error: "Each fee line needs a fee above zero." };
  const day = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(String(d || "")) ? d : "");
  const milestones = rawLines.length
    ? rawLines.map((l) => ({ id: ctx.newId(), name: str(l.name, 200), fee: feeOf(l.fee), dueDate: day(l.dueDate) }))
    : [{ id: ctx.newId(), name: "", fee: feeOf(inp.fee), dueDate: "" }];
  const fee = milestones.reduce((a, m) => a + m.fee, 0);
  if (!fee) return { error: "Give the fee, or the fee lines. An add service with no fee is logged in the PMS by a person." };
  const lead = inp.fromPossible ? openLeads(project).find((l) => titleKey(l.title) === titleKey(inp.fromPossible)) || null : null;
  const also = list(inp.alsoFromPossible).slice(0, COMBINE_LEADS_MAX);
  const covered = lead ? [lead] : [];
  const unmatched = [];
  for (const title of also) {
    const l = openLeads(project).find((x) => titleKey(x.title) === titleKey(title));
    if (!l) unmatched.push(String(title));
    else if (!covered.includes(l)) covered.push(l);
  }
  // Every possible add service this draft covers is marked started and points at it.
  const markLeads = (coId) => (covered.length ? {
    addServiceLeads: leadsOf(project).map((l) =>
      covered.includes(l) ? { ...l, status: "started", coId, closed: { at: ctx.at || "", by: ctx.by || "", reason: "" } } : l),
  } : {});
  const scope = str(inp.scope, 6000);
  if (target) {
    // Fill the draft in place: same id and number, so its lead and any link
    // stay attached. Fee lines keep their ids by position.
    const old = list(target.milestones);
    const stamp = "Filled in from a Claude chat" + (ctx.by ? " by " + ctx.by : "") + (ctx.today ? " on " + ctx.today : "") + ". Not sent: mark it sent here when it goes to the client.";
    const co = {
      ...target,
      name,
      ...(scope ? { scope: "<p>" + esc(scope).replace(/\n+/g, "</p><p>") + "</p>" } : {}),
      fee,
      milestones: milestones.map((m, i) => (old[i] && old[i].id ? { ...m, id: old[i].id } : m)),
      notes: [str(target.notes, 4000), stamp, str(inp.notes, 1500)].filter(Boolean).join(" "),
      ...(/^\.\d{2}$/.test(String(inp.subNumber || "")) ? { subNumber: inp.subNumber } : {}),
      loggedBy: { at: ctx.at || "", by: ctx.by || "", via: "connector" },
    };
    if (covered.length) co.leadIds = [...new Set([...list(target.leadIds), ...(target.leadId ? [target.leadId] : []), ...covered.map((l) => l.id)])];
    return { co, updated: true, unmatched, project: { ...project, changeOrders: cos.map((c) => (c === target ? co : c)), ...markLeads(co.id) } };
  }
  const co = {
    id: ctx.id,
    number: nextNumber(cos),
    name,
    scope: scope ? "<p>" + esc(scope).replace(/\n+/g, "</p><p>") + "</p>" : "",
    fee,
    milestones,
    sentToClient: false,
    approved: false,
    date: ctx.today || "",
    notes: ("Draft logged from a Claude chat" + (ctx.by ? " by " + ctx.by : "") + (ctx.today ? " on " + ctx.today : "") + ". Not sent: mark it sent here when it goes to the client. " + str(inp.notes, 1500)).trim(),
    links: [],
    ...(/^\.\d{2}$/.test(String(inp.subNumber || "")) ? { subNumber: inp.subNumber } : {}),
    ...(covered.length ? { leadId: covered[0].id } : {}),
    ...(covered.length > 1 ? { leadIds: covered.map((l) => l.id) } : {}),
    loggedBy: { at: ctx.at || "", by: ctx.by || "", via: "connector" },
  };
  return { co, unmatched, project: { ...project, changeOrders: [...cos, co], ...markLeads(co.id) } };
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
//   cost-growth the construction cost has grown past the figure the fee was
//              set on and nobody has said whether that is an add service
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
    const g = costGrowth(proj);
    if (g) rows.push({ kind: "cost-growth", proj, growth: g, days: null, overdue: false });
  }
  return rows;
}

// The project manager's name, for the Add Services page's PM filter: the team
// member whose role is exactly "Project Manager", else the first role that
// contains it (a deputy), else "".
export function pmOf(project) {
  const team = list(project && project.teamMembers).filter((m) => m && str(m.name, 120));
  const pm = team.find((m) => /^\s*project manager\s*$/i.test(m.role || "")) || team.find((m) => /project manager/i.test(m.role || ""));
  return pm ? str(pm.name, 120) : "";
}
export const NO_PM = "(no PM)";
// The filter's choices: the PMs of the projects that have something on the
// page, by name, with NO_PM last when a project has none. `count` is how many
// of those projects each has.
export function pmChoices(projects, todayYmd) {
  const b = pendingBoard(projects, todayYmd);
  const seen = new Map();
  const rows = [...b.possible, ...b.sent, ...b.drafts, ...b.declined, ...b.costGrowth];
  for (const p of new Set(rows.map((r) => r.proj))) {
    const k = pmOf(p) || NO_PM;
    seen.set(k, (seen.get(k) || 0) + 1);
  }
  return [...seen.entries()].map(([name, count]) => ({ name, count }))
    .sort((a, b2) => (a.name === NO_PM) - (b2.name === NO_PM) || a.name.localeCompare(b2.name));
}
export function projectsOfPM(projects, pm) {
  if (!pm) return list(projects);
  return list(projects).filter((p) => p && (pmOf(p) || NO_PM) === pm);
}

// Everything the Pending page shows, across the projects handed in (the page
// passes the ones it can see). Archived projects are left out.
//   possible  open leads, newest first
//   sent      sent and unanswered, longest out first
//   drafts    not sent yet, newest first
//   declined  newest first
export function pendingBoard(projects, todayYmd) {
  const possible = [], sent = [], drafts = [], declined = [], costGrowths = [];
  for (const proj of list(projects)) {
    if (!proj || proj.archived) continue;
    const growth = costGrowth(proj);
    if (growth) costGrowths.push({ proj, growth });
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
    // Projects whose construction cost has grown past the figure the fee was
    // set on, with nobody having answered yet (costGrowth). Biggest first.
    costGrowth: costGrowths.sort((a, b) => b.growth.pct - a.growth.pct),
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

// ── An add service that has its own project record ───────────────────────
// Most add services are a line under the parent. One that needed its own
// set-up is ALSO a project record (the user, 2026-12-28: "like MADE various
// tasks"). co.linkedProjectId names that record. It is a pointer only: no fee
// moves and no total changes, so the page warns when both carry a fee.
const baseNumberOf = (n) => str(n).toUpperCase().replace(/\.\d+$/, "");
const groupOf = (p) => str(p && p.relatedGroup).toLowerCase();

// Does this record carry a fee of its own (phases or billable milestones)?
export function recordHasFee(p) {
  return list(p && p.phases).some((ph) => feeOf(ph && ph.fee) > 0)
    || list(p && p.milestones).some((m) => m && m.type === "billable" && !m.cancelled && feeOf(m.fee) > 0);
}

// The records a line may point at: live records in the same Related Projects
// group, or numbered under the same base number (.01 of the same job).
export function recordChoices(project, allProjects) {
  const g = groupOf(project), b = baseNumberOf(project && project.projectNumber);
  return list(allProjects)
    .filter((p) => p && p.id && p.id !== (project && project.id) && !p.archived)
    .filter((p) => (g && groupOf(p) === g) || (b && baseNumberOf(p.projectNumber) === b))
    .map((p) => ({ id: p.id, number: str(p.projectNumber), name: str(p.name) }))
    .sort((x, y) => x.number.localeCompare(y.number) || x.name.localeCompare(y.name));
}

// null when the line has no record. found:false when the record it names is
// gone (deleted) or the list was not given.
export function linkedRecord(co, allProjects) {
  const id = str(co && co.linkedProjectId);
  if (!id) return null;
  const p = list(allProjects).find((x) => x && x.id === id);
  if (!p) return { id, found: false };
  return { id, found: true, number: str(p.projectNumber), name: str(p.name), status: str(p.status), archived: !!p.archived, hasOwnFee: recordHasFee(p) };
}

// Point a line at a record ("" clears it). Returns { project } or { error }.
export function setCoRecord(project, coId, recordId) {
  const id = str(recordId, 80);
  if (id && id === (project && project.id)) return { error: "An add service cannot point at its own project." };
  const cos = list(project && project.changeOrders);
  if (!cos.some((c) => c && c.id === coId)) return { error: "That add service is not on this project." };
  return {
    project: {
      ...project,
      changeOrders: cos.map((c) => {
        if (!c || c.id !== coId) return c;
        const { linkedProjectId, ...rest } = c;
        return id ? { ...rest, linkedProjectId: id } : rest;
      }),
    },
  };
}

// Does this add service add to its project's CONTRACT TOTAL? An approved one
// does, unless it has its own project record: that record carries the fee, so
// counting the line as well would count the work twice across the firm (the
// user's choice, 2026-12-29). Every contract total in the page, the connector
// and the SETTYfy feed asks this one question; none looks at the other record.
export function countsInContract(co) {
  return !!(co && co.approved === true && !str(co.linkedProjectId));
}

// What to tell a person about the fee typed on a line that has its own record.
// null = nothing to say (not linked, no fee, or declined).
//   "record"  = the record carries a fee: the line's figure is only a note.
//   "nowhere" = the record carries no fee (or is gone): this fee is in no total.
export function linkedFeeNote(co, rec) {
  if (!co || !str(co.linkedProjectId) || !(coFee(co) > 0) || stageOf(co) === "declined") return null;
  if (rec && rec.found && rec.hasOwnFee) {
    return { kind: "record", short: "fee counted on the record",
      text: "This fee is not added to this project's contract total: the add service has its own record, and that record carries the fee." };
  }
  return { kind: "nowhere", short: "⚠ fee counted nowhere",
    text: "⚠ This fee is counted nowhere. An add service with its own record is not added to this project's contract total, and that record carries no fee. Put the fee on the record, or unlink it to count it here." };
}

// The fee is on the line and on the record (kept for older callers).
export function feeOnBoth(co, rec) {
  return !!(rec && rec.found && rec.hasOwnFee && coFee(co) > 0 && stageOf(co) !== "declined");
}

// Seen from the record: the add service lines of other projects that name it.
export function parentAddServices(project, allProjects) {
  const id = project && project.id;
  if (!id) return [];
  const out = [];
  for (const p of list(allProjects)) {
    if (!p || p.id === id) continue;
    for (const co of list(p.changeOrders)) if (co && co.linkedProjectId === id) out.push({ proj: p, co });
  }
  return out;
}
