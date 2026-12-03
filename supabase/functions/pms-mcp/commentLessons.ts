// From a reviewer's comment to a lesson (list_comment_lesson_candidates and
// save_knowledge linkedComments).
//
// External review comments (owner, agency, DrChecks, architect) are logged one
// row each in pms_qa_findings by record_qa_findings kind:'comment-log'. Until
// 2026-12 none of them reached the knowledge layer: on 2026-12-03 the ledger
// held 454 of them on 9 projects and no lesson or agency preference cited one.
// This is the RFI loop (rfiRootCause.ts lessonCandidates) for comments: list
// the comments no lesson covers yet, grouped by owner and discipline, so ONE
// suggested lesson is drafted per recurring ask, and a person approves it in
// the Intelligence console before any review reads it.
//
// Rules the owner set (2026-12-03):
//   - One comment is enough for a lesson about how ONE client reviews
//     (agency set); a firm-wide lesson (no agency, no project) needs comments
//     from at least two projects.
//   - Lessons paraphrase the reviewer: no long verbatim run of the comment.
//   - Every lesson drawn from comments queues for review (status suggested).
//
// Pure functions, no I/O: index.ts reads the rows and calls these.

import { isExternalComment, isAimedAtOthers } from "./qaReviewPacket.ts";
import { lessonCoversItsRecords } from "./lessonCoverage.ts";

export type CommentRow = {
  id: number | string;
  project: string;
  source?: string | null;
  discipline?: string | null;
  title?: string | null;
  evidence?: string | null;
  status?: string | null;
  status_note?: string | null;
  sheets?: unknown;
  created_at?: string | null;
};
export type ProjectMeta = { projectNumber: string; owner?: string | null; name?: string | null };
export type LessonLinkRow = { status?: string | null; agency?: string | null; linked_records?: unknown; review_note?: string | null };

export const COMMENT_LINK_TYPE = "qa_comment";
export const COMMENT_GROUP_ITEMS = 15;
export const FIRM_WIDE_MIN_PROJECTS = 2;
export const VERBATIM_MAX_WORDS = 8;   // a shared run this long or longer is quoting, not paraphrase

const key = (v: unknown) => String(v ?? "").trim().toLowerCase();

// The comment rows a live or queued lesson already links to. Rejected and
// archived lessons cover nothing, so their comments come back as candidates,
// except a lesson promoted to Agency Preferences (lessonCoverage.ts).
export function coveredCommentIds(lessons: LessonLinkRow[]): Set<string> {
  const out = new Set<string>();
  for (const l of lessons ?? []) {
    if (!lessonCoversItsRecords(l)) continue;
    for (const x of (Array.isArray(l.linked_records) ? l.linked_records : []) as any[]) {
      if (x && String(x.type ?? "").toLowerCase() === COMMENT_LINK_TYPE && x.finding_id != null) out.add(String(x.finding_id));
    }
  }
  return out;
}

export function commentLessonCandidates(
  rows: CommentRow[],
  lessons: LessonLinkRow[],
  projects: ProjectMeta[],
  opts: { groupLimit?: number; itemsPerGroup?: number } = {},
) {
  const covered = coveredCommentIds(lessons);
  const meta = new Map(projects.map((p) => [key(p.projectNumber), p]));
  const groups = new Map<string, { owner: string | null; discipline: string; rows: CommentRow[]; projects: Set<string> }>();
  let external = 0, alreadyInALesson = 0, aimedAtOthers = 0;
  for (const r of rows ?? []) {
    if (!isExternalComment(r) || r.status === "dismissed") continue;
    const p = meta.get(key(r.project));
    if (!p) continue;                       // a project the caller cannot see
    external++;
    if (covered.has(String(r.id))) { alreadyInALesson++; continue; }
    if (isAimedAtOthers(r)) { aimedAtOthers++; continue; }
    const owner = String(p.owner ?? "").trim() || null;
    const discipline = String(r.discipline ?? "").trim() || "Unassigned";
    const k = key(owner) + "|" + key(discipline);
    const g = groups.get(k) ?? { owner, discipline, rows: [], projects: new Set<string>() };
    g.rows.push(r); g.projects.add(String(r.project));
    groups.set(k, g);
  }
  const per = Math.max(1, opts.itemsPerGroup ?? COMMENT_GROUP_ITEMS);
  const all = [...groups.values()]
    // An ask seen on several projects first, then the biggest groups.
    .sort((a, b) => b.projects.size - a.projects.size || b.rows.length - a.rows.length
      || `${a.owner}|${a.discipline}`.localeCompare(`${b.owner}|${b.discipline}`))
    .map((g) => ({
      owner: g.owner, discipline: g.discipline, comments: g.rows.length, projects: g.projects.size,
      ...(g.projects.size >= FIRM_WIDE_MIN_PROJECTS ? { firmWideEligible: true } : {}),
      items: g.rows.slice(0, per).map((r) => ({
        commentId: Number(r.id), project: r.project, source: r.source ?? null,
        comment: String(r.title ?? "").replace(/\s+/g, " ").trim().slice(0, 240),
        ...(r.evidence ? { settyResponse: String(r.evidence).replace(/\s+/g, " ").trim().slice(0, 240) } : {}),
        ...(r.status_note ? { outcome: String(r.status_note).replace(/\s+/g, " ").trim().slice(0, 200) } : {}),
        status: r.status ?? null,
        ...(Array.isArray(r.sheets) && r.sheets.length ? { sheets: r.sheets } : {}),
      })),
      ...(g.rows.length > per ? { moreNotShown: g.rows.length - per } : {}),
    }));
  const lim = Math.max(1, opts.groupLimit ?? 10);
  const agencyNamesInUse = [...new Set((lessons ?? []).map((l) => String(l.agency ?? "").trim()).filter(Boolean))].sort();
  return {
    external, alreadyInALesson, aimedAtOthers,
    withoutALesson: external - alreadyInALesson - aimedAtOthers,
    groups: all.slice(0, lim), groupsTotal: all.length,
    agencyNamesInUse,
  };
}

// ── Paraphrase, not quotation ────────────────────────────────────────────────
// A dotted section number is ONE word: "DR 6.3.1A" is two words, not five.
// Splitting on the dots made a plain citation look like copying: on the first
// SCA batch (2026-12-03) "BC 903.2 exception and DR 6.3.1A" alone counted as 9
// copied words, and "servery line (DR 1.3.5.1 F)" as 8, with nothing quoted.
const words = (s: unknown) => String(s ?? "").toLowerCase()
  .replace(/([a-z0-9])\.(?=[a-z0-9])/g, "$1")   // 6.3.1a -> 631a, 903.2 -> 9032
  .replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);

// The longest run of consecutive words the summary shares with any of the
// texts, or null when no run reaches VERBATIM_MAX_WORDS.
export function verbatimRun(summary: string, texts: (string | null | undefined)[], maxWords = VERBATIM_MAX_WORDS): string | null {
  const a = words(summary);
  let best: string[] = [];
  for (const t of texts) {
    const b = words(t);
    if (!b.length) continue;
    // Longest common substring over words (dynamic programming, one row).
    let prev = new Array(b.length + 1).fill(0);
    for (let i = 1; i <= a.length; i++) {
      const cur = new Array(b.length + 1).fill(0);
      for (let j = 1; j <= b.length; j++) {
        if (a[i - 1] === b[j - 1]) {
          cur[j] = prev[j - 1] + 1;
          if (cur[j] > best.length) best = a.slice(i - cur[j], i);
        }
      }
      prev = cur;
    }
  }
  return best.length >= maxWords ? best.join(" ") : null;
}

// ── Scope ────────────────────────────────────────────────────────────────────
// Returns the reason a save drawn from these comments is refused, or null.
export function commentLessonScopeError(a: { agency?: string | null; projectNumber?: string | null; commentProjects: string[] }): string | null {
  if (key(a.agency) || key(a.projectNumber)) return null;
  const n = new Set(a.commentProjects.map(key).filter(Boolean)).size;
  return n >= FIRM_WIDE_MIN_PROJECTS ? null
    : `A firm-wide lesson (no agency, no project) needs comments from at least ${FIRM_WIDE_MIN_PROJECTS} projects; these come from ${n}. ` +
      "Name the agency whose reviewers asked (a lesson about how that client reviews), or link comments from another project.";
}
