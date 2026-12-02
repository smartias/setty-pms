// The newest drawing PDFs on file for each discipline of a project.
//
// A QA review has to start from the right set, and on drive-era jobs that set
// is wherever the team last plotted it: a dated folder under each discipline's
// "04-PDF-CHECK SETS" on N:, a QA-QC folder, Outgoing, or SharePoint. On
// Skyport (2026-12-02) electrical was in E/04-PDF-CHECK SETS/2026-12-01, the
// plumbing check-set folder was empty, the newest plumbing was a 07-21 set in
// 60-QA-QC/Plumbing, and a marked-up copy of it sat beside it. A review that
// stopped at the empty folder would have called plumbing missing.
//
// This takes every candidate PDF the caller found (the file index plus a live
// read of the check-set folders) and picks, per discipline, the newest full
// set, the newest issued set, newer partial sets (demo sheets, single sheets),
// QC markups to back-check, and which disciplines lag the others. Pure: the
// caller does the listing (latestDrawingSets.test.mjs).

import { deriveArea, deriveDiscipline, isoDateIn, norm } from "./documentMeta.ts";

export type SetCandidate = {
  itemId: string;
  name: string;
  folderPath: string;        // relative to the project folder
  storage: "drive" | "sharepoint";
  modified?: string | null;
  setDate?: string | null;   // pms_documents.set_date (Outgoing folders)
  area?: string | null;      // pms_documents.area; derived when absent
  discipline?: string | null;
  webUrl?: string | null;
};

export type SetKind = "check-set" | "qaqc" | "issued" | "markup";
export type DrawingSet = {
  discipline: string; kind: SetKind; date: string | null; dateBasis: "file name" | "folder name" | "set date" | "modified" | "none";
  folderPath: string; storage: "drive" | "sharepoint"; partialOnly: boolean;
  files: Array<{ name: string; itemId: string; modified: string | null; partial: boolean; webUrl?: string }>;
};

/** Drawing disciplines this answers for. Others (EN, A, S...) are not Setty drawing sets. */
export const SET_DISCIPLINES = ["M", "P", "FP", "FA", "E", "T"] as const;
export const STANDARD_DISCIPLINES = ["M", "P", "FP", "FA", "E"];
export const STALE_DAYS = 30;
const KIND_RANK: Record<SetKind, number> = { "check-set": 0, qaqc: 1, issued: 2, markup: 3 };

const segs = (p: string) => String(p || "").split("/").map((s) => s.trim()).filter(Boolean);
const MARKUP_FOLDER_RE = /(^| )(markups?|redlines?|comments?)( |$)/;
const MARKUP_NAME_RE = /(^| )(markups?|mk|dtqc|qc comments?|comments?|redlines?|marked up)( |$)/;
const CHECK_SET_RE = /pdf check sets?|check sets?$/;
// A file that is part of a set, not the set: demo sheets, an extracted sheet,
// one sheet exported on its own ("236010.00_E-501.00.pdf").
const PARTIAL_NAME_RE = /(^| )(demo|demolition|extract|extracted|sheet|sk)( |$)|(^|[_\s])(e|p|m|fp|fa|ed|pd|md|t)-?\d{3}(\.\d{1,2})?\.pdf$/i;

export function kindOf(c: Pick<SetCandidate, "name" | "folderPath" | "area">): SetKind | null {
  const parts = segs(c.folderPath).map(norm);
  const name = norm(c.name.replace(/\.pdf$/i, ""));
  if (parts.some((p) => MARKUP_FOLDER_RE.test(p)) || MARKUP_NAME_RE.test(name)) return "markup";
  if (parts.some((p) => CHECK_SET_RE.test(p))) return "check-set";
  const area = c.area || deriveArea(c.folderPath, "");
  if (area === "QAQC") return "qaqc";
  if (area === "Outgoing") return "issued";
  return null;   // cut sheets, calcs, reports, backgrounds received: not a set
}

export function isPartial(name: string): boolean {
  return PARTIAL_NAME_RE.test(name) || PARTIAL_NAME_RE.test(norm(name.replace(/\.pdf$/i, "")));
}

/** The set's date: a date in the file name, then the deepest dated folder, then the index's set date, then the file's stamp. */
export function dateOf(c: Pick<SetCandidate, "name" | "folderPath" | "setDate" | "modified">): { date: string | null; basis: DrawingSet["dateBasis"] } {
  const fromName = isoDateIn(c.name);
  if (fromName) return { date: fromName, basis: "file name" };
  const parts = segs(c.folderPath);
  for (let i = parts.length - 1; i >= 0; i--) {
    const d = isoDateIn(parts[i]);
    if (d) return { date: d, basis: "folder name" };
  }
  if (c.setDate) return { date: String(c.setDate).slice(0, 10), basis: "set date" };
  if (c.modified) return { date: String(c.modified).slice(0, 10), basis: "modified" };
  return { date: null, basis: "none" };
}

export function disciplineOf(c: Pick<SetCandidate, "name" | "folderPath" | "discipline">): string | null {
  const known = String(c.discipline || "").toUpperCase().trim();
  const d = (SET_DISCIPLINES as readonly string[]).includes(known) ? known : deriveDiscipline({ name: c.name, folderPath: c.folderPath })?.value ?? null;
  return d && (SET_DISCIPLINES as readonly string[]).includes(d) ? d : null;
}

const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
const cmpDateDesc = (a: string | null, b: string | null) => (b || "").localeCompare(a || "");

/** Group candidates into sets: one per discipline, kind, folder and date. */
export function groupSets(cands: SetCandidate[]): DrawingSet[] {
  const seen = new Set<string>();
  const groups = new Map<string, DrawingSet>();
  for (const c of cands) {
    if (!c?.itemId || !/\.pdf$/i.test(String(c.name || ""))) continue;
    if (seen.has(c.itemId)) continue;
    seen.add(c.itemId);
    const discipline = disciplineOf(c);
    const kind = discipline ? kindOf(c) : null;
    if (!discipline || !kind) continue;
    const { date, basis } = dateOf(c);
    const key = [discipline, kind, c.storage, c.folderPath, date].join("|");
    let g = groups.get(key);
    if (!g) {
      g = { discipline, kind, date, dateBasis: basis, folderPath: c.folderPath, storage: c.storage, partialOnly: true, files: [] };
      groups.set(key, g);
    }
    const partial = isPartial(c.name);
    if (!partial) g.partialOnly = false;
    g.files.push({ name: c.name, itemId: c.itemId, modified: c.modified ?? null, partial, ...(c.webUrl ? { webUrl: c.webUrl } : {}) });
  }
  for (const g of groups.values()) g.files.sort((a, b) => a.name.localeCompare(b.name));
  return [...groups.values()].sort((a, b) => cmpDateDesc(a.date, b.date) || KIND_RANK[a.kind] - KIND_RANK[b.kind]);
}

export type DisciplineSets = {
  discipline: string;
  latest: DrawingSet | null;          // newest full set of any kind but markup
  latestIssued: DrawingSet | null;    // newest full set in Outgoing
  newerPartials: DrawingSet[];        // demo/single-sheet sets dated after `latest`
  qcMarkups: DrawingSet[];            // marked-up copies dated on or after `latest`
  markupsSinceIssue: DrawingSet[];    // internal markups since the last issued set, before `latest`: were they picked up?
  earlier: Array<{ date: string | null; kind: SetKind; folderPath: string; storage: string }>;
  daysBehindNewest: number | null;
  stale: boolean;
};

export function pickLatestSets(cands: SetCandidate[], opts: { staleDays?: number } = {}): {
  disciplines: DisciplineSets[]; newestDate: string | null; notFound: string[]; staleDisciplines: string[];
} {
  const staleDays = opts.staleDays ?? STALE_DAYS;
  const sets = groupSets(cands);
  const byDisc = new Map<string, DrawingSet[]>();
  for (const s of sets) (byDisc.get(s.discipline) ?? byDisc.set(s.discipline, []).get(s.discipline)!).push(s);
  const out: DisciplineSets[] = [];
  for (const d of SET_DISCIPLINES) {
    const list = byDisc.get(d);
    if (!list?.length) continue;
    const full = list.filter((s) => s.kind !== "markup" && !s.partialOnly);
    const latest = full[0] ?? null;
    const latestIssued = full.find((s) => s.kind === "issued") ?? null;
    const after = (s: DrawingSet, orSame: boolean) => !latest || (s.date || "") > (latest.date || "") || (orSame && (s.date || "") === (latest.date || ""));
    out.push({
      discipline: d, latest, latestIssued,
      newerPartials: list.filter((s) => s.kind !== "markup" && s.partialOnly && after(s, false)).slice(0, 5),
      qcMarkups: list.filter((s) => s.kind === "markup" && after(s, true)).slice(0, 5),
      // The internal QC cycle since the client last received drawings: every
      // markup made after the newest issued set and before the newest plot.
      // The newest plot should have picked each one up; a back-check confirms
      // it. "Since the previous plot" is too narrow: Skyport's DM markups
      // (11-17) predate the 11-18 plot but were never checked against 12-01.
      markupsSinceIssue: list.filter((s) => s.kind === "markup" && !after(s, true) &&
        (!latestIssued || (s.date || "") > (latestIssued.date || ""))).slice(0, 5),
      earlier: full.slice(1, 4).map((s) => ({ date: s.date, kind: s.kind, folderPath: s.folderPath, storage: s.storage })),
      daysBehindNewest: null, stale: false,
    });
  }
  const dates = out.map((x) => x.latest?.date).filter((v): v is string => !!v).sort();
  const newestDate = dates.length ? dates[dates.length - 1] : null;
  for (const x of out) {
    if (newestDate && x.latest?.date) {
      x.daysBehindNewest = daysBetween(x.latest.date, newestDate);
      x.stale = x.daysBehindNewest > staleDays;
    }
  }
  const have = new Set(out.filter((x) => x.latest).map((x) => x.discipline));
  return {
    disciplines: out, newestDate,
    notFound: STANDARD_DISCIPLINES.filter((d) => !have.has(d)),
    staleDisciplines: out.filter((x) => x.stale).map((x) => x.discipline),
  };
}

/** Which subfolder of a check-set folder to open: newest dated names first. */
export function newestDatedFolders(names: string[], n: number): string[] {
  return names
    .map((name) => ({ name, d: isoDateIn(name) }))
    .sort((a, b) => cmpDateDesc(a.d, b.d) || b.name.localeCompare(a.name))
    .slice(0, n).map((x) => x.name);
}
