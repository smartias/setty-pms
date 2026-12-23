// responsePdf.js — putting the contractor's PDF behind Setty's cover page.
//
// An RFI response or a reviewed submittal leaves the office as ONE PDF: the
// Setty form first (portalReturnDoc.js, rendered by Word), then the original
// RFI with its sketches, or the contractor's submittal with the reviewer's
// marks on it. "Generate Response / Return" in the RFI / submittal window
// makes the cover and calls mergePdfs() with the files the person ticked.
// Nothing is drawn on anybody's pages and no source file is changed: the pages
// are copied, markups included, into a new document.
//
// It uses pdf-lib, which the page loads from PDF_LIB_URL the first time it is
// needed (loadPdfLib in SettyPMS.html). pdf-lib is not installed where the
// unit tests run, so responsePdf.test.mjs covers the rules around it and
// mergePdfs was run against real files (a marked-up one included) when it was
// written. A change to mergePdfs needs that run again.

export const RESPONSE_PDF_VERSION = 1;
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

/**
 * One PDF: the cover's pages, then every page of each file in order.
 * PDFLib is window.PDFLib; cover is the cover PDF's bytes; files is
 * [{ name, bytes }]. Returns { bytes, pages, coverPages }. A file that cannot
 * be read stops the whole merge with a message that names it: a return that
 * silently lacks an attachment is worse than no return.
 */
export async function mergePdfs(PDFLib, cover, files) {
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
  return { bytes: await out.save(), pages: out.getPageCount(), coverPages };
}
