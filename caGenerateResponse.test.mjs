// "Generate Response / Return" in the RFI / submittal window of SettyPMS.html:
// which issue buttons a job shows, the guide text above them, and what the
// person reads afterwards. Sliced out of SettyPMS.html and evaluated, so the
// test cannot drift from the shipped code (same approach as procoreReply.test.mjs).
//
//   node --test caGenerateResponse.test.mjs
import { strict as assert } from "node:assert";
import test from "node:test";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8");
const a = html.indexOf("// ── ISSUE THE RESPONSE: pure helpers");
const b = html.indexOf("// ── end ISSUE THE RESPONSE helpers ──");
assert.ok(a > 0 && b > a, "helper block markers not found in SettyPMS.html");
const src = html.slice(a, b) + "\nexport { caIssueGuide, caIssueButtons, caGenerateDoneMessage, caReviewStampText };";
const H = await import("data:text/javascript;base64," + Buffer.from(src, "utf8").toString("base64"));

test("an RFI on someone else's platform gets the response PDF as the main button, the email in the menu", () => {
  for (const p of ["Newforma", "Autodesk Build", "PMWeb", "Kahua", "Newforma?"]) {
    assert.deepEqual(H.caIssueButtons(p, true, false), { generate: "primary", copyStamp: false, email: "menu" }, p + " RFI");
  }
});

test("a submittal there gets the review stamp text, never a separate return document", () => {
  for (const p of ["Newforma", "Autodesk Build", "Procore", "Newforma?"]) {
    assert.deepEqual(H.caIssueButtons(p, false, false), { generate: "", copyStamp: true, email: "menu" }, p + " submittal");
    assert.match(H.caIssueGuide(p, false).how, /contractor's own PDF/);
    assert.doesNotMatch(H.caIssueGuide(p, false).how, /Generate/);
  }
});

test("a Procore RFI keeps Reply in Procore as the main button", () => {
  assert.deepEqual(H.caIssueButtons("Procore", true, true), { generate: "secondary", copyStamp: false, email: "menu" });
  // An item imported from Procore on a project with no confirmed platform.
  assert.deepEqual(H.caIssueButtons("", true, true), { generate: "secondary", copyStamp: false, email: "menu" });
  // procoreRfi never applies to a submittal.
  assert.deepEqual(H.caIssueButtons("", false, true), { generate: "", copyStamp: false, email: "primary" });
});

test("no platform, or Setty's own client portal: the email stays the main button", () => {
  const plain = { generate: "", copyStamp: false, email: "primary" };
  assert.deepEqual(H.caIssueButtons("", true, false), plain);
  assert.deepEqual(H.caIssueButtons(undefined, false, false), plain);
  assert.deepEqual(H.caIssueButtons("Client Portal", true, false), plain);
  assert.deepEqual(H.caIssueButtons("Client Portal", false, false), plain);
});

test("the guide names the button the job actually shows", () => {
  assert.match(H.caIssueGuide("Newforma", true).how, /Generate Response/);
  assert.match(H.caIssueGuide("Newforma", true).how, /An email alone does not close Newforma/);
  assert.match(H.caIssueGuide("Newforma", false).how, /Stamp submittal PDF/);
  assert.match(H.caIssueGuide("Newforma", false).how, /Copy review stamp/);
  assert.match(H.caIssueGuide("Procore", true).how, /Reply in Procore/);
  assert.equal(H.caIssueGuide("Newforma?", true).where, "Newforma");
  assert.equal(H.caIssueGuide("", true).where, "email");
  assert.match(H.caIssueGuide("", true).how, /Draft Response/);
  assert.doesNotMatch(H.caIssueGuide("", true).how, /Generate/);
  assert.equal(H.caIssueGuide("Client Portal", false).where, "the client portal");
});

test("the review stamp text is the box the office puts on a returned submittal", () => {
  const text = H.caReviewStampText({ stamp: "Approved as Noted", comments: "<p>Use Hilti KB3, 5/8&quot; x 8.5&quot; Stl. Stl.</p>" }, "Shari Sharafi", "2026-08-11");
  assert.equal(text, 'Review Date: 8-11-26\n\nSetty Review: APPROVED AS NOTED.\n\nNotes: Use Hilti KB3, 5/8" x 8.5" Stl. Stl.\n\nReviewed by: Shari Sharafi.');
  // No comments: no Notes line.
  assert.equal(H.caReviewStampText({ stamp: "Approved", comments: "" }, "A B", "2026-12-03"), "Review Date: 12-3-26\n\nSetty Review: APPROVED.\n\nReviewed by: A B.");
});

test("the message says where the PDF is and what is left to do", () => {
  const base = { fileName: "RFI-012 - RFI Response.pdf", where: "Newforma", status: "Responded", isRFI: true };
  const saved = H.caGenerateDoneMessage({ ...base, spSaved: true });
  assert.match(saved, /RFI Response\.pdf is saved in the item's SharePoint folder/);
  assert.doesNotMatch(saved, /Downloads|office drive/);
  assert.match(saved, /Then upload it in Newforma\. The original RFI and any sketches are not attached/);
  assert.doesNotMatch(H.caGenerateDoneMessage({ ...base, isRFI: false, spSaved: true }), /original RFI/);
  assert.match(saved, /Marked Responded and saved\.$/);

  const drive = H.caGenerateDoneMessage({ ...base, drivePaths: ["N:\\SAP\\2024\\X\\RFI\\RFI-012"] });
  assert.match(drive, /is in your Downloads folder\./);
  assert.match(drive, /no SharePoint folder, so save it on the office drive: N:\\SAP\\2024\\X\\RFI\\RFI-012\./);

  const unknown = H.caGenerateDoneMessage({ ...base, isRFI: false, drivePaths: [] });
  assert.match(unknown, /save it on the office drive: in the project's Submittal folder/);

  const failed = H.caGenerateDoneMessage({ ...base, spError: "no access" });
  assert.match(failed, /Downloads folder\. It was NOT saved to SharePoint \(no access\)/);
  assert.doesNotMatch(failed, /office drive/);
});

test("the page wires the button to the rule and never drafts an email from it", () => {
  assert.match(html, /issueButtons\.generate && \(/);
  assert.match(html, /issueButtons\.copyStamp && \(/);
  assert.match(html, /issueButtons\.email === "primary" && \(/);
  const g = html.slice(html.indexOf("async function generateResponseDoc()"), html.indexOf("async function ensureItemSpFolder()"));
  assert.ok(g.length > 500);
  assert.doesNotMatch(g, /createOutlookDraft|draftResponseEmail/);
  // The SharePoint copy never replaces a file and never creates a folder with "replace".
  // It makes a PDF, and creates no SharePoint folder of its own.
  assert.match(g, /application\/pdf/);
  assert.doesNotMatch(g, /ensureItemSpFolder|ensureSpSubfolder/);
  // The SharePoint copy never replaces a file.
  const s = html.slice(html.indexOf("async function savePdfToItemSpFolder("), html.indexOf("async function itemSpFolder("));
  assert.ok(s.length > 200);
  assert.match(s, /conflictBehavior=fail/);
  assert.doesNotMatch(s, /conflictBehavior=replace|ensureSpSubfolder/);
});

test("stamping a submittal makes a copy: it never writes over the contractor's file or creates a folder", () => {
  const g = html.slice(html.indexOf("async function stampSubmittalPdf("), html.indexOf("  // Submittals on an outside platform: the review-box text"));
  assert.ok(g.length > 500);
  assert.match(g, /savePdfToItemSpFolder\(out\.bytes/);
  assert.match(g, /stampedFileName\(name, today, rev\)/);
  assert.doesNotMatch(g, /conflictBehavior|ensureSpSubfolder|ensureItemSpFolder|createOutlookDraft/);
  assert.doesNotMatch(g, /graphFetch\("(PUT|PATCH|DELETE|POST)"/);
  assert.match(html, /import \* as SubmittalStamp from "\.\/submittalStamp\.js";/);
});
