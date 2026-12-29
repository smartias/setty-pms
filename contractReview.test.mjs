// contractReview.js: the rates read from a contract and where reviews are kept.
//
//   node --test contractReview.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const C = require("./contractReview.js");
const page = f => readFileSync(new URL("./" + f, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const pms = page("SettyPMS.html"), extractor = page("ContractExtractor.html");

test("a table with the title and the amount on one line", () => {
  const f = C.findRates(["Article 1. Scope", "VI. Cost Schedule\nMaximum Not-to-Exceed\nTitle Hourly Rate\n Principal $ 210.00\n Project Manager & Reviewer - Primary $ 91.50\n CAD Operator $ 55\nTotal contract $5,000,000"]);
  assert.equal(f.tables.length, 1);
  assert.deepEqual(f.tables[0].rates, [{ role: "Principal", rate: 210 }, { role: "Project Manager & Reviewer - Primary", rate: 91.5 }, { role: "CAD Operator", rate: 55 }]);
  assert.deepEqual(f.tables[0].pages, [2]);
  assert.equal(f.tables[0].maximum, true);
});

test("the amount on the line under the title", () => {
  const f = C.findRates(["Hourly Billing Rates\nPrincipal\n$225.00/hr\nSenior Engineer\n$180.00/hr"]);
  assert.deepEqual(f.tables[0].rates.map(r => r.rate), [225, 180]);
});

test("two amounts on a line are left for a person", () => {
  const f = C.findRates(["Rate Schedule\nYear 1 Year 2\nPrincipal $200.00 $206.00\nEngineer $150.00 $154.50"]);
  assert.equal(f.tables[0].rates.length, 0);
  assert.match(f.tables[0].unclear[0], /^Principal: \$200\.00 \/ \$206\.00$/);
});

test("what is not a rate table", () => {
  for (const p of [
    "Insurance\nCommercial General Liability $1,000,000\nProfessional Liability $2,000,000\nrates",
    "Hourly rates\nExample: Project Engineer $50.00 x 1.43",
    "Contents\nProject Manager 12\nEngineer 14\nInspector 18",
    "Principal $200.00\nEngineer $150.00\nper diem list",
  ]) assert.deepEqual(C.findRates([p]).tables, [], p);
});

test("a table over two pages is one, and a repeated one is listed once", () => {
  const a = "Hourly Rates\nPrincipal $200.00\nProject Manager $180.00", b = "Hourly Rates (continued)\nSenior Engineer $160.00\nDesigner $120.00";
  const f = C.findRates([a, b, "Notes", a]);
  assert.equal(f.tables.length, 1);
  assert.deepEqual(f.tables[0].pages, [1, 2]);
  assert.equal(f.tables[0].rates.length, 4);
});

test("rates in Setty's own attached proposal are marked", () => {
  const t = "Hourly Rates\nPrincipal $336.00\nEngineer $223.00";
  assert.equal(C.findRates(["x", t], 2).tables[0].proposal, true);
  assert.equal(C.findRates(["x", t], null).tables[0].proposal, false);
});

test("figures are read as leads; an unreadable table names its page", () => {
  const f = C.findRates(["Home Multiplier Rate:\n \n2.53", "overhead of 143% and a profit of 8%", "The hourly rates are\n$90.00 to\n$95.00 or\n$99.00 as agreed"]);
  assert.deepEqual(f.figures.map(x => [x.kind, x.value, x.page]), [["multiplier", 2.53, 1], ["overhead", 143, 2], ["profit", 8, 2]]);
  assert.deepEqual(f.look, [3]);
});

test("multiplying leaves an empty rate empty, and the note says what was done", () => {
  assert.deepEqual(C.times([{ role: "PM", rate: 89 }, { role: "X", rate: "" }], "2.53").map(r => r.rate), [225.17, ""]);
  assert.equal(C.note({ pages: [42], maximum: true }, 2.53, "a.pdf"), "From a.pdf, p. 42. Maximum rates. Printed rates x 2.53");
});

const payload = (n, over = {}) => ({ fileName: n + ".pdf", contractDate: "2026-01-0" + n, log: [{ type: "section", msg: "long" }, { type: "info", msg: "x" }], ...over });

test("a second review keeps the first one readable", () => {
  let rec = { name: "SCA" };
  rec = { ...rec, ...C.add(rec, payload(1), "a", "2026-12-29T10:00:00Z") };
  rec = { ...rec, ...C.add(rec, payload(2), "b", "2026-12-30T10:00:00Z") };
  const l = C.list(rec);
  assert.deepEqual(l.map(r => [r.id, r.extraction.fileName]), [["b", "2.pdf"], ["a", "1.pdf"]]);
  assert.equal(rec.contractExtraction.log.length, 1);
  assert.equal(rec.contractAnalysisHistory.filter(h => h.review).length, 1);
});

test("a review written to OneNote before keeps its link, and its reading when there is one", () => {
  const old = { contractAnalysisUrl: "https://n/2", contractExtraction: { fileName: "2.pdf", savedAt: "2026-06-02", contractAnalysisUrl: "https://n/2" },
    contractAnalysisHistory: [{ url: "https://n/1", savedAt: "2026-06-01", fileName: "1.pdf" }, { url: "https://n/2", savedAt: "2026-06-02", fileName: "2.pdf" }] };
  assert.deepEqual(C.list(old).map(r => [r.url, !!r.extraction]), [["https://n/2", true], ["https://n/1", false]]);
  const next = { ...old, ...C.add(old, payload(3), "c", "2026-12-30") };
  assert.deepEqual(C.list(next).map(r => [r.url, !!r.extraction]), [["", true], ["https://n/2", true], ["https://n/1", false]]);
  assert.equal(new Set(C.list(next).map(r => r.id)).size, 3);
  assert.deepEqual(C.list({ contractAnalysisUrl: "https://n/9" }).map(r => r.url), ["https://n/9"]);
  assert.deepEqual(C.list({}), []);
});

test("the pages: same version, no OneNote page, nothing applied without a press", () => {
  for (const p of [pms, extractor]) assert.ok(p.includes(`contractReview.js?v=${C.VERSION}"`));
  assert.ok(!/createTeamsOneNotePage\(notebookId, "Contract/.test(pms));
  assert.ok(!/Writing to OneNote|OneNote write/.test(extractor));
  // The review is built from someone else's PDF: it is shown where nothing runs.
  assert.ok(pms.includes('sandbox="allow-popups allow-popups-to-escape-sandbox"'));
  assert.match(pms, /default-src \\'none\\'; style-src/);
  assert.equal((pms.match(/saveContractFile\(/g) || []).length, 2);
  assert.match(pms.slice(pms.indexOf("async function saveContractFile")).slice(0, 2600), /conflictBehavior=fail/);
});
