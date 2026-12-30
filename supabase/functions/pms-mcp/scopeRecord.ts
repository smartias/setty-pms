// A project's scope RECONSTRUCTED from its records (save_scope_record), and the
// comps facts kept beside it (pms_project_comps, search_project_comps).
//
// Most records brought in from the drives have no scope (496 of 608 on
// 2026-12-30). A Claude run reads the RFP, the filed emails and the issued
// drawings, and saves what the project IS: a description, the facts marketing
// and fee comps ask for, and where each came from. Rules, all tested in
// scopeRecord.test.mjs:
//   - only onto a record with NO scope, never over a person's text, a locked
//     scope or a finalized proposal, and not while a proposal is being written;
//   - the text goes in the Project Description box and says, first thing, that
//     it was reconstructed and is not the contract scope. Included Services is
//     left empty: that box reads as what the fee covers, and nothing here knows;
//   - no fee field is touched (square footage and construction cost drive the
//     Fee Calculator and the cost-growth check), so the figures live in the
//     text and in pms_project_comps only;
//   - the scope is locked in the same write, so the Scope tab opens read-only.

export const SCOPE_RECORD_EMPTY_BELOW = 40;   // characters of text: less is "no scope"
export const SCOPE_SUMMARY_MIN = 80;
export const SCOPE_SUMMARY_MAX = 2500;
export const SCOPE_CASE_STUDY_MAX = 1500;
export const SCOPE_SOURCES_MAX = 25;
export const SCOPE_LIST_MAX = 30;

export const SERVICE_TYPES = [
  { key: "design", label: "Design" },
  { key: "study", label: "Study / assessment" },
  { key: "commissioning", label: "Commissioning" },
  { key: "peer-review", label: "Peer / design review" },
  { key: "construction-administration", label: "Construction administration" },
  { key: "energy", label: "Energy audit / modeling" },
  { key: "master-plan", label: "Master plan" },
  { key: "other", label: "Other" },
] as const;
const SERVICE_LABEL: Record<string, string> = Object.fromEntries(SERVICE_TYPES.map((s) => [s.key, s.label]));
export const serviceTypeLabel = (k: string) => SERVICE_LABEL[k] || k;

export const SCOPE_CONFIDENCE = ["high", "medium", "low"] as const;

// Statuses where a proposal is being WRITTEN: a lock there blocks the PM.
export const SCOPE_RECORD_REFUSED_STATUSES = ["Proposal Due"];

export const RECONSTRUCTED_MARK = "Reconstructed from the project records";

const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const clean = (s: unknown) => String(s ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/[ \t]+/g, " ").trim();
const oneLine = (s: unknown) => clean(s).replace(/\s+/g, " ");
const list = (a: unknown, max = SCOPE_LIST_MAX): string[] => {
  const seen = new Set<string>(), out: string[] = [];
  for (const x of Array.isArray(a) ? a : []) {
    const v = oneLine(x);
    if (!v || seen.has(v.toLowerCase())) continue;
    seen.add(v.toLowerCase()); out.push(v.slice(0, 300));
    if (out.length >= max) break;
  }
  return out;
};

// The words of a scope, markup and non-breaking spaces out.
export function scopeText(html: unknown): string {
  return String(html ?? "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
}
export const hasScope = (proj: any): boolean => scopeText(proj?.scopeContent).length >= SCOPE_RECORD_EMPTY_BELOW;

const money = (n: number) => "$" + Math.round(n).toLocaleString("en-US");
const whole = (n: number) => Math.round(n).toLocaleString("en-US");
// A date as the documents give it: a year, a month or a day. Anything else is refused.
const DATE_RE = /^\d{4}(-\d{2}(-\d{2})?)?$/;

export type ScopeRecordInput = {
  summary?: string; serviceTypes?: string[]; facilityType?: string;
  sizeSf?: number; sizeNote?: string; agency?: string; systems?: string[]; disciplines?: string[];
  constructionCost?: number; constructionCostNote?: string;
  city?: string; state?: string; address?: string;
  startDate?: string; completionDate?: string; datesNote?: string;
  caseStudy?: string; sources?: string[]; notOnFile?: string[]; confidence?: string;
};
export type ScopeFacts = {
  serviceTypes: string[]; facilityType: string; sizeSf: number | null; sizeNote: string;
  agency: string; prime: string; client: string; systems: string[]; disciplines: string[];
  constructionCost: number | null; constructionCostNote: string;
  city: string; state: string; address: string;
  startDate: string; completionDate: string; datesNote: string;
  caseStudy: string; sources: string[]; notOnFile: string[]; confidence: string;
};
export type CleanScopeInput = { ok: true; summary: string; facts: ScopeFacts } | { ok: false; error: string };

// What the caller sent, checked and tidied. Agency, prime and client default to
// the record's own (they are the PMS's to say); nothing else is filled in.
export function cleanScopeInput(input: ScopeRecordInput, proj: any): CleanScopeInput {
  const summary = clean(input.summary);
  if (summary.length < SCOPE_SUMMARY_MIN) return { ok: false, error: `The summary is too short to be a scope description (${summary.length} characters; at least ${SCOPE_SUMMARY_MIN}). If the records do not say what the project is, save it as insufficient instead.` };
  if (summary.length > SCOPE_SUMMARY_MAX) return { ok: false, error: `The summary is ${summary.length} characters; the limit is ${SCOPE_SUMMARY_MAX}. Shorten it.` };
  const sources = list(input.sources, SCOPE_SOURCES_MAX);
  if (!sources.length) return { ok: false, error: "No sources given. Name each document, email or sheet the description rests on." };
  const serviceTypes = list(input.serviceTypes, 8).map((s) => s.toLowerCase());
  const bad = serviceTypes.filter((s) => !SERVICE_LABEL[s]);
  if (bad.length) return { ok: false, error: `Unknown service type: ${bad.join(", ")}. Use: ${SERVICE_TYPES.map((s) => s.key).join(", ")}.` };
  if (!serviceTypes.length) return { ok: false, error: `Say what kind of work it was (serviceTypes): ${SERVICE_TYPES.map((s) => s.key).join(", ")}.` };
  const confidence = oneLine(input.confidence).toLowerCase();
  if (!(SCOPE_CONFIDENCE as readonly string[]).includes(confidence)) return { ok: false, error: "confidence must be high, medium or low." };
  for (const [k, v] of [["startDate", input.startDate], ["completionDate", input.completionDate]] as const) {
    if (v && !DATE_RE.test(oneLine(v))) return { ok: false, error: `${k} must be YYYY, YYYY-MM or YYYY-MM-DD as the records give it, or left out.` };
  }
  const num = (n: unknown) => (typeof n === "number" && isFinite(n) && n > 0 ? Math.round(n) : null);
  const caseStudy = clean(input.caseStudy);
  if (caseStudy.length > SCOPE_CASE_STUDY_MAX) return { ok: false, error: `caseStudy is ${caseStudy.length} characters; the limit is ${SCOPE_CASE_STUDY_MAX}.` };
  const state = oneLine(input.state || proj?.projectState).toUpperCase();
  return {
    ok: true, summary,
    facts: {
      serviceTypes, facilityType: oneLine(input.facilityType).slice(0, 200),
      sizeSf: num(input.sizeSf), sizeNote: oneLine(input.sizeNote).slice(0, 300),
      agency: oneLine(input.agency || proj?.owner).slice(0, 200),
      prime: oneLine(proj?.prime).slice(0, 200), client: oneLine(proj?.clientName).slice(0, 200),
      systems: list(input.systems), disciplines: list(input.disciplines, 12),
      constructionCost: num(input.constructionCost), constructionCostNote: oneLine(input.constructionCostNote).slice(0, 300),
      city: oneLine(input.city || proj?.projectCity).slice(0, 120), state: /^[A-Z]{2}$/.test(state) ? state : "",
      address: oneLine(input.address || proj?.projectAddress).slice(0, 300),
      startDate: oneLine(input.startDate), completionDate: oneLine(input.completionDate), datesNote: oneLine(input.datesNote).slice(0, 300),
      caseStudy, sources, notOnFile: list(input.notOnFile, 20), confidence,
    },
  };
}

// The Project Description box. The first paragraph is the label a reader must
// not miss; the facts follow as one list so they read the same on every job.
export function scopeDescriptionHtml(summary: string, f: ScopeFacts, ctx: { date: string; by: string }): string {
  const day = String(ctx.date).slice(0, 10);
  const paras = summary.split(/\n{2,}/).map((p) => p.replace(/\n/g, " ").trim()).filter(Boolean);
  const rows: [string, string][] = [];
  const add = (label: string, v: string) => { if (v) rows.push([label, v]); };
  add("Type of work", f.serviceTypes.map(serviceTypeLabel).join(", "));
  add("Facility", f.facilityType);
  add("Size", [f.sizeSf ? whole(f.sizeSf) + " SF" : "", f.sizeNote].filter(Boolean).join(" · "));
  add("Agency / owner", f.agency);
  add("Prime", f.prime);
  add("Disciplines", f.disciplines.join(", "));
  add("Systems", f.systems.join("; "));
  add("Construction cost", [f.constructionCost ? money(f.constructionCost) : "", f.constructionCostNote].filter(Boolean).join(" · "));
  add("Location", [f.address, [f.city, f.state].filter(Boolean).join(", ")].filter(Boolean).join(" · "));
  add("Dates", [[f.startDate, f.completionDate].filter(Boolean).join(" to "), f.datesNote].filter(Boolean).join(" · "));
  let html = `<p><em>${RECONSTRUCTED_MARK} by Claude on ${esc(day)} (saved by ${esc(ctx.by)}; confidence: ${esc(f.confidence)}). ` +
    "This is NOT the contract scope: read the signed agreement before relying on it for scope, fee or add services.</em></p>";
  html += paras.map((p) => `<p>${esc(p)}</p>`).join("");
  if (rows.length) html += "<ul>" + rows.map(([k, v]) => `<li><strong>${esc(k)}:</strong> ${esc(v)}</li>`).join("") + "</ul>";
  if (f.caseStudy) html += `<p><strong>Of note:</strong> ${esc(f.caseStudy.replace(/\s*\n+\s*/g, " "))}</p>`;
  if (f.notOnFile.length) html += `<p><strong>Not found on file:</strong> ${esc(f.notOnFile.join("; "))}</p>`;
  html += "<p><strong>Sources:</strong></p><ul>" + f.sources.map((s) => `<li>${esc(s)}</li>`).join("") + "</ul>";
  return html;
}

// Same heading the page's composeScopeHtml gives the Project Description box
// (SCOPE_SECTIONS in SettyPMS.html; scopeRecord.test.mjs compares the two).
export const SCOPE_DESCRIPTION_HEADING = "PROJECT DESCRIPTION";

export type ScopeRecordPlan =
  | { ok: true; project: any; facts: ScopeFacts; summary: string; words: number }
  | { ok: false; error: string; nextStep?: string };

// The write, or the reason there is none. Never changes `proj`.
export function planScopeRecord(proj: any, input: ScopeRecordInput, ctx: { date: string; by: string; id: string }): ScopeRecordPlan {
  if (!proj) return { ok: false, error: "The project record could not be read." };
  if (hasScope(proj)) return { ok: false, error: "This project already has a scope in the PMS. Nothing was written.", nextStep: "A scope a person entered is never replaced. Read it with get_project." };
  if (proj.scopeLocked) return { ok: false, error: "This project's scope is locked (and empty). Nothing was written.", nextStep: "A person unlocks it on the Scope tab first." };
  if (proj.proposalFinalized) return { ok: false, error: "This project's proposal is finalized. Nothing was written." };
  if (SCOPE_RECORD_REFUSED_STATUSES.includes(String(proj.status || ""))) {
    return { ok: false, error: `This project is "${proj.status}": its proposal is still being written, and a locked scope would block that. Nothing was written.`, nextStep: "Use the proposal steps in the PMS (Set up from the request, then the scope draft)." };
  }
  const c = cleanScopeInput(input, proj);
  if (!c.ok) return { ok: false, error: c.error + " Nothing was written." };
  const description = scopeDescriptionHtml(c.summary, c.facts, ctx);
  const entry = {
    id: ctx.id, action: "locked", user: ctx.by, date: ctx.date, via: "connector",
    note: `${RECONSTRUCTED_MARK} through Claude (${c.facts.sources.length} source${c.facts.sources.length === 1 ? "" : "s"}, confidence ${c.facts.confidence}) and locked. Not the contract scope.`,
  };
  const project = {
    ...proj,
    scopeDescription: description, scopeIncluded: "", scopeAdditional: "", scopeExcluded: "",
    scopeAssumptions: "", scopeProvisions: "",
    scopeInternalNotes: String(proj.scopeInternalNotes || ""),
    scopeContent: `<h2>${SCOPE_DESCRIPTION_HEADING}</h2>` + description,
    scopeLocked: true,
    scopeAuditLog: [...(Array.isArray(proj.scopeAuditLog) ? proj.scopeAuditLog : []), entry],
    scopeReconstructed: { at: ctx.date, by: ctx.by, via: "connector" },
  };
  return { ok: true, project, facts: c.facts, summary: c.summary, words: scopeText(description).split(/\s+/).length };
}

// One row of pms_project_comps. search_text is what a free-text query reads.
export function compsRow(proj: any, team: string | null, status: "recorded" | "insufficient", summary: string, facts: Partial<ScopeFacts>, by: string, at: string) {
  const f = facts || {};
  const search = [proj?.name, proj?.projectNumber, summary, f.facilityType, f.agency, f.prime, f.client,
    (f.serviceTypes || []).map(serviceTypeLabel).join(" "), (f.systems || []).join(" "), (f.disciplines || []).join(" "),
    f.city, f.state, f.address, f.caseStudy, proj?.buildingCategory].filter(Boolean).join(" \n ");
  return {
    project_id: String(proj?.id || ""), project_number: String(proj?.projectNumber || "").trim(), project_name: String(proj?.name || "").trim(),
    team: team || null, status, summary, facts: f, search_text: search.slice(0, 12000),
    construction_cost: f.constructionCost ?? null, size_sf: f.sizeSf ?? null,
    created_by: by, updated_at: at,
  };
}

export type CompsFilter = {
  query?: string; facilityType?: string; serviceType?: string; agency?: string; system?: string;
  city?: string; state?: string; team?: string;
  minCost?: number; maxCost?: number; minSf?: number; maxSf?: number;
};
const has = (hay: unknown, needle: unknown) => !needle || String(hay ?? "").toLowerCase().includes(String(needle).toLowerCase().trim());

// Does one comps row fit the filters? Every filter given must hold. A cost or
// size limit leaves out a row that has no figure: an unknown cost is not a match.
export function compsMatch(row: any, flt: CompsFilter): boolean {
  if (!row || row.status !== "recorded") return false;
  const f = row.facts || {};
  const words = String(flt.query || "").toLowerCase().split(/\s+/).filter((w) => w.length > 1);
  const text = String(row.search_text || "").toLowerCase();
  if (!words.every((w) => text.includes(w))) return false;
  if (!has(f.facilityType, flt.facilityType)) return false;
  if (flt.serviceType && !(f.serviceTypes || []).includes(String(flt.serviceType).toLowerCase().trim())) return false;
  if (!has(f.agency, flt.agency)) return false;
  if (!has((f.systems || []).join(" | "), flt.system)) return false;
  if (!has(f.city, flt.city)) return false;
  if (flt.state && String(f.state || "").toUpperCase() !== String(flt.state).toUpperCase().trim()) return false;
  if (flt.team && String(row.team || "").toUpperCase() !== String(flt.team).toUpperCase().trim()) return false;
  const within = (v: unknown, min?: number, max?: number) => {
    if (min == null && max == null) return true;
    const n = Number(v);
    if (!(n > 0)) return false;
    return (min == null || n >= min) && (max == null || n <= max);
  };
  return within(row.construction_cost, flt.minCost, flt.maxCost) && within(row.size_sf, flt.minSf, flt.maxSf);
}

// A comps row as a tool answer reads it.
export function compsView(row: any): Record<string, unknown> {
  const f = row.facts || {};
  const drop = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== "" && !(Array.isArray(v) && !v.length)));
  return drop({
    projectNumber: row.project_number || null, name: row.project_name, office: row.team,
    typeOfWork: (f.serviceTypes || []).map(serviceTypeLabel), facility: f.facilityType,
    sizeSf: row.size_sf, sizeNote: f.sizeNote, agency: f.agency, prime: f.prime,
    disciplines: f.disciplines, systems: f.systems,
    constructionCost: row.construction_cost, constructionCostNote: f.constructionCostNote,
    city: f.city, state: f.state, address: f.address,
    startDate: f.startDate, completionDate: f.completionDate, datesNote: f.datesNote,
    summary: row.summary, ofNote: f.caseStudy, confidence: f.confidence, sources: f.sources,
    recordedAt: String(row.updated_at || "").slice(0, 10),
  });
}
