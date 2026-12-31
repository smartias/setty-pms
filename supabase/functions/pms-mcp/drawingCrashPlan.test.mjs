import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { crashPlan, doneNoteFor, MAX_SKIPPED_PAGES, progressNoteFor, RANGED_RETRY_NOTE, skippedPagesOf } from "./drawingCrashPlan.ts";

const row = (attempts, error = null, status = "pending") => ({ status, attempts, error });
const careful = (page, skipped = []) => progressNoteFor({ careful: true, ranged: true, bySize: false, skipped, page });

test("a new file, and one that made progress, are read normally", () => {
  for (const prev of [undefined, row(0), row(2, "PDF parse failed: x", "failed")]) {
    const p = crashPlan(prev);
    assert.equal(p.careful, false);
    assert.equal(p.ranged, false);
    assert.deepEqual(p.skipped, []);
  }
});

test("a file that died is read carefully and in ranges", () => {
  const p = crashPlan(row(1));
  assert.equal(p.careful, true);
  assert.equal(p.ranged, true);
  assert.equal(p.newSkip, false);
});

test("careful reading sticks after progress resets the attempts", () => {
  assert.equal(crashPlan(row(0, careful(7))).careful, true);
  assert.equal(crashPlan(row(0, careful(7))).newSkip, false);
});

test("one death on a page is not enough to skip it; two are", () => {
  assert.equal(crashPlan(row(1, careful(15))).newSkip, false);
  const p = crashPlan(row(2, careful(15)));
  assert.equal(p.newSkip, true);
  assert.deepEqual(p.skipped, [15]);
});

test("a death while opening names no page, so nothing is skipped", () => {
  assert.equal(crashPlan(row(2, careful(undefined))).newSkip, false);
});

test("skips accumulate and stop at the cap", () => {
  assert.deepEqual(crashPlan(row(2, careful(20, [15]))).skipped, [15, 20]);
  const many = Array.from({ length: MAX_SKIPPED_PAGES }, (_, i) => i + 1);
  assert.equal(crashPlan(row(2, careful(30, many))).newSkip, false);
});

test("the old ranged note still means ranges", () => {
  const p = crashPlan(row(0, RANGED_RETRY_NOTE));
  assert.equal(p.ranged, true);
  assert.equal(p.careful, false);
});

test("notes keep the skipped pages, finished or not", () => {
  assert.deepEqual(skippedPagesOf(doneNoteFor({ ranged: true, bySize: false, skipped: [3, 9] })), [3, 9]);
  assert.deepEqual(skippedPagesOf(careful(12, [3])), [3]);
  assert.equal(doneNoteFor({ ranged: false, bySize: false, skipped: [] }), null);
  assert.equal(progressNoteFor({ careful: false, ranged: true, bySize: true, skipped: [] }), null);
});

test("index.ts uses these rules and leaves crashed files to the sweep", () => {
  const src = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  for (const s of ["crashPlan(prev)", "plan.skipped.includes(i)", "!crashPlan(k).careful", "safeToRead = subfolder ? pending :", "pagesNotRead"]) assert.ok(src.includes(s), s);
});
