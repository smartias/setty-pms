// Tests for sheetNear.ts and for a sheet-number miss being logged as empty.
import { strict as assert } from "node:assert";
import test from "node:test";
import { readFileSync } from "node:fs";
import { nearSheets } from "./sheetNear.ts";
import { isNotFoundMessage } from "./caLookup.ts";

const set = ["A-101", "A-102", "A-201", "S-101", "M-001", "M-101", "M-501.00", "M-502", "E-501", "P-501", "M-601"];

test("the nearest sheets come first, not the first sheets of the set", () => {
  const near = nearSheets(set, "M-503");
  assert.deepEqual(near.slice(0, 2), ["M-501.00", "M-502"]);
  assert.ok(near.includes("M-101") && !near.includes("A-101"), "the same discipline, not another one's sheets");
  assert.equal(nearSheets(set, "M501")[0], "M-501.00", "the same number written another way is first");
  assert.equal(nearSheets(set, "H-501")[0], "M-501.00", "the same number under another letter is offered");
});

test("at most twelve, each once, and something even when nothing is alike", () => {
  const many = Array.from({ length: 40 }, (_, i) => "M-" + (100 + i));
  assert.equal(nearSheets([...many, ...many], "M-1").length, 12);
  assert.deepEqual(nearSheets(["A-101", "A-102"], "Z"), ["A-101", "A-102"]);
  assert.deepEqual(nearSheets([], "M-101"), []);
  assert.deepEqual(nearSheets(null, "M-101"), []);
});

test("a sheet that is not indexed is not a failure in the call log", () => {
  assert.ok(isNotFoundMessage("No indexed page carries that sheet number."));
  const index = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  assert.ok(index.includes('error: "No indexed page carries that sheet number."'), "the message the rule reads");
  assert.ok(index.includes("nearSheets(rowsAll.map((r) => r.sheet_no), sheet)"));
});
