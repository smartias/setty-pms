// The "emailed to the reviewers" mark is kept in the browser until a save that
// carries it reaches the database (SettyPMS.html, "ASSIGN-EMAIL MARK KEPT IN
// THE BROWSER"). On 2026-12-23 four assignment emails went out while the
// database refused saves and their marks were lost. Sliced out of the page and
// evaluated, so the test cannot drift from the shipped code.
//
//   node --test assignMarkKept.test.mjs
import { strict as assert } from "node:assert";
import test from "node:test";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8");
const a = html.indexOf("// ── ASSIGN-EMAIL MARK KEPT IN THE BROWSER: pure helpers ──");
const b = html.indexOf("// ── end ASSIGN-EMAIL MARK helpers ──");
assert.ok(a > 0 && b > a, "helper block markers not found in SettyPMS.html");
const src = html.slice(a, b) + "\nexport { caPendingMarkParse, caPendingMarkAdd, caPendingMarkDrop, caPendingMarkFor, caPendingMarkSettle, caPendingMarkKey, CA_PENDING_MARK_DAYS };";
const H = await import("data:text/javascript;base64," + Buffer.from(src, "utf8").toString("base64"));

const AT = "2026-12-23T20:56:57.000Z";
const NOW = Date.parse("2026-12-23T21:30:00.000Z");
const mark = { at: AT, by: "Pat", to: ["s1", "s2"] };
const list = H.caPendingMarkAdd([], "submittal", "d6", mark);

test("a mark is kept per item and replaced, not doubled, when the email is made again", () => {
  assert.deepEqual(list, [{ kind: "submittal", id: "d6", at: AT, by: "Pat", to: ["s1", "s2"] }]);
  const again = H.caPendingMarkAdd(list, "submittal", "d6", { at: "2026-12-23T21:00:00.000Z", by: "Pat", to: ["s1"] });
  assert.equal(again.length, 1);
  assert.equal(again[0].at, "2026-12-23T21:00:00.000Z");
  // The same id on an RFI is another item.
  assert.equal(H.caPendingMarkAdd(list, "rfi", "d6", mark).length, 2);
});

test("an item loaded without its mark gets it offered back", () => {
  assert.deepEqual(H.caPendingMarkFor(list, "submittal", { id: "d6", assignedTo: ["s1", "s2"] }, NOW), list[0]);
  // An older mark on the item (re-sent after adding someone, and that save was lost).
  assert.ok(H.caPendingMarkFor(list, "submittal", { id: "d6", assignEmailed: { at: "2026-12-20T10:00:00.000Z" } }, NOW));
});

test("nothing is offered when the item carries the mark, for another item, or after 14 days", () => {
  assert.equal(H.caPendingMarkFor(list, "submittal", { id: "d6", assignEmailed: { at: AT } }, NOW), null);
  assert.equal(H.caPendingMarkFor(list, "submittal", { id: "d6", assignEmailed: { at: "2026-12-24T09:00:00.000Z" } }, NOW), null);
  assert.equal(H.caPendingMarkFor(list, "submittal", { id: "zz" }, NOW), null);
  assert.equal(H.caPendingMarkFor(list, "rfi", { id: "d6" }, NOW), null);
  assert.equal(H.caPendingMarkFor(list, "submittal", { id: "d6" }, NOW + (H.CA_PENDING_MARK_DAYS + 1) * 86400000), null);
  assert.equal(H.caPendingMarkFor(list, "submittal", null, NOW), null);
});

test("a save that carried the mark settles it; one that did not keeps it", () => {
  assert.deepEqual(H.caPendingMarkSettle(list, { submittals: [{ id: "d6", assignEmailed: { at: AT } }] }, NOW), []);
  assert.equal(H.caPendingMarkSettle(list, { submittals: [{ id: "d6" }] }, NOW).length, 1);
  // The item is in the other log, or not in the saved project at all: still owed.
  assert.equal(H.caPendingMarkSettle(list, { rfis: [{ id: "d6", assignEmailed: { at: AT } }] }, NOW).length, 1);
  assert.equal(H.caPendingMarkSettle(list, {}, NOW).length, 1);
  // Expired marks go whatever the project holds.
  assert.deepEqual(H.caPendingMarkSettle(list, {}, NOW + 15 * 86400000), []);
});

test("Not sent / It was never sent drops the kept mark", () => {
  assert.deepEqual(H.caPendingMarkDrop(list, "submittal", "d6"), []);
  assert.equal(H.caPendingMarkDrop(list, "rfi", "d6").length, 1);
});

test("a damaged store reads as empty", () => {
  for (const t of ["", "not json", "{}", "null", '[{"id":"x"}]']) assert.deepEqual(H.caPendingMarkParse(t), [], JSON.stringify(t));
  assert.equal(H.caPendingMarkParse(JSON.stringify(list)).length, 1);
  assert.equal(H.caPendingMarkKey("p1"), "pmsAssignMarkPending:p1");
});

test("the page keeps, settles and offers the mark in the right places", () => {
  // Kept when the email is made, before the save.
  assert.match(html, /caPendingMarkWrite\(project\.id, caPendingMarkAdd\([\s\S]{0,160}setForm\(next\); persist\(next\);/);
  // Settled only inside the save that reached the database.
  const save = html.slice(html.indexOf("async function saveProjectV2("), html.indexOf("async function _saveProjectV2Unchecked("));
  assert.match(save, /await _saveProjectV2Unchecked[\s\S]*caPendingMarkSettle\(pend, project, Date\.now\(\)\)/);
  // Offered back by a button; never restored on its own.
  assert.match(html, />Mark as emailed<\/button>/);
  assert.match(html, />It was never sent<\/button>/);
  assert.equal((html.match(/caPendingMarkFor\(/g) || []).length, 3, "the helper, the item window and the list label");
  // The list does not offer a second email for an item whose mark was lost.
  const label = html.slice(html.indexOf("function CaAssignEmailMark("));
  assert.ok(label.indexOf("if (lost) return chip(") < label.indexOf('if (st.state === "none")'));
});
