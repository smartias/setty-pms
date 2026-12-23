// responsePdf.js — putting the contractor's PDF behind Setty's cover page.
//
// An RFI response or a reviewed submittal leaves the office as ONE PDF: the
// Setty form first (portalReturnDoc.js, rendered by Word), then the original
// RFI with its sketches, or the contractor's submittal with the reviewer's
// marks on it. "Generate Response / Return" in the RFI / submittal window
// makes the cover and calls mergePdfs() with the files the person ticked.
// No source file is changed: the pages are copied, markups included, into a
// new document. On a submittal the copy can carry Setty's review stamp, the
// box the office used to add by hand in a PDF editor: the action, "Refer to
// the attached comment sheet by Setty.", the reviewer and the date, on the
// page and in the corner the person picks (drawReviewStamp). The comments
// themselves stay on the cover form.
//
// It uses pdf-lib, which the page loads from PDF_LIB_URL the first time it is
// needed (loadPdfLib in SettyPMS.html). pdf-lib is not installed where the
// unit tests run, so responsePdf.test.mjs covers the rules around it and
// mergePdfs was run against real files (a marked-up one included) when it was
// written. A change to mergePdfs needs that run again.

export const RESPONSE_PDF_VERSION = 3;
// Change the address and the hash together (CLAUDE.md, "CDN libraries").
export const PDF_LIB_URL = "https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js";
export const PDF_LIB_INTEGRITY = "sha384-weMABwrltA6jWR8DDe9Jp5blk+tZQh7ugpCsF3JwSA53WZM9/14PjS5LAJNHNjAI";
// The browser holds every file and the result in memory at once.
export const MERGE_MAX_BYTES = 200 * 1024 * 1024;
export const MERGE_MAX_FILES = 12;

/** A PDF this page made earlier ("RFI-330 Response 12172026.pdf"): not offered as an original. */
export function isOwnReturnName(name) {
  return /\bResponse \d{8}( -r\d+)?\.pdf$/i.test(String(name || "")) || /Setty Revi\w*d/i.test(String(name || ""));
}

/** "12.3 MB" / "840 KB" for the file list. */
export function sizeLabel(bytes) {
  const n = Number(bytes) || 0;
  if (!n) return "";
  return n >= 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB";
}

/**
 * The PDFs to offer, in a steady order: the item's SharePoint folder first,
 * then the office drive, by name inside each; earlier returns left out and a
 * file listed twice (same place and name) kept once.
 */
export function attachmentChoices(files) {
  const seen = new Set();
  return (Array.isArray(files) ? files : [])
    .filter((f) => f && /\.pdf$/i.test(f.name || "") && !isOwnReturnName(f.name))
    .filter((f) => { const k = (f.where || "") + "|" + f.name.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => (a.src === b.src ? 0 : a.src === "sp" ? -1 : b.src === "sp" ? 1 : 0) || String(a.name).localeCompare(String(b.name), undefined, { numeric: true }));
}

/** Why a set of files cannot be merged, or "" when it can. files: [{ name, bytes }]. */
export function mergeProblem(cover, files) {
  const list = Array.isArray(files) ? files : [];
  if (!cover || !cover.length) return "The cover page is empty.";
  if (list.length > MERGE_MAX_FILES) return "At most " + MERGE_MAX_FILES + " files can go behind the cover page; combine the rest by hand.";
  const empty = list.find((f) => !f || !f.bytes || !f.bytes.length);
  if (empty) return (empty && empty.name ? empty.name : "A file") + " is empty.";
  const total = cover.length + list.reduce((n, f) => n + f.bytes.length, 0);
  if (total > MERGE_MAX_BYTES) return "These files are too large to combine in the browser (" + Math.round(total / 1048576) + " MB; the limit is " + Math.round(MERGE_MAX_BYTES / 1048576) + " MB). Untick the largest and combine it by hand.";
  return "";
}

// ── The review stamp ─────────────────────────────────────────────────────────
export const STAMP_PLACES = ["lower-right", "lower-left", "center-right", "center-left", "upper-right", "upper-left", "center"];
// What the panel starts from: most contractors' transmittal sheet is the
// second page behind the cover (after the platform's own cover page).
export const STAMP_DEFAULT = { page: 2, place: "lower-right" };
export const STAMP_PLACE_LABELS = { "lower-right": "Lower right", "lower-left": "Lower left", "center-right": "Centre right", "center-left": "Centre left", "upper-right": "Upper right", "upper-left": "Upper left", center: "Centre" };

/** "2026-06-05" -> "6/5/2026", the way the office writes it in the stamp. */
export function stampDate(date) {
  const m = String(date || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? (+m[2]) + "/" + (+m[3]) + "/" + m[1] : "";
}

// pdf-lib's built-in Helvetica writes Windows-1252 only: a character outside
// it makes drawText throw. Anything else becomes "?".
const CP1252_EXTRA = "\u20AC\u201A\u0192\u201E\u2026\u2020\u2021\u02C6\u2030\u0160\u2039\u0152\u017D\u2018\u2019\u201C\u201D\u2022\u2013\u2014\u02DC\u2122\u0161\u203A\u0153\u017E\u0178";
export function winAnsi(text) {
  let out = "";
  for (const ch of String(text == null ? "" : text)) {
    const c = ch.codePointAt(0);
    if ((c >= 0x20 && c <= 0x7E) || (c >= 0xA1 && c <= 0xFF) || CP1252_EXTRA.includes(ch)) out += ch;
    else if (ch === "\t" || ch === "\r" || ch === "\n" || c === 0xA0) out += " ";
    else out += "?";
  }
  return out;
}

/**
 * The stamp's three lines, as the office writes them:
 *   ACCEPTED AS NOTED
 *   Refer to the attached comment sheet by Setty.
 *   Reviewer: Shari Sharafi 6/5/2026
 * fields: { stamp, reviewer, date (YYYY-MM-DD) }. No stamp picked: [].
 */
export function stampLines(fields) {
  const f = fields || {};
  const action = winAnsi(String(f.stamp || "").trim()).toUpperCase();
  if (!action || action === "?" || action === "\u2014") return [];
  const who = winAnsi(String(f.reviewer || "").trim());
  return [action, "Refer to the attached comment sheet by Setty.", ["Reviewer:", who, stampDate(f.date)].filter(Boolean).join(" ")];
}

/** Break one line into lines no wider than maxWidth; widthOf(string) is in points. */
export function wrapLine(text, maxWidth, widthOf) {
  const lines = [];
  let line = "";
  for (let word of String(text || "").split(/\s+/).filter(Boolean)) {
    while (widthOf(word) > maxWidth && word.length > 1) {
      let n = word.length - 1;
      while (n > 1 && widthOf(word.slice(0, n)) > maxWidth) n--;
      if (line) { lines.push(line); line = ""; }
      lines.push(word.slice(0, n));
      word = word.slice(n);
    }
    const next = line ? line + " " + word : word;
    if (line && widthOf(next) > maxWidth) { lines.push(line); line = word; } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

/**
 * Where the box sits, in the page AS THE READER SEES IT (points, origin
 * bottom-left). view: { width, height }; lines from stampLines; widthOf(text,
 * size). The lower and upper places sit 10% of the page's height in from the
 * edge, clear of the footer and header most cover sheets print there.
 * Returns { x, y, width, height, pad, size, leading, rows }.
 */
export function layoutStamp(view, lines, widthOf, place) {
  const width = Math.max(150, Math.min(250, view.width * 0.42));
  const pad = 7, size = width < 200 ? 8 : 10, leading = size * 1.7;
  const rows = [];
  for (const l of lines || []) rows.push(...wrapLine(l, width - pad * 2, (t) => widthOf(t, size)));
  const height = rows.length * leading + pad * 2 - (leading - size) * 0.5;
  const where = STAMP_PLACES.includes(place) ? place : STAMP_PLACES[0];
  const side = Math.max(12, view.width * 0.05), edge = view.height * 0.1;
  const x = where === "center" ? (view.width - width) / 2 : where.endsWith("right") ? view.width - side - width : side;
  const y = where.startsWith("center") ? (view.height - height) / 2 : where.startsWith("upper") ? view.height - edge - height : edge;
  return { x, y, width, height, pad, size, leading, rows };
}

/**
 * The page as the reader sees it, and the matrix [a b c d e f] that maps a
 * point in that view to page coordinates. box: the page's crop box
 * { x, y, width, height }; rotation: the page's /Rotate (clockwise).
 */
export function viewMatrix(box, rotation) {
  const r = (((Math.round((Number(rotation) || 0) / 90) * 90) % 360) + 360) % 360;
  const { x, y, width: w, height: h } = box;
  if (r === 90) return { width: h, height: w, matrix: [0, 1, -1, 0, x + w, y] };
  if (r === 180) return { width: w, height: h, matrix: [-1, 0, 0, -1, x + w, y + h] };
  if (r === 270) return { width: h, height: w, matrix: [0, -1, 1, 0, x, y + h] };
  return { width: w, height: h, matrix: [1, 0, 0, 1, x, y] };
}

/**
 * Draw the review stamp on one page of an open pdf-lib document: a white box
 * with a green border and purple text, the colours of the office's own stamp.
 * It is drawn INTO the page (not an annotation), so a viewer that hides
 * markups still shows it. Returns false when there is nothing to draw.
 */
export async function drawReviewStamp(PDFLib, doc, pageIndex, fields, place) {
  const lines = stampLines(fields);
  const page = doc.getPages()[pageIndex];
  if (!lines.length || !page) return false;
  const font = await doc.embedFont(PDFLib.StandardFonts.Helvetica);
  const view = viewMatrix(page.getCropBox(), page.getRotation().angle);
  const L = layoutStamp(view, lines, (t, s) => font.widthOfTextAtSize(t, s), place);
  const green = PDFLib.rgb(0.1, 0.8, 0.1), purple = PDFLib.rgb(0.5, 0, 0.85);
  page.pushOperators(PDFLib.pushGraphicsState(), PDFLib.concatTransformationMatrix(...view.matrix));
  page.drawRectangle({ x: L.x, y: L.y, width: L.width, height: L.height, color: PDFLib.rgb(1, 1, 1), borderColor: green, borderWidth: 1.5, opacity: 1 });
  L.rows.forEach((text, i) => page.drawText(text, { x: L.x + L.pad, y: L.y + L.height - L.pad - L.size - i * L.leading + L.size * 0.15, size: L.size, font, color: purple }));
  page.pushOperators(PDFLib.popGraphicsState());
  return true;
}

/**
 * One PDF: the cover's pages, then every page of each file in order.
 * PDFLib is window.PDFLib; cover is the cover PDF's bytes; files is
 * [{ name, bytes }]. opts.stamp = { fields, page, place } draws the review
 * stamp on that page (1 = the first page behind the cover) of the result; a
 * page past the end is refused, not moved. Returns { bytes, pages,
 * coverPages, stamped }. A file that cannot
 * be read stops the whole merge with a message that names it: a return that
 * silently lacks an attachment is worse than no return.
 */
export async function mergePdfs(PDFLib, cover, files, opts) {
  if (!PDFLib || !PDFLib.PDFDocument) throw new Error("The PDF library did not load. Check your connection and try again.");
  const list = Array.isArray(files) ? files : [];
  const problem = mergeProblem(cover, list);
  if (problem) throw new Error(problem);
  const out = await PDFLib.PDFDocument.load(cover);
  const coverPages = out.getPageCount();
  for (const f of list) {
    let src;
    try { src = await PDFLib.PDFDocument.load(f.bytes); }
    catch (e) {
      const why = /encrypt/i.test(String((e && e.message) || e)) ? "is password-protected" : "could not be read as a PDF";
      throw new Error(f.name + " " + why + ". Untick it and combine it with the cover page by hand.");
    }
    const pages = await out.copyPages(src, src.getPageIndices());
    pages.forEach((p) => out.addPage(p));
  }
  let stamped = false;
  const st = opts && opts.stamp;
  if (st && list.length) {
    const behind = out.getPageCount() - coverPages;
    const n = st.page == null ? 1 : Math.floor(Number(st.page));
    if (!(n >= 1 && n <= behind)) throw new Error("The stamp was asked for on page " + (st.page == null ? "" : st.page) + ", but only " + behind + " page" + (behind === 1 ? " follows" : "s follow") + " the cover page. Change the page number next to \"Add the Setty review stamp\" and generate again.");
    stamped = await drawReviewStamp(PDFLib, out, coverPages + n - 1, st.fields, st.place);
  }
  return { bytes: await out.save(), pages: out.getPageCount(), coverPages, stamped };
}
