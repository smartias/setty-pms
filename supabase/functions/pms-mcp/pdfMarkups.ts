// Markups on a PDF page (Bluebeam / Acrobat annotations) as a list.
//
// read_document reads a page's TEXT LAYER. A reviewer's comments drawn on top
// of a drawing set (clouds, callouts, text boxes, strikeouts) are annotations,
// not page text, so a marked-up set read exactly like the set we issued:
// Upstate's "1223 TX-1_BID Submission Drawings_Comments 12-4-26.pdf"
// (2026-12-04) came back as 18 sheets with no comments at all, and the 17
// comments on E101, E501 and E502 had to be read off page images one quadrant
// at a time. read_document {markups:true} returns them from here instead.
//
// Pure: it takes what pdf.js hands back (page.getAnnotations(), the text runs
// of page.getTextContent()) and never touches a file or the network, so the
// tests build their own annotation objects (pdfMarkups.test.mjs).

export const MARKUP_TEXT_MAX = 1500;       // chars of one markup's own text
export const MARKUP_ON_TEXT_MAX = 200;     // chars of page text reported under one markup
export const MARKUPS_MAX_PER_CALL = 400;   // entries in one read_document answer
export const MARKUPS_MAX_PAGES = 400;      // pages one call looks through

// pdf.js subtype -> the word a reviewer would use. Bluebeam's cloud is a
// Polygon (or PolyLine); its callout and text box are both FreeText.
const MARKUP_TYPES: Record<string, string> = {
  FreeText: "text box / callout",
  Text: "note",
  StrikeOut: "strikeout",
  Highlight: "highlight",
  Underline: "underline",
  Squiggly: "underline",
  Polygon: "cloud / polygon",
  PolyLine: "polyline",
  Square: "rectangle",
  Circle: "ellipse",
  Line: "line / arrow",
  Ink: "pen",
  Stamp: "stamp",
  Caret: "insert mark",
  FileAttachment: "attached file",
};
// Marks that sit ON printed text: what they cover is the comment ("delete this").
const ON_TEXT_TYPES = new Set(["StrikeOut", "Highlight", "Underline", "Squiggly"]);

export type MarkupTextRun = { str: string; transform: number[]; width?: number; height?: number };
export type MarkupPage = { page: number; view?: number[] | null; rotate?: number | null };
export type Markup = {
  page: number;
  n: number;                 // order on the page: top to bottom, then left to right
  type: string;
  author?: string;
  text?: string;             // what the reviewer wrote
  onText?: string;           // printed text the mark covers (approximate)
  region?: string;           // where on the upright sheet: a view_drawing region
  modified?: string;
};

function str(v: unknown): string {
  return String(v ?? "").replace(/\u0000/g, "").replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

function rectOf(a: any): [number, number, number, number] | null {
  const r = a?.rect;
  if (!r || r.length < 4) return null;
  const v = [Number(r[0]), Number(r[1]), Number(r[2]), Number(r[3])];
  if (!v.every(Number.isFinite)) return null;
  return [Math.min(v[0], v[2]), Math.min(v[1], v[3]), Math.max(v[0], v[2]), Math.max(v[1], v[3])];
}

// What the reviewer typed. Contents first; a FreeText's own lines and a rich
// text body are the fallbacks (Bluebeam fills all three, Acrobat not always).
export function markupText(a: any): string {
  const contents = str(a?.contentsObj?.str ?? a?.contents);
  if (contents) return contents;
  if (Array.isArray(a?.textContent) && a.textContent.length) return str(a.textContent.join("\n"));
  return str(a?.richText?.str);
}

// "D:20261204101500-05'00'" -> "2026-12-04"
function markupDate(v: unknown): string | undefined {
  const m = String(v ?? "").match(/(\d{4})(\d{2})(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : undefined;
}

// Where a point sits on the sheet as a person sees it, as fractions from the
// top-left corner. A sheet plotted landscape is often a portrait page with
// /Rotate 90, so the page's own axes are not the reader's.
export function uprightFraction(x: number, y: number, view: number[] | null | undefined, rotate: number | null | undefined): { fx: number; fy: number } | null {
  if (!view || view.length < 4) return null;
  const w = view[2] - view[0], h = view[3] - view[1];
  if (!(w > 0) || !(h > 0)) return null;
  const u = Math.min(1, Math.max(0, (x - view[0]) / w));   // from the page's left
  const v = Math.min(1, Math.max(0, (y - view[1]) / h));   // from the page's bottom
  const rot = ((Math.round((Number(rotate) || 0) / 90) % 4) + 4) % 4;
  if (rot === 1) return { fx: v, fy: u };
  if (rot === 2) return { fx: 1 - u, fy: v };
  if (rot === 3) return { fx: 1 - v, fy: 1 - u };
  return { fx: u, fy: 1 - v };
}

// The view_drawing region that shows this spot at readable size.
export function markupRegion(f: { fx: number; fy: number } | null): string | undefined {
  if (!f) return undefined;
  if (Math.abs(f.fx - 0.5) < 0.15 && Math.abs(f.fy - 0.5) < 0.15) return "center";
  return `${f.fy < 0.5 ? "top" : "bottom"}-${f.fx < 0.5 ? "left" : "right"}`;
}

// The printed text under a rectangle. Each run is a baseline from its origin
// along its direction for its width; the part of the run inside the rectangle
// is taken by proportion (runs carry no per-letter positions) and snapped to
// whole words, so this is approximate at the ends.
export function textUnderRect(rect: [number, number, number, number], runs: MarkupTextRun[], pad = 2): string {
  const [x0, y0, x1, y1] = [rect[0] - pad, rect[1] - pad, rect[2] + pad, rect[3] + pad];
  const out: Array<{ s: string; x: number; y: number }> = [];
  for (const r of runs || []) {
    const s = String(r?.str ?? "");
    if (!s.trim()) continue;
    const t = r.transform || [];
    const a = Number(t[0]) || 0, b = Number(t[1]) || 0, e = Number(t[4]) || 0, f = Number(t[5]) || 0;
    const len = Math.hypot(a, b) || 1;
    const dx = a / len, dy = b / len;
    const w = Number(r.width) > 0 ? Number(r.width) : s.length * 5;
    const hgt = Number(r.height) > 0 ? Number(r.height) : len;
    // Mid-height of the letters, not the baseline: a strikeout's box sits there.
    const ox = e - dy * hgt * 0.35, oy = f + dx * hgt * 0.35;
    // Clip the segment (ox,oy) -> (ox+dx*w, oy+dy*w) to the rectangle.
    let lo = 0, hi = w, ok = true;
    for (const [o, d, mn, mx] of [[ox, dx, x0, x1], [oy, dy, y0, y1]] as number[][]) {
      if (Math.abs(d) < 1e-9) { if (o < mn || o > mx) { ok = false; break; } continue; }
      const t1 = (mn - o) / d, t2 = (mx - o) / d;
      lo = Math.max(lo, Math.min(t1, t2)); hi = Math.min(hi, Math.max(t1, t2));
    }
    if (!ok || hi - lo <= 0.5) continue;
    // Snap each end to the NEAREST word edge: letters are not equally wide,
    // so always widening outwards picks up a neighbouring word.
    // Spaces, punctuation and thin letters count half, so "NOTE 2: " is not
    // read as wide as "REMOVE".
    const cum: number[] = [0];
    for (const ch of s) cum.push(cum[cum.length - 1] + (/[\s.,:;'|!ilI1\-]/.test(ch) ? 0.5 : 1));
    const at = (d: number) => {
      const target = (d / w) * cum[cum.length - 1];
      let k = 0;
      while (k < s.length && (cum[k] + cum[k + 1]) / 2 < target) k++;
      return k;
    };
    const i0 = at(lo), j0 = at(hi);
    let ia = i0, ib = i0;
    while (ia > 0 && /\S/.test(s[ia - 1])) ia--;
    while (ib < s.length && /\S/.test(s[ib])) ib++;
    while (ib < s.length && /\s/.test(s[ib])) ib++;
    const i = i0 - ia <= ib - i0 ? ia : ib;
    let ja = j0, jb = j0;
    while (jb < s.length && /\S/.test(s[jb])) jb++;
    while (ja > 0 && /\S/.test(s[ja - 1])) ja--;
    const j = Math.max(i, jb - j0 <= j0 - ja ? jb : ja);
    const part = s.slice(i, j).trim();
    if (part) out.push({ s: part, x: ox + dx * lo, y: oy + dy * lo });
  }
  return out.map((o) => o.s).join(" ").replace(/\s+/g, " ").trim();
}

/**
 * One page's annotations as markups, in reading order on the upright sheet.
 * Links, form fields and the pop-up windows of other notes are not markups.
 * A shape with nothing typed in it is kept (a bare cloud still points at
 * something) and reports the printed text inside it.
 */
export function pageMarkups(annotations: any[], pg: MarkupPage, runs: MarkupTextRun[] = []): Markup[] {
  const rows: Array<Markup & { fx: number; fy: number }> = [];
  for (const a of annotations || []) {
    const sub = String(a?.subtype ?? "");
    const type = MARKUP_TYPES[sub];
    if (!type) continue;
    const rect = rectOf(a);
    let text = markupText(a);
    const onTextType = ON_TEXT_TYPES.has(sub);
    let onText = "";
    if (rect && runs.length && (onTextType || !text)) onText = textUnderRect(rect, runs, onTextType ? 0 : 2);
    if (!text && !onText && sub !== "Stamp" && !rect) continue;
    const f = rect ? uprightFraction((rect[0] + rect[2]) / 2, (rect[1] + rect[3]) / 2, pg.view, pg.rotate) : null;
    const author = str(a?.titleObj?.str ?? a?.title);
    if (text.length > MARKUP_TEXT_MAX) text = text.slice(0, MARKUP_TEXT_MAX) + "…";
    if (onText.length > MARKUP_ON_TEXT_MAX) onText = onText.slice(0, MARKUP_ON_TEXT_MAX) + "…";
    const modified = markupDate(a?.modificationDate) ?? markupDate(a?.creationDate);
    rows.push({
      page: pg.page, n: 0, type,
      ...(author ? { author } : {}),
      ...(text ? { text } : {}),
      ...(onText ? { onText } : {}),
      ...(markupRegion(f) ? { region: markupRegion(f) } : {}),
      ...(modified ? { modified } : {}),
      fx: f?.fx ?? 0, fy: f?.fy ?? 0,
    });
  }
  // Reading order: bands of 4% of the sheet height, left to right inside a band.
  rows.sort((p, q) => (Math.floor(p.fy / 0.04) - Math.floor(q.fy / 0.04)) || (p.fx - q.fx));
  return rows.map(({ fx: _fx, fy: _fy, ...m }, i) => ({ ...m, n: i + 1 }));
}

// How many of a page's annotations are markups (for the hint on a plain read).
export function countMarkups(annotations: any[]): number {
  let n = 0;
  for (const a of annotations || []) if (MARKUP_TYPES[String(a?.subtype ?? "")]) n++;
  return n;
}

// The line a plain text read carries when the pages it showed hold markups.
export function markupsHint(pagesWithMarkups: Array<{ page: number; count: number }>): string | null {
  if (!pagesWithMarkups.length) return null;
  const total = pagesWithMarkups.reduce((s, p) => s + p.count, 0);
  const list = pagesWithMarkups.slice(0, 30).map((p) => `p.${p.page} (${p.count})`).join(", ");
  return `This PDF carries ${total} markup(s) (reviewer annotations: clouds, callouts, text boxes, strikeouts) on ${list}${pagesWithMarkups.length > 30 ? ", ..." : ""}. They are NOT in the text above. Call read_document again with markups:true to list them.`;
}

// The note on a markups answer: what the list is and how to use it.
export function markupsNote(o: { total: number; shown: number; pagesScanned: string; totalPages: number; pagesWith: number }): string {
  if (!o.total) return `No markups (annotations) on pages ${o.pagesScanned} of ${o.totalPages}. Comments may be flattened into the page (printed, no longer annotations): look at the sheets with view_drawing, or compare the text with the issued set.`;
  const more = o.shown < o.total ? ` Showing the first ${o.shown}; narrow with pages:"X-Y" for the rest.` : "";
  return `${o.total} markup(s) on ${o.pagesWith} page(s), pages ${o.pagesScanned} of ${o.totalPages}.${more} ` +
    "Each entry is one annotation: `text` is what the reviewer typed, `onText` the printed text the mark covers (approximate; a strikeout with no text means 'delete this'). " +
    "A cloud and the callout pointing at it are separate entries for ONE comment, usually next to each other: merge them when you count comments. " +
    "A cloud with no text and no callout nearby, or a pen mark, needs a look: view_drawing {itemId, page, region}. " +
    "The reviewer's numbering, if any, is in the text; otherwise number comments by sheet in this order (E501-1, E501-2, ...) and say that you did.";
}
