// search_projects: matching a description against the portfolio.
//
// People describe a job ("the feasibility study with SCA for Morphosis"); they
// do not recite its record. Three layers, each added because the one before it
// answered "nothing" for a job that exists:
//
//   1. PRIMARY fields: name, number, status, agency, prime, client, type,
//      city, state, category, contract numbers. A term may land anywhere in
//      them (substring), and an agency acronym matches the spelled-out agency.
//   2. SECONDARY fields (2026-11-24): site address, project manager, related
//      group, the drive folder the record was created from, the project
//      directory (companies and people) and the team. Most records fill few
//      primary fields (owner on 124 of 613, city on 79), so "Gilbane" matched
//      nothing while Gilbane sat in nine projects' directories. A term matches
//      here at the START of a word only, and the answer says where it matched.
//   3. CLOSE matches: when no project carries every term, the projects that
//      carry at least half of them, with what matched and what did not. They
//      are returned apart from `projects`, to confirm with the user, never as
//      the answer: one wrong word used to return nothing at all (40% of
//      searches in the 30 days to 2026-11-24).
//
// The drive folders with no PMS record (pms_project_candidates) are matched by
// matchDriveCandidates: a fifth of the searches that found nothing named a job
// that has a folder on the office drive and has not been set up in the PMS.

import { companySquash, companyOtherNames } from "./companyNames.js";

export const SEARCH_STOPWORDS = new Set([
  "a", "an", "the", "with", "for", "of", "on", "at", "in", "and", "to", "by",
  "project", "job", "study", "our",
]);

// Agencies are written in full on the record but spoken as acronyms. Mapping is
// one-way on purpose: typing "SCA" should find "School Construction Authority",
// and the full name still matches itself by ordinary term overlap.
export const AGENCY_ALIASES: Record<string, string> = {
  sca: "school construction authority",
  ddc: "department of design and construction",
  dasny: "dormitory authority",
  cuny: "city university",
  suny: "state university",
  sucf: "state university construction fund",
  ogs: "office of general services",
  edc: "economic development corporation",
  dep: "department of environmental protection",
  dot: "department of transportation",
  nycha: "housing authority",
  hpd: "housing preservation development",
  bpl: "brooklyn public library",
  qpl: "queens public library",
};

// How people say a job whose record uses a short form, or the other way round.
// Each rule adds the spoken form to the text a search reads; the record is not
// changed. From the project searches that found nothing in the six weeks to
// 2026-12-17 ("brooklyn college bms" missed "CUNY Brooklyn Campus Wide BMS",
// "brooklyn army terminal" missed every "BAT ..." job).
const NAME_ALIASES: Array<[RegExp, string]> = [
  [/\bbat\b/, "brooklyn army terminal"],
  [/\bcuny brooklyn\b/, "brooklyn college"],
  [/\bbmcc\b/, "borough of manhattan community college"],
  [/\bgsoj\b/, "graduate school of journalism"],
  [/\bclg\b/, "college"],
  [/\bmedgar ever\b/, "medgar evers"],
  [/\bsuny ow\b/, "old westbury"],
  [/\bsbu\b/, "stony brook"],
  [/\bstony brook\b/, "sbu"],
  [/\bdown state\b/, "downstate"],
  [/\bmartitime\b/, "maritime"],
  [/\b(?:res|red) hall\b/, "residence hall"],
  [/\bem\b/, "energy model"],
  [/\brw\b/, "review"],
];
export function projectNameAliases(name: unknown): string {
  const n = String(name ?? "").toLowerCase();
  return NAME_ALIASES.filter(([re]) => re.test(n)).map(([, a]) => a).join(" ");
}

export function searchTerms(raw: unknown): string[] {
  return String(raw ?? "").toLowerCase().trim()
    .split(/[^a-z0-9.#&-]+/)
    .filter((t) => t && t.length > 1 && !SEARCH_STOPWORDS.has(t));
}

// The short names people use for one project (project.aka, the Overview tab's
// "Also known as" box, since 2026-12-31): "DSAI", "SCIC". A list of texts;
// blanks and repeats are dropped, at most 12 of 80 characters each.
export function projectAka(v: unknown): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const x of Array.isArray(v) ? v : []) {
    const s = typeof x === "string" ? x.trim().slice(0, 80) : "";
    const k = s.toLowerCase();
    if (!s || seen.has(k)) continue;
    seen.add(k);
    out.push(s);
    if (out.length === 12) break;
  }
  return out;
}

export function projectHaystack(p: any): string {
  return [
    p.name, p.projectNumber, p.status, p.owner, p.prime, p.clientName,
    p.projectType, p.projectCity, p.projectState, p.buildingCategory,
    p.contractNumber, p.primeProjectNumber, projectNameAliases(p.name),
    ...projectAka(p.aka),
  ].filter(Boolean).join(" ").toLowerCase();
}

// The other names of the firms on a project (2026-12-27). A record says
// "School Construction Authority - New York City" or "Perkins&Will"; people
// type "SCA" or "Perkins and Will". The Global Directory holds each company's
// legal name and AKAs, so the owner, prime and client on a project are looked
// up there (spelling aside) and every name of that company is added to the
// text a search reads. Returns a function: project → that added text.
function companyNameIndex(clients: any[]): Map<string, Set<string>> {
  const byKey = new Map<string, Set<string>>();
  for (const c of Array.isArray(clients) ? clients : []) {
    if (!c || !c.name) continue;
    const names = [String(c.name), ...companyOtherNames(c)];
    for (const n of names) {
      const k = companySquash(n);
      if (!k) continue;
      const set = byKey.get(k) ?? new Set<string>();
      names.forEach((x) => set.add(x.toLowerCase().trim()));
      byKey.set(k, set);
    }
  }
  return byKey;
}

export function companyAliasLookup(clients: any[]): (p: any) => string {
  const byKey = companyNameIndex(clients);
  return (p: any) => {
    const out = new Set<string>();
    for (const v of [p?.owner, p?.prime, p?.clientName]) {
      const k = companySquash(v);
      const own = String(v || "").toLowerCase().trim();
      for (const n of (k && byKey.get(k)) || []) if (n !== own) out.add(n);
    }
    return [...out].join(" ");
  };
}

// A company named in the query is one term, not its words (2026-12-27).
// "Perkins and Will" used to be searched as "perkins" + "will", which also
// returned every Perkins Eastman job with a William in its contact list. A run
// of two or more words that is a directory company's name, legal name or AKA
// (spelling aside) becomes a single phrase term; a project carries it when one
// of that company's names appears whole in its fields. The caller falls back
// to the word-by-word search when the phrase search finds nothing.
export type CompanyPhrase = { keys: string[]; words: string[] };
export type PhraseQuery = { terms: string[]; phrases: Map<string, CompanyPhrase> };
const PHRASE_MAX_WORDS = 6;
const PHRASE_MIN_KEY = 5;

export function companyPhrases(raw: unknown, clients: any[]): PhraseQuery {
  const words = String(raw ?? "").toLowerCase().trim().split(/\s+/).filter(Boolean);
  const phrases = new Map<string, CompanyPhrase>();
  if (words.length < 2) return { terms: searchTerms(raw), phrases };
  const byKey = companyNameIndex(clients);
  const rest: string[] = [];
  for (let i = 0; i < words.length;) {
    let took = 0;
    for (let n = Math.min(PHRASE_MAX_WORDS, words.length - i); n >= 2 && !took; n--) {
      const text = words.slice(i, i + n).join(" ");
      const key = companySquash(text);
      const names = key.length >= PHRASE_MIN_KEY ? byKey.get(key) : undefined;
      if (!names) continue;
      const all = [...names];
      phrases.set(text, {
        keys: [...new Set(all.map((x) => companySquash(x)).filter((k) => k.length >= PHRASE_MIN_KEY))],
        words: all.filter((x) => companySquash(x).length < PHRASE_MIN_KEY && /^[a-z0-9]+$/.test(x)),
      });
      took = n;
    }
    if (took) i += took; else rest.push(words[i++]);
  }
  return { terms: [...phrases.keys(), ...searchTerms(rest.join(" "))], phrases };
}

// One of the company's names, whole: a long name anywhere in the text with
// spacing and punctuation ignored, a short one ("SCA") as a word of its own.
function carriesCompany(text: string, ph: CompanyPhrase): boolean {
  if (!text) return false;
  if (ph.words.some((w) => new RegExp("(^|[^a-z0-9])" + escapeRe(w) + "([^a-z0-9]|$)").test(text))) return true;
  const sq = companySquash(text);
  return ph.keys.some((k) => sq.includes(k));
}

export type SearchExtra = { label: string; text: string };

// The secondary fields of one project record, as lowercased text per source.
// Built once when the portfolio is loaded; the directory itself is not kept.
export function projectSearchExtras(r: any): SearchExtra[] {
  const out: SearchExtra[] = [];
  const add = (label: string, ...parts: unknown[]) => {
    const text = parts.filter((x) => typeof x === "string" && x.trim()).join(" ").toLowerCase();
    if (text) out.push({ label, text });
  };
  const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);
  add("site address", r?.projectAddress);
  add("project manager", r?.projectManager, r?.deputyProjectManager);
  add("related group", r?.relatedGroup);
  add("drive folder", r?.drivePath);
  add("project directory", ...list(r?.directory).flatMap((d) => [d?.company, d?.name]));
  add("team", ...list(r?.teamMembers).map((m) => m?.name));
  return out;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// A term at the start of a word: "gilbane" finds "Gilbane Building Co", and
// "tx" does not find "textile".
export function wordStartMatch(text: string, term: string): boolean {
  return new RegExp("(^|[^a-z0-9])" + escapeRe(term)).test(text);
}

export type ProjectMatch = {
  matched: string[];
  missing: string[];
  primaryHits: number;
  // term → where it matched, for the terms found outside the primary fields.
  matchedOn: Record<string, string>;
};

export function matchProject(p: any, terms: string[], aliasText = "", phrases?: Map<string, CompanyPhrase>): ProjectMatch {
  const hay = aliasText ? projectHaystack(p) + " " + aliasText : projectHaystack(p);
  const extras: SearchExtra[] = Array.isArray(p?.searchExtras) ? p.searchExtras : [];
  const m: ProjectMatch = { matched: [], missing: [], primaryHits: 0, matchedOn: {} };
  for (const t of terms) {
    const ph = phrases?.get(t);
    if (ph) {
      if (carriesCompany(hay, ph)) { m.matched.push(t); m.primaryHits++; continue; }
      const at = extras.find((e) => carriesCompany(e.text, ph));
      if (at) { m.matched.push(t); m.matchedOn[t] = at.label; } else m.missing.push(t);
      continue;
    }
    const alias = AGENCY_ALIASES[t];
    if (hay.includes(t) || (alias && hay.includes(alias))) { m.matched.push(t); m.primaryHits++; continue; }
    const where = extras.find((e) => wordStartMatch(e.text, t));
    if (where) { m.matched.push(t); m.matchedOn[t] = where.label; } else m.missing.push(t);
  }
  return m;
}

export const CLOSE_MATCH_MAX = 5;

export type ProjectSearchResult = {
  // Every term matched. Best first: more terms in the primary fields, then name.
  full: Array<{ project: any; match: ProjectMatch }>;
  // Only when `full` is empty and there are at least two terms.
  close: Array<{ project: any; match: ProjectMatch }>;
  closeTotal: number;
};

export function searchProjectPool(pool: any[], terms: string[], aliasOf?: (p: any) => string, phrases?: Map<string, CompanyPhrase>): ProjectSearchResult {
  if (!terms.length) {
    return { full: pool.map((project) => ({ project, match: { matched: [], missing: [], primaryHits: 0, matchedOn: {} } })), close: [], closeTotal: 0 };
  }
  const all = pool.map((project) => ({ project, match: matchProject(project, terms, aliasOf ? aliasOf(project) : "", phrases) }));
  const byName = (a: any, b: any) => String(a.project.name).localeCompare(String(b.project.name));
  const full = all.filter((r) => r.match.missing.length === 0)
    .sort((a, b) => b.match.primaryHits - a.match.primaryHits || byName(a, b));
  if (full.length || terms.length < 2) return { full, close: [], closeTotal: 0 };
  // At least half the terms, and at least one of them in the primary fields:
  // a project that only shares a directory entry with the query is not close.
  const need = Math.ceil(terms.length / 2);
  const close = all.filter((r) => r.match.matched.length >= need && r.match.primaryHits >= 1)
    .sort((a, b) => b.match.matched.length - a.match.matched.length || b.match.primaryHits - a.match.primaryHits || byName(a, b));
  return { full: [], close: close.slice(0, CLOSE_MATCH_MAX), closeTotal: close.length };
}

// ── Drive folders with no PMS record ─────────────────────────────────────────
// Rows of pms_project_candidates with status 'new'. A folder matches when it
// carries the project number in the query, or every term at the start of a
// word of its number or names.
export const DRIVE_CANDIDATE_MAX = 5;
// A tool was asked for ONE project by number and the PMS has no record of it.
// When the office drive has a folder under that number (a row of
// pms_project_candidates nobody has made a project of), say so: on
// 2026-12-31, 39 of Charlottesville's folders had no record, and every tool
// but search_projects answered only "No project matching", which read as a
// broken connector. It confirms the number the caller typed and the office
// whose drive holds it, never the folder's name. A reference with no number in
// it (a name) gets nothing: search_projects handles names.
// A number with no ".NN" suffix matches a folder with any suffix.
export function driveFolderForMissingNumber(rows: any[], ref: string): { projectNumber: string; team?: string } | null {
  const want = String(ref ?? "").trim().toUpperCase().replace(/\s+/g, "");
  if (!/^[A-Z]{0,6}\d{4,}[A-Z0-9]*(\.\d{1,3})?$/.test(want)) return null;
  const list = Array.isArray(rows) ? rows : [];
  const num = (r: any) => String(r?.project_number || "").trim().toUpperCase();
  const hit = list.find((r) => num(r) === want) ?? (want.includes(".") ? undefined : list.find((r) => num(r).startsWith(want + ".")));
  if (!hit) return null;
  return { projectNumber: num(hit), ...(hit.team ? { team: String(hit.team) } : {}) };
}
export const DRIVE_FOLDER_NO_RECORD_NOTE =
  "The office drive has a folder under this number, but it has NO PMS project record yet, so no PMS connector tool can read it. " +
  "Tell the user exactly that (the connector is working; this job was never set up in the PMS). " +
  "A PMS admin creates the record from the Admin console (Drive discovery).";
// What still works with no record (the user, 2026-12-31: point them at the
// drive and say which skills work). The skills are instructions, so their
// reading and drafting can run on files from the drive; every step that reads
// or writes the PROJECT RECORD cannot. Keep the two lists honest: a skill
// moves to the first only if its work needs nothing from the record.
export const NO_RECORD_WORK_NOTE =
  "WHERE THE FILES ARE: on that office's network drive, under this project number. Open them with a connector that reads the office " +
  "drives if one is available in this chat, or ask the user to upload the files. " +
  "WHAT STILL WORKS from those files, with the result given in the chat only: reviewing a submittal or RFI against the drawings and " +
  "specs (submittal-rfi-review), meeting minutes (meeting-minutes), a design narrative (design-narrative), responses to review " +
  "comments (review-comment-responses), and reading a cost estimate (cost-estimate-review). " +
  "WHAT DOES NOT WORK until the record exists: anything saved to or read from the PMS. No saved review, risk level, RFI or " +
  "submittal log entry, assignment email, filed minutes or QA findings, and no invoice-tracking, project-risk-review or PMS " +
  "Checker, which read the record itself. Say plainly that nothing was saved to the PMS.";

export function matchDriveCandidates(rows: any[], terms: string[], numberToken: string | null): any[] {
  if (!terms.length && !numberToken) return [];
  const num = (numberToken || "").toLowerCase();
  const hits = (Array.isArray(rows) ? rows : []).filter((r) => {
    const number = String(r?.project_number || "").toLowerCase();
    if (num && number.includes(num)) return true;
    const text = [r?.project_number, r?.name_from_folder, r?.folder_name].filter(Boolean).join(" ").toLowerCase();
    return terms.length > 0 && terms.every((t) => wordStartMatch(text, t) || number.includes(t));
  });
  return hits.slice(0, DRIVE_CANDIDATE_MAX).map((r) => ({
    projectNumber: r.project_number, folderName: r.name_from_folder || r.folder_name || null,
    ...(r.team ? { team: r.team } : {}), ...(r.year ? { year: r.year } : {}),
  }));
}
