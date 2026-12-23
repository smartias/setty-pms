// node --test portalReturnDoc.test.mjs
// The Word document returned to the contractor through the portal: a complete
// package, the right text in the right places, everything escaped.
import test from "node:test";
import assert from "node:assert/strict";
import { unzip } from "./setty-docx.js";
import {
  buildReturnDocx, buildReturnDocxParts, documentXml, headerXml, footerXml, htmlToText, textParas, returnFileName,
  returnItemFolderName, RETURN_FOLDER, xmlEsc, SUBMITTAL_REVIEW_COMMENTS, LETTERHEAD_SERVICES, RFI_GENERAL_NOTATIONS,
} from "./portalReturnDoc.js";

const txt = (u8) => new TextDecoder().decode(u8);
const ENTITY = { legalName: "Setty & Associates, Ltd. PC", legalNameCaps: "SETTY & ASSOCIATES, LTD. PC", addressLines: ["149 W 36th Street, 8th Floor", "New York, NY 10018"], phone: "646-253-9000" };
const PROJECT = { name: "County of Dutchess 10 Market Street CA", projectNumber: "SAPX176021.01" };
const RFI = { number: "RFI-005", title: "Condensate line routing <above ceiling>", description: "<p>Can the line run above the ceiling?</p><p>Second question &amp; detail.</p>", response: "<p>Yes, provided:</p><ul><li>slope 1/8\" per foot</li><li>insulate</li></ul>", from: "Jane Doe, Acme", extNumber: "Acme 12", dateReceived: "2026-11-02", specSection: "23 05 00" };
const SUB = { number: "SUB-008", description: "Exhaust fans EF-1 to EF-4 — Greenheck", comments: "Approved as noted. Provide vibration isolators.", stamp: "Approved as Noted", resubNumber: 1, dateReceived: "2026-11-02" };

const LOGO = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);

test("RFI response is a complete package on the office's RFI form", async () => {
  const bytes = await buildReturnDocx({ entity: ENTITY, project: PROJECT, item: RFI, type: "rfi", date: "2026-11-10", reviewer: "Paul D", by: "Sara Arias, P.E.", byTitle: "CA Coordinator", logo: LOGO });
  const parts = await unzip(bytes.buffer);
  for (const p of ["[Content_Types].xml", "_rels/.rels", "word/document.xml", "word/_rels/document.xml.rels", "word/styles.xml", "word/header1.xml", "word/footer1.xml", "word/_rels/header1.xml.rels", "word/media/logo.png"]) assert.ok(parts.has(p), p);
  assert.deepEqual([...parts.get("word/media/logo.png")], [...LOGO]);
  assert.ok(txt(parts.get("[Content_Types].xml")).includes('Extension="png"'));
  const doc = txt(parts.get("word/document.xml"));
  assert.ok(doc.includes(">PROJECT NAME: <") && doc.includes(">County of Dutchess 10 Market Street CA<"));
  assert.ok(doc.includes(">PROJECT NO: <") && doc.includes(">SAPX176021.01<"));
  assert.ok(doc.includes(">RFI Subject: <") && doc.includes("Condensate line routing &lt;above ceiling&gt;"), "subject escaped");
  assert.ok(doc.includes(">RFI NO: <") && doc.includes(">RFI-005<"));
  assert.ok(doc.includes(">Date: <") && doc.includes(">11/10/2026<"));
  assert.ok(doc.includes(">General Notations:<") && doc.includes(">Response:<"));
  assert.ok(doc.indexOf(">General Notations:<") < doc.indexOf(">Response:<"));
  assert.ok(doc.includes("• slope 1/8&quot; per foot"), "list items become bullet lines");
  assert.ok(doc.includes(">By:    Sara Arias, P.E., CA Coordinator<"));
  // The original RFI goes behind this page, so the question is not retyped.
  assert.ok(!doc.includes("Second question"));
  assert.ok(!doc.includes("<p>") && !doc.includes("<ul>"), "no raw html in the document");
  assert.ok(doc.includes('<w:headerReference w:type="default" r:id="rId2"/>') && doc.includes('<w:footerReference w:type="default" r:id="rId3"/>'));
});

test("a return with nothing behind it prints the contractor's question", () => {
  const doc = documentXml({ entity: ENTITY, project: PROJECT, item: RFI, type: "rfi", date: "2026-11-10", reviewer: "R", includeQuestion: true });
  assert.ok(doc.includes(">Question:<") && doc.includes("Second question &amp; detail."), "question html stripped and re-escaped");
  assert.ok(doc.indexOf(">Question:<") < doc.indexOf(">Response:<"));
});

test("a submittal goes out on the Submittal Processing Form", () => {
  const item = { ...SUB, specSection: "23 34 00", extNumber: "233400-001-1" };
  const doc = documentXml({ entity: ENTITY, project: PROJECT, item, type: "submittal", date: "2026-11-10", reviewer: "Benjamin Ferland", by: "CA Person", byTitle: "Project Engineer" });
  assert.ok(doc.includes(">SUBMITTAL PROCESSING FORM<"));
  assert.ok(doc.includes(">SUBMITTAL REVIEW COMMENTS:<"));
  for (const t of SUBMITTAL_REVIEW_COMMENTS) assert.ok(doc.includes(xmlEsc(t)), t.slice(0, 40));
  assert.ok(doc.includes(">SUBMITTAL NAME: <") && doc.includes("Exhaust fans EF-1 to EF-4 — Greenheck"));
  assert.ok(doc.includes(">SUBMITTAL NO: <") && doc.includes(">SUB-008 (233400-001-1)<"));
  assert.ok(doc.includes(">SPECIFICATION SECTION: <") && doc.includes(">23 34 00<"));
  assert.ok(doc.includes(">REVIEWER: <") && doc.includes(">Benjamin Ferland<"));
  assert.ok(/<w:b\/><\/w:rPr><w:t xml:space="preserve">ACTION: <\/w:t>/.test(doc) && doc.includes(">Approved as Noted<"));
  assert.ok(doc.includes(">DATE: <") && doc.includes(">11/10/2026<"));
  assert.ok(doc.includes(">NOTES:<") && doc.includes("Provide vibration isolators."));
  assert.ok(doc.includes(">By:    CA Person, Project Engineer<"));
  assert.ok(!doc.includes("General Notations") && !doc.includes(">Response:<"));
  // No stamp picked: the cell is empty, never a dash.
  assert.ok(!documentXml({ entity: ENTITY, project: PROJECT, item: { ...SUB, stamp: "—" }, type: "submittal", date: "2026-11-10" }).includes(">—<"));
});

test("the letterhead: services line and logo above, the project's own office below", async () => {
  const head = headerXml({ hasLogo: true });
  for (const s of LETTERHEAD_SERVICES) assert.ok(head.includes(">" + xmlEsc(s) + "<"), s);
  assert.equal((head.match(/> \| </g) || []).length, LETTERHEAD_SERVICES.length - 1);
  assert.ok(head.includes('r:embed="rId1"'));
  assert.ok(headerXml({ hasLogo: false }).includes(">SETTY<") && !headerXml({ hasLogo: false }).includes("r:embed"));
  const foot = footerXml({ entity: { ...ENTITY, fax: "646-224-8497" } });
  assert.ok(foot.includes(">www.setty.com<"));
  assert.ok(foot.includes(">149 W 36th Street, 8th Floor<") && foot.includes(">New York, NY 10018<"));
  assert.ok(foot.includes(">T: 646-253-9000<") && foot.includes(">F: 646-224-8497<"));
  assert.ok(!foot.includes("Washington") && !foot.includes("Baltimore"), "no fixed pair of offices");
  assert.ok(!footerXml({ entity: ENTITY }).includes(">F: "));
  // Without the logo bytes the package has no picture part and still opens.
  const parts = await unzip((await buildReturnDocx({ entity: ENTITY, project: PROJECT, item: RFI, type: "rfi", date: "2026-11-10" })).buffer);
  assert.ok(!parts.has("word/media/logo.png") && !parts.has("word/_rels/header1.xml.rels"));
  assert.ok(!txt(parts.get("[Content_Types].xml")).includes("png"));
});

test("the closing names the entity and its phone", () => {
  const doc = documentXml({ entity: ENTITY, project: PROJECT, item: RFI, type: "rfi", date: "2026-11-10", reviewer: "R" });
  assert.ok(doc.includes(">Please call <") && doc.includes(">Setty &amp; Associates, Ltd. PC at 646-253-9000<") && doc.includes("> if you have any questions.<"));
  assert.ok(doc.includes(">COPIES TO:        File<"));
  assert.ok(doc.includes(">By:    R<"), "By falls back to the reviewer; no title on record, the name alone");
  assert.ok(documentXml({ entity: ENTITY, project: PROJECT, item: RFI, type: "rfi", date: "2026-11-10" }).includes(">By:    <"), "no name: no title on its own");
});

test("a missing response is said plainly, never blank", () => {
  const doc = documentXml({ entity: ENTITY, project: PROJECT, item: { ...RFI, response: "" }, type: "rfi", date: "2026-11-10", reviewer: "R" });
  assert.ok(doc.includes("(no response text entered)"));
});

test("html → text and text → paragraphs", () => {
  assert.equal(htmlToText("<p>a</p><p>b &amp; c</p><br>"), "a\nb & c");
  const p = textParas("one\n\ntwo");
  assert.equal((p.match(/<w:p>/g) || []).length, 3);
  assert.ok(p.includes(">one<") && p.includes(">two<"));
  assert.equal(xmlEsc("<&\">"), "&lt;&amp;&quot;&gt;");
});

test("file and folder names are safe and revisions are suffixed", () => {
  assert.equal(returnFileName(RFI, "rfi", 1), "RFI-005 - RFI Response.docx");
  // With its date, a return is named the way the office files both kinds.
  assert.equal(returnFileName(RFI, "rfi", 1, "2026-12-17"), "RFI-005 Response 12172026.docx");
  assert.equal(returnFileName(RFI, "rfi", 2, "2026-12-17"), "RFI-005 Response 12172026 -r2.docx");
  assert.equal(returnFileName({ number: "221316-009-2" }, "submittal", 1, "2026-12-02"), "221316-009-2 Response 12022026.docx");
  assert.equal(returnFileName(SUB, "submittal", 2), "SUB-008 - Submittal Return -r2.docx");
  assert.equal(returnItemFolderName({ number: "RFI-005", title: "A/B: c?" }, "rfi"), "RFI-005 - A-B- c-");
  assert.equal(RETURN_FOLDER.rfi, "RFI Responses");
  assert.equal(buildReturnDocxParts({ entity: ENTITY, project: PROJECT, item: RFI, type: "rfi", date: "2026-11-10", reviewer: "R" }).length, 7);
});

test("the two standing paragraphs are printed whole and are not reworded", () => {
  const rfi = documentXml({ entity: ENTITY, project: PROJECT, item: RFI, type: "rfi", date: "2026-12-17", reviewer: "R" });
  // Printed as the form's two paragraphs: every word, in order.
  const printed = [...rfi.matchAll(/<w:t xml:space="preserve">([^<]*)<\/w:t>/g)].map((m) => m[1]).join(" ");
  assert.ok(printed.replace(/\s+/g, " ").includes(xmlEsc(RFI_GENERAL_NOTATIONS)));
  assert.match(RFI_GENERAL_NOTATIONS, /^This RFI, RFI response, and related correspondence/);
  assert.match(RFI_GENERAL_NOTATIONS, /Accepted Change Order \(ACO\)\. If the contractor believes/);
  assert.match(RFI_GENERAL_NOTATIONS, /artificial intelligence tools/);
  assert.match(RFI_GENERAL_NOTATIONS, /SETTY's standard hourly rates\.$/);
  assert.match(SUBMITTAL_REVIEW_COMMENTS[0], /^Corrections or comments made of the shop drawings during this review do not relieve contractor/);
  assert.match(SUBMITTAL_REVIEW_COMMENTS[0], /with individual submittal numbers\.$/);
  assert.match(SUBMITTAL_REVIEW_COMMENTS[1], /^Review is categorized as: Accepted, Accepted as Noted, Partial Resubmittal, Revise and Resubmit, & Rejected\./);
  assert.equal(SUBMITTAL_REVIEW_COMMENTS.length, 2);
});
