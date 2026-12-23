// submittalStamp.js — the Setty review box drawn on a contractor's submittal PDF.
//
// The office returns a submittal as the contractor's OWN PDF with a review box
// on its first page (review date, "Setty Review: <STAMP>.", notes, reviewed
// by), saved as "<original name> Setty Reviewed <date>.pdf". Reviewers used to
// type that box by hand; "Stamp submittal PDF" in the RFI / submittal window of
// SettyPMS.html draws it from the stamp and the review comments on the item.
//
// The original file is never changed: stampPdf returns new bytes. The box is
// drawn INTO the page (not an annotation), so it cannot be dragged off or lost
// in a viewer that hides markups. Notes too long for the box go on a page
// added at the end, and the box says so.
//
// pdf-lib does the PDF work and is passed in (window.PDFLib in the browser,
// loaded on demand), so the layout rules here run in node without it
// (submittalStamp.test.mjs). No dependencies of its own.

export const SUBMITTAL_STAMP_VERSION = 1;

// pdf-lib on jsdelivr: the page loads this the first time a PDF is stamped.
// Change the version and the hash together.
export const PDF_LIB_URL = "https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js";
export const PDF_LIB_INTEGRITY = "sha384-weMABwrltA6jWR8DDe9Jp5blk+tZQh7ugpCsF3JwSA53WZM9/14PjS5LAJNHNjAI";

export const STAMP_CORNERS = ["bottom-left", "bottom-right", "top-left", "top-right"];
export const STAMP_MAX_BYTES = 150 * 1024 * 1024;

/** "2026-08-11" -> "8-11-26", the way the office writes the review date. */
export function stampDate(date) {
  const m = String(date || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? (+m[2]) + "-" + (+m[3]) + "-" + m[1].slice(2) : "";
}

/** "232113-026-0 Wedge Anchors.pdf" -> "232113-026-0 Wedge Anchors Setty Reviewed 8-11-26.pdf". */
export function stampedFileName(originalName, date, revision) {
  const base = String(originalName || "Submittal.pdf").replace(/\.pdf$/i, "")
    .replace(/\s+Setty Revi\w*d\b.*$/i, "")            // stamping a stamped copy again
    .replace(/[\\/:*?"<>|#%]/g, "-").replace(/\s+/g, " ").trim().slice(0, 150) || "Submittal";
  return base + " Setty Reviewed " + stampDate(date) + (revision > 1 ? " -r" + revision : "") + ".pdf";
}

// The fonts pdf-lib has built in (Helvetica) write Windows-1252 only: a
// character outside it makes drawText throw. Common engineering characters get
// a plain spelling; anything else becomes "?".
const CP1252_EXTRA = "\u20AC\u201A\u0192\u201E\u2026\u2020\u2021\u02C6\u2030\u0160\u2039\u0152\u017D\u2018\u2019\u201C\u201D\u2022\u2013\u2014\u02DC\u2122\u0161\u203A\u0153\u017E\u0178";
const SPELLED = { "\u2265": ">=", "\u2264": "<=", "\u2260": "!=", "\u2192": "->", "\u2190": "<-", "\u2248": "~", "\u2300": "dia.", "\u2126": "ohm",
  "\u2032": "'", "\u2033": '"', "\u2212": "-", "\u2010": "-", "\u2011": "-", "\u2012": "-", "\u2015": "-", "\u00A0": " ", "\u2009": " ", "\u200B": "", "\uFEFF": "", "\u2713": "x", "\u2714": "x" };
export function winAnsi(text) {
  let out = "";
  for (const ch of String(text == null ? "" : text)) {
    const c = ch.codePointAt(0);
    if (ch === "\n" || (c >= 0x20 && c <= 0x7E) || (c >= 0xA1 && c <= 0xFF) || CP1252_EXTRA.includes(ch)) out += ch;
    else if (ch in SPELLED) out += SPELLED[ch];
    else if (ch === "\t" || ch === "\r") out += " ";
    else out += "?";
  }
  return out;
}

/**
 * Break text into lines no wider than maxWidth. widthOf(string) measures in
 * points. Line breaks in the text are kept; a word wider than a line is split.
 */
export function wrapText(text, maxWidth, widthOf) {
  const lines = [];
  for (const para of String(text || "").split("\n")) {
    let line = "";
    for (let word of para.split(/\s+/).filter(Boolean)) {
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
    lines.push(line);
  }
  while (lines.length && !lines[lines.length - 1]) lines.pop();
  return lines;
}

/**
 * Where the box sits and what it says. Everything is in the page AS THE READER
 * SEES IT (points, origin bottom-left), so a rotated page needs no special case
 * here; viewMatrix turns it into page coordinates.
 *
 * view: { width, height }. fields: { date, stamp, notes, reviewer }.
 * measure: { regular(text, size), bold(text, size) } -> width in points.
 * Returns { x, y, width, height, pad, size, leading, rows: [{ text, bold }],
 * notesMoved } where notesMoved means the notes did not fit and go on a page
 * of their own.
 */
export function layoutStamp(view, fields, measure, corner) {
  const margin = Math.max(12, Math.min(28, view.width * 0.04));
  const width = Math.max(150, Math.min(270, view.width * 0.46));
  const pad = 7, size = width < 200 ? 7.5 : 9, leading = size * 1.3;
  const inner = width - pad * 2;
  const reg = t => measure.regular(t, size), bold = t => measure.bold(t, size);
  const head = [
    { text: "SETTY & ASSOCIATES", bold: true },
    { text: "Review Date: " + stampDate(fields.date) },
    ...wrapText("Setty Review: " + winAnsi(String(fields.stamp || "").toUpperCase()) + ".", inner, bold).map(text => ({ text, bold: true })),
  ];
  const foot = wrapText("Reviewed by: " + winAnsi(String(fields.reviewer || "").trim()) + ".", inner, reg).map(text => ({ text }));
  const notes = winAnsi(String(fields.notes || "").trim());
  const noteRows = notes ? wrapText("Notes: " + notes, inner, reg).map(text => ({ text })) : [];
  // The box may take up to 40% of the page's height; longer notes move to their own page.
  const maxRows = Math.max(6, Math.floor((view.height * 0.4 - pad * 2) / leading));
  const notesMoved = head.length + noteRows.length + foot.length > maxRows;
  const rows = [...head, ...(notesMoved ? [{ text: "Notes: see the Setty review notes on the last page." }] : noteRows), ...foot];
  const height = rows.length * leading + pad * 2;
  const c = STAMP_CORNERS.includes(corner) ? corner : "bottom-left";
  const x = c.endsWith("right") ? view.width - margin - width : margin;
  const y = c.startsWith("top") ? view.height - margin - height : margin;
  return { x, y, width, height, pad, size, leading, rows, notesMoved };
}

/**
 * The page as the reader sees it, and the matrix [a b c d e f] that maps a
 * point in that view to page coordinates. box: the page's crop box
 * { x, y, width, height }; rotation: the page's /Rotate (0, 90, 180, 270,
 * clockwise).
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
 * Draw the review box on page 1 and return the new file's bytes.
 * PDFLib: the pdf-lib module. bytes: the contractor's PDF (Uint8Array).
 * opts: { date (YYYY-MM-DD), stamp, notes (plain text), reviewer, corner }.
 * Returns { bytes, notesMoved, pages }. Throws a message a person can read.
 */
export async function stampPdf(PDFLib, bytes, opts) {
  if (!PDFLib || !PDFLib.PDFDocument) throw new Error("The PDF library did not load. Reload the page and try again.");
  if (!bytes || !bytes.length) throw new Error("That file is empty.");
  if (bytes.length > STAMP_MAX_BYTES) throw new Error("That PDF is " + Math.round(bytes.length / 1048576) + " MB, too large to stamp in the browser. Use Copy review stamp and add the box in your PDF editor.");
  let doc;
  try {
    doc = await PDFLib.PDFDocument.load(bytes, { updateMetadata: false });
  } catch (e) {
    if (/encrypt/i.test(String((e && e.message) || e))) throw new Error("That PDF is password-protected or locked against changes, so it cannot be stamped here. Use Copy review stamp and add the box in your PDF editor.");
    throw new Error("That file could not be read as a PDF (" + String((e && e.message) || e).slice(0, 120) + ").");
  }
  const pages = doc.getPages();
  if (!pages.length) throw new Error("That PDF has no pages.");
  const regular = await doc.embedFont(PDFLib.StandardFonts.Helvetica);
  const boldFont = await doc.embedFont(PDFLib.StandardFonts.HelveticaBold);
  const measure = { regular: (t, s) => regular.widthOfTextAtSize(t, s), bold: (t, s) => boldFont.widthOfTextAtSize(t, s) };
  const page = pages[0];
  const view = viewMatrix(page.getCropBox(), page.getRotation().angle);
  const L = layoutStamp(view, opts || {}, measure, opts && opts.corner);
  const red = PDFLib.rgb(0.765, 0.016, 0.016), ink = PDFLib.rgb(0.07, 0.07, 0.07);
  page.pushOperators(PDFLib.pushGraphicsState(), PDFLib.concatTransformationMatrix(...view.matrix));
  page.drawRectangle({ x: L.x, y: L.y, width: L.width, height: L.height, color: PDFLib.rgb(1, 1, 1), borderColor: red, borderWidth: 1.5, opacity: 1 });
  L.rows.forEach((row, i) => {
    page.drawText(row.text, { x: L.x + L.pad, y: L.y + L.height - L.pad - L.size - i * L.leading + L.size * 0.15,
      size: L.size, font: row.bold ? boldFont : regular, color: i === 0 ? red : ink });
  });
  page.pushOperators(PDFLib.popGraphicsState());

  if (L.notesMoved) {
    const size = 10, leading = 14, margin = 54, W = 612, H = 792;
    const head = ["SETTY & ASSOCIATES: REVIEW NOTES", "Review Date: " + stampDate(opts.date) + "    Setty Review: " + winAnsi(String(opts.stamp || "").toUpperCase()) + ".", ""];
    const body = wrapText(winAnsi(String(opts.notes || "").trim()), W - margin * 2, t => regular.widthOfTextAtSize(t, size));
    const tail = ["", "Reviewed by: " + winAnsi(String(opts.reviewer || "").trim()) + "."];
    const lines = [...head.map((text, i) => ({ text, bold: i < 2 })), ...body.map(text => ({ text })), ...tail.map(text => ({ text }))];
    const perPage = Math.floor((H - margin * 2) / leading);
    for (let at = 0; at < lines.length; at += perPage) {
      const p = doc.addPage([W, H]);
      lines.slice(at, at + perPage).forEach((row, i) => {
        if (row.text) p.drawText(row.text, { x: margin, y: H - margin - size - i * leading, size, font: row.bold ? boldFont : regular, color: at === 0 && i === 0 ? red : ink });
      });
    }
  }
  return { bytes: await doc.save(), notesMoved: L.notesMoved, pages: doc.getPageCount() };
}
