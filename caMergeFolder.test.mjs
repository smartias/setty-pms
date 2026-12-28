// Two fixes found logging Tabler Quad RFIs (2026-12-11):
// - saving an RFI while Claude's review wrote to the same RFI raised a save
//   conflict every time; edits to different fields of one item now merge.
// - an RFI title pasted from Newforma carried a tab, and SharePoint refused
//   the folder name; ensureSpSubfolder now cleans every name it creates.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8").replace(/\r\n/g, "\n");
function pageFn(name) {
  const a = page.indexOf("function " + name + "(");
  assert.ok(a > 0, name + " not found");
  return page.slice(a, page.indexOf("\n}\n", a) + 2);
}
const { mergeArrayByIdThreeWay, spCleanFolderName } = new Function(
  [pageFn("jsonEq"), pageFn("mergeItemFieldsThreeWay"), pageFn("mergeArrayByIdThreeWay"), pageFn("spCleanFolderName"),
   "return { mergeArrayByIdThreeWay, spCleanFolderName };"].join("\n"))();

test("the user's edit and Claude's review on the same RFI merge without a conflict", () => {
  const base = [{ id: "r1", number: "RFI-349", title: "", aiReviewRequested: { at: "t0" } }];
  const local = [{ id: "r1", number: "RFI-332", title: "Elevator Smoke Curtains", fromGc: "Hunter Roberts Group", aiReviewRequested: { at: "t0" } }];
  const cloud = [{ id: "r1", number: "RFI-349", title: "", aiReviewRequested: { at: "t0" }, aiReviewStarted: { at: "t1" }, aiReview: { at: "t2", suggestedResponse: "x" } }];
  const r = mergeArrayByIdThreeWay(local, base, cloud);
  assert.deepEqual(r.conflicts, []);
  assert.deepEqual(r.merged[0], { id: "r1", number: "RFI-332", title: "Elevator Smoke Curtains", aiReviewRequested: { at: "t0" },
    fromGc: "Hunter Roberts Group", aiReviewStarted: { at: "t1" }, aiReview: { at: "t2", suggestedResponse: "x" } });
});

test("the same field changed both ways is still a conflict, local kept until the user picks", () => {
  const base = [{ id: "r1", status: "Open" }];
  const r = mergeArrayByIdThreeWay([{ id: "r1", status: "Responded" }], base, [{ id: "r1", status: "Closed" }]);
  assert.equal(r.conflicts.length, 1);
  assert.equal(r.conflicts[0].kind, "modify-vs-modify");
  assert.equal(r.merged[0].status, "Responded");
});

test("a field removed on one side and untouched on the other stays removed", () => {
  const r = mergeArrayByIdThreeWay([{ id: "a", answerReady: true, t: 2 }], [{ id: "a", answerReady: true, t: 1 }], [{ id: "a", t: 1 }]);
  assert.deepEqual(r.conflicts, []);
  assert.deepEqual(r.merged[0], { id: "a", t: 2 });
});

test("folder names lose tabs and other characters SharePoint refuses", () => {
  assert.equal(spCleanFolderName("RFI-328 Light Fixture Types C, H and H1\t- Finish Selection"), "RFI-328 Light Fixture Types C, H and H1 - Finish Selection");
  assert.equal(spCleanFolderName("RFI-1 a/b: c?\r\n"), "RFI-1 a-b- c-");
  assert.equal(spCleanFolderName("Notes..  "), "Notes");
  assert.equal(spCleanFolderName("\t"), "");
});

test("every folder the PMS creates goes through the cleaner", () => {
  assert.match(pageFn("ensureSpSubfolder"), /folderName = spCleanFolderName\(folderName\);/);
});

test("ordinary spacing is kept, so a folder made before is found again", () => {
  assert.equal(spCleanFolderName("RFI-100 Foo  Bar"), "RFI-100 Foo  Bar");
});

test("a new draft sends the tab to the Drafts folder, never to a link for the draft itself", () => {
  assert.match(pageFn("createOutlookDraft"), /msg\.webLink = OUTLOOK_DRAFTS_URL;/);
  assert.ok(page.includes('const OUTLOOK_DRAFTS_URL = "https://outlook.office.com/mail/drafts";'));
  for (const gone of ["outlookDraftComposeLink", "outlookComposeUrl"]) assert.ok(!page.includes(gone), gone + " is gone");
});

test("emails are made one way: an Outlook draft, opened ready to send", () => {
  for (const gone of ["emailDraftsInDesktop", "buildUnsentEml", "downloadUnsentEml", "pmsEmailDraftMode", "Open these in desktop Outlook"])
    assert.ok(!page.includes(gone), gone + " is gone");
});

test("the list knows whether the assignment email went to everyone assigned", () => {
  const caAssignEmailState = new Function(pageFn("caAssignEmailState") + "\nreturn caAssignEmailState;")();
  const staff = [{ id: "p", name: "Paul Dumitrescu" }, { id: "d", name: "Danny Kang" }];
  assert.equal(caAssignEmailState({ assignedTo: ["p"] }, staff).state, "none");
  assert.equal(caAssignEmailState({ assignedTo: [], assignEmailed: { at: "2026-12-11T21:00:00Z", to: ["p"] } }, staff).state, "none");
  const sent = caAssignEmailState({ assignedTo: ["p"], assignEmailed: { at: "2026-12-11T21:00:00Z", by: "Sara Arias", to: ["p"] } }, staff);
  assert.deepEqual(sent, { state: "sent", date: "12/11", by: "Sara Arias", sentNames: ["Paul Dumitrescu"], missingNames: [] });
  const part = caAssignEmailState({ assignedTo: ["p", "d"], assignEmailed: { at: "2026-12-11T21:00:00Z", to: ["p"] } }, staff);
  assert.equal(part.state, "partial");
  assert.deepEqual(part.missingNames, ["Danny Kang"]);
  // Both ways of making the email record it.
  const fn = page.slice(page.indexOf("async function draftAssignEmail("), page.indexOf("async function draftSubEmail("));
  assert.equal((fn.match(/markEmailed\(\);/g) || []).length, 1);
});

test("the assignment email leads with the question, not a details table, and says RFI once", () => {
  // The email is built in caReviewEmail.js (shared with the Tracker); the PMS only hands it the item.
  const fn = page.slice(page.indexOf("async function draftAssignEmail("), page.indexOf("async function draftSubEmail("));
  assert.ok(fn.includes("window.CaReviewEmail.assignEmail({"));
  const mod = readFileSync(new URL("./caReviewEmail.js", import.meta.url), "utf8");
  const build = mod.slice(mod.indexOf("function assignEmail("), mod.indexOf("root.CaReviewEmail ="));
  assert.ok(!/<table style='border-collapse:collapse;width:100%/.test(build), "no details table");
  assert.ok(build.includes("var itemLabel ="));
  assert.ok(build.indexOf("questionBlock(o.question)") < build.indexOf("+ aiSection({"));
  assert.ok(build.indexOf("+ aiSection({") < build.indexOf("+ stepsHtml\n      + \"<div style='margin-top:16px"));
  assert.ok(!/var\(--/.test(mod), "no CSS variables in an email");
});

test("the list's Email reviewer button opens the item and makes the email once", () => {
  const mark = pageFn("CaAssignEmailMark");
  assert.ok(mark.includes("Email reviewer") && mark.includes("e.stopPropagation(); onEmail();"));
  assert.equal((page.match(/onEmail=\{\(\) => emailReviewer\(/g) || []).length, 2);
  assert.equal((page.match(/autoAssignEmail=\{autoEmail && autoEmail\.id === editing\.id \? autoEmail : null\}/g) || []).length, 2);
  assert.ok(page.includes("if (autoAssignEmail.done) autoAssignEmail.done(); draftAssignEmail(false, autoAssignEmail.win);"));
  const fn = page.slice(page.indexOf("async function draftAssignEmail("), page.indexOf("async function draftSubEmail("));
  assert.ok(fn.includes("{ dropPre(); setAssignWarn(true); return; }"), "a pre-opened tab is closed when the item asks first");
});

test("the Tracker keeps step: GC and sub fields, the emailed mark, and the same email order", () => {
  const tr = readFileSync(new URL("./RFISubmittalSync_Preview.html", import.meta.url), "utf8");
  for (const k of ['{k:"fromGc",l:"General contractor"}', '{k:"fromSub",l:"Subcontractor (originated by)"}'])
    assert.equal(tr.split(k).length - 1, 2, k + " on RFIs and submittals");
  const grab = name => { const a = tr.indexOf("function " + name + "("); assert.ok(a >= 0, name); return tr.slice(a, tr.indexOf("\n}\n", a) + 2); };
  const assignEmailState = new Function("teamOf", grab("assignEmailState") + "\nreturn assignEmailState;")(() => [{ id: "a", name: "Ann" }, { id: "b", name: "Bo" }]);
  assert.equal(assignEmailState({ assignedTo: ["a"] }).state, "none");
  assert.deepEqual(assignEmailState({ assignedTo: ["a"], assignEmailed: { at: "2026-12-11T20:00:00Z", by: "S", to: ["a"] } }), { state: "sent", date: "12/11", by: "S", missingNames: [] });
  assert.deepEqual(assignEmailState({ assignedTo: ["a", "b"], assignEmailed: { at: "2026-12-11T20:00:00Z", to: ["a"] } }).missingNames, ["Bo"]);
  const mail = tr.slice(tr.indexOf('if(which==="assign"){'), tr.indexOf('} else if(which==="sub"){'));
  assert.ok(!mail.includes("WHAT TO DO") && mail.includes("HOW TO ANSWER"));
  assert.ok(mail.indexOf("${qBlock}") < mail.indexOf("HOW TO ANSWER"), "the question comes before the steps");
});

test("the sub-forward and response emails use the plain head, not the red banner", () => {
  const modal = page.slice(page.indexOf("async function draftSubEmail("), page.indexOf("// Step 4 of PROPOSAL-portal-ca-exchange.md"));
  assert.ok(!modal.includes("color:#C00000") && !modal.includes("border-collapse:collapse;width:100%"));
  assert.equal((modal.match(/const bodyHtml = caEmailHead\(/g) || []).length, 2);
});

test("the Tracker's import panel is off, and GC / sub suggest the project's companies", () => {
  const tr = readFileSync(new URL("./RFISubmittalSync_Preview.html", import.meta.url), "utf8");
  assert.ok(tr.includes("const IMPORT_PANEL_ON=false;"));
  assert.ok(tr.includes("if(!IMPORT_PANEL_ON) inbox=[];"), "nothing to import is ever drawn");
  assert.ok(tr.includes("!IMPORT_PANEL_ON ? [] : fetchAll(`pms_project_emails?"), "the portal emails are not downloaded while the panel is off");
  assert.ok(tr.includes('list="caCompanyList"') && tr.includes('<datalist id="caCompanyList">'));
});

test("the Tracker's Unreviewed filter is hidden with one switch, and a saved view cannot leave it on", () => {
  const tr = readFileSync(new URL("./RFISubmittalSync_Preview.html", import.meta.url), "utf8");
  assert.ok(tr.includes("var UNREVIEWED_FILTER_ON=false;"));
  assert.ok(/id="fUnrev" hidden /.test(tr), "the chip starts hidden");
  assert.ok(tr.includes('g("fUnrev").hidden=!UNREVIEWED_FILTER_ON;'));
  assert.ok(tr.includes('${UNREVIEWED_FILTER_ON?`<option value="__unreviewed__">'), "no Unreviewed entry in the status list");
  assert.ok(tr.includes("${unrev&&UNREVIEWED_FILTER_ON?"), "no 'N unreviewed' link in the section head");
  assert.ok(tr.includes('if(!UNREVIEWED_FILTER_ON&&FILTER.status==="__unreviewed__") FILTER.status="__open__";'));
});

test("with the Unreviewed switch off the Tracker shows no badge or Confirm bar and leaves the stored flag alone", () => {
  const tr = readFileSync(new URL("./RFISubmittalSync_Preview.html", import.meta.url), "utf8");
  const m = tr.match(/function isUnreviewed\(r\)\{[^\n]*\}/);
  assert.ok(m, "isUnreviewed is one line");
  const make = on => new Function("UNREVIEWED_FILTER_ON", m[0] + "; return isUnreviewed;")(on);
  const auto = { intakeReviewed: false }, typed = {};
  assert.equal(make(false)(auto), false, "off: an auto-logged item is an ordinary item");
  assert.equal(make(true)(auto), true, "on: it is unreviewed again");
  assert.equal(make(true)(typed), false);
  // the badge, the Confirm bar and the overdue rule all ask isUnreviewed
  assert.ok(tr.includes("function unrevBadge(r){ return isUnreviewed(r)?"));
  assert.ok(tr.includes("const intakeBar = isUnreviewed(rec)"));
  assert.ok(tr.includes("if(EDIT.confirmIntake&&isUnreviewed(m)){ m.intakeReviewed=true;"), "only Confirm writes the flag");
});

test("the Tracker's 'Log from filed PDF/email' link is off behind one switch; + Add stays", () => {
  const tr = readFileSync(new URL("./RFISubmittalSync_Preview.html", import.meta.url), "utf8");
  assert.ok(tr.includes("const LOG_FROM_FILED_ON=false;"));
  assert.ok(tr.includes('(!LOG_FROM_FILED_ON?"":`<a href="${esc(caBackloadSeatUrl(kind,'), "the link is only drawn when the switch is on");
  assert.equal(tr.split("Log from filed PDF/email</a>").length - 1, 1, "and it is drawn in one place");
  assert.ok(tr.includes("onclick=\"openEditor('${kind}',null)\">+ Add "));
});

test("the PMS 'Backload from PDF/email' button is off behind one switch on both lists", () => {
  const pms = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8");
  assert.ok(pms.includes("var CA_BACKLOAD_BUTTON_ON = false;"));
  assert.equal(pms.split("{CA_BACKLOAD_BUTTON_ON && <a href={caBackloadSeatUrl(project,").length - 1, 2, "RFI list and Submittal list");
  assert.equal(pms.split("<a href={caBackloadSeatUrl(project,").length - 1, 2, "no ungated copy");
});
