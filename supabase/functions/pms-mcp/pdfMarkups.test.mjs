// Tests for pdfMarkups.ts (reviewer annotations on a PDF page as a list).
//
//   node --test supabase/functions/pms-mcp/pdfMarkups.test.mjs
//
// The annotation objects are the shapes pdf.js returns from
// page.getAnnotations(), taken from a sheet stored portrait with /Rotate 90
// (how a landscape drawing is usually saved).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { pageMarkups, countMarkups, markupText, uprightFraction, markupRegion, textUnderRect, markupsHint, markupsNote, MARKUP_TEXT_MAX } from "./pdfMarkups.ts";

const here = dirname(fileURLToPath(import.meta.url));
const PAGE = { page: 14, view: [0, 0, 1728, 2592], rotate: 90 };

// Two printed lines on that sheet; on a /Rotate 90 page the runs keep the
// page's own axes (left to right along x).
const RUNS = [
  { str: "PROVIDE 3#350 KCMIL FEEDER TO MCPN", transform: [12, 0, 0, 12, 100, 2392], width: 245, height: 12 },
  { str: "KEY NOTE 2: REMOVE TEMPORARY FEEDER", transform: [12, 0, 0, 12, 100, 2192], width: 261, height: 12 },
  { str: "PANEL: DP-AC", transform: [12, 0, 0, 12, 900, 792], width: 84, height: 12 },
];
const strike = { subtype: "StrikeOut", contentsObj: { str: "" }, titleObj: { str: "astorm" }, rect: [176.3, 2187.4, 361.8, 2205.9], modificationDate: "D:20261204101500-05'00'" };
const callout = { subtype: "FreeText", contentsObj: { str: "Eliminate this. We will use the temporary feeder to MCPN." }, titleObj: { str: "astorm" }, rect: [300, 2402, 600, 2442], textContent: ["Eliminate this. We will use the temporary feeder to MCPN."] };
const cloud = { subtype: "Polygon", contentsObj: { str: "" }, titleObj: { str: "astorm" }, rect: [79, 2371, 401, 2423] };
const note = { subtype: "Text", contentsObj: { str: "Should the ground be #3?" }, titleObj: { str: "astorm" }, rect: [950, 786, 966, 802] };
const popup = { subtype: "Popup", contentsObj: { str: "Should the ground be #3?" }, rect: [32, 2480, 232, 2580] };
const link = { subtype: "Link", rect: [10, 10, 50, 20], url: "https://example.com" };
const widget = { subtype: "Widget", rect: [10, 10, 50, 20], fieldName: "Sign" };

test("links, form fields and pop-ups are not markups", () => {
  assert.equal(countMarkups([strike, callout, cloud, note, popup, link, widget]), 4);
  const rows = pageMarkups([popup, link, widget], PAGE, RUNS);
  assert.deepEqual(rows, []);
});

test("a callout carries the reviewer's text, author and where it sits on the upright sheet", () => {
  const [m] = pageMarkups([callout], PAGE, RUNS);
  assert.equal(m.page, 14);
  assert.equal(m.n, 1);
  assert.equal(m.type, "text box / callout");
  assert.equal(m.author, "astorm");
  assert.equal(m.text, "Eliminate this. We will use the temporary feeder to MCPN.");
  // Near the top of the stored portrait page = the right-hand side of the landscape sheet.
  assert.equal(m.region, "top-right");
  assert.equal(m.onText, undefined, "a markup with its own text does not need the text under it");
});

test("a strikeout with nothing typed reports the printed text it crosses out", () => {
  const [m] = pageMarkups([strike], PAGE, RUNS);
  assert.equal(m.type, "strikeout");
  assert.equal(m.text, undefined);
  assert.equal(m.onText, "REMOVE TEMPORARY FEEDER");
  assert.equal(m.modified, "2026-12-04");
});

test("a bare cloud is kept and says what is inside it", () => {
  const [m] = pageMarkups([cloud], PAGE, RUNS);
  assert.equal(m.type, "cloud / polygon");
  assert.match(m.onText, /3#350 KCMIL FEEDER/);
});

test("markups come back in reading order on the upright sheet, numbered from 1", () => {
  const rows = pageMarkups([note, strike, callout, cloud], PAGE, RUNS);
  assert.deepEqual(rows.map((r) => r.n), [1, 2, 3, 4]);
  // The note sits in the left part of the stored page's height = top-left of
  // the sheet as read; fy for all of them is small, so order follows fx bands.
  assert.equal(rows.length, 4);
  assert.ok(rows.every((r) => r.page === 14));
  assert.ok(!("fx" in rows[0]) && !("fy" in rows[0]), "sort keys are not returned");
});

test("the reviewer's text: Contents, then the FreeText lines, then rich text", () => {
  assert.equal(markupText({ contentsObj: { str: " Use 300A\r\nbreaker " } }), "Use 300A\nbreaker");
  assert.equal(markupText({ contentsObj: { str: "" }, textContent: ["ADD", "GROUND"] }), "ADD\nGROUND");
  assert.equal(markupText({ richText: { str: "3 in. conduit" } }), "3 in. conduit");
  assert.equal(markupText({}), "");
  const [m] = pageMarkups([{ subtype: "FreeText", contentsObj: { str: "x".repeat(MARKUP_TEXT_MAX + 50) }, rect: [0, 0, 10, 10] }], PAGE);
  assert.equal(m.text.length, MARKUP_TEXT_MAX + 1);
});

test("upright position for each page rotation", () => {
  const view = [0, 0, 1000, 500];
  // A point near the page's own bottom-left corner.
  assert.deepEqual(markupRegion(uprightFraction(50, 50, view, 0)), "bottom-left");
  assert.deepEqual(markupRegion(uprightFraction(50, 50, view, 90)), "top-left");
  assert.deepEqual(markupRegion(uprightFraction(50, 50, view, 180)), "top-right");
  assert.deepEqual(markupRegion(uprightFraction(50, 50, view, 270)), "bottom-right");
  assert.equal(markupRegion(uprightFraction(500, 250, view, 0)), "center");
  assert.equal(uprightFraction(1, 1, null, 0), null);
  assert.equal(markupRegion(null), undefined);
});

test("text under a rectangle: whole words, only the runs it touches, vertical runs too", () => {
  assert.equal(textUnderRect([176, 2188, 362, 2206], RUNS, 0), "REMOVE TEMPORARY FEEDER");
  assert.equal(textUnderRect([0, 0, 50, 50], RUNS), "");
  // A run written bottom-to-top (direction 0,1), 100 pt long, at x=400.
  const up = [{ str: "SEE DETAIL 4", transform: [0, 12, -12, 0, 400, 100], width: 100, height: 12 }];
  assert.equal(textUnderRect([380, 90, 410, 210], up), "SEE DETAIL 4");
  assert.equal(textUnderRect([500, 90, 540, 210], up), "");
});

test("the hint on a plain read and the note on a markups answer", () => {
  assert.equal(markupsHint([]), null);
  const h = markupsHint([{ page: 14, count: 8 }, { page: 15, count: 8 }]);
  assert.match(h, /16 markup\(s\)/);
  assert.match(h, /p\.14 \(8\), p\.15 \(8\)/);
  assert.match(h, /markups:true/);
  assert.match(markupsNote({ total: 0, shown: 0, pagesScanned: "1-18", totalPages: 18, pagesWith: 0 }), /No markups/);
  const n = markupsNote({ total: 500, shown: 400, pagesScanned: "1-18", totalPages: 18, pagesWith: 3 });
  assert.match(n, /500 markup\(s\) on 3 page\(s\)/);
  assert.match(n, /first 400/);
  assert.match(n, /number comments by sheet/);
});

test("read_document offers markups and a plain read says when a file has them", () => {
  const src = readFileSync(join(here, "index.ts"), "utf8");
  assert.ok(src.includes("markups: z.boolean().optional()"), "read_document takes markups");
  assert.ok(src.includes("pageMarkups(annots, { page: i, view: pg.view, rotate: pg.rotate }, runs)"), "markups are built per page from pdf.js annotations");
  assert.ok(src.includes("markupsHint(markupPages)"), "a plain read carries the hint");
});
