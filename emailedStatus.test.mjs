// Emailing the reviewers moves a submittal that is still "Received" to
// "Under Review" and moves nothing else (SettyPMS.html caStatusAfterEmailed;
// the Tracker's markAssignEmailed applies the same rule).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const pms = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8");
const tracker = readFileSync(new URL("./RFISubmittalSync_Preview.html", import.meta.url), "utf8");
const line = pms.split(/\r?\n/).find(l => l.startsWith("function caStatusAfterEmailed("));
assert.ok(line, "caStatusAfterEmailed must exist in SettyPMS.html");
const after = new Function(line + "\nreturn caStatusAfterEmailed;")();

test("a Received submittal becomes Under Review", () => {
  assert.equal(after({ status: "Received" }, false), "Under Review");
});
test("no other submittal status moves", () => {
  for (const s of ["Under Review", "Pending Sub Review", "Returned", "Resubmittal Required", "Void"]) assert.equal(after({ status: s }, false), s);
});
test("an RFI keeps its status", () => {
  for (const s of ["Open", "Pending Sub Response", "Responded", "Received"]) assert.equal(after({ status: s }, true), s);
});
test("both places that record the email in the PMS use the rule, and the Tracker has it", () => {
  assert.equal(pms.split("status: caStatusAfterEmailed(formRef.current, isRFI), assignEmailed:").length - 1, 2);
  assert.match(tracker, /kind==="submittal"&&r\.status==="Received"/);
  assert.match(tracker, /assignEmailed:stamp, \.\.\.\(moved\(r\)\?\{status:"Under Review"\}:\{\}\)/);
});
