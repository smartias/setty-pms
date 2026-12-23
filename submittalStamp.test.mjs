// The Setty review box drawn on a contractor's submittal PDF (submittalStamp.js).
// pdf-lib is not installed where the tests run, so this covers the rules around
// it: the file name, the text it may write, wrapping, where the box sits and
// how a rotated page is handled. stampPdf itself was run against real PDFs
// (all four rotations, a crop box, long notes) when it was written.
//
//   node --test submittalStamp.test.mjs
import { strict as assert } from "node:assert";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  stampDate, stampedFileName, winAnsi, wrapText, layoutStamp, viewMatrix, stampPdf,
  STAMP_CORNERS, PDF_LIB_URL, PDF_LIB_INTEGRITY, STAMP_MAX_BYTES,
} from "./submittalStamp.js";

const measure = { regular: (t, s) => t.length * s * 0.5, bold: (t, s) => t.length * s * 0.55 };
const FIELDS = { date: "2026-08-11", stamp: "Approved as Noted", notes: 'Use Hilti KB3, 5/8" x 8.5" Stl. Stl.', reviewer: "Shari Sharafi" };
const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

test("the date and the file name follow the returns filed on the office drive", () => {
  assert.equal(stampDate("2026-08-11"), "8-11-26");
  assert.equal(stampDate("2026-12-03T10:00:00Z"), "12-3-26");
  assert.equal(stampDate(""), "");
  assert.equal(stampedFileName("232113-026-0 Wedge Anchors HTHW Vault Piping-Boilermatic.pdf", "2026-08-11"),
    "232113-026-0 Wedge Anchors HTHW Vault Piping-Boilermatic Setty Reviewed 8-11-26.pdf");
  assert.equal(stampedFileName("A.PDF", "2026-08-11", 2), "A Setty Reviewed 8-11-26 -r2.pdf");
  // Stamping a stamped copy again does not stack the suffix.
  assert.equal(stampedFileName("A Setty Reviewed 8-11-26.pdf", "2026-08-12"), "A Setty Reviewed 8-12-26.pdf");
  assert.equal(stampedFileName("A Setty Reviwd 8-11-26.pdf", "2026-08-12"), "A Setty Reviewed 8-12-26.pdf");
  assert.equal(stampedFileName('a/b:c#"d.pdf', "2026-08-11"), "a-b-c--d Setty Reviewed 8-11-26.pdf");
});

test("only characters the built-in font can write reach the PDF", () => {
  assert.equal(winAnsi('5/8" x 8.5" \u00b0F \u00bd \u2013 \u201cok\u201d'), '5/8" x 8.5" \u00b0F \u00bd \u2013 \u201cok\u201d');
  assert.equal(winAnsi("flow \u2265 3 gpm \u2192 verify"), "flow >= 3 gpm -> verify");
  assert.equal(winAnsi("a\tb\r\nc"), "a b \nc");
  assert.equal(winAnsi("\u4e2d \ud83d\ude00"), "? ?");
  assert.equal(winAnsi(null), "");
});

test("wrapping keeps line breaks, splits a word that is wider than the line", () => {
  const w = t => t.length;
  assert.deepEqual(wrapText("one two three four", 9, w), ["one two", "three", "four"]);
  assert.deepEqual(wrapText("a\n\nb", 9, w), ["a", "", "b"]);
  assert.deepEqual(wrapText("abcdefghijkl mn", 5, w), ["abcde", "fghij", "kl mn"]);
  assert.deepEqual(wrapText("", 5, w), []);
  for (const line of wrapText("the quick brown fox jumps over the lazy dog ".repeat(5), 20, w)) assert.ok(line.length <= 20, line);
});

test("the box holds the four lines the office writes and sits inside the page in every corner", () => {
  const view = { width: 612, height: 792 };
  const L = layoutStamp(view, FIELDS, measure, "bottom-left");
  assert.deepEqual(L.rows.map(r => r.text), [
    "SETTY & ASSOCIATES", "Review Date: 8-11-26", "Setty Review: APPROVED AS NOTED.",
    'Notes: Use Hilti KB3, 5/8" x 8.5" Stl. Stl.', "Reviewed by: Shari Sharafi.",
  ]);
  assert.equal(L.notesMoved, false);
  assert.ok(L.x < 40 && L.y < 40, "bottom-left by default");
  for (const corner of STAMP_CORNERS) {
    const b = layoutStamp(view, FIELDS, measure, corner);
    assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.width <= view.width && b.y + b.height <= view.height, corner);
    assert.equal(b.x > view.width / 2, corner.endsWith("right"), corner);
    assert.equal(b.y > view.height / 2, corner.startsWith("top"), corner);
  }
  assert.equal(layoutStamp(view, FIELDS, measure, "nonsense").x, L.x);
  // A small page: the box still fits.
  const small = layoutStamp({ width: 300, height: 300 }, FIELDS, measure, "top-right");
  assert.ok(small.x >= 0 && small.x + small.width <= 300 && small.y >= 0 && small.y + small.height <= 300);
});

test("no notes: no Notes line. Long notes move to their own page and the box says so", () => {
  const none = layoutStamp({ width: 612, height: 792 }, { ...FIELDS, notes: "" }, measure);
  assert.ok(!none.rows.some(r => /^Notes:/.test(r.text)));
  const long = layoutStamp({ width: 612, height: 792 }, { ...FIELDS, notes: "Revise the hanger spacing calculation. ".repeat(120) }, measure);
  assert.equal(long.notesMoved, true);
  assert.ok(long.rows.some(r => r.text === "Notes: see the Setty review notes on the last page."));
  assert.ok(long.height <= 792 * 0.4 + 1);
});

test("a rotated page: the reader's corners map to the right page corners", () => {
  const box = { x: 0, y: 0, width: 600, height: 800 };
  let v = viewMatrix(box, 0);
  assert.deepEqual([v.width, v.height], [600, 800]);
  assert.deepEqual(apply(v.matrix, 0, 0), [0, 0]);
  // Rotated 90 clockwise for display: the reader's bottom-left is the page's bottom-right.
  v = viewMatrix(box, 90);
  assert.deepEqual([v.width, v.height], [800, 600]);
  assert.deepEqual(apply(v.matrix, 0, 0), [600, 0]);
  assert.deepEqual(apply(v.matrix, 800, 600), [0, 800]);
  v = viewMatrix(box, 180);
  assert.deepEqual(apply(v.matrix, 0, 0), [600, 800]);
  v = viewMatrix(box, 270);
  assert.deepEqual([v.width, v.height], [800, 600]);
  assert.deepEqual(apply(v.matrix, 0, 0), [0, 800]);
  assert.deepEqual(apply(v.matrix, 800, 600), [600, 0]);
  // A crop box that does not start at 0,0, and odd rotation values.
  assert.deepEqual(apply(viewMatrix({ x: 100, y: 50, width: 400, height: 500 }, 0).matrix, 0, 0), [100, 50]);
  assert.deepEqual(viewMatrix(box, -90).matrix, viewMatrix(box, 270).matrix);
  assert.deepEqual(viewMatrix(box, 450).matrix, viewMatrix(box, 90).matrix);
  // Every rotation keeps the reader's whole view inside the page.
  for (const r of [0, 90, 180, 270]) {
    const m = viewMatrix(box, r);
    for (const [x, y] of [[0, 0], [m.width, 0], [0, m.height], [m.width, m.height]]) {
      const [px, py] = apply(m.matrix, x, y);
      assert.ok(px >= 0 && px <= 600 && py >= 0 && py <= 800, r + " " + x + "," + y);
    }
  }
});

test("stampPdf refuses what it cannot stamp, in words a person can act on", async () => {
  await assert.rejects(stampPdf(null, new Uint8Array(4), {}), /PDF library did not load/);
  const lib = { PDFDocument: { load: async () => { throw new Error("Input document to `PDFDocument.load` is encrypted."); } } };
  await assert.rejects(stampPdf(lib, new Uint8Array(4), {}), /password-protected.*Copy review stamp/);
  await assert.rejects(stampPdf(lib, new Uint8Array(0), {}), /empty/);
  await assert.rejects(stampPdf(lib, { length: STAMP_MAX_BYTES + 1 }, {}), /too large/);
  const bad = { PDFDocument: { load: async () => { throw new Error("No PDF header found"); } } };
  await assert.rejects(stampPdf(bad, new Uint8Array(4), {}), /could not be read as a PDF/);
});

test("the library address names an exact version and carries a hash; the page loads it with both", () => {
  assert.match(PDF_LIB_URL, /^https:\/\/cdn\.jsdelivr\.net\/npm\/pdf-lib@\d+\.\d+\.\d+\/dist\/pdf-lib\.min\.js$/);
  assert.match(PDF_LIB_INTEGRITY, /^sha384-[A-Za-z0-9+/]{64}$/);
  const html = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8");
  assert.match(html, /el\.src = S\.PDF_LIB_URL; el\.integrity = S\.PDF_LIB_INTEGRITY; el\.crossOrigin = "anonymous";/);
});
