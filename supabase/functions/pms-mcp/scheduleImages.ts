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
// so read_drawing_schedule can render just those areas and attach them to its
// answer for the calling Claude to read (no model call from the connector).
// Pure: the caller does the rendering (scheduleImages.test.mjs).

import type { SheetTextItem } from "./scheduleExtract.ts";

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
 * A point of PDF user space (origin bottom-left of the unrotated page,
 * `userW` x `userH` points) as it sits on the page AS DISPLAYED with its
 * /Rotate applied: origin bottom-left again, the displayed page being
 * `userH` x `userW` for a quarter turn. `rot` is PDFium's
 * FPDFPage_GetRotation: clockwise quarter turns, 0-3.
 *
 * PDFium reports an image's bounds in user space but renders, and sizes, the
 * page as displayed, and pdf.js gives text positions in user space too. So
 * every position is moved into the displayed frame before the regions are
 * worked out (Homeport E-651.00, 2026-12-03: an AutoCAD plot with /Rotate 270
 * and four schedules pasted as pictures, none of which were found while
 * rotated pages were skipped).
 */
export function displayPoint(x: number, y: number, rot: number, userW: number, userH: number): [number, number] {
  switch (((Math.round(rot) % 4) + 4) % 4) {
    case 1: return [y, userW - x];
    case 2: return [userW - x, userH - y];
    case 3: return [userH - y, x];
    default: return [x, y];
  }
}

/** An image's user-space bounds moved into the displayed frame (displayPoint). */
export function displayBox(box: PdfBox, rot: number, userW: number, userH: number): PdfBox {
  const [x1, y1] = displayPoint(box.l, box.b, rot, userW, userH);
  const [x2, y2] = displayPoint(box.r, box.t, rot, userW, userH);
  return { l: Math.min(x1, x2), b: Math.min(y1, y2), r: Math.max(x1, x2), t: Math.max(y1, y2) };
}

/** The displayed page's size for a page of `userW` x `userH` user-space points. */
export function displaySize(rot: number, userW: number, userH: number): { w: number; h: number } {
  return ((Math.round(rot) % 4) + 4) % 2 ? { w: userH, h: userW } : { w: userW, h: userH };
}

/**
 * Every large image on a page that carries (almost) no text over them, top to
 * bottom then left to right, with no cap: imageTableRegions keeps the first
 * IMAGE_TABLE_MAX_REGIONS, and the caller can say how many it left out.
 * `images` and `items` must be in the same frame, the page as displayed
 * (displayBox, displayPoint), and `pageW` x `pageH` is that page's size.
 */
export function allImageTableRegions(images: PdfBox[], items: SheetTextItem[], pageW: number, pageH: number): ImageRegion[] {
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
  return out;
}

/** allImageTableRegions, first IMAGE_TABLE_MAX_REGIONS only. */
export function imageTableRegions(images: PdfBox[], items: SheetTextItem[], pageW: number, pageH: number): ImageRegion[] {
  return allImageTableRegions(images, items, pageW, pageH).slice(0, IMAGE_TABLE_MAX_REGIONS);
}
