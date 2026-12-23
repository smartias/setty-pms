// The contractor's PDF behind Setty's cover page (responsePdf.js). pdf-lib is
// not installed where the tests run, so mergePdfs is exercised with a stand-in
// that records what it is asked to do; the real library was run against real
// files when the module was written.
//
//   node --test responsePdf.test.mjs
import { strict as assert } from "node:assert";
import test from "node:test";
import { readFileSync, existsSync } from "node:fs";
import {
  isOwnReturnName, sizeLabel, attachmentChoices, mergeProblem, mergePdfs,
  PDF_LIB_URL, PDF_LIB_INTEGRITY, MERGE_MAX_BYTES, MERGE_MAX_FILES,
  RESPONSE_PDF_VERSION, STAMP_PLACES, STAMP_DEFAULT, STAMP_PLACE_LABELS, stampDate, stampLines, winAnsi, wrapLine, layoutStamp, viewMatrix, drawReviewStamp,
} from "./responsePdf.js";

const html = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8");

// A stand-in for pdf-lib: a "document" is a list of page labels.
function fakeLib(log = []) {
  const doc = (pages) => ({
    pages,
    getPageCount() { return this.pages.length; },
    getPageIndices() { return this.pages.map((_, i) => i); },
    async copyPages(src, idx) { return idx.map((i) => src.pages[i]); },
    addPage(p) { this.pages.push(p); },
    async save() { log.push("save"); return new Uint8Array(this.pages.length); },
  });
  return { PDFDocument: { async load(bytes) {
    if (bytes.bad) throw new Error(bytes.bad);
    return doc(Array.from({ length: bytes.pages }, (_, i) => bytes.tag + (i + 1)));
  } } };
}
const pdf = (tag, pages, extra = {}) => Object.assign(new Uint8Array(8), { tag, pages }, extra);

test("an earlier return is not offered as an original", () => {
  assert.equal(isOwnReturnName("RFI-330 Response 12172026.pdf"), true);
  assert.equal(isOwnReturnName("221316-009-2 Response 12022026 -r2.pdf"), true);
  assert.equal(isOwnReturnName("232113-026-0 Wedge Anchors Setty Reviwd 8-11-26.pdf"), true);
  assert.equal(isOwnReturnName("RFI-330 Type K Fixture.pdf"), false);
  assert.equal(isOwnReturnName("Contractor Response to comments.pdf"), false);
});

test("the list offered: PDFs only, SharePoint first, by name, each once", () => {
  const list = attachmentChoices([
    { name: "b.pdf", src: "drive", where: "N:" }, { name: "RFI-10 sketch.pdf", src: "sp", where: "SharePoint" },
    { name: "RFI-2 form.pdf", src: "sp", where: "SharePoint" }, { name: "photo.jpg", src: "sp", where: "SharePoint" },
    { name: "RFI-2 Response 12172026.pdf", src: "sp", where: "SharePoint" }, { name: "B.PDF", src: "drive", where: "N:" }, null,
  ]);
  assert.deepEqual(list.map((f) => f.name), ["RFI-2 form.pdf", "RFI-10 sketch.pdf", "b.pdf"]);
  assert.deepEqual(attachmentChoices(null), []);
  assert.equal(sizeLabel(12.34 * 1048576), "12.3 MB");
  assert.equal(sizeLabel(2048), "2 KB");
  assert.equal(sizeLabel(0), "");
});

test("the cover comes first, then every page of each file in the order given", async () => {
  const log = [];
  const r = await mergePdfs(fakeLib(log), pdf("c", 2), [{ name: "a.pdf", bytes: pdf("a", 3) }, { name: "b.pdf", bytes: pdf("b", 1) }]);
  assert.equal(r.pages, 6);
  assert.equal(r.coverPages, 2);
  assert.deepEqual(log, ["save"]);
  const alone = await mergePdfs(fakeLib(), pdf("c", 1), []);
  assert.equal(alone.pages, 1);
});

test("a file that cannot be read stops the merge and is named", async () => {
  const lib = fakeLib();
  await assert.rejects(mergePdfs(lib, pdf("c", 1), [{ name: "locked.pdf", bytes: pdf("x", 1, { bad: "Input document is encrypted" }) }]), /locked\.pdf is password-protected\. Untick it/);
  await assert.rejects(mergePdfs(lib, pdf("c", 1), [{ name: "scan.pdf", bytes: pdf("x", 1, { bad: "No PDF header found" }) }]), /scan\.pdf could not be read as a PDF/);
  await assert.rejects(mergePdfs(null, pdf("c", 1), []), /PDF library did not load/);
});

test("limits are checked before anything is loaded", () => {
  assert.equal(mergeProblem(pdf("c", 1), [{ name: "a.pdf", bytes: pdf("a", 1) }]), "");
  assert.match(mergeProblem(new Uint8Array(0), []), /cover page is empty/);
  assert.match(mergeProblem(pdf("c", 1), [{ name: "a.pdf", bytes: new Uint8Array(0) }]), /a\.pdf is empty/);
  assert.match(mergeProblem(pdf("c", 1), Array.from({ length: MERGE_MAX_FILES + 1 }, (_, i) => ({ name: i + ".pdf", bytes: pdf("a", 1) }))), /At most 12 files/);
  assert.match(mergeProblem(pdf("c", 1), [{ name: "big.pdf", bytes: { length: MERGE_MAX_BYTES } }]), /too large to combine/);
});

test("the library address names an exact version and carries a hash; the page loads it with both", () => {
  assert.match(PDF_LIB_URL, /^https:\/\/cdn\.jsdelivr\.net\/npm\/pdf-lib@\d+\.\d+\.\d+\/dist\/pdf-lib\.min\.js$/);
  assert.match(PDF_LIB_INTEGRITY, /^sha384-[A-Za-z0-9+/]{64}$/);
  assert.match(html, /el\.src = S\.PDF_LIB_URL; el\.integrity = S\.PDF_LIB_INTEGRITY; el\.crossOrigin = "anonymous";/);
  assert.match(html, /import \* as ResponsePdf from "\.\/responsePdf\.js";/);
});

// ── The review stamp ─────────────────────────────────────────────────────────
// The office's own stamp, read off a return filed on the drive (SAPX196006.00,
// 232113-012-1, 6/5/2026): a green box on the contractor's transmittal page,
// "ACCEPTED AS NOTED / Refer to the attached comment sheet by Setty. /
// Reviewer: <name> <date>". drawReviewStamp was run with the real pdf-lib
// against a real issued return (pages 1 and 2, three places) on 2026-12-23.
const FIELDS = { stamp: "Approved as Noted", reviewer: "Paul Dumitrescu", date: "2026-12-23" };
const widthOf = (t, size) => t.length * size * 0.5;

test("the stamp says what the office's stamp says", () => {
  assert.deepEqual(stampLines(FIELDS), ["APPROVED AS NOTED", "Refer to the attached comment sheet by Setty.", "Reviewer: Paul Dumitrescu 12/23/2026"]);
  assert.deepEqual(stampLines({ stamp: "Rejected", date: "2026-06-05" }), ["REJECTED", "Refer to the attached comment sheet by Setty.", "Reviewer: 6/5/2026"]);
  assert.deepEqual(stampLines({ stamp: "\u2014" }), [], "no stamp picked: nothing to draw");
  assert.deepEqual(stampLines({}), []);
  assert.equal(stampDate("2026-06-05"), "6/5/2026");
  assert.equal(stampDate(""), "");
  assert.equal(winAnsi("Zo\u00eb \u4e2d\tX"), "Zo\u00eb ? X", "only what the built-in font can write");
});

test("a long line wraps inside the box", () => {
  assert.deepEqual(wrapLine("aaa bbb ccc", 7 * 5, (t) => t.length * 5), ["aaa bbb", "ccc"]);
  assert.deepEqual(wrapLine("abcdefghij", 4 * 5, (t) => t.length * 5), ["abcd", "efgh", "ij"]);
  assert.deepEqual(wrapLine("", 50, (t) => t.length * 5), []);
});

test("the box stays on the page in every place, 10% in from the top or bottom", () => {
  const view = { width: 612, height: 792 };
  for (const place of STAMP_PLACES) {
    const L = layoutStamp(view, stampLines(FIELDS), widthOf, place);
    assert.ok(L.x >= 0 && L.x + L.width <= view.width, place + " fits across");
    assert.ok(L.y >= 0 && L.y + L.height <= view.height, place + " fits up and down");
    assert.equal(L.rows.length, 3, place);
    assert.ok(STAMP_PLACE_LABELS[place], place + " has a label");
  }
  const lr = layoutStamp(view, stampLines(FIELDS), widthOf, "lower-right");
  assert.equal(lr.y, 79.2, "clear of a footer");
  assert.ok(lr.x > view.width / 2);
  const ul = layoutStamp(view, stampLines(FIELDS), widthOf, "upper-left");
  assert.ok(ul.x < 60 && Math.abs(ul.y + ul.height - (792 - 79.2)) < 1e-6);
  assert.deepEqual(layoutStamp(view, stampLines(FIELDS), widthOf, "nowhere"), lr, "an unknown place is the default");
  // Centre right and centre left: halfway up, at the side margins.
  const cr = layoutStamp(view, stampLines(FIELDS), widthOf, "center-right"), cl = layoutStamp(view, stampLines(FIELDS), widthOf, "center-left");
  const mid = layoutStamp(view, stampLines(FIELDS), widthOf, "center");
  assert.equal(cr.y, mid.y); assert.equal(cl.y, mid.y);
  assert.equal(cr.x, lr.x); assert.equal(cl.x, ul.x);
  assert.ok(STAMP_PLACES.includes("center-right") && STAMP_PLACES.includes("center-left"));
  // A narrow page: a smaller box and smaller type, still inside.
  const small = layoutStamp({ width: 300, height: 400 }, stampLines(FIELDS), widthOf, "lower-right");
  assert.ok(small.width <= 150 && small.size === 8 && small.x >= 0);
});

test("a rotated page is stamped the way the reader sees it", () => {
  const box = { x: 0, y: 0, width: 612, height: 792 };
  const at = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  assert.deepEqual(viewMatrix(box, 0), { width: 612, height: 792, matrix: [1, 0, 0, 1, 0, 0] });
  const r90 = viewMatrix(box, 90);
  assert.deepEqual([r90.width, r90.height], [792, 612]);
  assert.deepEqual(at(r90.matrix, 0, 0), [612, 0], "the reader's bottom-left is the page's bottom-right");
  assert.deepEqual(at(viewMatrix(box, 180).matrix, 0, 0), [612, 792]);
  assert.deepEqual(at(viewMatrix(box, 270).matrix, 0, 0), [0, 792]);
  assert.deepEqual(viewMatrix(box, -90), viewMatrix(box, 270));
});

// A stand-in that records drawing calls, for drawReviewStamp and the page rule.
function drawLib(log) {
  const page = (label) => ({ label, getCropBox: () => ({ x: 0, y: 0, width: 612, height: 792 }), getRotation: () => ({ angle: 0 }),
    pushOperators() {}, drawRectangle(o) { log.push(["box", label, o.borderColor]); }, drawText(t) { log.push(["text", label, t]); } });
  const doc = (labels) => ({ list: labels.map(page),
    getPageCount() { return this.list.length; }, getPageIndices() { return this.list.map((_, i) => i); }, getPages() { return this.list; },
    async copyPages(src, idx) { return idx.map((i) => src.list[i]); }, addPage(p) { this.list.push(p); },
    async embedFont() { return { widthOfTextAtSize: widthOf }; }, async save() { return new Uint8Array(this.list.length); } });
  return { StandardFonts: { Helvetica: "Helvetica" }, rgb: (r, g, b) => "rgb(" + r + "," + g + "," + b + ")",
    pushGraphicsState: () => "q", popGraphicsState: () => "Q", concatTransformationMatrix: (...m) => m,
    PDFDocument: { async load(bytes) { return doc(Array.from({ length: bytes.pages }, (_, i) => bytes.tag + (i + 1))); } } };
}

test("the stamp goes on the page asked for, counted from the first page behind the cover", async () => {
  const log = [];
  const files = [{ name: "a.pdf", bytes: pdf("a", 3) }];
  const r = await mergePdfs(drawLib(log), pdf("c", 2), files, { stamp: { fields: FIELDS, page: 2, place: "lower-right" } });
  assert.equal(r.stamped, true);
  assert.deepEqual(log.map((l) => l[1]), ["a2", "a2", "a2", "a2"], "one box and three lines, all on the second page behind the cover");
  assert.equal(log[0][2], "rgb(0.1,0.8,0.1)", "green border");
  assert.deepEqual(log.slice(1).map((l) => l[2]), stampLines(FIELDS));
  // A page that is not there is refused, never moved to another page.
  await assert.rejects(mergePdfs(drawLib([]), pdf("c", 2), files, { stamp: { fields: FIELDS, page: 4 } }), /page 4, but only 3 pages follow the cover page/);
  await assert.rejects(mergePdfs(drawLib([]), pdf("c", 2), files, { stamp: { fields: FIELDS, page: 0 } }), /only 3 pages follow/);
  // No stamp asked for, no stamp picked, or the cover alone: nothing is drawn.
  const none = [];
  assert.equal((await mergePdfs(drawLib(none), pdf("c", 2), files)).stamped, false);
  assert.equal((await mergePdfs(drawLib(none), pdf("c", 2), files, { stamp: { fields: { stamp: "\u2014" }, page: 1 } })).stamped, false);
  assert.equal((await mergePdfs(drawLib(none), pdf("c", 2), [], { stamp: { fields: FIELDS, page: 1 } })).stamped, false);
  assert.deepEqual(none, []);
  assert.equal(await drawReviewStamp(drawLib([]), { getPages: () => [] }, 0, FIELDS, "center"), false);
});

test("the page offers the stamp on a submittal only, and refuses an older copy of this module", () => {
  assert.ok(RESPONSE_PDF_VERSION >= 3);
  // The panel starts on page 2, lower right (the contractor's transmittal sheet).
  assert.deepEqual(STAMP_DEFAULT, { page: 2, place: "lower-right" });
  assert.match(html, /return \{ on: true, page: 2, place: "lower-right" \};/);
  assert.match(html, /const wantStamp = !isRFI && genStamp\.on;/);
  assert.match(html, /wantStamp && !\(R\.RESPONSE_PDF_VERSION >= 3\)/);
  assert.match(html, /\{!isRFI && genPicked\.length > 0 && \(/);
  assert.match(html, /Add the Setty review stamp/);
  // The older stand-alone stamp module stays gone: one place draws the stamp.
  assert.equal(existsSync(new URL("./submittalStamp.js", import.meta.url)), false);
  assert.doesNotMatch(html, /SubmittalStamp|stampSubmittalPdf|caReviewStampText/);
});
