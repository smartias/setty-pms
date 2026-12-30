// get_ca_review_packet: the selection and budgeting rules (caReviewPacket.ts)
// run against fake fetchers, plus anchors that the tool is registered, counted
// as a one-record tool, documented, and named first by the review skill.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  buildCaReviewPacket, pickFilesToRead, fileRank, clipToBudget, specSectionsIn, matchSpecs,
  caFamilyRoot, caSpecSeqKeys, relatedItems, resolveSheets, PACKET_LIMITS, matchDefaultResponses, pickSpecFile, specFileLeads, specFileMatch, defaultFileSections, defaultFileWords, defaultFileDivision, isSubmittalStandardsFolder,
  listPacketFiles, PacketListingDenied, isPacketDocument, issuedReturnName, pickIssuedReturns,
  threadQuery, pickThreadEmails, pickThreadItems, sheetLevelKey, sheetAreaKey, sheetAreaKeys, crossDisciplineSheets,
  isOpenItemsLogName, openItemsLogStamp, pickOpenItemsLog,
} from "./caReviewPacket.ts";

const here = new URL("./", import.meta.url);
const F = (name, path, extra = {}) => ({ itemId: "d|" + name, name, path, size: 1000, ...extra });

test("contractor's files are read before Setty's own, PDFs before the filed email", () => {
  const files = [F("RFI-012_Response.docx", "OUT"), F("email.html", "IN/2026-11-03 RFI 12"), F("sketch.pdf", "IN/2026-11-03 RFI 12"),
    F("_pms-metadata.json", ""), F("logo.png", "IN/2026-11-03 RFI 12"), F("cut sheet.pdf", "")];
  assert.deepEqual(pickFilesToRead(files).map((f) => f.name), ["sketch.pdf", "email.html", "cut sheet.pdf", "RFI-012_Response.docx"]);
  assert.ok(fileRank(F("a.pdf", "IN")) < fileRank(F("a.pdf", "OUT")));
});

test("no more files are read than the limit allows", () => {
  const files = Array.from({ length: 20 }, (_, i) => F(`a${i}.pdf`, "IN"));
  assert.equal(pickFilesToRead(files).length, PACKET_LIMITS.filesRead);
});

test("text is clipped to the per-file cap and to what is left of the shared budget", () => {
  assert.deepEqual(clipToBudget("abc", 10, 10), { text: "abc", truncated: false });
  const c = clipToBudget("x".repeat(50), 10, 100);
  assert.equal(c.truncated, true); assert.ok(c.text.startsWith("x".repeat(10) + "\n"));
  assert.deepEqual(clipToBudget("x".repeat(50), 10, 0), { text: "", truncated: true });
});

test("spec sections: the record's own first, then the ones the text names", () => {
  assert.deepEqual(specSectionsIn({ specSection: "23 09 23" }, ["see Section 230923 and spec section 26 05 19.13"]), ["23 09 23", "26 05 19.13"]);
  assert.deepEqual(specSectionsIn({}, ["per 23 73 13, the AHU shall"]), ["23 73 13"]);
  assert.deepEqual(specSectionsIn({}, ["Section 15950 controls"]), ["15950"]);
});

test("a date or a phone-like number is not a spec section", () => {
  assert.deepEqual(specSectionsIn({}, ["received 11-24-26, due 12.01.26", "call 555 12 34 56", "sheet 2026-11-24"]), []);
});

test("register specs match exactly, or a sub-section of the wanted section", () => {
  const specs = [{ section: "23 09 23.13", title: "Controls" }, { section: "26 05 19", title: "Wire" }];
  const m = matchSpecs(["23 09 23", "26 05 19", "22 11 16"], specs);
  assert.equal(m[0].spec.title, "Controls"); assert.equal(m[1].spec.title, "Wire"); assert.equal(m[2].spec, null);
});

test("family root joins follow-ups and resubmittals", () => {
  assert.equal(caFamilyRoot("RFI-121.1"), "RFI-121"); assert.equal(caFamilyRoot("RFI-121"), "RFI-121");
  assert.equal(caFamilyRoot("23 22 16-2.0"), "23 22 16"); assert.equal(caFamilyRoot("23 22 16-1.0"), "23 22 16");
  assert.equal(caFamilyRoot("SUB-012 R1"), "SUB-012");
});

test("related: earlier rounds first, then the same spec section, then a shared sheet", () => {
  const item = { id: "a", number: "23 22 16-2.0", specSection: "23 22 16" };
  const project = {
    rfis: [{ id: "r1", number: "RFI-9", title: "pipe", status: "Closed", response: "<p>Route above</p>", sheetRefs: [{ sheet: "P-201", status: "confirmed" }] },
           { id: "r2", number: "RFI-10", title: "other", sheetRefs: [{ sheet: "M-101", status: "suggested" }] }],
    submittals: [item, { id: "b", number: "23 22 16-1.0", specSection: "23 22 16", status: "Resubmittal Required", stamp: "Revise and Resubmit", comments: "Wrong valve" },
                 { id: "c", number: "23 22 16.A-1.0", specSection: "232216", status: "Returned" }, { id: "d", number: "26 05 19-1.0", specSection: "26 05 19" }],
  };
  const rel = relatedItems(project, item, "submittal", ["P201"]);
  assert.deepEqual(rel.map((r) => r.number), ["23 22 16-1.0", "23 22 16.A-1.0", "RFI-9"]);
  assert.equal(rel[0].stamp, "Revise and Resubmit"); assert.equal(rel[0].answer, "Wrong valve"); assert.equal(rel[2].answer, "Route above");
});

test("related: a portal-numbered resubmittal finds its first round on a related project", () => {
  const item = { id: "a", number: "SUB-203", specSection: "230900 - Instrumentation & Controls", description: "230900-001-000 – Temperature Control System", resubNumber: 1 };
  const sibling = { projectNumber: "SAPX1.00", rfis: [], submittals: [
    { id: "b", number: "230900-001-0", specSection: "230900", status: "Returned" },
    { id: "c", number: "230900-002-0", specSection: "230900" },
    { id: "d", number: "220500-001-0", specSection: "220500" }] };
  const rel = relatedItems({ submittals: [item] }, item, "submittal", [], PACKET_LIMITS, [sibling]);
  assert.deepEqual(rel.map((r) => [r.project, r.number]), [["SAPX1.00", "230900-001-0"]]);
  assert.deepEqual(caSpecSeqKeys({ number: "23 09 00-001" }), ["230900|1"]);
  assert.deepEqual(caSpecSeqKeys({ number: "SUB-203", description: "due 2026-12-28" }), []);
});

test("sheets: confirmed and named sheets are matched to the current set, unknown tokens dropped", () => {
  const current = new Map([["E201", { sheetNo: "E-201", title: "Power Plan", revision: "2", revisionDate: "2026-10-01", issuedIn: "Bulletin 2", webUrl: "https://x/e201" }]]);
  const indexed = new Map([["M101", { sheetNo: "M-101", title: "HVAC Plan" }]]);
  const tokens = [{ sheet: "E201", discipline: "E", spaceSeparated: false, field: "question", snippet: "see E-201" },
                  { sheet: "M101", discipline: "M", spaceSeparated: false, field: "question", snippet: "and M-101" },
                  { sheet: "A999", discipline: "A", spaceSeparated: false, field: "question", snippet: "A-999" }];
  const r = resolveSheets([{ sheet: "E-201" }, { sheet: "P-500" }], tokens, current, indexed, "SAPX1");
  assert.deepEqual(r.sheets.map((s) => s.sheet), ["E-201", "P-500", "M-101"]);
  assert.equal(r.sheets[0].confirmedByPerson, true); assert.equal(r.sheets[0].currentRevision, "2");
  assert.deepEqual(r.sheets[0].view, { projectNumber: "SAPX1", sheet: "E-201" });
  assert.equal(r.sheets[2].inCurrentSet, false); assert.ok(r.sheets[2].view);
  assert.deepEqual(r.unresolved, ["P-500"]); assert.equal(r.sheets[1].view, undefined);
});

// ── the whole packet, with fake fetchers ────────────────────────────────────
function deps(over = {}) {
  const calls = [];
  const d = {
    markStarted: async () => { calls.push("mark"); return "2026-11-24T12:00:00Z"; },
    listFiles: async () => ({ folderUrl: "https://sp/RFIs/M/RFI-012", files: [F("sketch.pdf", "IN/2026-11-03 RFI 12"), F("email.html", "IN/2026-11-03 RFI 12"), F("photo.jpg", "IN/2026-11-03 RFI 12"), F("scan.pdf", "IN")] }),
    fileText: async (f) => { calls.push("text:" + f.name);
      if (f.name === "scan.pdf") return { totalPages: 2, pagesRead: "1-2", text: "", imageOnlyPages: [1, 2] };
      return f.name === "sketch.pdf" ? { totalPages: 1, pagesRead: "1-1", text: "Duct conflicts with beam at grid C-4, see M-101" } : { text: "From GC: please advise on RFI 12" }; },
    sourceEmail: async () => ({ recordId: "e1", subject: "RFI 12 duct at beam", body: "Refer to spec section 23 31 13" }),
    sheetTokens: (fields) => fields.flatMap(([field, text]) => [...String(text).matchAll(/\b([A-Z])-(\d{3})\b/g)].map((m) => ({ sheet: m[1] + m[2], discipline: m[1], spaceSeparated: false, field, snippet: m[0] }))),
    currentSet: async () => ({ sheets: new Map([["M101", { sheetNo: "M-101", title: "HVAC Plan", revision: "1", revisionDate: "2026-09-01", issuedIn: "IFC" }]]),
      specifications: [{ section: "23 31 13", title: "Metal Ducts", filename: "233113.pdf", webUrl: "https://sp/spec" }], label: "IFC, 2026-09-01", sheetCount: 40 }),
    indexedSheets: async () => new Map(),
    specText: async () => ({ itemId: "d|spec", totalPages: 12, pagesRead: "1-10", text: "PART 2 PRODUCTS 2.1 galvanized steel" }),
    ledger: async () => [{ id: 7, source: "internal", status: "open", title: "Duct clearance at C-4" }],
    ...over,
  };
  return { d, calls };
}
const ARGS = {
  project: { rfis: [], submittals: [] }, projectNumber: "SAPX1", type: "rfi",
  item: { id: "x", number: "RFI-012", title: "Duct at beam" }, itemView: { number: "RFI-012" },
  itemTexts: [["subject", "Duct at beam"], ["question", "Duct hits beam, how to route?"]], markStarted: true,
};

test("packet: one call gathers item, files with text, email, sheets, spec and ledger", async () => {
  const { d, calls } = deps();
  const p = await buildCaReviewPacket(d, ARGS);
  assert.equal(p.reviewStarted, "2026-11-24T12:00:00Z");
  assert.equal(p.files.length, 4);
  assert.match(p.files[0].text, /grid C-4/); assert.equal(p.files[2].note, "Image: look at it with view_drawing {itemId}.");
  assert.deepEqual(p.files[3].imageOnlyPages, [1, 2]); assert.equal(p.files[3].text, undefined);
  assert.equal(p.sourceEmail.recordId, "e1");
  assert.deepEqual(p.sheets.map((s) => s.sheet), ["M-101"]); assert.match(p.sheets[0].source, /attachment sketch\.pdf/);
  assert.equal(p.reviewedAgainstSet, "IFC, 2026-09-01");
  assert.equal(p.specs[0].section, "23 31 13"); assert.match(p.specs[0].text, /galvanized/); assert.equal(p.specs[0].itemId, "d|spec");
  assert.equal(p.qaLedger.count, 1);
  assert.ok(p.coverage.gaps.some((g) => /image-only/.test(g) && /scan\.pdf/.test(g)));
  assert.ok(!calls.includes("text:photo.jpg"), "an image is not read as text");
  assert.ok(calls.includes("mark"));
});

test("packet: markStarted false reads without writing", async () => {
  const { d, calls } = deps();
  const p = await buildCaReviewPacket(d, { ...ARGS, markStarted: false });
  assert.equal(p.reviewStarted, undefined); assert.ok(!calls.includes("mark"));
});

test("packet: a fetcher that throws becomes a coverage gap, not a failed call", async () => {
  const boom = async () => { throw new Error("Graph 503"); };
  const { d } = deps({ listFiles: boom, sourceEmail: boom, currentSet: boom, ledger: boom, markStarted: boom });
  const p = await buildCaReviewPacket(d, ARGS);
  assert.deepEqual(p.files, []); assert.equal(p.sourceEmail, undefined); assert.equal(p.reviewedAgainstSet, null);
  const gaps = p.coverage.gaps.join(" | ");
  for (const want of [/folder could not be listed: Graph 503/, /source email could not be read/, /current issued set could not be composed/, /NOT marked as under review/]) assert.match(gaps, want);
});

test("packet: says so when nothing is filed, when the spec is missing, and when no sheet is named", async () => {
  const { d } = deps({
    listFiles: async () => ({ files: [], note: "The record has no SharePoint folder." }), sourceEmail: async () => null,
    currentSet: async () => ({ sheets: new Map(), specifications: [], label: null, sheetCount: 0 }),
  });
  const p = await buildCaReviewPacket(d, { ...ARGS, type: "submittal", item: { id: "s", number: "SUB-001", specSection: "23 09 23" }, itemTexts: [["description", "VAV boxes"]] });
  const gaps = p.coverage.gaps.join(" | ");
  assert.match(gaps, /no SharePoint folder/); assert.match(gaps, /Spec section 23 09 23 is not on the issued register/);
  assert.match(gaps, /No issued set is on the transmittal register/); assert.match(gaps, /No sheet number was found on the item/);
  assert.deepEqual(p.specs, [{ section: "23 09 23", found: false }]);
});

const SPEC_ROWS = [
  { item_id: "az:NY.N:a/2024-10-24/220523.pdf", name: "220523 FL - GENERAL-DUTY VALVES FOR PLUMBING PIPING.pdf", ext: "pdf", area: "Outgoing", set_name: "2024-10-24_Revised 100% CD Submission", set_date: "2024-10-24", folder_path: "99-X_OUTGOING/2024-10-24_Revised 100% CD Submission/SPECS/PDF" },
  { item_id: "d|sp2024", name: "220523 FL - GENERAL-DUTY VALVES FOR PLUMBING PIPING.pdf", ext: "pdf", area: "Outgoing", set_name: "2024-10-24_Revised 100% CD Submission", set_date: "2024-10-24", folder_path: "Outgoing/2024-10-24_Revised 100% CD Submission/SPECS/PDF", web_url: "https://sp/220523.pdf" },
  { item_id: "d|doc2024", name: "220523 FL - GENERAL-DUTY VALVES FOR PLUMBING PIPING.DOC", ext: "doc", area: "Outgoing", set_name: "2024-10-24_Revised 100% CD Submission", set_date: "2024-10-24", folder_path: "Outgoing/2024-10-24_Revised 100% CD Submission/SPECS/Word" },
  { item_id: "d|sp2019", name: "220523 FL - GENERAL-DUTY VALVES FOR PLUMBING PIPING.pdf", ext: "pdf", area: "Outgoing", set_name: "2019-10-31_CD Submission", set_date: "2019-10-31", folder_path: "Outgoing/2019-10-31_CD Submission/SPECIFICATIONS/PDF" },
  { item_id: "az:sub", name: "220523-001-0 Response 10302026.pdf", ext: "pdf", area: "Submittals", set_name: null, set_date: null, folder_path: "70-X_CA/9. Submittals/P/220523-001-0 Plumbing Valve-PD" },
  { item_id: "d|other", name: "220529 FL - HANGERS.pdf", ext: "pdf", area: "Outgoing", set_name: "2024-10-24_Revised 100% CD Submission", set_date: "2024-10-24", folder_path: "Outgoing/2024-10-24_Revised 100% CD Submission/SPECS/PDF" },
];

test("spec file: the name must start with the section, and a submittal number is not a spec", () => {
  for (const n of ["220523 FL - VALVES.pdf", "22 05 23 Valves.pdf", "22.05.23 Valves.pdf", "Section 220523 - Valves.pdf", "22_05_23.pdf"]) assert.equal(specFileLeads(n, "22 05 23"), true, n);
  for (const n of ["220523-001-0 Response 10302026.pdf", "220523 - 002 Valves PD.pdf", "220529 Hangers.pdf", "2205231 x.pdf", "Valves 220523.pdf", ""]) assert.equal(specFileLeads(n, "22 05 23"), false, n);
  assert.equal(specFileLeads("15950 Controls.pdf", "15950"), true);
  assert.equal(specFileLeads("220523 Valves.pdf", "22"), false);
});

test("spec file: a different sub-section is another section; the section itself beats a newer relative", () => {
  assert.equal(specFileMatch("23 09 23.13 BACnet.pdf", "23 09 23.23"), null);
  assert.equal(specFileMatch("230923.23 Controls.pdf", "23 09 23.23"), "exact");
  assert.equal(specFileMatch("23 09 23 Controls.pdf", "23 09 23.23"), "near");
  assert.equal(specFileMatch("23 09 23.13 BACnet.pdf", "23 09 23"), "near");
  assert.equal(specFileMatch("23 09 23 Controls.pdf", "230923"), "exact");
  const row = (name, date) => ({ item_id: "d|" + name + date, name, ext: "pdf", area: "Outgoing", set_name: date + "_Set", set_date: date, folder_path: "Outgoing/" + date + "_Set/SPECS" });
  const rows = [row("23 09 23.13 BACnet.pdf", "2026-05-01"), row("23 09 23.23 DDC.pdf", "2024-01-01"), row("23 09 23 Controls.pdf", "2025-01-01")];
  assert.equal(pickSpecFile(rows, "23 09 23.23").row.name, "23 09 23.23 DDC.pdf");
  assert.equal(pickSpecFile(rows, "23 09 23.23").olderSets, 0);
  assert.equal(pickSpecFile(rows, "23 09 23").row.name, "23 09 23 Controls.pdf");
  assert.equal(pickSpecFile(rows.slice(0, 1), "23 09 23.23"), null);
  assert.equal(pickSpecFile(rows.slice(0, 1), "23 09 23").row.name, "23 09 23.13 BACnet.pdf");
});

test("the index query leaves out files since deleted or moved", () => {
  const src = readFileSync(new URL("index.ts", here), "utf8");
  const q = src.slice(src.indexOf("specFileRows: async"), src.indexOf("specFileText: async"));
  assert.match(q, /area=eq\.Outgoing&deleted_at=is\.null/);
});

test("spec file: the newest Outgoing set that has it, PDF first, SharePoint before the drive copy", () => {
  const pick = pickSpecFile(SPEC_ROWS, "220523");
  assert.equal(pick.row.item_id, "d|sp2024");
  assert.equal(pick.setDate, "2024-10-24"); assert.equal(pick.setName, "2024-10-24_Revised 100% CD Submission");
  assert.equal(pick.olderSets, 1);
  assert.equal(pickSpecFile(SPEC_ROWS.filter((r) => r.ext !== "pdf"), "22 05 23").row.item_id, "d|doc2024", "a Word file when no PDF was issued");
  assert.equal(pickSpecFile(SPEC_ROWS, "23 09 23"), null);
  assert.equal(pickSpecFile(SPEC_ROWS.filter((r) => r.area !== "Outgoing"), "220523"), null, "never from a submittal folder");
  assert.equal(pickSpecFile([{ ...SPEC_ROWS[1], set_date: null, set_name: null, folder_path: "Outgoing/Specs" }], "220523"), null, "a file in no dated set is not offered");
  assert.equal(pickSpecFile(null, "220523"), null);
});

test("packet: a section the register does not list is read from its file in Outgoing, and says so", async () => {
  const asked = [];
  const d = { ...deps({ sourceEmail: async () => null }).d,
    currentSet: async () => ({ sheets: new Map(), specifications: [], label: "IFC, 2026-08-24", sheetCount: 10 }),
    specText: async () => { throw new Error("the register has no entry: specText must not be called"); },
    specFileRows: async (w) => { asked.push(w); return SPEC_ROWS; },
    specFileText: async (row) => ({ totalPages: 6, pagesRead: "1-6", text: "SECTION 220523 PART 2 PRODUCTS ball valves, " + row.item_id }) };
  const p = await buildCaReviewPacket(d, { ...ARGS, type: "submittal", item: { id: "s", number: "220523-001-2", specSection: "220523" }, itemTexts: [["description", "WATTS valves"]] });
  assert.deepEqual(asked, ["220523"]);
  const s = p.specs[0];
  assert.equal(s.found, true); assert.equal(s.inferred, true); assert.equal(s.itemId, "d|sp2024"); assert.equal(s.webUrl, "https://sp/220523.pdf");
  assert.equal(s.issuedIn, "2024-10-24_Revised 100% CD Submission"); assert.match(s.text, /ball valves, d\|sp2024/);
  assert.match(s.source, /not on the transmittal register/);
  const gap = p.coverage.gaps.find((g) => /220523/.test(g));
  assert.match(gap, /not on the issued register/); assert.match(gap, /found by file name/); assert.match(gap, /newest of 2 sets/); assert.match(gap, /addendum or bulletin/);
  assert.ok(!p.coverage.gaps.some((g) => /against the drawings only/.test(g)));
  assert.ok(p.coverage.included.includes("governing spec text"));
});

test("packet: with no file on record for the section, the old gap still stands; a read failure is reported", async () => {
  const base = { ...deps({ sourceEmail: async () => null }).d, currentSet: async () => ({ sheets: new Map(), specifications: [], label: null, sheetCount: 0 }) };
  const item = { id: "s", number: "S-1", specSection: "23 09 23" };
  const none = await buildCaReviewPacket({ ...base, specFileRows: async () => SPEC_ROWS, specFileText: async () => ({ text: "x" }) }, { ...ARGS, type: "submittal", item, itemTexts: [["description", "VAV"]] });
  assert.deepEqual(none.specs, [{ section: "23 09 23", found: false }]);
  assert.ok(none.coverage.gaps.some((g) => /against the drawings only/.test(g)));
  const lookupFails = await buildCaReviewPacket({ ...base, specFileRows: async () => { throw new Error("index down"); }, specFileText: async () => ({ text: "x" }) }, { ...ARGS, type: "submittal", item, itemTexts: [["description", "VAV"]] });
  assert.deepEqual(lookupFails.specs, [{ section: "23 09 23", found: false }]);
  const unreadable = await buildCaReviewPacket({ ...base, specFileRows: async () => SPEC_ROWS, specFileText: async () => ({ error: "not visible to this caller" }) },
    { ...ARGS, type: "submittal", item: { id: "s", number: "S-2", specSection: "22 05 23" }, itemTexts: [["description", "valves"]] });
  assert.equal(unreadable.specs[0].textError, "not visible to this caller"); assert.equal(unreadable.specs[0].text, undefined);
  assert.ok(unreadable.coverage.gaps.some((g) => /was found on file but its text was not read here \(not visible to this caller\)/.test(g)));
  assert.ok(!unreadable.coverage.included.includes("governing spec text"));
});

test("packet: a submittal with no spec section on the record is flagged", async () => {
  const { d } = deps({ sourceEmail: async () => null });
  const p = await buildCaReviewPacket(d, { ...ARGS, type: "submittal", item: { id: "s", number: "SUB-002" }, itemTexts: [["description", "Pumps"]] });
  assert.ok(p.coverage.gaps.some((g) => /no spec section on the record/.test(g)));
});

test("packet: attachment text stays inside the shared budget", async () => {
  const big = "y".repeat(20000);
  const { d } = deps({ listFiles: async () => ({ files: Array.from({ length: 6 }, (_, i) => F(`a${i}.pdf`, "IN")) }), fileText: async () => ({ text: big }) });
  const p = await buildCaReviewPacket(d, ARGS);
  const total = p.files.reduce((n, f) => n + (f.text ? f.text.length : 0), 0);
  assert.ok(total <= PACKET_LIMITS.charsAllFiles + 6 * 60, "total " + total);
  assert.ok(p.files.every((f) => f.truncated));
});

// ── firm default responses ──────────────────────────────────────────────────
// The real file names in the folder (November 2026).
const DEFAULTS = ["017823 O & M Manuals - Architectural & LED Interior Lighting.docx", "017823 O & M Manuals - Disconnect Switches.docx",
  "017823 O & M Manuals - Enclosed Busway.docx", "017823 O & M Manuals - Fire Alarm System.docx", "017823 O & M Manuals - Generator.docx",
  "017823 O & M Manuals - Lighting Control Devices.docx", "017823 O & M Manuals - Panel boards.docx", "017823 O & M Manuals - Surge Protection Devices.docx",
  "017823 O & M Manuals - Switchboards Warranty.docx", "017823 O & M Manuals - Switchboards.docx", "017823 O & M Manuals - Transfer Switches.docx",
  "017823 O & M Manuals - Transformers.docx", "017823 O & M Manuals - VFDs Warranty.docx", "017823 O & M Manuals - VFDs.docx", "017823 O & M Manuals.docx",
  "142100 Elevator.docx", "213113 Fire Pump and Jockey Pump.docx", "260519 Low Voltage Electrical Power Conductors & Cables.docx", "260526 Grounding & Bonding.docx",
  "260529 Hangers & Supports.docx", "260533 Raceways and Boxes.docx", "260543 Underground Ducts and Raceways.docx", "260544 Sleeves & Sleeve Seals.docx",
  "260553 Electrical ID.docx", "260573 & 260574 Short Circuit Coordination & Arc Flash Study.docx", "262200 Transformers.docx", "262416 Panelboards.docx",
  "262726 Wiring Devices.docx", "262813 Fuses.docx", "262816 Safety Switch & Enclosed Circuit Breaker.docx", "262923 VFD.docx", "263100 PV.docx",
  "263213 Generator.docx", "263353 UPS.docx", "263600 ATS.docx", "264113 Lightning Protection for Structure.docx", "265100 & 265600 Lighting.docx",
  "273000 Two-Way Communication System.docx", "283111 Fire Alarm.docx", "Equipment Discrepancy.docx", "Misc Power Equipment.docx", "Qualifications.docx",
  "Submeter.docx", "Surge Protection Device.docx", "Switchboard.docx", "Utility CT and Transocket.docx"].map((name) => ({ name, itemId: "d|" + name, path: "Submittal Default Responses" }));
const pick = (item) => matchDefaultResponses(DEFAULTS, item).map((m) => m.file.name);

test("default response: file names give their section numbers and words", () => {
  assert.deepEqual(defaultFileSections("260573 & 260574 Short Circuit Coordination & Arc Flash Study.docx"), ["260573", "260574"]);
  assert.deepEqual(defaultFileSections("Switchboard.docx"), []);
  assert.deepEqual(defaultFileWords("017823 O & M Manuals - Transfer Switches.docx"), ["transfer", "switch"]);
});

test("default response: matched by spec section, however the record writes it", () => {
  assert.deepEqual(pick({ specSection: "26 24 16", description: "Panelboards" }), ["262416 Panelboards.docx"]);
  assert.deepEqual(pick({ specSection: "262416" }), ["262416 Panelboards.docx"]);
  assert.deepEqual(pick({ specSection: "26 05 74", description: "Arc flash study" }), ["260573 & 260574 Short Circuit Coordination & Arc Flash Study.docx"]);
  assert.deepEqual(pick({ specSection: "26 56 00.13", description: "Exterior lighting" }), ["265100 & 265600 Lighting.docx"]);
  assert.equal(matchDefaultResponses(DEFAULTS, { specSection: "28 31 11" })[0].matchedOn, "spec section 283111");
});

test("default response: several files for one section narrow by the description, with the general notes", () => {
  assert.deepEqual(pick({ specSection: "01 78 23", description: "O&M Manual - Generator" }), ["017823 O & M Manuals - Generator.docx", "017823 O & M Manuals.docx"]);
  assert.deepEqual(pick({ specSection: "01 78 23", description: "Operation and maintenance data" }), ["017823 O & M Manuals.docx"]);
  assert.deepEqual(pick({ specSection: "01 78 23", description: "O&M - Switchboards warranty" }), ["017823 O & M Manuals - Switchboards Warranty.docx", "017823 O & M Manuals.docx"]);
});

test("default response: with no file for the section, the equipment name decides", () => {
  assert.deepEqual(pick({ specSection: "26 24 13", description: "Switchboards - shop drawings" }), ["Switchboard.docx"]);
  assert.deepEqual(pick({ specSection: "26 43 13", description: "Surge protection devices" }), ["Surge Protection Device.docx"]);
  assert.deepEqual(pick({ description: "Electrical contractor qualifications" }), ["Qualifications.docx"]);
});

test("default response: a discipline's general notes answer for its division when nothing more specific exists", () => {
  assert.equal(defaultFileDivision("Division 22 Plumbing General Notes.docx"), "22");
  assert.equal(defaultFileDivision("Div. 21 Fire Protection General Notes.docx"), "21");
  assert.equal(defaultFileDivision("262416 Panelboards.docx"), "");
  assert.equal(defaultFileDivision("Division 221316 Piping.docx"), "", "a section number is not a division");
  assert.deepEqual(defaultFileSections("Division 22 Plumbing General Notes.docx"), []);
  const G = ["Division 21 Fire Protection General Notes.docx", "Division 22 Plumbing General Notes.docx", "Division 23 Mechanical General Notes.docx"]
    .map((name) => ({ name, itemId: "d|" + name, path: "Plumbing Submittal Standards" }));
  const all = [...DEFAULTS, ...G];
  const names = (item) => matchDefaultResponses(all, item).map((m) => m.file.name);
  assert.deepEqual(names({ specSection: "22 13 16", description: "Sanitary waste and vent piping" }), ["Division 22 Plumbing General Notes.docx"]);
  assert.deepEqual(names({ specSection: "210529", description: "Hangers and supports" }), ["Division 21 Fire Protection General Notes.docx"]);
  assert.deepEqual(names({ specSection: "23 09 23", description: "VAV boxes and controls" }), ["Division 23 Mechanical General Notes.docx"]);
  assert.match(matchDefaultResponses(all, { specSection: "23 09 23" })[0].matchedOn, /^spec division 23/);
  // A section file or an equipment file still wins.
  assert.deepEqual(names({ specSection: "26 24 16", description: "Panelboards" }), ["262416 Panelboards.docx"]);
  assert.deepEqual(names({ specSection: "21 31 13", description: "Fire pump" }), ["213113 Fire Pump and Jockey Pump.docx"]);
  assert.deepEqual(names({ specSection: "26 24 13", description: "Switchboards - shop drawings" }), ["Switchboard.docx"]);
  // No division file for it, or no section number: nothing.
  assert.deepEqual(names({ specSection: "27 05 28", description: "Pathways" }), []);
  assert.deepEqual(names({ description: "Plumbing general notes division" }), []);
});

test("default response: nothing is guessed for a section the folder does not cover", () => {
  assert.deepEqual(pick({ specSection: "23 09 23", description: "VAV boxes and controls" }), []);
  assert.deepEqual(pick({ specSection: "22 11 16", description: "Domestic water piping" }), []);
  assert.deepEqual(pick({}), []);
  // A section number wins over a name: the generator SECTION is not the O&M file.
  assert.deepEqual(pick({ specSection: "26 32 13", description: "Generator" }), ["263213 Generator.docx"]);
});

test("packet: a submittal carries the default response; an RFI does not ask for it", async () => {
  let asked = 0;
  const lib = async () => { asked++; return { found: true, folderUrl: "https://sp/defaults", files: DEFAULTS }; };
  const { d } = deps({ defaultResponses: lib, sourceEmail: async () => null, fileText: async (f) => ({ text: f.name.startsWith("262416") ? "Approved as Noted\nProvide copper bussing (Reminder to check.)" : "cut sheet" }) });
  const sub = await buildCaReviewPacket(d, { ...ARGS, type: "submittal", item: { id: "s", number: "SUB-9", specSection: "26 24 16", description: "Panelboards" }, itemTexts: [["description", "Panelboards"]] });
  assert.equal(sub.defaultResponse.matches[0].name, "262416 Panelboards.docx");
  assert.match(sub.defaultResponse.matches[0].text, /copper bussing/);
  assert.match(sub.defaultResponse.note, /notes to the\s+reviewer|notes to the reviewer/);
  assert.ok(sub.coverage.included.includes("firm default response"));
  const rfi = await buildCaReviewPacket(d, ARGS);
  assert.equal(rfi.defaultResponse, undefined); assert.equal(asked, 1);
});

test("packet: says so when no default matches, or the folder is missing", async () => {
  const args = { ...ARGS, type: "submittal", item: { id: "s", number: "SUB-1", specSection: "23 09 23", description: "VAV" }, itemTexts: [["description", "VAV"]] };
  const a = await buildCaReviewPacket(deps({ defaultResponses: async () => ({ found: true, files: DEFAULTS }), sourceEmail: async () => null }).d, args);
  assert.ok(a.coverage.gaps.some((g) => /No firm default response matches this submittal \(spec 23 09 23\); the firm's submittal standards hold 46 file/.test(g)));
  const b = await buildCaReviewPacket(deps({ defaultResponses: async () => ({ found: false, files: [] }), sourceEmail: async () => null }).d, args);
  assert.ok(b.coverage.gaps.some((g) => /No submittal-standards folder .* was found in the templates project/.test(g)));
});

test("the standards folders are recognised by name, wherever the discipline sits", () => {
  for (const n of ["Electrical Submittal Standards", "Mechanical Submittal Standards", "Submittal Default Responses", "05 submittal standard"]) assert.equal(isSubmittalStandardsFolder(n), true, n);
  for (const n of ["Templates for MCP Connector", "Submittals", "Electrical Standards", "CAD Standards", ""]) assert.equal(isSubmittalStandardsFolder(n), false, n);
  const src = readFileSync(new URL("index.ts", here), "utf8");
  assert.match(src, /isSubmittalStandardsFolder\(it\.name\)/, "the connector finds the folders with the same rule");
});

// ── anchors ─────────────────────────────────────────────────────────────────
test("the tool is registered, counted as one record, documented and led by the skill", () => {
  const src = readFileSync(new URL("index.ts", here), "utf8");
  assert.equal(src.split('mcp.tool("get_ca_review_packet"').length - 1, 1, "registered once");
  assert.match(src, /const RECORD_TOOLS = new Set\(\["get_project", "get_ca_review_packet", "get_qa_review_packet"\]\);/);
  assert.match(src, /import \{ buildCaReviewPacket,[^}]*\} from "\.\/caReviewPacket\.ts";/);
  // Opening a file by id goes through the same gates read_document uses.
  const body = src.slice(src.indexOf("async function packetFileBytes"), src.indexOf("async function packetBytesToText"));
  assert.match(body, /azurePathProject\(/); assert.match(body, /sharePointItemVisible\(/);
  const list = src.slice(src.indexOf("async function packetListFiles"), src.indexOf('mcp.tool("get_ca_review_packet"'));
  assert.match(list, /sharePointItemVisible\(drive, root\)/, "the item folder is gated before it is listed");
  assert.match(readFileSync(new URL("README.md", here), "utf8"), /get_ca_review_packet/);
  const skill = readFileSync(new URL("../../../.claude/skills/submittal-rfi-review/SKILL.md", here), "utf8");
  assert.match(skill, /`get_ca_review_packet`/);
  assert.ok(skill.indexOf("`get_ca_review_packet`") < skill.indexOf("`read_rfi_submittal` (project + type + number)"), "the packet is named before the piecemeal reads");
});

// ── SharePoint first, the office drive when that fails or is empty ──────────
// Production, 2026-12-21: SAPX196006.00 260533-021-0 had a dead SharePoint link
// on the record and six files in its drive folder; the packet returned none.
{
  const SP = { files: [{ itemId: "d|1", name: "cut sheet.pdf", path: "IN" }], folderUrl: "https://sp/x" };
  const DRIVE = { files: [{ itemId: "az:1", name: "260533-021 Rigging Plan.pdf", path: "260533-021-0 Rigging Plan" }], folderUrl: null };
  const never = async () => { throw new Error("the drive must not be asked"); };

  test("files in the SharePoint folder are used as they are, and the drive is not asked", async () => {
    assert.deepEqual(await listPacketFiles({ sharePoint: async () => SP, drive: never }), SP);
  });

  test("a SharePoint link that fails falls back to the drive folder, and says so", async () => {
    const r = await listPacketFiles({ sharePoint: async () => { throw new Error("Graph 403: accessDenied"); }, drive: async () => DRIVE });
    assert.deepEqual(r.files, DRIVE.files);
    assert.match(r.sourceNote, /could not be listed \(Graph 403: accessDenied\)/);
    assert.match(r.sourceNote, /office drive instead: 260533-021-0 Rigging Plan/);
  });

  // Production, 2026-12-21: RFI-327, RFI-332 and RFI-336 on SAPX196006.00. Each
  // SharePoint folder held only _pms-metadata.json; the packet listed it as
  // "1 filed file", did not ask the drive, and warned of nothing.
  const MARKER = { itemId: "d|m", name: "_pms-metadata.json", path: "" };

  test("a SharePoint folder that holds only the PMS marker file falls back to the drive, and says why", async () => {
    const r = await listPacketFiles({ sharePoint: async () => ({ files: [MARKER], folderUrl: "https://sp/x" }), drive: async () => DRIVE });
    assert.deepEqual(r.files, DRIVE.files);
    assert.match(r.sourceNote, /holds no documents \(only the PMS marker file\)/);
    assert.doesNotMatch(r.sourceNote, /is empty/);
  });

  test("the marker file is never listed as a filed file, next to real ones or alone", async () => {
    const both = await listPacketFiles({ sharePoint: async () => ({ files: [MARKER, ...SP.files], folderUrl: "https://sp/x" }), drive: never });
    assert.deepEqual(both.files, SP.files);
    assert.equal(both.sourceNote, undefined);
    const alone = await listPacketFiles({ sharePoint: async () => ({ files: [MARKER], folderUrl: "https://sp/x" }), drive: async () => null });
    assert.deepEqual(alone.files, []);
    assert.equal(alone.folderUrl, "https://sp/x");
    const onDrive = await listPacketFiles({ sharePoint: null, drive: async () => ({ files: [{ itemId: "az:t", name: "Thumbs.db", path: "x" }, ...DRIVE.files], folderUrl: null }) });
    assert.deepEqual(onDrive.files, DRIVE.files);
  });

  test("only the sidecar and OS files are left out", () => {
    for (const n of ["_pms-metadata.json", "_PMS-Metadata.json", "Thumbs.db", "desktop.ini", ".DS_Store"]) assert.equal(isPacketDocument({ name: n }), false, n);
    for (const n of ["email.html", "metadata.json", "336 - RFI Form.pdf", "", null]) assert.equal(isPacketDocument({ name: n }), true, String(n));
  });

  test("an empty SharePoint folder falls back to the drive folder too", async () => {
    const r = await listPacketFiles({ sharePoint: async () => ({ files: [], folderUrl: "https://sp/x" }), drive: async () => DRIVE });
    assert.deepEqual(r.files, DRIVE.files);
    assert.match(r.sourceNote, /is empty/);
  });

  test("nothing on the drive either: the SharePoint outcome stands", async () => {
    const boom = new Error("Graph 403: accessDenied");
    for (const drive of [async () => null, async () => ({ files: [], note: "No folder under CA" }), async () => { throw new Error("drive down"); }]) {
      await assert.rejects(listPacketFiles({ sharePoint: async () => { throw boom; }, drive }), boom);
      const empty = { files: [], folderUrl: "https://sp/x" };
      assert.equal(await listPacketFiles({ sharePoint: async () => empty, drive }), empty);
    }
  });

  test("a folder the caller may not see is never answered from the drive", async () => {
    await assert.rejects(
      listPacketFiles({ sharePoint: async () => { throw new PacketListingDenied("not visible to this caller"); }, drive: never }),
      PacketListingDenied);
  });

  test("no SharePoint link: the drive, or the note that nothing is filed", async () => {
    assert.equal(await listPacketFiles({ sharePoint: null, drive: async () => DRIVE }), DRIVE);
    const none = await listPacketFiles({ sharePoint: null, drive: async () => null });
    assert.deepEqual(none.files, []);
    assert.match(none.note, /no SharePoint folder/);
  });

  test("the packet carries the fallback note with the files", async () => {
    const { d } = deps({ listFiles: async () => ({ ...DRIVE, sourceNote: "The SharePoint folder on the record is empty. These files are from the office drive instead." }) });
    const out = await buildCaReviewPacket(d, ARGS);
    assert.ok(out.coverage.gaps.some((g) => /from the office drive instead/.test(g)));
  });
}

// ── Issued returns on the office drive, as precedent ──
const IR = (project_number, name, extra = {}) => ({ item_id: "az:NY.N:" + project_number + "/" + name, name, folder_path: "70-" + project_number + "_CA/7. Submittals", project_number, modified_at: "2025-01-01T00:00:00Z", size_bytes: 5000, ...extra });

test("an issued return is known by its name: section, number and date", () => {
  assert.deepEqual(issuedReturnName("232116-003-0 Response 12172026.pdf"), { section: "232116", number: "232116-003-0", issued: "2026-12-17" });
  assert.deepEqual(issuedReturnName("23 21 16-003-0 Response 121726.pdf"), { section: "232116", number: "232116-003-0", issued: "2026-12-17" });
  assert.deepEqual(issuedReturnName("15501-002-1 Response 06162026.pdf"), { section: "15501", number: "15501-002-1", issued: "2026-06-16" });
  assert.equal(issuedReturnName("284621.11-002-0 Response 12262024.pdf").section, "28462111");
  assert.equal(issuedReturnName("016400-001-0 R1 Response 01152025.pdf").number, "016400-001-0");
  assert.equal(issuedReturnName("232116-003-0 Response.pdf").issued, null);
  assert.equal(issuedReturnName("232116-003-0 Response 13452026.pdf").issued, null, "not a date");
  for (const no of ["RFI-330 Response 12172026.pdf", "232116 HYDRONIC PIPING.pdf", "232116-003-0 Submittal.pdf", "232116-003-0 Response 12172026.docx", "", null])
    assert.equal(issuedReturnName(no), null, String(no));
});

test("precedent: same section, other projects, newest return of each submittal, two per project", () => {
  const rows = [
    IR("SAPX1", "232116-001-0 Response 01012026.pdf"),                 // this project: never
    IR("SAPX2", "232116-001-0 Response 03012025.pdf"),
    IR("SAPX2", "232116-001-1 Response 05012025.pdf"),                 // a later round of the same submittal
    IR("SAPX2", "232116-004-0 Response 04012025.pdf"),
    IR("SAPX2", "232116-009-0 Response 02012025.pdf"),                 // third for SAPX2: left out
    IR("SAPX3", "232113-001-0 Response 06012026.pdf"),                 // another section
    IR("SAPX3", "232116-002-0 Response.pdf", { modified_at: "2024-07-09T10:00:00Z" }),
    IR("", "232116-002-0 Response 06012026.pdf"),                      // no live record: never
    IR("SAPX4", "232116 Hydronic Piping.pdf"),                         // a spec file, not a return
  ];
  const got = pickIssuedReturns(rows, { section: "23 21 16", ownProject: "sapx1" });
  assert.deepEqual(got.map((r) => r.project + " " + r.number + " " + r.issued), ["SAPX2 232116-001-1 2025-05-01", "SAPX2 232116-004-0 2025-04-01", "SAPX3 232116-002-0 2024-07-09"]);
  assert.equal(got[0].itemId, "az:NY.N:SAPX2/232116-001-1 Response 05012025.pdf");
  assert.deepEqual(pickIssuedReturns(rows, { section: "", ownProject: "x" }), []);
  assert.deepEqual(pickIssuedReturns(null, { section: "232116", ownProject: "x" }), []);
  assert.equal(pickIssuedReturns(Array.from({ length: 30 }, (_, i) => IR("P" + i, "232116-001-0 Response 0101202" + (i % 5) + ".pdf")), { section: "232116", ownProject: "x" }).length, PACKET_LIMITS.issuedReturns);
  // A sub-section asked for: the same one or the plain section, never a different one.
  const sub = [IR("A", "230923.13-001-0 Response 01012025.pdf"), IR("B", "230923.23-001-0 Response 01012025.pdf"), IR("C", "230923-001-0 Response 01012025.pdf")];
  assert.deepEqual(pickIssuedReturns(sub, { section: "23 09 23.13", ownProject: "x" }).map((r) => r.project).sort(), ["A", "C"]);
});

test("packet: a submittal carries other projects' returns for its section, an RFI does not", async () => {
  const asked = [], read = [];
  const extra = {
    issuedReturnRows: async (s) => { asked.push(s); return [IR("SAPX2", "220523-001-0 Response 03012025.pdf"), IR("SAPX3", "220523-002-0 Response 04012025.pdf"), IR("SAPX4", "220523-003-0 Response 05012025.pdf"), IR("SAPX5", "220523-004-0 Response 06012025.pdf"), IR("SAPX1", "220523-001-2 Response 01012026.pdf")]; },
    issuedReturnText: async (row) => { read.push(row.number); if (row.project === "SAPX4") return { text: "" }; return { totalPages: 9, text: "SUBMITTAL PROCESSING FORM ACTION: Approved as Noted. " + "x".repeat(5000) }; },
  };
  const d = { ...deps({ sourceEmail: async () => null }).d, ...extra };
  const p = await buildCaReviewPacket(d, { ...ARGS, type: "submittal", item: { id: "s", number: "220523-001-2", specSection: "22 05 23" }, itemTexts: [["description", "valves"]] });
  assert.deepEqual(asked, ["22 05 23"]);
  assert.deepEqual(p.issuedPrecedent.rows.map((r) => r.project), ["SAPX5", "SAPX4", "SAPX3", "SAPX2"]);
  assert.equal(read.length, PACKET_LIMITS.issuedReturnsRead);
  assert.ok(p.issuedPrecedent.rows[0].text.length < PACKET_LIMITS.issuedReturnChars + 200, "clipped: " + p.issuedPrecedent.rows[0].text.length);
  assert.match(p.issuedPrecedent.rows[1].textError, /scan/);
  assert.equal(p.issuedPrecedent.rows[3].text, undefined, "only the first few are read");
  assert.equal("size" in p.issuedPrecedent.rows[0], false);
  assert.match(p.issuedPrecedent.note, /never as the answer/);
  assert.ok(p.coverage.included.some((x) => /issued for this section on other projects/.test(x)));
  const rfi = await buildCaReviewPacket(d, ARGS);
  assert.equal(rfi.issuedPrecedent, undefined);
  const failing = await buildCaReviewPacket({ ...d, issuedReturnRows: async () => { throw new Error("index down"); } }, { ...ARGS, type: "submittal", item: { id: "s", number: "220523-001-2", specSection: "220523" }, itemTexts: [] });
  assert.ok(failing.coverage.gaps.some((g) => /other projects could not be looked up: index down/.test(g)));
});

test("the drive lookup keeps to projects with a live record the caller may see", () => {
  const src = readFileSync(new URL("index.ts", here), "utf8");
  const q = src.slice(src.indexOf("issuedReturnRows: async"), src.indexOf("issuedReturnText: async"));
  assert.match(q, /projectVisible\(caps, r\.project_number\)/);
  assert.match(q, /deleted_at=is\.null/);
  assert.match(q, /limit=300/);
  assert.match(src.slice(src.indexOf("issuedReturnText: async"), src.indexOf("issuedReturnText: async") + 400), /gated: false/, "the file is opened through the project gate");
});

// ── The project thread ──
test("thread query: the subject and the question, without the routing text", () => {
  const q = threadQuery({ title: "Sprinkler main at beam" }, "rfi", [["subject", "Sprinkler main at beam"], ["question", "NOTE: Received 2 files from Procore which are not shown in Newforma. The 4 inch main hits the beam at grid C-4. Team, Please review by 12/30/2026. Please Note: Provide your response directly to this email."]]);
  assert.equal(q, "Sprinkler main at beam. The 4 inch main hits the beam at grid C-4.");
  assert.equal(threadQuery({ description: "Air Separators AS & ASL IOM" }, "submittal", []), "Air Separators AS & ASL IOM");
  assert.equal(threadQuery({ title: "RFI" }, "rfi", []), "", "too short to search on");
});

test("thread emails: one row per exchange, never the email the item was logged from", () => {
  const rows = [
    { record_id: "a", best_record_id: "a2", subject: "RE: main at C-4", from_name: "Pat", from_address: "pat@gc.example", email_date: "2026-11-02T10:00:00Z", direction: "incoming", thread_count: 3, snippet: " moved  the main\n down ", similarity: 0.8712, keyword_hit: false },
    { record_id: "src", subject: "RFI 12" }, { record_id: "a", best_record_id: "a2", subject: "dup" }, { record_id: "b", subject: "Owner walk", preview: "the owner wants" },
  ];
  const got = pickThreadEmails(rows, { sourceRecordId: "src" });
  assert.deepEqual(got.map((r) => r.recordId), ["a2", "b"]);
  assert.deepEqual(got[0], { recordId: "a2", subject: "RE: main at C-4", from: "Pat pat@gc.example", date: "2026-11-02", direction: "incoming", messagesInExchange: 3, snippet: "moved the main down", similarity: 0.871, keywordHit: false });
  assert.equal(got[1].snippet, "the owner wants");
  assert.equal(pickThreadEmails(Array.from({ length: 20 }, (_, i) => ({ record_id: "r" + i })), {}).length, PACKET_LIMITS.threadEmails);
  assert.deepEqual(pickThreadEmails(null, {}), []);
});

test("thread items: not the item itself, not what `related` already lists", () => {
  const items = [{ project: "SAPX1", type: "rfi", number: "RFI-012", subject: "self", rank: 1 }, { type: "rfi", number: "rfi-009", subject: "in related" },
    { project: "SAPX1", type: "submittal", number: "211313-001-0", subject: "Sprinkler heads", rank: 0.4, snippet: "x" }, { type: "rfi", number: "RFI-040", subject: "Main reroute" }, { type: "rfi", number: "RFI-040", subject: "dup" }];
  const got = pickThreadItems(items, { type: "rfi", number: "RFI-012", related: [{ type: "rfi", number: "RFI-009" }] });
  assert.deepEqual(got, [{ type: "submittal", number: "211313-001-0", subject: "Sprinkler heads", snippet: "x" }, { type: "rfi", number: "RFI-040", subject: "Main reroute" }]);
});

test("a plan sheet's level is read from its title", () => {
  for (const [title, want] of [["SECOND FLOOR PLAN - FIRE PROTECTION", "2"], ["Level 02 HVAC Plan", "2"], ["2nd Floor Reflected Ceiling Plan", "2"], ["FLOOR 12 POWER PLAN", "12"],
    ["Ground Floor Plan", "1"], ["CELLAR PLAN", "CELLAR"], ["Sub-Cellar Plumbing Plan", "SUBCELLAR"], ["ROOF PLAN", "ROOF"], ["Penthouse Mechanical Plan", "PENTHOUSE"],
    ["Details", null], ["Floors 2 thru 5 plan", null], ["LEVELS 2-4 TYPICAL", null], ["", null]])
    assert.equal(sheetLevelKey(title), want, title);
});

test("other disciplines' sheets: same level, the trades this one runs into, ceiling plan first", () => {
  const S = (sheetNo, title) => [sheetNo.replace(/[^A-Z0-9]/g, ""), { sheetNo, title, revision: "1" }];
  const current = new Map([S("FP-102", "Second Floor Plan - Fire Protection"), S("A-102", "Second Floor Plan"), S("A-202", "Second Floor Reflected Ceiling Plan"), S("A-101", "First Floor Plan"),
    S("A-502", "Second Floor Details"), S("M-102", "Second Floor HVAC Plan"), S("E-102", "Second Floor Power Plan"), S("S-102", "Second Floor Framing Plan"), S("FP-101", "First Floor Plan"), S("AD-102", "Second Floor Demolition Plan")]);
  const matched = [{ sheet: "FP-102", title: "Second Floor Plan - Fire Protection" }];
  const got = crossDisciplineSheets(matched, current, "Fire Protection", "SAPX1");
  assert.deepEqual(got.map((r) => r.sheet), ["A-202", "A-102", "M-102", "E-102"]);
  assert.deepEqual(got[0], { sheet: "A-202", title: "Second Floor Reflected Ceiling Plan", currentRevision: "1", why: "same level as FP-102", view: { projectNumber: "SAPX1", sheet: "A-202" } });
  // No discipline on the item: it is read off the sheet's prefix.
  assert.deepEqual(crossDisciplineSheets(matched, current, "", "SAPX1").map((r) => r.sheet), ["A-202", "A-102", "M-102", "E-102"]);
  // A sheet with no level (a detail, a schedule) names no companions.
  assert.deepEqual(crossDisciplineSheets([{ sheet: "FP-501", title: "Details" }], current, "Fire Protection", "SAPX1"), []);
  assert.deepEqual(crossDisciplineSheets(matched, new Map(), "Fire Protection", "SAPX1"), []);
  assert.equal(crossDisciplineSheets(matched, current, "Fire Protection", "SAPX1", 2).length, 2);
});

test("packet: the project thread carries emails, similar items and other-discipline sheets, and survives a failed search", async () => {
  const asked = [];
  const current = new Map([["M101", { sheetNo: "M-101", title: "First Floor HVAC Plan", revision: "1" }], ["A101", { sheetNo: "A-101", title: "First Floor Plan", revision: "2" }], ["E101", { sheetNo: "E-101", title: "First Floor Power Plan", revision: "1" }]]);
  const d = { ...deps({
    currentSet: async () => ({ sheets: current, specifications: [], label: "IFC", sheetCount: 3 }),
    thread: async (q) => { asked.push(q); return { emails: [{ record_id: "e1", subject: "RFI 12 duct at beam" }, { record_id: "e9", subject: "Owner: keep 9 ft ceilings", snippet: "ceiling height" }], items: [{ type: "rfi", number: "RFI-012" }, { type: "rfi", number: "RFI-031", subject: "Beam penetration" }] }; },
  }).d };
  const p = await buildCaReviewPacket(d, ARGS);
  assert.deepEqual(asked, ["Duct at beam. Duct hits beam, how to route?"]);
  assert.deepEqual(p.projectThread.emails.map((e) => e.recordId), ["e9"], "the source email is already in the packet");
  assert.deepEqual(p.projectThread.items.map((i) => i.number), ["RFI-031"]);
  assert.deepEqual(p.projectThread.otherDisciplineSheets.map((s) => s.sheet), ["A-101", "E-101"]);
  assert.match(p.projectThread.note, /RIPPLE EFFECTS/);
  assert.ok(p.coverage.included.some((x) => /^project thread \(1 email\(s\), 1 similar item\(s\), 2 other-discipline sheet\(s\)\)$/.test(x)));
  assert.ok(p.nextSteps.some((x) => /Read projectThread/.test(x)));
  const down = await buildCaReviewPacket({ ...d, thread: async () => { throw new Error("search down"); } }, ARGS);
  assert.ok(down.coverage.gaps.some((g) => /same subject could not be searched: search down/.test(g)));
  assert.deepEqual(Object.keys(down.projectThread), ["otherDisciplineSheets", "note"]);
  // One search failed, the other answered: its rows are kept and the failure is a gap.
  const half = await buildCaReviewPacket({ ...d, thread: async () => ({ emails: [], items: [{ type: "rfi", number: "RFI-031" }], errors: ["this project's filed emails: statement timeout"] }) }, ARGS);
  assert.deepEqual(half.projectThread.items.map((i) => i.number), ["RFI-031"]);
  assert.ok(half.coverage.gaps.some((g) => /Not searched for the same subject.*filed emails: statement timeout/.test(g)));
  const none = await buildCaReviewPacket(deps().d, ARGS);
  assert.equal(none.projectThread, undefined, "nothing found: no empty section");
});

test("the thread search stays on this one project and embeds the text once", () => {
  const src = readFileSync(new URL("index.ts", here), "utf8");
  const q = src.slice(src.indexOf("thread: async (query)"), src.indexOf("issuedReturnRows: async"));
  assert.equal((q.match(/embedTextForPacket\(/g) || []).length, 1);
  assert.match(q, /proj: pid/);
  assert.match(q, /rowIds: \[String\(pid\)\]/);
  assert.equal((q.match(/\.catch\(failed\(/g) || []).length, 2, "a failed search is reported, never returned as an empty list");
  assert.doesNotMatch(q, /return \[\]; \}\),/);
});

test("a wing named in the title keeps another wing's plan out", () => {
  for (const [title, want] of [["GROUND FLOOR PLAN - EAST WING - MECHANICAL PIPING", "EAST"], ["ROOF PLAN - WEST WING - PLUMBING", "WEST"], ["First Floor Plan - Building B", "B"], ["Level 2 Area 3 Power", "3"],
    ["GROUND FLOOR & ROOF PLAN - COMMONS - PLUMBING", "COMMONS"], ["Second Floor Plan", null], ["", null]])
    assert.equal(sheetAreaKey(title), want, title);
  const S = (sheetNo, title) => [sheetNo, { sheetNo, title, revision: "1" }];
  const current = new Map([S("M211", "GROUND FLOOR PLAN - EAST WING - MECHANICAL PIPING"), S("P111", "GROUND FLOOR PLAN - EAST WING - PLUMBING"), S("P116", "GROUND FLOOR PLAN - WEST WING - PLUMBING"),
    S("P121", "GROUND FLOOR PLAN - COMMONS - PLUMBING"), S("A101", "GROUND FLOOR PLAN"), S("E211", "GROUND FLOOR PLAN EAST WING ELECTRICAL POWER")]);
  const got = crossDisciplineSheets([{ sheet: "M211", title: "GROUND FLOOR PLAN - EAST WING - MECHANICAL PIPING" }], current, "Mechanical", "SAPX1");
  assert.deepEqual(got.map((r) => r.sheet), ["A101", "E211", "P111"], "the whole-floor plan and the east wing, not west or commons");
  // No wing on the item's own sheet: every wing of that level is offered.
  assert.equal(crossDisciplineSheets([{ sheet: "M100", title: "Ground Floor Plan - HVAC" }], current, "Mechanical", "SAPX1").length, 5);
});

test("a plan that covers several wings is kept when one of them is the item's", () => {
  assert.deepEqual(sheetAreaKeys("GROUND FLOOR PLAN - EAST WING & WEST WING - ELECTRICAL POWER"), ["EAST", "WEST"]);
  assert.deepEqual(sheetAreaKeys("Ground Floor Plan - East and West Wings"), ["EAST", "WEST"]);
  assert.deepEqual(sheetAreaKeys("First Floor Plan - Buildings A & B"), ["A", "B"]);
  assert.deepEqual(sheetAreaKeys("GROUND FLOOR & ROOF PLAN - COMMONS - PLUMBING"), ["COMMONS"]);
  assert.deepEqual(sheetAreaKeys("West Elevation and East Stair Plan"), [], "a direction that is not a wing");
  const S = (sheetNo, title) => [sheetNo, { sheetNo, title, revision: "1" }];
  const current = new Map([S("E211", "GROUND FLOOR PLAN - EAST WING & WEST WING - ELECTRICAL POWER"), S("P116", "GROUND FLOOR PLAN - EAST WING - PLUMBING")]);
  const got = crossDisciplineSheets([{ sheet: "M216", title: "GROUND FLOOR PLAN - WEST WING - HVAC" }], current, "Mechanical", "SAPX1");
  assert.deepEqual(got.map((r) => r.sheet), ["E211"]);
});

// ── The open items & design assumptions log ──
const OL = (name, folder_path, modified_at, extra = {}) => ({ item_id: "id|" + folder_path + "/" + name, name, folder_path, modified_at, size_bytes: 30000, ...extra });

test("an open items log is a workbook named like one", () => {
  for (const yes of ["SAPX256011.00_OpenItems_Log_Issue01_2026-12-15.xlsx", "SAPX266031.00 Vestacy Design Open Items Log 2026-12-10REv2.xlsx", "260415_BWI 134 Open Items Log.xlsx", "Design Assumptions Log.xlsm", "Open Item List.xls"])
    assert.equal(isOpenItemsLogName(yes), true, yes);
  for (const no of ["Design Assumptions.docx", "Open Items Log.pdf", "~$Open Items Log.xlsx", "Load inputs and assumption.docx", "Equipment Matrix.xlsx", "", null])
    assert.equal(isOpenItemsLogName(no), false, String(no));
  assert.deepEqual(openItemsLogStamp("SAPX256011.00_OpenItems_Log_Issue01_2026-12-15.xlsx"), { issue: 1, date: "2026-12-15", rev: 0 });
  assert.deepEqual(openItemsLogStamp("SAPX266031.00_OpenItems_Log_2026-12-15Rev3.xlsx"), { issue: 0, date: "2026-12-15", rev: 3 });
  assert.deepEqual(openItemsLogStamp("X Open Items Log 2026-12-10REv2.xlsx"), { issue: 0, date: "2026-12-10", rev: 2 });
  assert.deepEqual(openItemsLogStamp("260415_BWI 134 Open Items Log.xlsx"), { issue: 0, date: "2026-04-15", rev: 0 });
  assert.deepEqual(openItemsLogStamp("Open Items Log.xlsx"), { issue: 0, date: "", rev: 0 });
  assert.deepEqual(openItemsLogStamp("OpenItems_Log_2026-12-15_Rev2.xlsx"), { issue: 0, date: "2026-12-15", rev: 2 });
  assert.equal(openItemsLogStamp("Open Items Log Revision 4.xlsx").rev, 4);
  assert.equal(openItemsLogStamp("Prev1 Open Items Log.xlsx").rev, 0, "a word that ends in rev is not a revision");
  // Same date, the newer revision wins even when the older file was touched later.
  assert.equal(pickOpenItemsLog([
    { item_id: "a", name: "OpenItems_Log_2026-12-15_Rev1.xlsx", folder_path: "PM", modified_at: "2026-12-20T00:00:00Z" },
    { item_id: "b", name: "OpenItems_Log_2026-12-15_Rev2.xlsx", folder_path: "PM", modified_at: "2026-12-16T00:00:00Z" },
  ]).log.itemId, "b");
});

test("the latest open items log: issue, then date, then revision, the project's own copy before an emailed one", () => {
  // The names on file for one project on 2026-12-23.
  const rows = [
    OL("SAPX266031.00 Vestacy Design Open Items Log 2026-12-08 Rev1.xlsx", "01 Project Management", "2026-12-08T10:00:00Z"),
    OL("SAPX266031.00 Vestacy Design Open Items Log 2026-12-08 Rev1.xlsx", "Emails/2026-12-10 coordination", "2026-12-10T10:00:00Z"),
    OL("SAPX266031.00 Vestacy Design Open Items Log 2026-12-10REv2.xlsx", "01 Project Management", "2026-12-10T12:00:00Z"),
    OL("SAPX266031.00_OpenItems_Log_2026-12-15Rev3.xlsx", "01 Project Management", "2026-12-15T09:00:00Z", { web_url: "https://sp/log" }),
    OL("Updated Equipment Matrix.xlsx", "1-SAPX266031.00_INCOMING/2026-12-10_Updated Equipment Matrix", "2026-12-20T09:00:00Z"),
  ];
  const got = pickOpenItemsLog(rows);
  assert.equal(got.log.filename, "SAPX266031.00_OpenItems_Log_2026-12-15Rev3.xlsx");
  assert.deepEqual([got.log.revision, got.log.dated, got.log.webUrl, got.others], [3, "2026-12-15", "https://sp/log", 2]);
  // An issue number outranks a later date on an un-numbered file; the same file twice prefers the project folder.
  assert.equal(pickOpenItemsLog([OL("Open Items Log 2026-12-20.xlsx", "PM", "2026-12-20T00:00:00Z"), OL("OpenItems_Log_Issue02_2026-12-01.xlsx", "PM", "2026-12-01T00:00:00Z")]).log.issue, 2);
  assert.equal(pickOpenItemsLog([OL("Open Items Log.xlsx", "Emails/2026-12-01 x", "2026-12-01T00:00:00Z"), OL("Open Items Log.xlsx", "01 Project Management", "2026-12-01T00:00:00Z")]).log.folder, "01 Project Management");
  assert.equal(pickOpenItemsLog([OL("Equipment Matrix.xlsx", "PM", "2026-12-01T00:00:00Z")]), null);
  assert.equal(pickOpenItemsLog(null), null);
});

test("packet: the open items & assumptions log rides in the project thread, and an unreadable one is a gap", async () => {
  const rows = [OL("SAPX1_OpenItems_Log_Issue02_2026-12-15.xlsx", "01 Project Management", "2026-12-15T09:00:00Z"), OL("SAPX1_OpenItems_Log_Issue01_2026-11-01.xlsx", "01 Project Management", "2026-11-01T09:00:00Z")];
  const read = [];
  const d = { ...deps().d, openItemsLogRows: async () => rows,
    openItemsLogText: async (log) => { read.push(log.filename); return { text: "# Sheet: Log\nr5| 12,Assumed 480V service is existing to remain,Open\n" + "x".repeat(9000), truncated: false }; } };
  const p = await buildCaReviewPacket(d, ARGS);
  const log = p.projectThread.openItemsLog;
  assert.deepEqual(read, ["SAPX1_OpenItems_Log_Issue02_2026-12-15.xlsx"]);
  assert.deepEqual([log.issue, log.dated, log.otherVersions], [2, "2026-12-15", 1]);
  assert.match(log.text, /Assumed 480V service/);
  assert.ok(log.text.length < PACKET_LIMITS.openItemsLogChars + 200);
  assert.match(log.partial, /read_document/);
  assert.match(log.note, /contradicts a stated assumption/);
  assert.equal("size" in log, false);
  assert.ok(p.coverage.included.some((x) => /the open items & assumptions log/.test(x)));
  const bad = await buildCaReviewPacket({ ...d, openItemsLogText: async () => { throw new Error("not a zip"); } }, ARGS);
  assert.equal(bad.projectThread.openItemsLog.textError, "not a zip");
  assert.ok(bad.coverage.gaps.some((g) => /open items log ".*Issue02.*" was found but could not be read \(not a zip\)/.test(g)));
  const none = await buildCaReviewPacket({ ...deps().d, openItemsLogRows: async () => [] }, ARGS);
  assert.equal(none.projectThread, undefined, "no log is not a gap: most construction-phase projects have none");
  const src = readFileSync(new URL("index.ts", here), "utf8");
  const q = src.slice(src.indexOf("openItemsLogRows: async"), src.indexOf("openItemsLogText: async"));
  assert.match(q, /project_prefix=eq\./, "this project's files only");
  assert.match(q, /deleted_at=is\.null/);
});
