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

test("the stamp box is gone: no page draws on a contractor's PDF", () => {
  assert.equal(existsSync(new URL("./submittalStamp.js", import.meta.url)), false);
  assert.doesNotMatch(html, /SubmittalStamp|stampSubmittalPdf|caReviewStampText/);
});
