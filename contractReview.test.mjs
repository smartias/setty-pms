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

test("rates printed in two columns are one row each", () => {
  const f = C.findRates(["Rates: hourly basis, as follows:\nPrincipal: $210.00/hr. Project Manager: $191.00/hr.\nSr. Plumbing/FP Engineer:  $180.00/hr. Plumbing/FP Engineer: $155.00/hr.\nCommissioning Agent $ 162.00 Administrative/Clerical $ 93.00"]);
  assert.deepEqual(f.tables[0].rates.map(r => [r.role, r.rate]), [["Principal", 210], ["Project Manager", 191],
    ["Sr. Plumbing/FP Engineer", 180], ["Plumbing/FP Engineer", 155], ["Commissioning Agent", 162], ["Administrative/Clerical", 93]]);
  assert.deepEqual(f.tables[0].unclear, []);
});

test("a title with an amount left inside it is never offered as a rate", () => {
  const f = C.findRates(["Hourly Rates\nPrincipal $200.00\nEngineer $150.00\nDesigner $90.00 Zone B $95.00"]);
  assert.deepEqual(f.tables[0].rates.map(r => r.role), ["Principal", "Engineer"]);
  assert.match(f.tables[0].unclear[0], /^Designer \$90\.00 Zone B/);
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

test("people: the name must fit the address, columns keep their own phone", () => {
  const f = C.findContacts([
    "Name:  Pat Example  Name:  Lee Sample\nTelephone:  720 555 0101  Telephone:  908 555 0102\nEmail:  pat.example@prime.test  Email:  lee.sample@prime.test",
    "Attn: Robin Tester  Attn: Sam Ours\nrobin@agency.test  sam.ours@setty.com",
    "Jordan Cimarron  Deputy Chief Contracting Officer\n718-555-0103  Jcimarron@dep.test",
    "Invoice shall be sent by e-mail to  USAPInvoices@prime.test .\nAttention: COMPLAINT BUREAU\nAttention: Chief Financial Officer, 115 Fifth\nAttn: Alex Noemail, Vice President",
    "Attn: Boss Setty, CEO",
  ], [{ name: "Robin Tester", title: "Owner" }, { name: "Sam Ours", title: "Principal" }]);
  assert.deepEqual(f.map(c => [c.name, c.title, c.email, c.phone]), [
    ["Pat Example", "", "pat.example@prime.test", "720 555 0101"],
    ["Lee Sample", "", "lee.sample@prime.test", "908 555 0102"],
    ["Robin Tester", "Owner", "robin@agency.test", ""],
    ["Jordan Cimarron", "Deputy Chief Contracting Officer", "Jcimarron@dep.test", "718-555-0103"],
    ["Alex Noemail", "Vice President", "", ""],
  ]);
  assert.deepEqual(C.newContacts(f, [{ name: "x", email: "PAT.EXAMPLE@prime.test" }, { name: "Sample, Lee, PE" }]).length, 3);
});

test("a contact's firm comes from the email domain, or stays blank", () => {
  const dir = [{ name: "Prime Inc", contacts: [{ email: "a@prime.test" }] }, { name: "Other", contacts: [{ email: "b@gmail.com" }] }];
  assert.equal(C.firmFor({ email: "x@PRIME.test" }, dir, []), "Prime Inc");
  assert.equal(C.firmFor({ email: "x@jacobs.com" }, dir, ["City", "Jacobs Civil Consultants"]), "Jacobs Civil Consultants");
  for (const e of ["x@dep.nyc.gov", "x@gmail.com", ""]) assert.equal(C.firmFor({ email: e }, dir, ["Jacobs", "Gmail Co"]), "");
});

test("what a file is, and which one is the contract", () => {
  for (const [n, k] of [["Executed_Agreement.pdf", "Contract"], ["Amendment 2 to Contract.pdf", "Amendment"], ["COI-2026.pdf", "Insurance"], ["Exhibit C - Hourly Rates.pdf", "Rate schedule"], ["Prime Agreement.pdf", "Prime agreement"], ["Exhibit A.pdf", "Exhibit or scope"], ["scan0001.pdf", "Other"]])
    assert.equal(C.kindOf(n), k, n);
  assert.equal(C.kindOf("scan0001.pdf", "CERTIFICATE OF LIABILITY INSURANCE"), "Insurance");
  assert.equal(C.mainOf([{ name: "Exhibit A.pdf", size: 9e6 }, { name: "Setty MSA.pdf", size: 1e5 }, { name: "x.docx", size: 9e9 }]), 1);
  assert.equal(C.mainOf([{ name: "a.pdf", size: 1 }, { name: "b.pdf", size: 2 }]), 1);
  assert.equal(C.mainOf([{ name: "a.docx", size: 1 }]), -1);
});

const rateSet = n => ({ tables: [{ pages: [1], rates: [{ role: "PM", rate: n }], unclear: [], maximum: false, proposal: false }], figures: [], look: [] });
const merged = () => C.merge(
  { ...payload(1), contractNumber: "C-1", contractExpiration: "", flags: [{ id: "a", label: "A" }], payment: { retainage: "" }, rates: null },
  { name: "1.pdf", kind: "Contract", size: 5, pages: 3 },
  [
    { name: "coi.pdf", kind: "Insurance", payload: { contractExpiration: "2026-03-01", contractNumber: "POL9", flags: [{ id: "z", label: "Z" }], rates: rateSet(50) } },
    { name: "amd.pdf", kind: "Amendment", pages: 2, payload: { contractDate: "2027-01-01", contractExpiration: "2028-06-30", contractNumber: "C-1A", payment: { retainage: "5%" }, flags: [{ id: "a", label: "A" }, { id: "b", label: "B", sectionLabel: "§2" }], rates: rateSet(99) } },
    { name: "scope.docx", kind: "Exhibit or scope", note: "not a PDF, so not read", payload: null },
  ]);

test("attachments fill the contract's blanks and change nothing it says", () => {
  const m = merged();
  assert.equal(m.contractExpiration, "2028-06-30");   // not the insurance policy's
  assert.equal(m.contractNumber, "C-1");
  assert.equal(m.contractDate, "2026-01-01");
  assert.equal(m.payment.retainage, "5%");
  assert.deepEqual(m.filledFrom.map(x => [x.label, x.file]), [["Contract expiration", "amd.pdf"], ["Retainage", "amd.pdf"]]);
  assert.deepEqual(m.differs, [{ label: "Contract number", value: "C-1A", kept: "C-1", file: "amd.pdf" }]);
  assert.deepEqual(m.flags.map(f => [f.id, f.sectionLabel]), [["a", undefined], ["b", "amd.pdf, §2"]]);
  assert.deepEqual(m.rates.tables.map(t => [t.file, t.rates[0].rate]), [["amd.pdf", 99]]);
  assert.deepEqual(m.files.map(f => [f.name, f.main, f.read]), [["1.pdf", true, true], ["coi.pdf", false, true], ["amd.pdf", false, true], ["scope.docx", false, false]]);
});

test("the metadata file lists every file, under the name it has in the folder", () => {
  const t = C.indexText({ ...merged(), savedAt: "2026-12-29T10:00:00Z" }, "SCA | IDIQ", { "amd.pdf": "amd (2).pdf" });
  assert.match(t, /^# Contract files: SCA \/ IDIQ\n/);
  assert.match(t, /\| 1\.pdf \| Contract \(main\) \| 3 \| yes \|/);
  assert.match(t, /\| amd \(2\)\.pdf \| Amendment \| 2 \| yes \|/);
  assert.match(t, /\| scope\.docx \| Exhibit or scope \| - \| no: not a PDF, so not read \|/);
  assert.match(t, /amd\.pdf says C-1A; kept C-1/);
});

test("the pages: same version, no OneNote page, nothing applied without a press", () => {
  for (const p of [pms, extractor]) assert.ok(p.includes(`contractReview.js?v=${C.VERSION}"`));
  assert.ok(!/createTeamsOneNotePage\(notebookId, "Contract/.test(pms));
  assert.ok(!/Writing to OneNote|OneNote write/.test(extractor));
  // The review is built from someone else's PDF: it is shown where nothing runs.
  assert.ok(pms.includes('sandbox="allow-popups allow-popups-to-escape-sandbox"'));
  assert.match(pms, /default-src \\'none\\'; style-src/);
  assert.equal((pms.match(/saveContractFile\(/g) || []).length, 2);
  assert.match(pms.slice(pms.indexOf("async function saveContractFile")).slice(0, 1700), /conflictBehavior=fail/);
});
