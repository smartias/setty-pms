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
const src = html.slice(a, b) + "\nexport { caIssueGuide, caIssueButtons, caGenerateDoneMessage };";
const H = await import("data:text/javascript;base64," + Buffer.from(src, "utf8").toString("base64"));

test("on someone else's platform the PDF to upload is the main button, the email is in the menu", () => {
  for (const p of ["Newforma", "Autodesk Build", "PMWeb", "Kahua", "Newforma?"]) {
    assert.deepEqual(H.caIssueButtons(p, true, false), { generate: "primary", email: "menu" }, p + " RFI");
    assert.deepEqual(H.caIssueButtons(p, false, false), { generate: "primary", email: "menu" }, p + " submittal");
  }
  assert.deepEqual(H.caIssueButtons("Procore", false, false), { generate: "primary", email: "menu" });
});

test("a Procore RFI keeps Reply in Procore as the main button", () => {
  assert.deepEqual(H.caIssueButtons("Procore", true, true), { generate: "secondary", email: "menu" });
  // An item imported from Procore on a project with no confirmed platform.
  assert.deepEqual(H.caIssueButtons("", true, true), { generate: "secondary", email: "menu" });
  // procoreRfi never applies to a submittal.
  assert.deepEqual(H.caIssueButtons("", false, true), { generate: "", email: "primary" });
});

test("no platform, or Setty's own client portal: the email stays the main button", () => {
  const plain = { generate: "", email: "primary" };
  assert.deepEqual(H.caIssueButtons("", true, false), plain);
  assert.deepEqual(H.caIssueButtons(undefined, false, false), plain);
  assert.deepEqual(H.caIssueButtons("Client Portal", true, false), plain);
  assert.deepEqual(H.caIssueButtons("Client Portal", false, false), plain);
});

test("the guide names the button the job actually shows and the form it makes", () => {
  assert.match(H.caIssueGuide("Newforma", true).how, /Generate Response/);
  assert.match(H.caIssueGuide("Newforma", true).how, /original RFI behind it/);
  assert.match(H.caIssueGuide("Newforma", true).how, /An email alone does not close Newforma/);
  assert.match(H.caIssueGuide("Newforma", false).how, /Generate Return makes the Submittal Processing Form/);
  assert.match(H.caIssueGuide("Procore", false).how, /contractor's submittal PDF behind it/);
  assert.doesNotMatch(H.caIssueGuide("Newforma", false).how, /[Ss]tamp submittal PDF|Copy review stamp/);
  assert.match(H.caIssueGuide("Procore", true).how, /Reply in Procore/);
  assert.equal(H.caIssueGuide("Newforma?", true).where, "Newforma");
  assert.equal(H.caIssueGuide("", true).where, "email");
  assert.match(H.caIssueGuide("", true).how, /Draft Response/);
  assert.doesNotMatch(H.caIssueGuide("", true).how, /Generate/);
  assert.equal(H.caIssueGuide("Client Portal", false).where, "the client portal");
});

test("the message says where the PDF is, what is behind the cover and what is left to do", () => {
  const base = { fileName: "RFI-012 Response 12232026.pdf", where: "Newforma", status: "Responded", isRFI: true };
  const saved = H.caGenerateDoneMessage({ ...base, spSaved: true, attached: ["RFI-012.pdf", "SK-1.pdf"] });
  assert.match(saved, /Response 12232026\.pdf is saved in the item's SharePoint folder/);
  assert.doesNotMatch(saved, /Downloads|office drive|by hand/);
  assert.match(saved, /Behind the cover page: RFI-012\.pdf, SK-1\.pdf\. Open it, check it, then upload it in Newforma\./);
  assert.match(saved, /Marked Responded and saved\.$/);

  const alone = H.caGenerateDoneMessage({ ...base, spSaved: true });
  assert.match(alone, /cover page only: the original RFI and any sketches are not behind it, so combine them by hand/);
  assert.match(H.caGenerateDoneMessage({ ...base, isRFI: false, spSaved: true }), /cover page only: the contractor's submittal is not behind it/);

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
  assert.match(html, /issueButtons\.email === "primary" && \(/);
  const g = html.slice(html.indexOf("async function generateResponseDoc()"), html.indexOf("async function ensureItemSpFolder()"));
  assert.ok(g.length > 500);
  assert.doesNotMatch(g, /createOutlookDraft|draftResponseEmail/);
  // It makes a PDF, creates no SharePoint folder of its own, and writes to
  // SharePoint only through the never-replace save.
  assert.match(g, /application\/pdf/);
  assert.match(g, /mergePdfs\(await loadPdfLib\(\), pdf, files, wantStamp/);
  assert.doesNotMatch(g, /ensureItemSpFolder|ensureSpSubfolder|conflictBehavior/);
  assert.doesNotMatch(g, /graphFetch\("(PUT|PATCH|DELETE|POST)"/);
  // The SharePoint copy never replaces a file.
  const s = html.slice(html.indexOf("async function savePdfToItemSpFolder("), html.indexOf("async function itemSpFolder("));
  assert.ok(s.length > 200);
  assert.match(s, /conflictBehavior=fail/);
  assert.doesNotMatch(s, /conflictBehavior=replace|ensureSpSubfolder/);
});

test("nothing is ticked to start, and listing the item's files only reads", () => {
  const o = html.slice(html.indexOf("function openGeneratePanel()"), html.indexOf("function addLocalPdfs("));
  assert.match(o, /setGenPicked\(\[\]\)/);
  const f = html.slice(html.indexOf("async function findItemPdfs()"), html.indexOf("function openGeneratePanel()"));
  assert.ok(f.length > 300);
  assert.doesNotMatch(f, /graphFetch\("(PUT|PATCH|DELETE|POST)"/);
});

test("both callers hand the form the logo, the reviewer and who issues it", () => {
  const calls = html.match(/D\.buildReturnDocx\(\{[^\n]*\}\)/g) || [];
  assert.equal(calls.length, 2);
  for (const c of calls) {
    assert.match(c, /reviewer: responseReviewer\(formRef\.current\)/);
    assert.match(c, /logo: await fetchSettyLogoBytes\(\)/);
    assert.match(c, /byTitle: issuerTitle\(\)/);
    assert.match(c, /entity: proposalEntity\(project\)/);
  }
  // Return via Portal carries nothing behind it, so it prints the question.
  assert.equal(calls.filter((c) => /includeQuestion: true/.test(c)).length, 1);
});
