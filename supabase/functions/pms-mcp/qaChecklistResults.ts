// The item-by-item result of a QA review, as stored on its review row
// (pms_qa_reviews.checklist_results) and shown in the QA Reviews tab.
// Pure; see qaChecklistResults.test.mjs.
//
// One entry per checklist item the review was asked to work: what happened
// to it, and what was examined or why it was not. This is the record that
// says whether an item was looked at. It is NOT a sign-off: "clean" means
// the review found nothing in what it examined, and a person still signs.

export const QA_DISPOSITIONS = ["clean", "finding", "flag", "partial", "not attempted", "n/a"] as const;
export type QaDisposition = typeof QA_DISPOSITIONS[number];
export const QA_CHECKLIST_RESULTS_MAX = 400;
export const QA_RESULT_NOTE_MAX = 600;
export const QA_NARRATIVE_MAX = 12000;

const ALIASES: Record<string, QaDisposition> = {
  "clean": "clean", "ok": "clean", "no exception": "clean", "pass": "clean", "passed": "clean",
  "finding": "finding", "findings": "finding",
  "flag": "flag", "confirm": "flag",
  "partial": "partial", "partly": "partial",
  "not attempted": "not attempted", "not-attempted": "not attempted", "not_attempted": "not attempted",
  "not verified": "not attempted", "not checked": "not attempted", "skipped": "not attempted",
  "n/a": "n/a", "na": "n/a", "not applicable": "n/a",
};

export function normalizeDisposition(d: unknown): QaDisposition | null {
  const k = String(d ?? "").toLowerCase().replace(/\s+/g, " ").trim();
  return ALIASES[k] ?? null;
}

export interface QaChecklistResult { itemId: string; disposition: QaDisposition; note?: string }

// Clean what the review sent: known dispositions only, one entry per item
// (the last one wins, so a corrected entry replaces the first), notes trimmed
// to a length the tab can show. Returns what was dropped so the caller hears
// about it instead of finding a shorter table later.
export function cleanChecklistResults(input: unknown): {
  results: QaChecklistResult[]; dropped: Array<{ itemId: string; reason: string }>; counts: Record<string, number>;
} {
  const byId = new Map<string, QaChecklistResult>();
  const dropped: Array<{ itemId: string; reason: string }> = [];
  for (const r of Array.isArray(input) ? input : []) {
    const itemId = String((r as any)?.itemId ?? "").trim().slice(0, 40);
    if (!itemId) { dropped.push({ itemId: "", reason: "no itemId" }); continue; }
    const disposition = normalizeDisposition((r as any)?.disposition);
    if (!disposition) { dropped.push({ itemId, reason: `unknown disposition "${String((r as any)?.disposition ?? "").slice(0, 40)}"` }); continue; }
    const note = String((r as any)?.note ?? "").replace(/\s+/g, " ").trim().slice(0, QA_RESULT_NOTE_MAX);
    byId.set(itemId, note ? { itemId, disposition, note } : { itemId, disposition });
  }
  const results = [...byId.values()].slice(0, QA_CHECKLIST_RESULTS_MAX);
  const counts: Record<string, number> = {};
  for (const r of results) counts[r.disposition] = (counts[r.disposition] ?? 0) + 1;
  return { results, dropped, counts };
}

// A call with a reviewId adds to a stored review, and often re-sends only the
// entries it corrected. Lay those over what the row holds: a re-sent entry
// replaces the one with the same item (checklist) or kind and ref (knowledge),
// every other stored entry stays, in its place. Writing the sent list alone
// once dropped 87 checklist results from a review.
export function mergeChecklistResults(stored: unknown, sent: QaChecklistResult[]) {
  return cleanChecklistResults([...(Array.isArray(stored) ? stored : []), ...sent]);
}
export function mergeKnowledgeResults(stored: unknown, sent: QaKnowledgeResult[]) {
  return cleanKnowledgeResults([...(Array.isArray(stored) ? stored : []), ...sent]);
}

// "12 clean, 9 finding/flag, 3 partial, 105 not attempted, 4 n/a (of 133)"
export function checklistCountsLine(counts: Record<string, number>): string {
  const n = (k: string) => counts[k] ?? 0;
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  if (!total) return "";
  return `${n("clean")} clean, ${n("finding") + n("flag")} finding/flag, ${n("partial")} partial, ` +
    `${n("not attempted")} not attempted, ${n("n/a")} n/a (of ${total})`;
}

// Sheets and schedules of the set under review that the review could NOT
// read (pms_qa_reviews.unread_sheets). The QA Reviews tab shows them in a red
// box at the top of the review, because a checklist that reads "clean" says
// nothing about a sheet nobody looked at, and the coverage line that used to
// carry this was a paragraph few people read to the end.
//
// One entry per sheet: `sheet` is the sheet number ("EM-601"); `what` is the
// part not read when only part was missed ("Panel, voltage drop and fixture
// schedules"; empty = the whole sheet); `reason` says why ("zoomed render
// failed 5 times"). Same sheet twice: the entries merge, so "EM-601 panel
// schedule" and "EM-601 fixture schedule" become one row naming both.
export const QA_UNREAD_SHEETS_MAX = 100;
export interface QaUnreadSheet { sheet: string; what?: string; reason?: string }

export function cleanUnreadSheets(input: unknown): QaUnreadSheet[] {
  const bySheet = new Map<string, QaUnreadSheet>();
  const clip = (v: unknown, n: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
  const join = (a?: string, b?: string) => {
    if (!a) return b || undefined;
    if (!b || a.toLowerCase().includes(b.toLowerCase())) return a;
    return (a + "; " + b).slice(0, 300);
  };
  for (const r of Array.isArray(input) ? input : []) {
    const raw = typeof r === "string" ? { sheet: r } : (r as any);
    const sheet = clip(raw?.sheet, 40);
    if (!sheet) continue;
    const what = clip(raw?.what, 200) || undefined;
    const reason = clip(raw?.reason, 200) || undefined;
    const key = sheet.toUpperCase().replace(/\s+/g, "");
    const prev = bySheet.get(key);
    if (!prev) {
      bySheet.set(key, { sheet, ...(what ? { what } : {}), ...(reason ? { reason } : {}) });
      continue;
    }
    // A whole-sheet entry (no `what`) covers any partial one.
    const mergedWhat = !prev.what || !what ? undefined : join(prev.what, what);
    const mergedReason = join(prev.reason, reason);
    bySheet.set(key, { sheet: prev.sheet, ...(mergedWhat ? { what: mergedWhat } : {}), ...(mergedReason ? { reason: mergedReason } : {}) });
  }
  return [...bySheet.values()].slice(0, QA_UNREAD_SHEETS_MAX);
}

// What a review checked the set against BESIDES the checklist
// (pms_qa_reviews.knowledge_results): the firm's knowledge layer (lessons,
// best practices, agency preferences, engineering standards, open action
// items) and the project's own record (decisions in emails and meeting
// minutes, and the scope of work). Each entry gets the same dispositions as a
// checklist item, so the QA Reviews tab can show which were looked at and
// what came of it. Shown in the tab as "Knowledge & project record".
//
// ref: a stable id the reader can follow: 'practice:5b86257d',
//   'lesson:71f41bdd', 'standard:fault-current', 'email:2026-11-06 Dirscherl',
//   'minutes:2026-10-14 OAC', 'scope:PMS scope', 'scope:ASR 2'.
// title: the entry itself in one line (what the lesson/decision/scope says).
// source: where it came from, when ref does not say (file, sender, date).
export const QA_KNOWLEDGE_KINDS = ["lesson", "practice", "preference", "standard", "action", "decision", "scope"] as const;
export type QaKnowledgeKind = typeof QA_KNOWLEDGE_KINDS[number];
export const QA_KNOWLEDGE_RESULTS_MAX = 200;
export interface QaKnowledgeResult { kind: QaKnowledgeKind; ref: string; title: string; disposition: QaDisposition; note?: string; source?: string }

const KIND_ALIASES: Record<string, QaKnowledgeKind> = {
  lesson: "lesson", lessons: "lesson",
  practice: "practice", "best practice": "practice", bestpractice: "practice",
  preference: "preference", "agency preference": "preference", agency: "preference",
  standard: "standard", "engineering standard": "standard",
  action: "action", "action item": "action",
  decision: "decision", email: "decision", minutes: "decision", meeting: "decision", "meeting minutes": "decision",
  scope: "scope", "scope of work": "scope", contract: "scope", asr: "scope",
};

export function cleanKnowledgeResults(input: unknown): {
  results: QaKnowledgeResult[]; dropped: Array<{ ref: string; reason: string }>; counts: Record<string, number>;
} {
  const clip = (v: unknown, n: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
  const byRef = new Map<string, QaKnowledgeResult>();
  const dropped: Array<{ ref: string; reason: string }> = [];
  for (const r of Array.isArray(input) ? input : []) {
    const ref = clip((r as any)?.ref, 80);
    const title = clip((r as any)?.title, 300);
    if (!ref && !title) { dropped.push({ ref: "", reason: "no ref or title" }); continue; }
    const kind = KIND_ALIASES[clip((r as any)?.kind, 30).toLowerCase()];
    if (!kind) { dropped.push({ ref: ref || title.slice(0, 40), reason: `unknown kind "${clip((r as any)?.kind, 30)}"` }); continue; }
    const disposition = normalizeDisposition((r as any)?.disposition);
    if (!disposition) { dropped.push({ ref: ref || title.slice(0, 40), reason: `unknown disposition "${clip((r as any)?.disposition, 40)}"` }); continue; }
    const note = clip((r as any)?.note, QA_RESULT_NOTE_MAX);
    const source = clip((r as any)?.source, 200);
    const key = kind + "|" + (ref || title).toLowerCase();
    byRef.set(key, {
      kind, ref: ref || title.slice(0, 80), title: title || ref, disposition,
      ...(note ? { note } : {}), ...(source ? { source } : {}),
    });
  }
  const results = [...byRef.values()].slice(0, QA_KNOWLEDGE_RESULTS_MAX);
  const counts: Record<string, number> = {};
  for (const r of results) counts[r.disposition] = (counts[r.disposition] ?? 0) + 1;
  return { results, dropped, counts };
}

// Every checklist or knowledge entry a review marks `finding` or `flag` must
// point at a punch-list row (a pms_qa_findings id, written "#712" in its
// note): the tables are cross-references, and an entry marked finding with no
// row behind it is a finding nobody will work or back-check. Pure; the caller
// passes the ids of the project's findings (qaChecklistResults.test.mjs).
export interface UncitedEntry { where: "checklist" | "knowledge"; ref: string; disposition: string; problem: string }
const CITE_RE = /#(\d{1,7})\b/g;

export function uncitedFindingEntries(
  checklist: Array<{ itemId: string; disposition: string; note?: string }> | null,
  knowledge: Array<{ ref: string; disposition: string; note?: string }> | null,
  knownIds: Set<number>,
): UncitedEntry[] {
  const out: UncitedEntry[] = [];
  const check = (where: UncitedEntry["where"], ref: string, disposition: string, note?: string) => {
    if (disposition !== "finding" && disposition !== "flag") return;
    const cited = [...String(note ?? "").matchAll(CITE_RE)].map((m) => Number(m[1]));
    if (!cited.length) { out.push({ where, ref, disposition, problem: "cites no punch-list row (#id)" }); return; }
    const missing = cited.filter((id) => !knownIds.has(id));
    if (missing.length === cited.length) out.push({ where, ref, disposition, problem: `cites ${missing.map((i) => "#" + i).join(", ")}, not a finding on this project` });
  };
  for (const r of checklist ?? []) check("checklist", r.itemId, r.disposition, r.note);
  for (const r of knowledge ?? []) check("knowledge", r.ref, r.disposition, r.note);
  return out;
}

// The record a full review must account for besides the checklist. Each
// source needs at least one knowledgeResults entry: what applied and how the
// set compared, or, when nothing was on file or the check could not be run,
// an entry saying so (disposition n/a or not attempted, with the reason in
// note: "no minutes on file in PM or the drive's 02-PM folder"). Added after
// a plumbing review on Skyport (2026-12-02, review #121) skipped minutes,
// action items, lessons and agency preferences and only said so in its
// coverage note. Pure (qaChecklistResults.test.mjs).
export const QA_REQUIRED_SOURCES: Array<{ source: string; label: string; test: (r: QaKnowledgeResult) => boolean }> = [
  { source: "lessons", label: "lessons learned (search_knowledge)", test: (r) => r.kind === "lesson" },
  { source: "preferences", label: "agency preferences (search_agency_preferences)", test: (r) => r.kind === "preference" },
  { source: "actions", label: "open action items (list_action_items)", test: (r) => r.kind === "action" },
  { source: "minutes", label: "meeting minutes", test: (r) => r.kind === "decision" && /minutes|meeting|\boac\b|mtg/i.test(r.ref + " " + (r.source ?? "")) },
  { source: "emails", label: "project emails (search_emails / summarize_project_emails)", test: (r) => r.kind === "decision" && /e-?mail/i.test(r.ref + " " + (r.source ?? "")) },
  { source: "scope", label: "scope of work", test: (r) => r.kind === "scope" },
];
export interface MissingSource { source: string; label: string; problem: string }

export function missingRequiredSources(knowledge: QaKnowledgeResult[] | null): MissingSource[] {
  const list = knowledge ?? [];
  const out: MissingSource[] = [];
  for (const s of QA_REQUIRED_SOURCES) {
    const hits = list.filter(s.test);
    if (!hits.length) { out.push({ source: s.source, label: s.label, problem: "no entry" }); continue; }
    // A "did not check" entry counts only when it says why.
    const accounted = hits.some((r) => !(r.disposition === "n/a" || r.disposition === "not attempted") || String(r.note ?? "").trim().length >= 8);
    if (!accounted) out.push({ source: s.source, label: s.label, problem: `marked ${hits[0].disposition} with no reason in note` });
  }
  return out;
}

// get_qa_review: one recorded review read back, filtered. A Claude chat could
// write a review's checklist results, knowledge entries and narrative but not
// read them; review #122 (Skyport, 2026-12-02) wanted the previous reviews'
// checklist to carry results forward and ended up querying the database.
// Pure: the tool reads the row, this shapes it (qaChecklistResults.test.mjs).
export const QA_REVIEW_PARTS = ["checklist", "knowledge", "narrative", "unread", "coverage"] as const;
export type QaReviewPart = typeof QA_REVIEW_PARTS[number];

export function shapeQaReview(row: any, opts: { parts?: string[]; items?: string[]; disposition?: string; kind?: string } = {}) {
  const want = new Set((opts.parts && opts.parts.length ? opts.parts : QA_REVIEW_PARTS).map((p) => String(p).toLowerCase()));
  const items = new Set((opts.items ?? []).map((i) => String(i).trim().toLowerCase()).filter(Boolean));
  const disp = opts.disposition ? normalizeDisposition(opts.disposition) : null;
  const kind = opts.kind ? String(opts.kind).trim().toLowerCase() : "";
  const list = (v: unknown) => (Array.isArray(v) ? v : []);
  const count = (rows: any[]) => {
    const c: Record<string, number> = {};
    for (const r of rows) { const d = String(r?.disposition ?? ""); c[d] = (c[d] ?? 0) + 1; }
    return c;
  };
  const out: Record<string, unknown> = {
    review: {
      id: row?.id ?? null, setName: row?.set_name ?? null, phase: row?.phase ?? null, kind: row?.kind ?? "review",
      status: row?.status ?? null, runAt: row?.run_at ?? null,
      ...(row?.source_doc ? { sourceDoc: row.source_doc } : {}), ...(row?.report_url ? { reportUrl: row.report_url } : {}),
    },
  };
  if (want.has("coverage")) out.coverage = row?.coverage ?? null;
  if (want.has("checklist")) {
    const all = list(row?.checklist_results);
    const rows = all.filter((r: any) => (!items.size || items.has(String(r?.itemId ?? "").toLowerCase())) && (!disp || r?.disposition === disp));
    out.checklist = { total: all.length, counts: count(all), shown: rows.length, results: rows };
  }
  if (want.has("knowledge")) {
    const all = list(row?.knowledge_results);
    const rows = all.filter((r: any) => (!kind || String(r?.kind ?? "").toLowerCase() === kind) && (!disp || r?.disposition === disp));
    out.knowledge = { total: all.length, counts: count(all), shown: rows.length, results: rows };
  }
  if (want.has("narrative")) out.designNarrative = row?.design_narrative ?? null;
  if (want.has("unread")) out.unreadSheets = list(row?.unread_sheets);
  return out;
}
