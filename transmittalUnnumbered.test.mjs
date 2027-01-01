// Tests for the "no sheet number" warning in transmittal.html: which files it
// names at issue, and that it asks without blocking.
//
// Like parseFilename.test.mjs, this slices the real source out of the page.
import { strict as assert } from "node:assert";
import test from "node:test";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("./transmittal.html", import.meta.url), "utf8");
const start = html.indexOf("function unnumberedDrawings(");
const end = html.indexOf("// Asked once per list of files");
assert.ok(start > 0 && end > start, "unnumberedDrawings / unnumberedWarning found in transmittal.html");
const src = html.slice(start, end) + "\nexport { unnumberedDrawings, unnumberedWarning, UNNUMBERED_LISTED };";
const { unnumberedDrawings, unnumberedWarning, UNNUMBERED_LISTED } =
  await import("data:text/javascript;base64," + Buffer.from(src, "utf8").toString("base64"));

const row = (o) => ({ include: true, kind: "drawing", sheetNo: "", filename: "SAPX256007.00_E.pdf", ...o });

test("a combined drawing PDF with no sheet number is named", () => {
  assert.deepEqual(unnumberedDrawings([row({})]), ["SAPX256007.00_E.pdf"]);
});

test("numbered sheets, specs, other documents, unticked rows and non-PDFs are not", () => {
  assert.deepEqual(unnumberedDrawings([
    row({ sheetNo: "E-101", filename: "E-101.pdf" }),
    row({ kind: "spec", filename: "23 09 00.pdf" }),
    row({ kind: "other", filename: "Invoice.pdf" }),
    row({ include: false }),
    row({ filename: "Cover letter.docx" }),
    row({ filename: "" }),
    null,
  ]), []);
});

test("a title-block row has no kind and still counts as a drawing; a file is named once", () => {
  assert.deepEqual(unnumberedDrawings([
    { include: true, sheetNo: " ", filename: "Set.pdf", source: "title-block" },
    { include: true, sheetNo: "", filename: "Set.pdf" },
  ]), ["Set.pdf"]);
});

test("the warning names the files, says what is lost and offers both ways on", () => {
  const one = unnumberedWarning(["SAPX256007.00_E.pdf"]);
  assert.match(one, /^1 drawing file has no sheet number/);
  assert.ok(one.includes("SAPX256007.00_E.pdf"));
  assert.ok(one.includes("Read title blocks") && one.includes("issue anyway"));
  const many = unnumberedWarning(Array.from({ length: UNNUMBERED_LISTED + 3 }, (_, i) => "f" + i + ".pdf"));
  assert.match(many, /^11 drawing files have no sheet number/);
  assert.ok(many.includes("and 3 more") && !many.includes("f8.pdf"));
});

test("every deliver action asks, once per list of files, and a person may go on", () => {
  assert.ok(html.includes("if (!unnumberedCheck(included)) return false;"), "ensureCover runs the check");
  assert.ok(html.includes("if (key === unnumberedAcceptedFor) return true;"), "not asked again for the same files");
  assert.ok(html.includes("window.confirm(unnumberedWarning(names))"), "a question, not a refusal");
});
