// caReviewPacket.ts — everything a reviewer needs for ONE RFI or submittal,
// assembled in a single tool call (get_ca_review_packet).
//
// Why: telemetry over 37 Claude reviews showed a median of about 20 calls per
// item, half of them the hunt for material — listing the item's folder level
// by level, reading each attachment, finding the source email, working out
// which sheets and which spec section apply. This module does that hunt once.
//
// It is pure: index.ts injects the fetchers (Graph, Supabase, the PDF reader),
// so the selection and budgeting rules below are tested without a network
// (caReviewPacket.test.mjs). Every part is fail-soft: a fetcher that throws
// becomes a line in `coverage.gaps`, never a failed call. A packet that
// silently lacks the governing spec would be worse than no packet, so what is
// missing is always said.

export type CaKind = "rfi" | "submittal";

export interface PacketFile {
  itemId: string;          // read_document / view_drawing / download_document id
  name: string;
  path: string;            // folder path inside the item folder, e.g. "IN/2026-11-03 RFI 12"
  size?: number | null;
  modified?: string | null;
  webUrl?: string | null;
  ext?: string;
  note?: string;           // said about a file that is listed, not read (a zip archive)
}

import { caRiskSignals, caRiskItemText, caStageEvidence, CA_RISK_NOTE } from "./caRisk.ts";
import { CA_HARDEST_CALL_ASK } from "./caHardestCall.ts";
import { openComplianceRows, CA_COMPLIANCE_ASK, CA_COMPLIANCE_CARRY_NOTE } from "./caCompliance.ts";

export interface FileText {
  totalPages?: number;
  pagesRead?: string;       // "1-12" or "3, 7"
  text?: string;
  truncated?: boolean;
  imageOnlyPages?: number[]; // pages with no text layer: look at them with view_drawing
  note?: string;
  error?: string;
}

export const PACKET_LIMITS = {
  filesListed: 60,
  filesRead: 6,
  charsPerFile: 9000,
  charsAllFiles: 36000,
  pagesPerFile: 12,
  specChars: 12000,
  sheets: 12,
  related: 8,
  issuedReturns: 6,       // other projects' issued returns for the same spec section
  issuedReturnsRead: 3,   // of those, how many cover forms are read into the packet
  issuedReturnChars: 2500,
  threadEmails: 5,         // filed emails on this project that match the item by meaning
  threadItems: 5,          // other log items on this project that match by meaning
  threadSheets: 6,         // other disciplines' sheets for the same level
  openItemsLogChars: 7000, // of the project's Open Items & Design Assumptions Log
  ledgerRows: 10,
};

const TEXT_EXTS = new Set(["pdf", "html", "htm", "msg", "txt", "md", "csv", "docx", "json", "xml"]);
const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "bmp", "tif", "tiff", "webp", "heic"]);

export function extOfName(name: string): string {
  const m = /\.([A-Za-z0-9]{1,8})$/.exec(String(name || ""));
  return m ? m[1].toLowerCase() : "";
}

// The add-in drops a sidecar beside what it files; it is bookkeeping, not evidence.
function isBookkeeping(f: PacketFile): boolean {
  return /^_pms-metadata\.json$/i.test(f.name) || /^thumbs\.db$/i.test(f.name) || /^~\$/.test(f.name);
}

// Lower rank = read first. What the contractor sent (IN) outranks what Setty
// sent back (OUT); a PDF outranks the filed copy of the email; small inline
// images (signature logos) come last and are never read as text.
export function fileRank(f: PacketFile): number {
  const p = ("/" + String(f.path || "") + "/").toLowerCase();
  const ext = f.ext || extOfName(f.name);
  let r = 50;
  if (/\/in\//.test(p)) r = 10;
  else if (/\/out\//.test(p)) r = 70;
  if (ext === "pdf") r += 0;
  else if (ext === "docx") r += 2;
  else if (ext === "html" || ext === "htm" || ext === "msg") r += 4;   // the email itself, filed by the add-in or dragged from Outlook
  else if (TEXT_EXTS.has(ext)) r += 6;
  else r += 20;
  return r;
}

// Which files get their text pulled into the packet, in order, within the caps.
export function pickFilesToRead(files: PacketFile[], limits = PACKET_LIMITS): PacketFile[] {
  return files
    .filter((f) => !isBookkeeping(f) && TEXT_EXTS.has(f.ext || extOfName(f.name)))
    .map((f, i) => ({ f, i, r: fileRank(f) }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .slice(0, limits.filesRead)
    .map((x) => x.f);
}

// Clip one file's text to its own cap and to what is left of the shared budget.
export function clipToBudget(text: string, perFile: number, remaining: number): { text: string; truncated: boolean } {
  const cap = Math.max(0, Math.min(perFile, remaining));
  const t = String(text || "");
  if (t.length <= cap) return { text: t, truncated: false };
  return { text: cap > 0 ? t.slice(0, cap) + "\n…[truncated: read_document for the rest]" : "", truncated: true };
}

// ── Spec sections ────────────────────────────────────────────────────────────
// CSI MasterFormat as people write it: "23 09 23", "230923", "23 09 23.13",
// and the five-digit 1995 form "15950" when it follows the word Section.
const SPEC_SPACED_RE = /\b(\d{2})[ .\-](\d{2})[ .\-](\d{2})(?:\.(\d{2}))?\b/g;
const SPEC_SOLID_RE = /\b(?:spec(?:ification)?(?:\s+section)?|section)\s*#?\s*(\d{6})(?:\.(\d{2}))?\b/gi;
const SPEC_OLD_RE = /\b(?:spec(?:ification)?(?:\s+section)?|section)\s*#?\s*(\d{5})\b/gi;

export function specKeyOf(section: string): string {
  return String(section || "").toUpperCase().replace(/[^0-9A-Z]/g, "");
}

// Sections named by the item: its own specSection field first, then any the
// text mentions. Returned as display strings ("23 09 23"), de-duplicated.
export function specSectionsIn(item: any, texts: string[] = []): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (s: string) => { const k = specKeyOf(s); if (k.length >= 5 && !seen.has(k)) { seen.add(k); out.push(s); } };
  const own = String(item?.specSection || "").trim();
  if (own) add(own);
  for (const raw of texts) {
    const t = String(raw || "");
    let m: RegExpExecArray | null;
    SPEC_SPACED_RE.lastIndex = 0;
    while ((m = SPEC_SPACED_RE.exec(t))) {
      const div = +m[1];
      // Divisions that exist; this also drops most dates (2026-11-24 has a
      // four-digit year and never matches; 11-24-26 would, so require a
      // facility-services or common division and a separator that is a space
      // unless the word Section/Spec sits just before it).
      const before = t.slice(Math.max(0, m.index - 24), m.index).toLowerCase();
      const named = /(spec|section|div)[^a-z]*$/.test(before);
      const spaced = /^\d{2} \d{2} \d{2}/.test(m[0]);
      if (!named && !spaced) continue;
      // Part of a longer run of digit groups (a phone number, a part number).
      if (!named && (/\d[ .\-]$/.test(t.slice(Math.max(0, m.index - 2), m.index)) || /^[ .\-]\d/.test(t.slice(m.index + m[0].length, m.index + m[0].length + 2)))) continue;
      if (div > 48) continue;
      add(`${m[1]} ${m[2]} ${m[3]}${m[4] ? "." + m[4] : ""}`);
    }
    SPEC_SOLID_RE.lastIndex = 0;
    while ((m = SPEC_SOLID_RE.exec(t))) add(`${m[1].slice(0, 2)} ${m[1].slice(2, 4)} ${m[1].slice(4, 6)}${m[2] ? "." + m[2] : ""}`);
    SPEC_OLD_RE.lastIndex = 0;
    while ((m = SPEC_OLD_RE.exec(t))) add(m[1]);
  }
  return out.slice(0, 6);
}

// Match wanted sections to the register's current specifications. A wanted
// "23 09 23" also accepts "23 09 23.13" (a sub-section of it) and the reverse.
export function matchSpecs(wanted: string[], specifications: any[]): Array<{ wanted: string; spec: any | null }> {
  const specs = Array.isArray(specifications) ? specifications : [];
  return wanted.map((w) => {
    const k = specKeyOf(w);
    const exact = specs.find((s) => specKeyOf(s?.section) === k);
    const near = exact || specs.find((s) => { const sk = specKeyOf(s?.section); return sk.length >= 6 && k.length >= 6 && (sk.startsWith(k) || k.startsWith(sk)); });
    return { wanted: w, spec: near || null };
  });
}

// ── A spec the register does not list ────────────────────────────────────────
// Specifications reach the transmittal register only when a set is issued (or
// logged) through the transmittal tool. Jobs issued before it have their spec
// sections on file in Outgoing and none on the register, so the review ran
// "against the drawings only". For a section the register does not list, the
// packet reads the section's own file from the file index instead: a file in
// an OUTGOING set whose name starts with the section number, from the newest
// set that has one. It is found by name, so the row says `inferred` and a gap
// tells the reviewer to check no later addendum revised it. Never a file from
// a submittal folder ("220523-001-0 Response.pdf" starts with the same digits).
// "exact": the same section, sub-section included. "near": the section without
// a sub-section where one was asked for, or the reverse (the rule matchSpecs
// uses for the register). A DIFFERENT sub-section ("23 09 23.13" for a wanted
// "23 09 23.23") is another section and never matches.
export function specFileMatch(name: string, wanted: string): "exact" | "near" | null {
  const k = specKeyOf(wanted).replace(/\D/g, "");
  if (k.length !== 5 && k.length < 6) return null;
  const n = String(name || "").replace(/^\s*(?:spec(?:ification)?\s+)?(?:section\s+)?/i, "");
  if (k.length === 5) return /^(\d{5})(?!\d)(?!\s*-\s*\d)/.exec(n)?.[1] === k ? "exact" : null;
  const m = /^(\d{2})[\s._-]?(\d{2})[\s._-]?(\d{2})(?:\.(\d{2}))?(?!\d)(?!\s*-\s*\d)/.exec(n);
  if (!m || m[1] + m[2] + m[3] !== k.slice(0, 6)) return null;
  const wantSub = k.slice(6, 8), fileSub = m[4] || "";
  if (wantSub === fileSub) return "exact";
  return wantSub && fileSub ? null : "near";
}
export function specFileLeads(name: string, wanted: string): boolean { return specFileMatch(name, wanted) !== null; }
const SPEC_FILE_EXT_RANK: Record<string, number> = { pdf: 0, docx: 1, doc: 2 };
export function pickSpecFile(rows: any[], wanted: string): { row: any; setName: string | null; setDate: string | null; olderSets: number } | null {
  const setDateOf = (r: any) => String(r?.set_date || "").slice(0, 10) || (/(\d{4}-\d{2}-\d{2})/.exec(String(r?.folder_path || ""))?.[1] ?? "");
  const ok = (Array.isArray(rows) ? rows : []).filter((r) =>
    r && String(r.area || "") === "Outgoing" && String(r.ext || "").toLowerCase() in SPEC_FILE_EXT_RANK && specFileLeads(r.name, wanted) && setDateOf(r));
  if (!ok.length) return null;
  const isDrive = (r: any) => /^az:/i.test(String(r.item_id || "")) ? 1 : 0;
  // The section itself before its parent or a sub-section of it, whatever the dates.
  const near = (r: any) => specFileMatch(r.name, wanted) === "exact" ? 0 : 1;
  ok.sort((a, b) => near(a) - near(b) || setDateOf(b).localeCompare(setDateOf(a)) ||
    SPEC_FILE_EXT_RANK[String(a.ext).toLowerCase()] - SPEC_FILE_EXT_RANK[String(b.ext).toLowerCase()] ||
    isDrive(a) - isDrive(b) || String(a.name).length - String(b.name).length);
  const best = ok[0];
  const olderSets = new Set(ok.filter((r) => near(r) === near(best)).map(setDateOf)).size - 1;
  return { row: best, setName: best.set_name ? String(best.set_name) : null, setDate: setDateOf(best), olderSets };
}

// ── Issued returns on the office drive, as precedent ─────────────────────────
// The office files every submittal return as "<number> Response MMDDYYYY.pdf"
// in the item's folder under CA (portalReturnDoc.js makes the same name), and
// the number starts with the spec section: "232116-003-0 Response
// 12172026.pdf". On 2026-12-23 the file index held about 55,000 such PDFs,
// most on projects with no log in the PMS at all. For a submittal under
// review, the returns other projects issued for the SAME section are the
// nearest thing to "how did we answer this before": page 1 is Setty's form
// with the action and the review comments.
// Found by file name only. It says what was issued on another job with
// another spec and another contractor: a lead to read, never text to copy.
export interface IssuedReturnName { section: string; number: string; issued: string | null }
export function issuedReturnName(name: string): IssuedReturnName | null {
  const m = /^\W*((\d{2})[\s.]?(\d{2})[\s.]?(\d{2})(?:\.(\d{2}))?|\d{5})((?:\s*-\s*[A-Za-z0-9]{1,4}){1,3})\b[^\/]*?\bResponse\b[\s_-]*(\d{8}|\d{6})?/i.exec(String(name || ""));
  if (!m || !/\.pdf$/i.test(String(name))) return null;
  const section = m[2] ? m[2] + m[3] + m[4] + (m[5] || "") : m[1];
  const d = m[7] || "";
  let issued: string | null = null;
  if (d.length === 8 || d.length === 6) {
    const mm = +d.slice(0, 2), dd = +d.slice(2, 4), yy = d.length === 8 ? +d.slice(4) : 2000 + +d.slice(4);
    if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31 && yy >= 2000 && yy <= 2100) issued = `${yy}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
  }
  return { section, number: (section + m[6]).replace(/\s+/g, ""), issued };
}
// rows: file-index rows {item_id, name, folder_path, project_number, modified_at, size_bytes}
// the caller may see. Same section (sub-section included when the submittal
// names one), another project, one row per submittal (its newest return), at
// most two per project, newest first.
export function pickIssuedReturns(rows: any[], o: { section: string; ownProject: string; limit?: number }): any[] {
  const want = specKeyOf(o.section).replace(/\D/g, "");
  if (want.length !== 5 && want.length < 6) return [];
  const own = String(o.ownProject || "").trim().toLowerCase();
  const best = new Map<string, any>();
  for (const r of (Array.isArray(rows) ? rows : [])) {
    const n = issuedReturnName(r?.name);
    const project = String(r?.project_number || "").trim();
    if (!n || !project || project.toLowerCase() === own) continue;
    if (want.length === 5 ? n.section !== want : (n.section.slice(0, 6) !== want.slice(0, 6) || (want.length > 6 && n.section.length > 6 && n.section !== want))) continue;
    const when = n.issued || String(r.modified_at || "").slice(0, 10) || "";
    const key = project.toLowerCase() + "|" + n.number.replace(/-\d+$/, "");
    const row = { project, number: n.number, issued: when || null, filename: String(r.name), folder: String(r.folder_path || "") || null, itemId: String(r.item_id), size: r.size_bytes ?? null };
    const have = best.get(key);
    if (!have || String(row.issued || "") > String(have.issued || "")) best.set(key, row);
  }
  const perProject = new Map<string, number>();
  const out: any[] = [];
  for (const row of [...best.values()].sort((a, b) => String(b.issued || "").localeCompare(String(a.issued || "")) || a.filename.localeCompare(b.filename))) {
    const k = row.project.toLowerCase(), c = perProject.get(k) || 0;
    if (c >= 2) continue;
    perProject.set(k, c + 1);
    out.push(row);
    if (out.length >= (o.limit ?? PACKET_LIMITS.issuedReturns)) break;
  }
  return out;
}
export const ISSUED_PRECEDENT_NOTE =
  "Returns Setty issued on OTHER projects for the same spec section, found by file name on the office drive. " +
  "Another job, another spec and another contractor: use them to see what the office usually checks and how it words a comment, " +
  "never as the answer for this submittal, and never quote one to the contractor. read_document {itemId} opens a whole file.";

// ── The project thread ───────────────────────────────────────────────────────
// What the project already knows about this subject, beyond the item's own
// folder: filed emails and other log items that are about the same thing
// (matched by meaning, so a different word for the same part still finds it),
// and the other disciplines' sheets for the same level. A person reviewing a
// sprinkler submittal rarely opens the reflected ceiling plan; the packet puts
// it in front of the review (the user's observation, 2026-12-23).
export function threadQuery(item: any, type: CaKind, itemTexts: Array<[string, string]>): string {
  const subject = String(item?.title || (type === "submittal" ? item?.description : "") || "").replace(/\s+/g, " ").trim();
  const body = itemTexts.filter(([f]) => f === "question" || f === "description").map(([, t]) => String(t || "")).join(" ")
    // the routing text the search index also leaves out (20261223150000)
    .replace(/NOTE:\s*Received \d+ files? from Procore[\s\S]{0,200}?not shown in Newforma\./gi, " ")
    .replace(/(Team,\s*)?(Please review by\s+[0-9/.-]+\.?\s*)?Please Note:[\s\S]*$/i, " ")
    .replace(/\s+/g, " ").trim();
  const q = [subject, body && body !== subject ? body.slice(0, 400) : ""].filter(Boolean).join(". ");
  return q.length >= 8 ? q : "";
}
// rows: search_project_emails rows (one per exchange, best first).
export function pickThreadEmails(rows: any[], o: { sourceRecordId?: string | null; limit?: number }): any[] {
  const skip = String(o.sourceRecordId || "").trim();
  const seen = new Set<string>();
  const out: any[] = [];
  for (const r of (Array.isArray(rows) ? rows : [])) {
    const id = String(r?.best_record_id || r?.record_id || "").trim();
    if (!id || seen.has(id) || (skip && (id === skip || String(r.record_id || "") === skip))) continue;
    seen.add(id);
    out.push({
      recordId: id, subject: r.subject || null, from: [r.from_name, r.from_address].filter(Boolean).join(" ") || null,
      date: r.email_date ? String(r.email_date).slice(0, 10) : null, direction: r.direction || null,
      ...(Number(r.thread_count) > 1 ? { messagesInExchange: Number(r.thread_count) } : {}),
      snippet: String(r.snippet || r.preview || "").replace(/\s+/g, " ").trim().slice(0, 300),
      ...(typeof r.similarity === "number" ? { similarity: Math.round(r.similarity * 1000) / 1000 } : {}),
      ...(r.keyword_hit === false ? { keywordHit: false } : {}),
    });
    if (out.length >= (o.limit ?? PACKET_LIMITS.threadEmails)) break;
  }
  return out;
}
// items: caRowToItem rows for this project. Drops the item itself and what
// `related` already lists.
export function pickThreadItems(items: any[], o: { type: CaKind; number: string; related?: any[]; limit?: number }): any[] {
  const norm = (t: unknown, n: unknown) => String(t || "") + "|" + String(n || "").trim().toUpperCase();
  const skip = new Set<string>([norm(o.type, o.number), ...(o.related || []).map((r) => norm(r?.type, r?.number))]);
  const out: any[] = [];
  for (const r of (Array.isArray(items) ? items : [])) {
    const k = norm(r?.type, r?.number);
    if (!r?.number || skip.has(k)) continue;
    skip.add(k);
    const { rank: _rank, project: _project, ...row } = r;
    out.push(row);
    if (out.length >= (o.limit ?? PACKET_LIMITS.threadItems)) break;
  }
  return out;
}
// The level a plan sheet covers, from its title: "Second Floor Plan" -> "2",
// "LEVEL 02 - HVAC" -> "2", "Roof Plan" -> "ROOF". Null for a title that names
// none (details, schedules, risers) or names a range.
const LEVEL_WORDS: Record<string, string> = { ground: "1", first: "1", second: "2", third: "3", fourth: "4", fifth: "5", sixth: "6", seventh: "7", eighth: "8", ninth: "9", tenth: "10" };
export function sheetLevelKey(title: unknown): string | null {
  const t = String(title || "").toLowerCase();
  if (!t || /\b(thru|through|typical)\b|\d\s*(?:-|to|&|and)\s*\d/.test(t)) return null;
  if (/\bsub[\s-]?cellar\b/.test(t)) return "SUBCELLAR";
  if (/\b(cellar|basement)\b/.test(t)) return "CELLAR";
  if (/\bpenthouse\b/.test(t)) return "PENTHOUSE";
  if (/\bmezzanine\b/.test(t)) return "MEZZANINE";
  let m = /\b(ground|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)\s+(?:floor|level)\b/.exec(t);
  if (m) return LEVEL_WORDS[m[1]];
  m = /\b(\d{1,2})(?:st|nd|rd|th)\s+(?:floor|level)\b/.exec(t) || /\b(?:floor|level)\s+0?(\d{1,2})\b/.exec(t);
  if (m) return String(+m[1]);
  if (/\broof\b/.test(t)) return "ROOF";
  return null;
}
// The part of the building a plan covers, when its title names one: "GROUND
// FLOOR PLAN - EAST WING" -> "EAST". A project split into wings draws each
// level once per wing, and the west wing's plan says nothing about an item on
// the east wing (SAPX196006.00 RFI-135, the first live packet, 2026-12-23).
// Every area the title names: "EAST WING & WEST WING" is both, and a plan
// that covers the item's wing among others is still the item's plan.
export function sheetAreaKeys(title: unknown): string[] {
  const t = String(title || "").toLowerCase();
  const out = new Set<string>();
  // "east wing", and "east & west wings" / "east and west wing"
  for (const m of t.matchAll(/\b(north|south|east|west|central|center)\b(?=(?:\s*(?:&|and|,|\/)\s*(?:north|south|east|west|central|center)\b)*\s+(?:wings?|towers?|buildings?|sides?)\b)/g)) out.add((m[1] === "center" ? "central" : m[1]).toUpperCase());
  for (const m of t.matchAll(/\b(?:wing|tower|building|bldg\.?|area|zone|part)s?\s+([a-z]|\d{1,2})\b(?:\s*(?:&|and|,|\/)\s*([a-z]|\d{1,2})\b)?/g)) { out.add(m[1].toUpperCase()); if (m[2]) out.add(m[2].toUpperCase()); }
  if (/\bcommons\b/.test(t)) out.add("COMMONS");
  return [...out];
}
export function sheetAreaKey(title: unknown): string | null { return sheetAreaKeys(title)[0] ?? null; }
// Which other disciplines' plans a reviewer of this discipline should have
// open. Architectural first for every trade: walls, ceilings and ratings.
const COMPANION_PREFIXES: Record<string, string[]> = {
  "fire protection": ["A", "M", "E", "P"], "fire alarm": ["A", "E", "M"],
  plumbing: ["A", "S", "M", "FP"], mechanical: ["A", "S", "E", "P"], electrical: ["A", "M", "P"],
};
const sheetPrefix = (sheetNo: unknown) => (/^[A-Z]{1,3}/.exec(String(sheetNo || "").toUpperCase().replace(/[^A-Z0-9]/g, "")) || [""])[0];
const DISCIPLINE_OF_PREFIX: Record<string, string> = { FP: "fire protection", F: "fire protection", SP: "fire protection", FA: "fire alarm", P: "plumbing", M: "mechanical", H: "mechanical", E: "electrical" };
export function crossDisciplineSheets(matched: any[], current: Map<string, any>, discipline: unknown, project: string, limit = PACKET_LIMITS.threadSheets): any[] {
  // level (and wing, when the title names one) -> the matched sheet that names it
  const levels = new Map<string, string>();
  const areasAt = new Map<string, Set<string>>();   // level -> the wings the item's sheets cover there
  for (const s of (matched || [])) {
    const k = sheetLevelKey(s?.title);
    if (!k) continue;
    if (!levels.has(k)) levels.set(k, String(s.sheet));
    for (const area of sheetAreaKeys(s?.title)) areasAt.set(k, (areasAt.get(k) || new Set()).add(area));
  }
  if (!levels.size || !current?.size) return [];
  const ownPrefixes = new Set((matched || []).map((s) => sheetPrefix(s?.sheet)).filter(Boolean));
  const named = String(discipline || "").trim().toLowerCase();
  const disc = COMPANION_PREFIXES[named] ? named : (DISCIPLINE_OF_PREFIX[[...ownPrefixes][0] || ""] || "");
  const want = COMPANION_PREFIXES[disc] || ["A"];
  const have = new Set((matched || []).map((s) => String(s?.sheet || "").toUpperCase().replace(/[^A-Z0-9]/g, "")));
  const rows: Array<{ row: any; score: number }> = [];
  for (const [key, s] of current) {
    const prefix = sheetPrefix(s?.sheetNo || key);
    const at = want.indexOf(prefix);
    const level = sheetLevelKey(s?.title);
    if (at < 0 || ownPrefixes.has(prefix) || !level || !levels.has(level) || have.has(String(key))) continue;
    const title = String(s.title || "");
    // Another wing's plan of the same level is not this item's.
    const areas = sheetAreaKeys(title), mine = areasAt.get(level);
    if (areas.length && mine && !areas.some((x) => mine.has(x))) continue;
    if (/\b(detail|schedule|riser|diagram|legend|notes?|section|elevation|demolition|removal)s?\b/i.test(title)) continue;
    // A ceiling plan matters most to what hangs from it.
    const ceiling = /ceiling|rcp/i.test(title) ? 0 : 1;
    rows.push({
      score: at * 10 + ceiling,
      row: { sheet: s.sheetNo || key, title, currentRevision: s.revision ?? null, why: `same level as ${levels.get(level)}`, view: { projectNumber: project, sheet: s.sheetNo || key } },
    });
  }
  return rows.sort((a, b) => a.score - b.score || String(a.row.sheet).localeCompare(String(b.row.sheet))).slice(0, limit).map((x) => x.row);
}
// The project's Open Items & Design Assumptions Log: one workbook per project,
// re-issued with each submission and renamed by hand ("..._OpenItems_Log_
// Issue01_2026-12-15.xlsx", "... Open Items Log 2026-12-10REv2.xlsx",
// "260415_BWI 134 Open Items Log.xlsx"). It is the written record of what the
// design assumed and what it was waiting on, which is exactly what a submittal
// or an RFI answer can quietly contradict (the user, 2026-12-23).
// A workbook only: "Design Assumptions.docx" in a calc folder is a different
// thing (load inputs), and a PDF is a printed copy of a log already found.
export function isOpenItemsLogName(name: unknown): boolean {
  const n = String(name || "");
  return /\.xls[xm]?$/i.test(n) && !/^~\$/.test(n) && (/open[\s_-]*items?/i.test(n) || /assumptions?[\s_-]*log/i.test(n));
}
// What the name says about how new it is: the issue number, a date (ISO, or
// the YYMMDD the regional offices lead with) and the revision.
export function openItemsLogStamp(name: unknown): { issue: number; date: string; rev: number } {
  const n = String(name || "");
  const issue = +((/issue[\s_-]*(\d{1,3})/i.exec(n) || [])[1] || 0);
  // "Rev3", "_Rev2", "15Rev3", "REv2", "Revision 4": anything but a letter may come before it ("_" is a word character, so \b would miss "_Rev2").
  const rev = +((/(?:^|[^a-z])rev(?:ision)?[\s._-]*(\d{1,3})/i.exec(n) || [])[1] || 0);
  let date = "";
  let m = /(20\d{2})[-_.](\d{2})[-_.](\d{2})/.exec(n);
  if (m) date = `${m[1]}-${m[2]}-${m[3]}`;
  else if ((m = /^(\d{2})(\d{2})(\d{2})[\s_-]/.exec(n)) && +m[2] >= 1 && +m[2] <= 12 && +m[3] >= 1 && +m[3] <= 31) date = `20${m[1]}-${m[2]}-${m[3]}`;
  return { issue, date, rev };
}
// rows: file-index rows of the project {item_id, name, folder_path, modified_at,
// size_bytes, web_url}. The latest log: highest issue, then the newest date
// (in the name, else the file's), then the highest revision; a copy filed
// under the project's own folders before one attached to an email.
export function pickOpenItemsLog(rows: any[]): { log: any; others: number } | null {
  const cands = (Array.isArray(rows) ? rows : []).filter((r) => r?.item_id && isOpenItemsLogName(r.name)).map((r) => {
    const st = openItemsLogStamp(r.name);
    return { r, st, date: st.date || String(r.modified_at || "").slice(0, 10), copy: /(^|\/)(emails?|incoming|[^\/]*_incoming)(\/|$)/i.test(String(r.folder_path || "")) ? 1 : 0 };
  });
  if (!cands.length) return null;
  cands.sort((a, b) => b.st.issue - a.st.issue || b.date.localeCompare(a.date) || b.st.rev - a.st.rev || a.copy - b.copy ||
    String(b.r.modified_at || "").localeCompare(String(a.r.modified_at || "")));
  const { r, st, date } = cands[0];
  return {
    log: { filename: String(r.name), folder: String(r.folder_path || "") || null, itemId: String(r.item_id), ...(r.web_url ? { webUrl: r.web_url } : {}),
      ...(st.issue ? { issue: st.issue } : {}), ...(st.rev ? { revision: st.rev } : {}), dated: date || null, size: r.size_bytes ?? null },
    others: new Set(cands.slice(1).map((c) => String(c.r.name).toLowerCase())).size,
  };
}
export const OPEN_ITEMS_LOG_NOTE =
  "The project's Open Items & Design Assumptions Log, the newest copy by its name: what the design ASSUMED and what it was still waiting on. " +
  "Check this item against it. A submittal or an answer that contradicts a stated assumption, or that settles an open item, is worth a line in the " +
  "internal notes naming the log row (its r-number), and a red flag when it changes a size, a load or a scope. An open item this item depends on " +
  "is not settled by this review: say it is open. Read-only: never edit, re-issue or renumber the log. Internal: do not quote it to the contractor.";

export const PROJECT_THREAD_NOTE =
  "What this project already holds on the subject. Emails and items are matched by MEANING, so read one before relying on it " +
  "(read_email {recordId}, read_rfi_submittal); a row with keywordHit:false shares none of the item's words. " +
  "An email may record a decision, an owner preference or a promise Setty made: the answer must not contradict it, and where it " +
  "does, say so in the internal notes. otherDisciplineSheets are the same level on the other trades' drawings: look at them " +
  "(view_drawing) for the RIPPLE EFFECTS of this item, i.e. what else changes if it is accepted as submitted or answered as drafted: " +
  "a clash, a rated wall or ceiling it runs into, a power or control connection, a support or an access clearance. " +
  "Name each one checked in the internal notes, and each one that could not be checked. Internal: never quote an email to the contractor.";

// ── Firm default responses ───────────────────────────────────────────────────
// The submittal-standards folders in the templates project ("Electrical
// Submittal Standards" today; see isSubmittalStandardsFolder) hold the
// firm's standing review notes, one Word file per spec section, named with the
// section number ("262416 Panelboards.docx", "260573 & 260574 Short Circuit
// ….docx") or, where no single section applies, with the equipment
// ("Switchboard.docx"). A submittal is matched by section number first; when
// several files share the number (the O&M manual set), by the words of the
// file name that the submittal's own text contains; and only when no number
// matches, by equipment name alone. Last, a discipline's general notes
// ("Division 22 Plumbing General Notes.docx", defaultFileDivision) answer for
// any section of that division that has no file of its own.
// A folder of standing submittal notes, by name: "<Discipline> Submittal
// Standards" (where the electrical set is filed) or "Submittal Default
// Responses". A new discipline's folder named the same way is picked up
// without a code change.
export function isSubmittalStandardsFolder(name: unknown): boolean {
  return /submittal\s+(?:standards?|default\s+responses?)/i.test(String(name || ""));
}
const DEFAULT_NAME_STOP = new Set(["and", "for", "the", "with", "system", "systems", "docx", "doc", "manual", "manuals"]);
// Plural-insensitive: "devices" and "device", "switches" and "switch".
const stem = (w: string) => { const x = w.toLowerCase(); return /(?:ch|sh|x|ss)es$/.test(x) ? x.slice(0, -2) : x.replace(/s$/, ""); };

export function defaultFileSections(name: string): string[] {
  // Section numbers lead the name; a later number is a model or a date.
  const head = String(name || "").split(/[A-Za-z]{3,}/)[0] || "";
  return [...head.matchAll(/(?<!\d)(\d{6})(?!\d)/g)].map((m) => m[1]);
}
// A file that holds one discipline's standing notes for every section of its
// spec division: "Division 22 Plumbing General Notes.docx". Used only when no
// file is named for the section or the equipment (plumbing, fire protection
// and mechanical returns carry one list per discipline; electrical has a file
// per section). Returns the two digits, or "".
export function defaultFileDivision(name: string): string {
  const m = /^\s*div(?:ision)?\.?\s*(\d{2})(?!\d)/i.exec(String(name || ""));
  return m ? m[1] : "";
}
export function defaultFileWords(name: string): string[] {
  const base = String(name || "").replace(/\.[A-Za-z0-9]+$/, "");
  return [...new Set((base.match(/[A-Za-z]{3,}/g) || []).map(stem).filter((w) => !DEFAULT_NAME_STOP.has(w)))];
}

export function matchDefaultResponses<T extends { name: string }>(files: T[], item: any, max = 3): Array<{ file: T; matchedOn: string }> {
  const list = (Array.isArray(files) ? files : []).filter((f) => f && /\.docx?$/i.test(f.name));
  const text = [item?.title, item?.description, item?.fullDescription, item?.specSection].map((x) => String(x || "").replace(/<[^>]+>/g, " ")).join(" ");
  const have = new Set((text.match(/[A-Za-z]{3,}/g) || []).map(stem));
  const overlap = (f: T) => { const w = defaultFileWords(f.name); return { w, hit: w.filter((x) => have.has(x)).length }; };
  const want = specKeyOf(item?.specSection || "").slice(0, 6);
  if (/^\d{6}$/.test(want)) {
    const same = list.filter((f) => defaultFileSections(f.name).includes(want));
    if (same.length === 1) return [{ file: same[0], matchedOn: "spec section " + want }];
    if (same.length > 1) {
      // Several files for one section: the ones whose names the submittal's
      // text speaks to, else the general one (the shortest name).
      const scored = same.map((f) => ({ f, ...overlap(f) })).sort((a, b) => b.hit - a.hit || a.f.name.length - b.f.name.length);
      const best = scored.filter((x) => x.hit > 0 && x.hit === scored[0].hit);
      const general = [...same].sort((a, b) => a.name.length - b.name.length)[0];
      const picked = best.length ? best.map((x) => x.f) : [general];
      if (best.length && !picked.includes(general)) picked.push(general);
      return picked.slice(0, max).map((f) => ({ file: f, matchedOn: "spec section " + want + (f === general && best.length ? " (general notes)" : best.length ? " and the description" : " (general notes)") }));
    }
  }
  // No file carries the section number: a file named for the equipment, when
  // every word of its name appears in the submittal's own text.
  const byName = list.filter((f) => !defaultFileSections(f.name).length && !defaultFileDivision(f.name))
    .map((f) => ({ f, ...overlap(f) })).filter((x) => x.w.length > 0 && x.hit === x.w.length)
    .sort((a, b) => b.hit - a.hit).slice(0, max)
    .map((x) => ({ file: x.f, matchedOn: "equipment name" }));
  if (byName.length) return byName;
  // Nothing more specific: the discipline's general notes for the division
  // the section is in. Never guessed without a section number.
  const div = /^\d{6}$/.test(want) ? want.slice(0, 2) : "";
  return div ? list.filter((f) => defaultFileDivision(f.name) === div).slice(0, 1)
    .map((f) => ({ file: f, matchedOn: "spec division " + div + " (the discipline's general notes)" })) : [];
}

export const DEFAULT_RESPONSE_NOTE =
  "The firm's standing review notes for this kind of submittal: a starting point, not the review. Keep only the " +
  "lines that apply to what was actually submitted, and check each against the cut sheet and the spec. Text in " +
  "parentheses such as \"(Reminder to check.)\" and scope tags such as \"(Base Building)\" are notes to the " +
  "reviewer: act on them, never send them to the contractor. The stamp named in the file is the usual outcome, " +
  "not a decision: the stamp follows from what you find.";

// ── Related items ────────────────────────────────────────────────────────────
// "121.1" follows "121"; "23 22 16-2.0" resubmits "23 22 16-1.0". The family
// root is the number with a trailing revision part removed.
export function caFamilyRoot(number: unknown): string {
  const n = String(number || "").trim().toUpperCase();
  const m = /^(.*?\d)(?:[.\-_ ]R?\d{1,2}(?:\.\d)?)$/.exec(n);
  return (m ? m[1] : n).replace(/\s+/g, " ");
}

// A portal numbers a row its own way ("SUB-203") and keeps the spec-based
// number in the subject ("230900-001-000 – Temperature Control System"). The
// key is spec section + sequence, without the revision, read from either.
export function caSpecSeqKeys(x: any): string[] {
  const keys = new Set<string>();
  for (const text of [x?.number, x?.title, x?.description]) {
    const re = /(?<![\d.\-])(\d{2} ?\d{2} ?\d{2}(?:\.\d+)?) ?- ?0*(\d{1,3})(?!\d)/g;
    for (const m of String(text || "").matchAll(re)) keys.add(m[1].replace(/ /g, "") + "|" + m[2]);
  }
  return [...keys];
}

export const RESUBMITTAL_NOTE =
  "This is a resubmittal: what is being checked is whether the earlier comments were answered. Get EVERY comment from the " +
  "earlier round (read_rfi_submittal with that row's project and number, and the return PDF in its folder or on the drive), " +
  "then list each one in internalNotes as addressed, partly addressed or not addressed, with where you looked. " +
  "Carry the ones still open into the suggested response. If most of them are not addressed, suggest Rejected rather than Revise and Resubmit, and say which. New material beyond the earlier comments is listed separately: " +
  "it takes its own review time. If the earlier comments cannot be found, say that in the coverage note; never imply they were checked.";

// `siblings` are the other records of the same job (Related Projects). Only an
// earlier or later round of THIS submittal is taken from them.
export function relatedItems(project: any, item: any, type: CaKind, sheetKeys: string[] = [], limits = PACKET_LIMITS, siblings: any[] = []): any[] {
  const out: Array<{ row: any; score: number }> = [];
  const root = caFamilyRoot(item?.number);
  const spec = specKeyOf(item?.specSection || "");
  const sheets = new Set(sheetKeys);
  const specSeq = new Set(type === "submittal" ? caSpecSeqKeys(item) : []);
  const sameSpecSeq = (x: any) => caSpecSeqKeys(x).some((k) => specSeq.has(k));
  const ROUND = "earlier or later submission of this submittal";
  const visit = (x: any, kind: CaKind, from: string | null = null) => {
    if (!x || x === item || (x.id && x.id === item?.id)) return;
    let why = "";
    let score = 0;
    if (from) { if (kind === type && sameSpecSeq(x)) { why = ROUND; score = 100; } }
    else if (kind === type && root && caFamilyRoot(x.number) === root && String(x.number) !== String(item?.number)) { why = kind === "rfi" ? "follow-up / earlier round of this RFI" : ROUND; score = 100; }
    else if (kind === "submittal" && type === "submittal" && sameSpecSeq(x)) { why = ROUND; score = 100; }
    else if (kind === "submittal" && type === "submittal" && spec && specKeyOf(x.specSection || "") === spec) { why = "same spec section"; score = 60; }
    else if (sheets.size) {
      const refs = (Array.isArray(x.sheetRefs) ? x.sheetRefs : []).filter((r: any) => r && r.status === "confirmed").map((r: any) => String(r.sheet || "").toUpperCase().replace(/[^A-Z0-9]/g, ""));
      const hit = refs.find((r: string) => sheets.has(r));
      if (hit) { why = "refers to the same sheet (" + hit + ")"; score = 40; }
    }
    if (!why) return;
    const answer = String(x.response || x.comments || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    // An earlier round's saved matrix: the rows its review left open are what
    // this round has to answer (caCompliance.ts).
    const open = why === ROUND ? openComplianceRows(x.aiReview?.compliance) : [];
    out.push({
      score,
      row: {
        type: kind, ...(from ? { project: from } : {}), number: x.number, subject: x.title || String(x.description || "").slice(0, 100) || null,
        status: x.status || null, ...(x.stamp && x.stamp !== "—" ? { stamp: x.stamp } : {}),
        closed: x.dateResponded || x.dateReturned || null, why,
        ...(answer ? { answer: answer.slice(0, 400) + (answer.length > 400 ? "…" : "") } : {}),
        ...(open.length ? { openRequirements: open } : {}),
      },
    });
  };
  for (const r of (project?.rfis ?? [])) visit(r, "rfi");
  for (const s of (project?.submittals ?? [])) visit(s, "submittal");
  for (const sib of siblings) {
    const from = String(sib?.projectNumber || sib?.name || "related project");
    for (const s of (sib?.submittals ?? [])) visit(s, "submittal", from);
  }
  return out.sort((a, b) => b.score - a.score || String(b.row.closed || "").localeCompare(String(a.row.closed || ""))).slice(0, limits.related).map((x) => x.row);
}

// ── Sheets ───────────────────────────────────────────────────────────────────
export interface SheetToken { sheet: string; discipline: string; spaceSeparated: boolean; field: string; snippet: string }

// Merge the sheets a person confirmed on the item with the ones its text
// names, keep those the current set or the drawing index knows, and attach the
// current revision. `current` maps a canonical key ("E201") to the register's
// current entry; `indexed` to a drawing-index row {page, itemId, title, …}.
export function resolveSheets(
  confirmed: Array<{ sheet: string; discipline?: string }>,
  tokens: SheetToken[],
  current: Map<string, any>,
  indexed: Map<string, any>,
  project: string,
  limits = PACKET_LIMITS,
): { sheets: any[]; unresolved: string[] } {
  const keyOf = (s: string) => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const rows = new Map<string, any>();
  const unresolved: string[] = [];
  const put = (key: string, display: string, source: string, snippet?: string, field?: string) => {
    const cur = current.get(key);
    const idx = indexed.get(key);
    if (!cur && !idx) { if (source === "confirmed" && !unresolved.includes(display)) unresolved.push(display); else if (source !== "confirmed") return; }
    const have = rows.get(key);
    if (have) { if (source === "confirmed") have.confirmedByPerson = true; return; }
    rows.set(key, {
      sheet: (cur && cur.sheetNo) || (idx && idx.sheetNo) || display,
      ...(cur?.title || idx?.title ? { title: cur?.title || idx?.title } : {}),
      source: source === "confirmed" ? "confirmed on the item" : "named in the " + (field || "text"),
      ...(source === "confirmed" ? { confirmedByPerson: true } : {}),
      ...(snippet ? { snippet } : {}),
      ...(cur ? { currentRevision: cur.revision ?? null, revisionDate: cur.revisionDate ?? null, issuedIn: cur.issuedIn ?? null } : {}),
      ...(cur?.webUrl || idx?.webUrl ? { webUrl: cur?.webUrl || idx?.webUrl } : {}),
      inCurrentSet: !!cur,
      // Ready-made arguments: paste into view_drawing to see the sheet.
      ...(cur || idx ? { view: { projectNumber: project, sheet: (cur && cur.sheetNo) || (idx && idx.sheetNo) || display } } : {}),
    });
  };
  for (const c of confirmed) put(keyOf(c.sheet), String(c.sheet), "confirmed");
  for (const t of tokens) put(keyOf(t.sheet), t.sheet, "text", t.snippet, t.field);
  const all = [...rows.values()];
  return { sheets: all.slice(0, limits.sheets), unresolved };
}

// ── Where the item's files come from ─────────────────────────────────────────
export type PacketListing = { files: PacketFile[]; folderUrl?: string | null; note?: string; truncated?: boolean; sourceNote?: string };
// A refusal that must not be answered by looking somewhere else: the caller
// may not see the folder.
export class PacketListingDenied extends Error {}
const NO_FOLDER_NOTE = "The record has no SharePoint folder, so no attachments are filed with it. The contractor's files may be on the source email or still in the portal: ask before reviewing.";
// The record's SharePoint folder first. When that link fails or the folder is
// empty, the item's folder on the office drive, and the packet says so
// (`sourceNote`). Before this, a record with a dead link got no files at all
// while its drive folder held the whole submittal (SAPX196006.00
// 260533-021-0, 2026-12-21). `sharePoint` is null when the record has no
// link; `drive` resolves to null when the project has no drive.
//
// A folder that holds only the PMS sidecar counts as holding nothing. The PMS
// and the Outlook pane write _pms-metadata.json when they create a folder, so
// a folder nobody filed into still listed "1 filed file" and the drive was
// never asked: SAPX196006.00 RFI-327, RFI-332 and RFI-336 returned no
// attachment and no warning while each had its files on the drive (2026-12-21).
const PACKET_NOISE_NAMES = new Set(["_pms-metadata.json", "thumbs.db", "desktop.ini", ".ds_store"]);
export function isPacketDocument(f: { name?: string | null }): boolean {
  return !PACKET_NOISE_NAMES.has(String(f?.name ?? "").trim().toLowerCase());
}
function documentsOnly(l: PacketListing): PacketListing {
  const files = l.files.filter(isPacketDocument);
  return files.length === l.files.length ? l : { ...l, files };
}
export async function listPacketFiles(o: {
  sharePoint: (() => Promise<PacketListing>) | null;
  drive: () => Promise<PacketListing | null>;
}): Promise<PacketListing> {
  if (!o.sharePoint) {
    const d = await o.drive();
    return d ? documentsOnly(d) : { files: [], folderUrl: null, note: NO_FOLDER_NOTE };
  }
  let sp: PacketListing | null = null, spError: unknown = null;
  let listed = 0;
  try { const raw = await o.sharePoint(); listed = raw.files.length; sp = documentsOnly(raw); }
  catch (e) { if (e instanceof PacketListingDenied) throw e; spError = e; }
  if (sp && sp.files.length) return sp;
  const why = sp ? (listed ? "holds no documents (only the PMS marker file)" : "is empty") : `could not be listed (${String((spError as any)?.message ?? spError).slice(0, 160)})`;
  let onDrive: PacketListing | null = null;
  try { const d = await o.drive(); onDrive = d ? documentsOnly(d) : null; } catch (_) { onDrive = null; }
  if (onDrive && onDrive.files.length) {
    const folders = [...new Set(onDrive.files.map((f) => f.path).filter(Boolean))];
    return { ...onDrive, sourceNote: `The SharePoint folder on the record ${why}. These files are from the office drive instead${folders.length ? `: ${folders.join("; ")}` : ""}. Confirm it is the right folder before relying on them.` };
  }
  if (sp) return sp;
  throw spError;
}

// ── Assembly ─────────────────────────────────────────────────────────────────
export interface PacketDeps {
  // Mark the item "Claude is reviewing" (mark_ca_review_started). Resolves to
  // the timestamp, or throws with the reason.
  markStarted?: () => Promise<string>;
  // Every file in the item's folder, all levels, with read ids.
  listFiles: () => Promise<PacketListing>;
  // Extracted text of one listed file (no OCR: image-only pages are reported).
  fileText: (f: PacketFile, o: { maxPages: number }) => Promise<FileText>;
  // The email the item was logged from, if the record names one.
  sourceEmail: () => Promise<any | null>;
  // Sheet tokens found in the given texts (index.ts: sheetTokensInText).
  sheetTokens: (fields: Array<[string, string]>) => SheetToken[];
  // Current issued set: keyed sheets, specifications, and a one-line label.
  currentSet: () => Promise<{ sheets: Map<string, any>; specifications: any[]; label: string | null; sheetCount: number }>;
  // Drawing-index rows for these canonical sheet keys.
  indexedSheets: (keys: string[]) => Promise<Map<string, any>>;
  // Text of one spec section from the register's file for it.
  specText: (spec: any, wanted: string) => Promise<FileText & { itemId?: string }>;
  // File-index rows that could be this section's own spec file (pickSpecFile
  // chooses), and the text of the chosen one. Used only for a section the
  // register does not list.
  specFileRows?: (wanted: string) => Promise<any[]>;
  specFileText?: (row: any) => Promise<FileText>;
  // QA-ledger rows on these sheets.
  ledger: (sheets: string[]) => Promise<any[]>;
  // Files in the firm's submittal-standards folder(s) (submittals only).
  // `found` false when no such folder is in the templates project.
  defaultResponses?: () => Promise<{ found: boolean; folderUrl?: string | null; files: PacketFile[] }>;
  // File-index rows, on projects this caller may see, that could be issued
  // returns for this spec section (pickIssuedReturns chooses), and the text of
  // one's first pages. Submittals only.
  // This project's filed emails and log items that match the text by meaning
  // (one embedding, two searches). Rows as search_project_emails and
  // caRowToItem give them.
  // `errors` names a search that failed (the other one's rows still count).
  thread?: (query: string) => Promise<{ emails: any[]; items: any[]; errors?: string[] }>;
  // The project's workbooks that could be its Open Items & Design Assumptions
  // Log (pickOpenItemsLog chooses the latest), and one's rows as text.
  openItemsLogRows?: () => Promise<any[]>;
  openItemsLogText?: (log: any) => Promise<FileText>;
  issuedReturnRows?: (section: string) => Promise<any[]>;
  issuedReturnText?: (row: any) => Promise<FileText>;
}

export interface PacketArgs {
  project: any;            // full project blob
  siblings?: any[];        // related projects' blobs (submittals only)
  projectNumber: string;
  type: CaKind;
  item: any;
  itemView: Record<string, unknown>;   // the read_rfi_submittal fields
  itemTexts: Array<[string, string]>;  // [field, plain text]
  markStarted: boolean;
  limits?: typeof PACKET_LIMITS;
}

const msg = (e: unknown) => String((e as any)?.message ?? e).slice(0, 200);

export async function buildCaReviewPacket(deps: PacketDeps, a: PacketArgs): Promise<Record<string, unknown>> {
  const L = a.limits ?? PACKET_LIMITS;
  const gaps: string[] = [];
  const included: string[] = ["item record"];
  const isRFI = a.type === "rfi";

  // Independent fetches run together; each is caught on its own.
  const [started, listed, email, set] = await Promise.all([
    a.markStarted && deps.markStarted
      ? deps.markStarted().then((at) => ({ at }), (e) => ({ error: msg(e) }))
      : Promise.resolve(null),
    deps.listFiles().then((r) => r, (e) => ({ files: [] as PacketFile[], error: msg(e) } as any)),
    deps.sourceEmail().then((r) => r, (e) => ({ error: msg(e) })),
    deps.currentSet().then((r) => r, (e) => ({ error: msg(e) } as any)),
  ]);

  // ── Files, and the text of the ones worth reading ──
  const allFiles: PacketFile[] = (listed.files || []).map((f: PacketFile) => ({ ...f, ext: f.ext || extOfName(f.name) }));
  const files = allFiles.slice(0, L.filesListed);
  const toRead = pickFilesToRead(files, L);
  const texts = new Map<string, FileText>();
  // Two at a time: enough to cut the wait, few enough that two attachments
  // and their parsed copies fit in the worker's memory.
  for (let i = 0; i < toRead.length; i += 2) {
    const batch = toRead.slice(i, i + 2);
    const got = await Promise.all(batch.map((f) => deps.fileText(f, { maxPages: L.pagesPerFile }).then((r) => r, (e) => ({ error: msg(e) } as FileText))));
    batch.forEach((f, j) => texts.set(f.itemId, got[j]));
  }
  let budget = L.charsAllFiles;
  const fileRows = files.map((f) => {
    const t = texts.get(f.itemId);
    const row: Record<string, unknown> = {
      name: f.name, path: f.path || "", itemId: f.itemId,
      ...(f.size != null ? { size: f.size } : {}), ...(f.modified ? { modified: f.modified } : {}), ...(f.webUrl ? { webUrl: f.webUrl } : {}),
    };
    if (!t) {
      const ext = f.ext || "";
      if (f.note) row.note = f.note;
      else if (IMAGE_EXTS.has(ext)) row.note = "Image: look at it with view_drawing {itemId}.";
      else if (!isBookkeeping(f) && TEXT_EXTS.has(ext)) row.note = "Not read into this packet (file limit reached): read_document {itemId}.";
      return row;
    }
    if (t.error) { row.error = t.error; return row; }
    const clip = clipToBudget(t.text || "", L.charsPerFile, budget);
    budget -= clip.text.length;
    if (t.totalPages != null) row.totalPages = t.totalPages;
    if (t.pagesRead) row.pagesRead = t.pagesRead;
    if (t.imageOnlyPages && t.imageOnlyPages.length) {
      row.imageOnlyPages = t.imageOnlyPages.slice(0, 20);
      row.imageNote = "These pages have no text layer (scan, sketch or screenshot). Look at them with view_drawing {itemId, page}; read_document can OCR them.";
    }
    if (t.note) row.note = t.note;
    if (clip.text) row.text = clip.text;
    if (clip.truncated || t.truncated) row.truncated = true;
    return row;
  });
  if (listed.error) gaps.push("The item's folder could not be listed: " + listed.error);
  else if (!files.length) gaps.push(listed.note || "No files are filed for this item, so there is no cut sheet, sketch or form to read. Ask where the contractor's attachments are before reviewing.");
  else included.push(`${files.length} filed file(s), ${[...texts.values()].filter((t) => t && !t.error && (t.text || "").length).length} with text`);
  if (listed.sourceNote && files.length) gaps.push(listed.sourceNote);
  if (allFiles.length > files.length || listed.truncated) gaps.push(`The folder holds more files than the ${L.filesListed} listed here; list_project_documents shows the rest.`);
  const unreadable = fileRows.filter((r) => Array.isArray(r.imageOnlyPages) && !r.text);
  if (unreadable.length) gaps.push(`${unreadable.length} file(s) are image-only (no text layer): ${unreadable.map((r) => r.name).slice(0, 4).join(", ")}. View them before relying on what they show.`);

  // ── Source email ──
  let sourceEmail: any = null;
  if (email && (email as any).error) gaps.push("The source email could not be read: " + (email as any).error);
  else if (email) { sourceEmail = email; included.push("source email"); }

  // ── Sheets ──
  const confirmed = (Array.isArray(a.item?.sheetRefs) ? a.item.sheetRefs : []).filter((x: any) => x && x.status === "confirmed" && x.sheet);
  const fileFields: Array<[string, string]> = fileRows.filter((r) => typeof r.text === "string").slice(0, 3).map((r) => ["attachment " + r.name, String(r.text).slice(0, 6000)]);
  const emailField: Array<[string, string]> = sourceEmail?.body ? [["source email", String(sourceEmail.body)]] : [];
  let tokens: SheetToken[] = [];
  try { tokens = deps.sheetTokens([...a.itemTexts, ...emailField, ...fileFields]); } catch (e) { gaps.push("Sheet references could not be detected: " + msg(e)); }
  const keyOf = (s: string) => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const wantedKeys = [...new Set([...confirmed.map((c: any) => keyOf(c.sheet)), ...tokens.map((t) => keyOf(t.sheet))])].slice(0, 40);
  const current: Map<string, any> = set && !(set as any).error ? (set as any).sheets : new Map();
  let indexed = new Map<string, any>();
  if (wantedKeys.length) {
    try { indexed = await deps.indexedSheets(wantedKeys); } catch (e) { gaps.push("The drawing index could not be read: " + msg(e)); }
  }
  const resolved = resolveSheets(confirmed, tokens, current, indexed, a.projectNumber, L);
  if ((set as any)?.error) gaps.push("The current issued set could not be composed: " + (set as any).error);
  else if (!(set as any)?.sheetCount) gaps.push("No issued set is on the transmittal register for this project, so sheets could not be matched to a current revision. Say which drawings you reviewed against.");
  if (resolved.unresolved.length) gaps.push(`Confirmed on the item but in neither the current set nor the drawing index: ${resolved.unresolved.join(", ")}.`);
  if (!resolved.sheets.length) gaps.push(isRFI
    ? "No sheet number was found in the question, the email or the attachments. Work out which sheets the question is about (search_drawings, find_equipment) before answering."
    : "No sheet number was found on the item. Find the schedule sheet for this equipment with find_equipment / read_drawing_schedule.");
  else included.push(`${resolved.sheets.length} sheet(s) matched to the set`);

  // ── Spec ──
  const specTextSources = [...a.itemTexts.map(([, t]) => t), ...(sourceEmail?.subject ? [String(sourceEmail.subject)] : []), ...(sourceEmail?.body ? [String(sourceEmail.body).slice(0, 5000)] : [])];
  const wantedSpecs = specSectionsIn(a.item, specTextSources);
  const specifications: any[] = set && !(set as any).error ? ((set as any).specifications || []) : [];
  const specRows: any[] = [];
  let specBudget = L.specChars;
  for (const m of matchSpecs(wantedSpecs, specifications).slice(0, 2)) {
    if (!m.spec) {
      // Not on the register: the section's own file in the newest Outgoing set.
      let row: Record<string, unknown> = { section: m.wanted, found: false };
      if (deps.specFileRows && deps.specFileText) {
        try {
          const pick = pickSpecFile(await deps.specFileRows(m.wanted), m.wanted);
          if (pick) {
            row = {
              section: m.wanted, found: true, inferred: true, source: "file index (not on the transmittal register)",
              filename: pick.row.name, issuedIn: pick.setName, issueDate: pick.setDate, itemId: String(pick.row.item_id),
              ...(/^https:\/\//i.test(String(pick.row.web_url || "")) ? { webUrl: pick.row.web_url } : {}),
              ...(pick.olderSets ? { olderSets: pick.olderSets } : {}),
            };
            const t = await deps.specFileText(pick.row);
            if (t.error) row.textError = t.error;
            else {
              const clip = clipToBudget(t.text || "", specBudget, specBudget);
              specBudget -= clip.text.length;
              if (t.totalPages != null) row.totalPages = t.totalPages;
              if (t.pagesRead) row.pagesRead = t.pagesRead;
              if (clip.text) row.text = clip.text;
              if (clip.truncated || t.truncated) row.truncated = true;
            }
          }
        } catch (e) { if (row.found) row.textError = msg(e); }
      }
      specRows.push(row);
      continue;
    }
    const row: Record<string, unknown> = {
      section: m.spec.section, found: true, title: m.spec.title ?? null, revision: m.spec.revision ?? null, revisionDate: m.spec.revisionDate ?? null,
      issuedIn: m.spec.issuedIn ?? null, filename: m.spec.filename ?? null, ...(m.spec.webUrl ? { webUrl: m.spec.webUrl } : {}),
    };
    try {
      const t = await deps.specText(m.spec, m.wanted);
      if (t.itemId) row.itemId = t.itemId;
      if (t.error) row.textError = t.error;
      else {
        const clip = clipToBudget(t.text || "", specBudget, specBudget);
        specBudget -= clip.text.length;
        if (t.totalPages != null) row.totalPages = t.totalPages;
        if (t.pagesRead) row.pagesRead = t.pagesRead;
        if (t.note) row.note = t.note;
        if (clip.text) row.text = clip.text;
        if (clip.truncated || t.truncated) row.truncated = true;
      }
    } catch (e) { row.textError = msg(e); }
    specRows.push(row);
  }
  const missingSpecs = specRows.filter((r) => !r.found).map((r) => r.section);
  const specNoText = specRows.filter((r) => r.found && !r.text);
  if (!wantedSpecs.length) {
    if (!isRFI) gaps.push("The submittal has no spec section on the record, so the governing spec was not looked up. Find it (find_document docType Spec, or the cut sheet's cover) and say which section you reviewed against.");
  } else {
    if (missingSpecs.length) gaps.push(`Spec section ${missingSpecs.join(", ")} is not on the issued register${specifications.length ? "" : " (the register lists no specifications for this project)"}. The review is against the drawings only unless you find the spec (find_document docType Spec).`);
    for (const r of specRows.filter((x) => x.inferred)) {
      gaps.push(`Spec section ${r.section} is not on the issued register. ${r.text ? "Its text here is" : "The file found for it is"} "${r.filename}" from the Outgoing set ${r.issuedIn || r.issueDate}, found by file name${r.olderSets ? ` (the newest of ${r.olderSets + 1} sets that hold it)` : ""}. Confirm no later addendum or bulletin revised this section before relying on it, and say in the review that the spec was not on the register.`);
    }
    if (specNoText.length) gaps.push(`Spec section ${specNoText.map((r) => r.section).join(", ")} ${specNoText.every((r) => r.inferred) ? "was found on file" : "is on the register"} but its text was not read here${specNoText[0].textError ? " (" + specNoText[0].textError + ")" : ""}: open it with read_document.`);
    if (specRows.some((r) => r.text)) included.push("governing spec text");
  }

  // ── Firm default response for this spec section (submittals) ──
  let defaultResponse: any = null;
  if (!isRFI && deps.defaultResponses) {
    try {
      const lib = await deps.defaultResponses();
      if (!lib.found) gaps.push("No submittal-standards folder (a folder named like \"Electrical Submittal Standards\") was found in the templates project, so no standing review notes were looked up.");
      else {
        const hits = matchDefaultResponses(lib.files, a.item);
        if (!hits.length) {
          gaps.push(`No firm default response matches this submittal${a.item?.specSection ? " (spec " + a.item.specSection + ")" : ""}; the firm's submittal standards hold ${lib.files.length} file(s), none for it. Review from the spec and drawings alone.`);
        } else {
          const rows: any[] = [];
          for (const h of hits) {
            const row: Record<string, unknown> = { name: h.file.name, matchedOn: h.matchedOn, itemId: h.file.itemId, ...(h.file.webUrl ? { webUrl: h.file.webUrl } : {}) };
            try {
              const t = await deps.fileText(h.file, { maxPages: 6 });
              if (t.error) row.error = t.error;
              else { const clip = clipToBudget(t.text || "", 5000, 5000); row.text = clip.text; if (clip.truncated) row.truncated = true; }
            } catch (e) { row.error = msg(e); }
            rows.push(row);
          }
          defaultResponse = { matches: rows, note: DEFAULT_RESPONSE_NOTE, ...(lib.folderUrl ? { folderUrl: lib.folderUrl } : {}) };
          if (rows.some((r) => r.text)) included.push("firm default response");
        }
      }
    } catch (e) { gaps.push("The firm default responses could not be read: " + msg(e)); }
  }

  // ── What the office issued for this section on other projects ──
  let issuedPrecedent: any = null;
  const precedentSection = !isRFI ? String(a.item?.specSection || "").trim() : "";
  if (precedentSection && deps.issuedReturnRows) {
    try {
      const picked = pickIssuedReturns(await deps.issuedReturnRows(precedentSection), { section: precedentSection, ownProject: a.projectNumber, limit: L.issuedReturns });
      let read = 0;
      for (const row of picked) {
        if (!deps.issuedReturnText || read >= L.issuedReturnsRead) continue;
        read++;
        try {
          const t = await deps.issuedReturnText(row);
          if (t.error) row.textError = t.error;
          else if (t.text) { const clip = clipToBudget(t.text, L.issuedReturnChars, L.issuedReturnChars); row.text = clip.text; if (t.totalPages != null) row.totalPages = t.totalPages; }
          else row.textError = "no text on its first pages (a scan): view_drawing {itemId, page: 1} shows the form";
        } catch (e) { row.textError = msg(e); }
      }
      if (picked.length) {
        issuedPrecedent = { section: precedentSection, rows: picked.map(({ size: _s, ...r }) => r), note: ISSUED_PRECEDENT_NOTE };
        included.push(`${picked.length} return(s) issued for this section on other projects`);
      }
    } catch (e) { gaps.push("Returns issued on other projects could not be looked up: " + msg(e)); }
  }

  // ── QA ledger on the sheets, and related items ──
  let qaLedger: any = null;
  const ledgerSheets = resolved.sheets.map((s) => String(s.sheet));
  if (ledgerSheets.length) {
    try {
      const rows = await deps.ledger(ledgerSheets);
      if (rows.length) { qaLedger = { count: rows.length, rows: rows.slice(0, L.ledgerRows) }; included.push("QA ledger rows on those sheets"); }
    } catch (e) { gaps.push("The QA ledger could not be read: " + msg(e)); }
  }
  const related = relatedItems(a.project, a.item, a.type, resolved.sheets.map((s) => keyOf(String(s.sheet))), L, a.siblings ?? []);
  if (related.length) included.push(`${related.length} related item(s)`);
  const revision = Number(a.item?.resubNumber) || 0;
  const rounds = !isRFI ? related.filter((r) => r.why === "earlier or later submission of this submittal") : [];
  const carried = rounds.some((r) => Array.isArray(r.openRequirements) && r.openRequirements.length);
  const resubmittal = !isRFI && (revision > 0 || rounds.length) ? { revision: revision || null, rounds, note: RESUBMITTAL_NOTE + (carried ? " " + CA_COMPLIANCE_CARRY_NOTE : "") } : null;
  if (carried) included.push("requirements an earlier round left open");
  if (resubmittal && !rounds.length) gaps.push("This is a resubmittal, but no earlier round was found in the log of this project or its related projects: find the earlier return (find_document, search_emails) before judging what was answered.");

  // ── What the item says about its own risk, before anything is read ──
  const riskSignals = caRiskSignals({ type: a.type, number: a.item?.number, specSection: a.item?.specSection, discipline: a.item?.discipline,
    text: caRiskItemText(a.item) });

  // ── The project thread ──
  let projectThread: any = null;
  {
    const otherSheets = crossDisciplineSheets(resolved.sheets, current, a.item?.discipline, a.projectNumber, L.threadSheets);
    let emails: any[] = [], items: any[] = [];
    const tq = threadQuery(a.item, a.type, a.itemTexts);
    if (deps.thread && tq) {
      try {
        const t = await deps.thread(tq);
        for (const err of (t.errors || [])) gaps.push("Not searched for the same subject, so earlier correspondence may be missing: " + err);
        emails = pickThreadEmails(t.emails, { sourceRecordId: sourceEmail?.recordId, limit: L.threadEmails });
        items = pickThreadItems(t.items, { type: a.type, number: String(a.item?.number || ""), related, limit: L.threadItems });
      } catch (e) { gaps.push("This project's emails and other log items on the same subject could not be searched: " + msg(e)); }
    }
    let openItemsLog: any = null;
    if (deps.openItemsLogRows) {
      try {
        const pick = pickOpenItemsLog(await deps.openItemsLogRows());
        if (pick) {
          const { size: _size, ...log } = pick.log;
          openItemsLog = { ...log, ...(pick.others ? { otherVersions: pick.others } : {}) };
          if (deps.openItemsLogText) {
            try {
              const t = await deps.openItemsLogText(pick.log);
              if (t.error) openItemsLog.textError = t.error;
              else if (t.text) {
                const clip = clipToBudget(t.text, L.openItemsLogChars, L.openItemsLogChars);
                openItemsLog.text = clip.text;
                if (clip.truncated || t.truncated) openItemsLog.partial = "Not the whole log: read_document {itemId} reads the rest, by sheet and row.";
              } else openItemsLog.textError = t.note || "the workbook gave no rows";
            } catch (e) { openItemsLog.textError = msg(e); }
            if (openItemsLog.textError) gaps.push(`The open items log "${log.filename}" was found but could not be read (${openItemsLog.textError}): read_document {itemId} it before saying the log was checked.`);
          }
          openItemsLog.note = OPEN_ITEMS_LOG_NOTE;
        }
      } catch (e) { gaps.push("The project's open items log could not be looked up: " + msg(e)); }
    }
    if (emails.length || items.length || otherSheets.length || openItemsLog) {
      projectThread = {
        ...(emails.length ? { emails } : {}), ...(items.length ? { items } : {}),
        ...(otherSheets.length ? { otherDisciplineSheets: otherSheets } : {}),
        ...(openItemsLog ? { openItemsLog } : {}),
        note: PROJECT_THREAD_NOTE,
      };
      included.push("project thread (" + [emails.length && `${emails.length} email(s)`, items.length && `${items.length} similar item(s)`, otherSheets.length && `${otherSheets.length} other-discipline sheet(s)`, openItemsLog && "the open items & assumptions log"].filter(Boolean).join(", ") + ")");
    }
  }

  if (started && (started as any).error) gaps.push("The item was NOT marked as under review: " + (started as any).error);

  return {
    packetFor: `${isRFI ? "RFI" : "Submittal"} ${a.item?.number ?? ""}`.trim(),
    project: a.projectNumber,
    ...(started && (started as any).at ? { reviewStarted: (started as any).at } : {}),
    item: a.itemView,
    ...(sourceEmail ? { sourceEmail } : {}),
    ...(listed.folderUrl ? { folderUrl: listed.folderUrl } : {}),
    files: fileRows,
    sheets: resolved.sheets,
    reviewedAgainstSet: (set as any)?.label ?? null,
    specs: specRows,
    ...(defaultResponse ? { defaultResponse } : {}),
    ...(qaLedger ? { qaLedger } : {}),
    ...(related.length ? { related } : {}),
    ...(resubmittal ? { resubmittal } : {}),
    ...(projectThread ? { projectThread } : {}),
    ...(issuedPrecedent ? { issuedPrecedent } : {}),
    risk: { signals: riskSignals.map((s) => s.label), note: CA_RISK_NOTE },
    stage: (() => {
      const e = caStageEvidence(a.project?.submittals, a.item);
      return { submittalsLoggedInTrade: e.loggedInTrade, approvedSubmittals: e.approved,
        note: "Decide the construction stage of what this item is about (save_ca_review `stage`): look for its equipment among the approved submittals, then for signs it is installed in the item, its attachments, projectThread and site photos or reports." };
    })(),
    coverage: { included, gaps },
    nextSteps: [
      "Look at the sheets with view_drawing (each sheet row carries ready `view` arguments) and at image-only attachment pages with view_drawing {itemId, page}. Nothing here replaces looking at the drawing.",
      isRFI ? "Check related items first: a follow-up or neighbouring RFI may already have settled the question."
            : "Reconcile the submitted model, size and options against the schedule (read_drawing_schedule) and the spec text above." + (defaultResponse ? " Start the suggested response from defaultResponse, keeping only the lines that apply." : ""),
      ...(projectThread ? ["Read projectThread before writing: open any email or item that looks like it settled this, and look at the other disciplines' sheets it lists."] : []),
      ...(isRFI ? [] : [CA_COMPLIANCE_ASK]),
      CA_HARDEST_CALL_ASK,
      "Carry every line of coverage.gaps into the review's coverage note, then finish with save_ca_review (reviewedAgainstSet above), with risk {level, why}.",
      "The reviewing engineer usually never sees this chat (the chat is typically the person who logged the item): they read only what save_ca_review stores, in the PMS item window and the assignment email. Put every question the reviewer has to answer in save_ca_review's reviewerQuestions, not only in your chat reply.",
    ],
  };
}
