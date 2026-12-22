// Searching what Claude wrote about tagged photos (pms_photo_tags), for
// search_field_photos. Pure: no network, so photoTagSearch.test.mjs runs it.
//
// A tag row names its picture by a key, not by an address a tool can open:
// `sp:<SharePoint item id>`, or `drive:<folder hash>/<picture hash>` (the two
// hashes of the picture's kept preview). These helpers turn a hit back into
// the id view_photos takes.
import { drivePhotoHash } from "./drivePhotoThumbKey.ts";

export type PhotoTagRow = {
  project_id: string; photo_key: string; source: string; folder: string; name: string;
  description: string; tags: string[] | null; discipline: string; nameplate: string;
};

export const PHOTO_TAG_HITS_MAX = 40;

const words = (q: unknown): string[] =>
  String(q ?? "").toLowerCase().split(/[^a-z0-9.#/-]+/).filter((w) => w.length > 1 || /\d/.test(w));

// Rows where EVERY word of the query appears in the description, tags,
// discipline, nameplate text, file name or folder. Best first: a hit in the
// tags or the nameplate outranks one that is only in the folder's name.
export function matchPhotoTags(rows: PhotoTagRow[], query: unknown): PhotoTagRow[] {
  const ws = words(query);
  if (!ws.length) return [];
  const scored: Array<{ r: PhotoTagRow; score: number; i: number }> = [];
  (Array.isArray(rows) ? rows : []).forEach((r, i) => {
    if (!r || !r.photo_key) return;
    const strong = [(r.tags || []).join(" "), r.nameplate, r.discipline].join(" ").toLowerCase();
    const mid = String(r.description || "").toLowerCase();
    const weak = [r.name, r.folder].join(" ").toLowerCase();
    let score = 0;
    for (const w of ws) {
      if (strong.includes(w)) score += 3;
      else if (mid.includes(w)) score += 2;
      else if (weak.includes(w)) score += 1;
      else return;
    }
    scored.push({ r, score, i });
  });
  return scored.sort((a, b) => b.score - a.score || a.i - b.i).map((s) => s.r);
}

// Which of a region's drives a drive tag belongs to: the one whose label,
// with the row's folder, gives the folder hash in the key. null when none
// does (the folder was tagged under a drive that is no longer registered).
export function driveLabelForTag(row: Pick<PhotoTagRow, "photo_key" | "folder">, labels: string[]): string | null {
  const m = /^drive:([0-9a-f]{28})\/[0-9a-f]{28}$/.exec(String(row?.photo_key || ""));
  if (!m) return null;
  const folder = String(row.folder || "").replace(/^\/+|\/+$/g, "").toLowerCase();
  for (const label of labels || []) {
    if (drivePhotoHash(String(label || "").trim().toLowerCase() + "|" + folder) === m[1]) return label;
  }
  return null;
}

// The SharePoint item id inside an `sp:` key ("" for any other key).
export function spItemIdForTag(row: Pick<PhotoTagRow, "photo_key">): string {
  const m = /^sp:([A-Za-z0-9!_.-]{1,160})$/.exec(String(row?.photo_key || ""));
  return m ? m[1] : "";
}

// ── Photos that bear on a piece of text (an RFI question, a submittal) ───────
// A question is prose, so "every word must match" finds nothing. Instead: the
// tags from the fixed list that the text names, and the equipment marks in it
// (AHU-1, LP-2A). A photo is listed when it carries one of those tags or its
// description / nameplate / file name holds one of those marks.

// Tags too common in any construction text to mean anything as a match.
const TAGS_TOO_GENERAL = new Set([
  "site", "people", "measurement", "drawing or document", "label or tag", "installed work",
  "construction progress", "occupied space", "exterior", "meter", "fan",
]);
// Letter-number codes that are document numbers, not equipment.
const NOT_A_MARK = new Set(["RFI", "ASI", "CCD", "PR", "CO", "PCO", "COR", "SK", "REV", "NO", "RM", "FL", "ASTM", "NFPA", "UL", "ANSI", "IBC", "NEC", "ASHRAE", "ISO", "LEED", "CSI", "DIV", "SEC", "PG", "DWG", "SUB", "BIM", "MEP"]);
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function tagsNamedIn(text: unknown, tagList: readonly string[]): string[] {
  const t = " " + String(text ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ") + " ";
  const out: string[] = [];
  for (const tag of tagList || []) {
    if (TAGS_TOO_GENERAL.has(tag)) continue;
    const alts = tag.split(" or ").map((a) => a.trim().replace(/-/g, " ")).filter(Boolean);
    if (alts.some((a) => new RegExp(" " + esc(a) + "(s|es)? ").test(t))) out.push(tag);
  }
  return out;
}

export function equipmentMarksIn(text: unknown): string[] {
  const out = new Set<string>();
  for (const m of String(text ?? "").matchAll(/\b([A-Z]{2,5})[- ]?(\d{1,3}[A-Z]?)\b/g)) {
    if (!NOT_A_MARK.has(m[1])) out.add(m[1] + "-" + m[2]);
  }
  return [...out].slice(0, 12);
}

// A mark is matched WHOLE: "RTU-2" fits "RTU 2", "RTU2" and "RTU-2", never
// "RTU-20", "RTU-2A" or "ERTU-2".
function markIn(text: string, mark: string): boolean {
  const m = /^([A-Z]+)-(\d+[A-Z]?)$/.exec(mark);
  if (!m) return false;
  return new RegExp("(^|[^A-Z0-9])" + m[1] + "[\\s._-]*" + m[2] + "(?![A-Z0-9])").test(text);
}

export function photosBearingOn(
  rows: PhotoTagRow[], text: unknown, tagList: readonly string[],
): { matchedOn: { tags: string[]; marks: string[] }; hits: Array<{ row: PhotoTagRow; why: string[] }> } {
  const tags = tagsNamedIn(text, tagList);
  const marks = equipmentMarksIn(text);
  const scored: Array<{ row: PhotoTagRow; why: string[]; score: number; i: number }> = [];
  (Array.isArray(rows) ? rows : []).forEach((row, i) => {
    if (!row || !row.photo_key) return;
    const why: string[] = [];
    let score = 0;
    const hay = [row.description, row.nameplate, row.name].join(" ; ").toUpperCase();
    for (const mk of marks) if (markIn(hay, mk)) { why.push(mk); score += 5; }
    for (const tg of tags) if ((row.tags || []).includes(tg)) { why.push(tg); score += 2; }
    if (score) scored.push({ row, why, score, i });
  });
  scored.sort((a, b) => b.score - a.score || a.i - b.i);
  return { matchedOn: { tags, marks }, hits: scored.map(({ row, why }) => ({ row, why })) };
}

// What a project's tagged photos cover, for a review that has no one question.
export function summarizePhotoTags(rows: PhotoTagRow[]): { tagged: number; byDiscipline: Record<string, number>; topTags: Array<{ tag: string; photos: number }> } {
  const byDiscipline: Record<string, number> = {};
  const counts = new Map<string, number>();
  for (const r of Array.isArray(rows) ? rows : []) {
    if (r.discipline) byDiscipline[r.discipline] = (byDiscipline[r.discipline] || 0) + 1;
    for (const t of r.tags || []) counts.set(t, (counts.get(t) || 0) + 1);
  }
  const topTags = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 20).map(([tag, photos]) => ({ tag, photos }));
  return { tagged: (rows || []).length, byDiscipline, topTags };
}
