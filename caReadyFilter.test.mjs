// The "Ready to issue" filter box on the PMS RFI and Submittals tabs: an item
// the engineer has answered (answerReady) that is still open. The Tracker has
// the same filter; both read isAnswerReady.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const page = fs.readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8");

test("the list filter knows the ready quick filter and uses isAnswerReady", () => {
  assert.match(page, /case "ready":\s+if \(!isAnswerReady\(r, ctx\.isRFI\)\) return false; break;/);
});

test("both tabs show a Ready to issue box that toggles the filter", () => {
  const boxes = page.match(/<KpiBox label="Ready to issue"[^\n]*/g) || [];
  assert.equal(boxes.length, 2, "one on the RFI tab, one on the Submittals tab");
  for (const b of boxes) {
    assert.match(b, /active=\{ls\.quick === "ready"\}/);
    assert.match(b, /onClick=\{\(\) => quick\("ready"\)\}/);
  }
  assert.match(page, /const readyCnt\s+= rfis\.filter\(r => isAnswerReady\(r, true\)\)\.length;/);
  assert.match(page, /const readyCnt\s+= subs\.filter\(s => isAnswerReady\(s, false\)\)\.length;/);
});

test("ready means answered and still open, so an issued item leaves the filter", () => {
  const src = page.match(/function caIsOpenStatus[^\n]*\n\s*function isAnswerReady[^\n]*/);
  assert.ok(src, "the two helpers sit together");
  const RFI_OPEN_STATUSES = ["Open"], SUB_OPEN_STATUSES = ["Received"];
  const { isAnswerReady } = new Function("RFI_OPEN_STATUSES", "SUB_OPEN_STATUSES", src[0] + "\nreturn { isAnswerReady };")(RFI_OPEN_STATUSES, SUB_OPEN_STATUSES);
  assert.equal(isAnswerReady({ status: "Open", answerReady: { at: "2026-12-23T10:00:00Z" } }, true), true);
  assert.equal(isAnswerReady({ status: "Responded", answerReady: { at: "2026-12-23T10:00:00Z" } }, true), false);
  assert.equal(isAnswerReady({ status: "Open" }, true), false);
  assert.equal(isAnswerReady({ status: "Received", answerReady: { at: "2026-12-23T10:00:00Z" } }, false), true);
});
