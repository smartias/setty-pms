// Schedules pasted onto a drawing as PICTURES, read by OCR.
//
// read_drawing_schedule rebuilds tables from the PDF's text layer. A schedule
// pasted in as an image (an Excel range pasted as a picture is the usual way)
// has no text, so the reader never saw it, and it could not even tell that it
// was missing something: on Skyport EM-601 (2026-12-02) the panel schedule,
// the fixture schedule and the voltage drop table were three images, and the
// reader returned only the one small schedule that was text.
//
// This finds the large images on a page that have (almost) no text over them,
// so the caller can render just that area and have Claude transcribe it, and
// parses the transcription back into the same table shape the text reader
// returns. Pure: the caller does the rendering and the model call
// (scheduleImages.test.mjs).

import type { SheetTextItem, SheetTable } from "./scheduleExtract.ts";

/** An image's bounds in PDF points, origin bottom-left (FPDFPageObj_GetBounds). */
export type PdfBox = { l: number; b: number; r: number; t: number };
/** A region of the page as fractions, origin TOP-left (what the renderer takes). */
export type FracBox = { fx: number; fy: number; fw: number; fh: number };
export type ImageRegion = { box: FracBox; pt: PdfBox; textInside: number };

export const IMAGE_TABLE_MAX_REGIONS = 4;   // per page: each one is a model call
const MIN_W_PT = 140;                        // ~2 in: smaller images are logos, seals, north arrows
const MIN_H_PT = 50;
const MIN_PAGE_SHARE = 0.01;                 // and at least 1% of the sheet
const MAX_TEXT_INSIDE = 4;                   // a stray label or two over a picture is still a picture
const PAD_PT = 6;                            // a little paper round the edge so no border cell is cut

/**
 * The large images on a page that carry (almost) no text over them, top to
 * bottom then left to right. `items` are the page's text runs in the same
 * upright PDF space (orientSheetItems); pages with a /Rotate are the caller's
 * to skip, since image bounds are reported unrotated.
 */
export function imageTableRegions(images: PdfBox[], items: SheetTextItem[], pageW: number, pageH: number): ImageRegion[] {
  if (!(pageW > 0 && pageH > 0)) return [];
  const seen = new Set<string>();
  const out: ImageRegion[] = [];
  for (const im of images) {
    const l = Math.max(0, Math.min(im.l, im.r)), r = Math.min(pageW, Math.max(im.l, im.r));
    const b = Math.max(0, Math.min(im.b, im.t)), t = Math.min(pageH, Math.max(im.b, im.t));
    const w = r - l, h = t - b;
    if (w < MIN_W_PT || h < MIN_H_PT || (w * h) / (pageW * pageH) < MIN_PAGE_SHARE) continue;
    const key = [l, b, r, t].map((v) => Math.round(v)).join(",");
    if (seen.has(key)) continue;   // the same picture placed twice (masks, duplicates)
    seen.add(key);
    const textInside = items.filter((it) => it.x >= l && it.x <= r && it.y >= b && it.y <= t && String(it.str ?? "").trim()).length;
    if (textInside > MAX_TEXT_INSIDE) continue;   // text over it: the text reader has it
    const pl = Math.max(0, l - PAD_PT), pr = Math.min(pageW, r + PAD_PT);
    const pb = Math.max(0, b - PAD_PT), pt = Math.min(pageH, t + PAD_PT);
    out.push({
      box: { fx: pl / pageW, fy: (pageH - pt) / pageH, fw: (pr - pl) / pageW, fh: (pt - pb) / pageH },
      pt: { l, b, r, t }, textInside,
    });
  }
  out.sort((a, b) => (b.pt.t - a.pt.t) || (a.pt.l - b.pt.l));
  return out.slice(0, IMAGE_TABLE_MAX_REGIONS);
}

export const IMAGE_TABLE_OCR_PROMPT =
  "You transcribe tables from one picture cut out of a construction drawing: a panel schedule, an equipment " +
  "or fixture schedule, a calculation table. Output ONLY JSON, no prose and no code fence, in this shape: " +
  '{"tables":[{"title":"...","details":["..."],"rows":[["...","..."]],"notes":["..."]}]}. ' +
  "One entry per table in the picture. title: the table's title as printed; for a panel schedule, the panel " +
  "name as printed (e.g. \"PANEL: PIER DISTRIBUTION PANEL (N)\"). details: the lines printed above the table " +
  "(project, voltage, phase and wire, mains, AIC, mounting, location), one string each. rows: every row " +
  "top to bottom, every cell left to right, header rows first exactly as printed; keep a blank cell as \"\" " +
  "so the columns stay aligned; a panel schedule keeps its left circuit, its loads and its right circuit on " +
  "one row. Include the totals rows (connected load, demand factor, total demand) as rows. notes: notes and " +
  "legends printed under the table. Copy every number exactly as printed, with its units. Never compute, " +
  "correct or fill in a value. Write [illegible] for a cell you cannot read. If the picture holds no table, " +
  'output {"tables":[]}.';

const OCR_MAX_ROWS = 400;
const OCR_MAX_CELL = 200;

/**
 * The model's answer as tables, in the shape the text reader returns, each
 * marked `source: "image-ocr"`. Tolerates a code fence or prose around the
 * JSON. Returns [] for anything it cannot read as tables.
 */
export function parseImageTables(text: string): SheetTable[] {
  const s = String(text ?? "");
  const a = s.indexOf("{"), z = s.lastIndexOf("}");
  if (a < 0 || z <= a) return [];
  let data: any;
  try { data = JSON.parse(s.slice(a, z + 1)); } catch { return []; }
  const list = Array.isArray(data?.tables) ? data.tables : [];
  const cell = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, OCR_MAX_CELL);
  const strings = (v: unknown) => (Array.isArray(v) ? v : []).map(cell).filter(Boolean);
  const out: SheetTable[] = [];
  for (const tb of list) {
    const rowsIn = Array.isArray(tb?.rows) ? tb.rows : [];
    const rows: string[][] = rowsIn.filter((r: unknown) => Array.isArray(r)).map((r: unknown[]) => r.map(cell))
      .filter((r: string[]) => r.some((c) => c));
    if (!rows.length) continue;
    const kept = rows.slice(0, OCR_MAX_ROWS);
    const details = strings(tb?.details), notes = strings(tb?.notes);
    out.push({
      title: cell(tb?.title) || "Untitled table (picture)",
      columns: Math.max(...kept.map((r) => r.length)),
      rows: kept,
      truncatedRows: rows.length - kept.length,
      ...(details.length ? { details } : {}),
      ...(notes.length ? { notes } : {}),
      source: "image-ocr",
    });
  }
  return out;
}
