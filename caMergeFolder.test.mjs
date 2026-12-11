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

test("a new Outlook draft opens in the compose pop-out, not the read view", () => {
  const outlookComposeUrl = new Function(pageFn("outlookComposeUrl") + "\nreturn outlookComposeUrl;")();
  assert.equal(outlookComposeUrl("https://outlook.office365.com/owa/?ItemID=AAA%3D&exvsurl=1&viewmodel=ReadMessageItem"),
    "https://outlook.office365.com/owa/?ItemID=AAA%3D&exvsurl=1&viewmodel=ReadMessageItem&ispopout=1");
  assert.equal(outlookComposeUrl("https://x/y"), "https://x/y?ispopout=1");
  assert.equal(outlookComposeUrl("https://x/y?a=1&ispopout=1"), "https://x/y?a=1&ispopout=1");
  assert.equal(outlookComposeUrl(""), "");
  assert.match(pageFn("createOutlookDraft"), /msg\.webLink = await outlookDraftComposeLink\(msg, token\);/);
});

test("the desktop-Outlook file is an unsent, addressed HTML email", () => {
  const buildUnsentEml = new Function(pageFn("buildUnsentEml") + "\nreturn buildUnsentEml;")();
  const eml = buildUnsentEml({ subject: "RFI Assignment: RFI-332 — Elevator Smoke Curtains – Power and FA Connections (E-065) · SUNY Stony Brook Tabler Quad Red Hall",
    bodyHtml: "<p>Due <b>12/18/2026</b> — é</p>" + "<p>x</p>".repeat(40), to: ["a@setty.com", "bad", "b@setty.com\r\nBcc: x@y.z"], cc: [] });
  const [head, body] = eml.split("\r\n\r\n");
  assert.match(head, /^X-Unsent: 1\r\n/);
  assert.match(head, /\r\nTo: a@setty\.com, b@setty\.comBcc:x@y\.z\r\n/, "a line break in an address cannot add a header");
  assert.doesNotMatch(head, /\r\nBcc:/);
  assert.doesNotMatch(head, /\r\nCc:/);
  assert.match(head, /Content-Type: text\/html; charset="utf-8"\r\nContent-Transfer-Encoding: base64$/);
  for (const line of eml.split("\r\n")) assert.ok(line.length <= 76, "line too long: " + line.length);
  // The subject decodes back to what was given.
  const subj = head.split("\r\nSubject: ")[1].split("\r\nMIME-Version")[0];
  const decoded = subj.split("\r\n ").map(w => Buffer.from(w.replace(/^=\?UTF-8\?B\?|\?=$/g, ""), "base64").toString("utf8")).join("");
  assert.equal(decoded, "RFI Assignment: RFI-332 — Elevator Smoke Curtains – Power and FA Connections (E-065) · SUNY Stony Brook Tabler Quad Red Hall");
  assert.match(Buffer.from(body.replace(/\r\n/g, ""), "base64").toString("utf8"), /<body><p>Due <b>12\/18\/2026<\/b> — é<\/p>/);
  // Plain subjects are left readable.
  assert.match(buildUnsentEml({ subject: "Plain subject", bodyHtml: "x" }), /\r\nSubject: Plain subject\r\n/);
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
  assert.equal((fn.match(/markEmailed\(\);/g) || []).length, 2);
});

test("the assignment email leads with the question, not a details table, and says RFI once", () => {
  const fn = page.slice(page.indexOf("async function draftAssignEmail("), page.indexOf("async function draftSubEmail("));
  assert.ok(!/<table style='border-collapse:collapse;width:100%/.test(fn), "no details table");
  assert.ok(!/typLabel \+ " " \+ esc\(form\.number\) \+ "<\/b>"/.test(fn));
  assert.ok(fn.includes("const itemLabel ="));
  assert.ok(fn.indexOf("+ questionEmailBlock()") < fn.indexOf("+ aiEmailSection(true)"));
  assert.ok(fn.indexOf("+ aiEmailSection(true)") < fn.indexOf("+ stepsHtml\n      + \"<div style='margin-top:16px"));
  assert.ok(!/var\(--/.test(page.slice(page.indexOf("function questionEmailBlock()"), page.indexOf("function aiEmailSection("))), "no CSS variables in an email");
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
