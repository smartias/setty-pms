// Tests for responseRegister.js: the Comments & Responses register that goes
// back to a reviewer (formatted .xlsx and the print page).
//
//   node --test responseRegister.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as RR from "./responseRegister.js";
import { zip, unzip } from "./setty-docx.js";

const headers = ["Comment #", "Reviewer", "Sheet / Section", "Comment", "Disposition", "Setty Response"];
const rows = [
  ["1", "Owner", "M-101", "Provide VFD for AHU-1 & confirm <size>.", "Comply", "Added on M-101 rev 2.\nSee schedule M-601."],
  ["2", "Agency", "", "Egress lighting.", "No change", "Already shown on E-201."],
];
const meta = RR.registerMeta({ projectLabel: "2024-117 - Tabler Hall", logName: "CD Comments", received: "December 1, 2026", setName: "", issued: "December 14, 2026", count: 2 });

test("meta block names the project, the log and the date, and skips an empty set", () => {
  assert.deepEqual(meta.map((m) => m[0]), ["Project", "Responses to", "Comments received", "Date issued", "Comments"]);
});

test("the .xlsx is a valid package with the table, styles and print setup", async () => {
  const bytes = await RR.registerXlsx({ meta, headers, rows, zip });
  const parts = await unzip(bytes.buffer);
  for (const name of ["[Content_Types].xml", "_rels/.rels", "xl/workbook.xml", "xl/_rels/workbook.xml.rels", "xl/styles.xml", "xl/worksheets/sheet1.xml"]) {
    assert.ok(parts.has(name), name + " is in the package");
  }
  const sheet = new TextDecoder().decode(parts.get("xl/worksheets/sheet1.xml"));
  assert.match(sheet, /Provide VFD for AHU-1 &amp; confirm &lt;size&gt;\./, "text is escaped");
  assert.match(sheet, /Added on M-101 rev 2\.\nSee schedule M-601\./, "line breaks kept");
  assert.match(sheet, /state="frozen"/);
  assert.match(sheet, /orientation="landscape" fitToWidth="1" fitToHeight="0"/);
  assert.match(sheet, /<autoFilter ref="A\d+:F\d+"\/>/);
  const wb = new TextDecoder().decode(parts.get("xl/workbook.xml"));
  assert.match(wb, /_xlnm\.Print_Titles/, "header row repeats on every printed page");
  // Every <row> carries its number and rows ascend (Excel rejects a file otherwise).
  const nums = [...sheet.matchAll(/<row r="(\d+)"/g)].map((m) => +m[1]);
  assert.deepEqual(nums, [...nums].sort((a, b) => a - b));
  assert.equal(new Set(nums).size, nums.length);
});

test("control characters pasted into a comment do not corrupt the workbook", () => {
  const { xml } = RR.registerSheetXml({ meta, headers, rows: [["3", "Owner", "", "bad\u0007char", "", "ok"]] });
  assert.ok(!/\u0007/.test(xml));
});

test("row height grows with the longest wrapped cell", () => {
  const w = headers.map(() => 20);
  assert.ok(RR.estimateRowHeight(["x".repeat(300)], w) > RR.estimateRowHeight(["short"], w));
  assert.ok(RR.estimateRowHeight(["x".repeat(100000)], w) <= 409, "Excel's maximum row height");
});

test("the print page escapes text and shows the dispositions", () => {
  const html = RR.registerHtml({ meta, headers, rows, logoUrl: "https://example.test/setty-logo.png" });
  assert.match(html, /&lt;size&gt;/);
  assert.ok(!html.includes("<size>"));
  assert.match(html, /class="pill"[^>]*>Comply</);
  assert.match(html, /Tabler Hall/);
  assert.match(html, /thead\{display:table-header-group\}/, "header repeats on each printed page");
});

test("the page loads the module and uses it for the QA Reviews export", () => {
  const page = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8");
  assert.match(page, /import \* as ResponseRegister from "\.\/responseRegister\.js";/);
  assert.match(page, /RR\.registerXlsx\(/);
  assert.match(page, /RR\.registerHtml\(/);
});

test("the draft register is marked DRAFT in both files and colours the status", async () => {
  const dh = ["Comment #", "Reviewer", "Sheet / Section", "Comment", "Disposition", "Response", "Status", "Verify before it goes back"];
  const dr = [["1", "Owner", "", "c", "Comply", "r", "Claude draft", "check it"]];
  const html = RR.registerHtml({ meta, headers: dh, rows: dr, draft: true, title: "DRAFT - Comments & Responses" });
  assert.match(html, /class="wm">DRAFT</);
  assert.match(html, /Not for the reviewer/);
  assert.match(html, /class="pill"[^>]*>Claude draft</);
  const widths = [...html.matchAll(/<col style="width:([\d.]+)%">/g)].map((m) => +m[1]);
  assert.ok(Math.abs(widths.reduce((a, b) => a + b, 0) - 100) < 1, "column widths add up to the page");
  const { xml } = RR.registerSheetXml({ meta, headers: dh, rows: dr, draft: true, title: "DRAFT - Comments & Responses" });
  assert.match(xml, /Not for the reviewer/);
  assert.match(xml, /DRAFT - Comments &amp; Responses/);
  const plain = RR.registerHtml({ meta, headers, rows });
  assert.ok(!/class="wm"/.test(plain) && !/Not for the reviewer/.test(plain), "the final register carries no DRAFT marking");
});
