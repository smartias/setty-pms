// Tests for docsWalkCursor.ts: the project file walk that stops and resumes.
import { strict as assert } from "node:assert";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  newWalkCursor, parseWalkCursor, runWalkSegment, advanceWalkCursor, walkVerdict, walkAfterFailure,
  WALK_MAX_SEGMENTS, WALK_MAX_FAILS,
} from "./docsWalkCursor.ts";

// A made-up project: folder id -> { files, folders }. Root 0 is a SharePoint
// library, root 1 the office drive.
function fakeTree() {
  const t = new Map();
  const add = (id, files, folders) => t.set(id, { files, folders });
  add("sp-root", ["a.pdf"], ["sp-1", "sp-2"]);
  add("sp-1", ["b.pdf", "c.pdf"], ["sp-1a"]);
  add("sp-1a", ["d.pdf"], []);
  add("sp-2", [], []);
  add("N/proj", ["e.dwg"], ["N/proj/M", "N/proj/E"]);
  add("N/proj/M", ["f.pdf", "g.pdf"], ["N/proj/M/old"]);
  add("N/proj/M/old", ["h.pdf"], []);
  add("N/proj/E", ["i.pdf"], []);
  return t;
}
const ROOTS = [{ k: "sp", d: "drive1", dn: "Projects" }, { k: "az", l: "N", pf: "N/proj" }];
// Drive root first in the list so the SharePoint root, at the END, is read first.
const START = [[1, "N/proj", ""], [0, "sp-root", ""]];
const ALL = ["a.pdf", "b.pdf", "c.pdf", "d.pdf", "e.dwg", "f.pdf", "g.pdf", "h.pdf", "i.pdf"];

function lister(tree, log, opts = {}) {
  return async (root, node) => {
    log.push(node[1]);
    if (opts.fail?.(node)) throw new Error(opts.failWith || "Graph 503: busy");
    const f = tree.get(node[1]);
    if (!f) throw new Error("Graph 404: itemNotFound");
    return {
      files: f.files.map((name) => ({ name, root: root.k, folder: node[1] })),
      folders: f.folders.map((id) => ({ id, path: id })),
      requests: 1,
      truncated: opts.truncated?.(node) || false,
    };
  };
}
const base = (list, over = {}) => ({
  list, isGone: (e) => /Graph 404/.test(String(e?.message)), concurrency: () => 2,
  maxRequests: 100, maxFiles: 1000, budgetMs: 60000, now: () => 0, ...over,
});

// Run segments the way the sync does until the pass ends.
async function runPass(tree, over = {}, listOpts = {}) {
  const log = [];
  let cursor = newWalkCursor("2026-12-14T00:00:00.000Z", ROOTS, START);
  const seen = [];
  for (let i = 0; i < 50; i++) {
    const seg = await runWalkSegment(cursor, base(lister(tree, log, listOpts), over));
    seen.push(...seg.files.map((f) => f.name));
    // The cursor goes through JSON between runs, as it does in the database.
    cursor = parseWalkCursor(JSON.parse(JSON.stringify(advanceWalkCursor(cursor, seg, { files: seg.files.length, skippedImages: 0 }))));
    const v = walkVerdict(cursor);
    if (v.action !== "continue") return { cursor, seen, log, verdict: v };
  }
  throw new Error("pass did not end");
}

test("one segment reads a small project whole, SharePoint before the drive", async () => {
  const r = await runPass(fakeTree());
  assert.deepEqual([...r.seen].sort(), ALL);
  assert.equal(r.cursor.segments, 1);
  assert.deepEqual(r.verdict, { action: "finish", complete: true, tombstone: true });
  assert.ok(r.log.indexOf("sp-2") < r.log.indexOf("N/proj"), "every SharePoint folder is read before the drive root");
});

test("a request cap splits the pass into segments that together read every folder once", async () => {
  const r = await runPass(fakeTree(), { maxRequests: 3 });
  assert.deepEqual([...r.seen].sort(), ALL, "no file missed, none read twice");
  assert.equal(new Set(r.log).size, r.log.length, "no folder listed twice");
  assert.equal(r.log.length, 8);
  assert.equal(r.cursor.segments, 3);
  assert.equal(r.cursor.files, ALL.length);
  assert.deepEqual(r.verdict, { action: "finish", complete: true, tombstone: true });
});

test("a segment stops on requests, files or time and says which; the input cursor is untouched", async () => {
  const cursor = newWalkCursor("2026-12-14T00:00:00.000Z", ROOTS, START);
  const before = JSON.stringify(cursor);
  const byReq = await runWalkSegment(cursor, base(lister(fakeTree(), []), { maxRequests: 2 }));
  assert.equal(byReq.stoppedBy, "requests");
  assert.equal(byReq.requests, 2);
  assert.equal(byReq.done, false);
  const byFiles = await runWalkSegment(cursor, base(lister(fakeTree(), []), { maxFiles: 1, concurrency: () => 1 }));
  assert.equal(byFiles.stoppedBy, "files");
  assert.deepEqual(byFiles.files.map((f) => f.name), ["a.pdf"]);
  let t = 0;
  const byTime = await runWalkSegment(cursor, base(lister(fakeTree(), []), { budgetMs: 10, now: () => (t += 6), concurrency: () => 1 }));
  assert.equal(byTime.stoppedBy, "time");
  assert.ok(byTime.queue.length > 0);
  assert.equal(JSON.stringify(cursor), before);
});

test("a batch never asks for more folders than the request budget has left", async () => {
  const log = [];
  const cursor = newWalkCursor("2026-12-14T00:00:00.000Z", ROOTS, [[0, "sp-1", ""], [0, "sp-2", ""], [0, "sp-root", ""]]);
  const seg = await runWalkSegment(cursor, base(lister(fakeTree(), log), { maxRequests: 1, concurrency: () => 8 }));
  assert.equal(log.length, 1);
  assert.equal(seg.requests, 1);
});

test("a folder deleted since it was queued is skipped, not an error", async () => {
  const tree = fakeTree();
  tree.delete("sp-1a");
  const r = await runPass(tree);
  assert.equal(r.cursor.errors, 0);
  assert.deepEqual(r.verdict, { action: "finish", complete: true, tombstone: true });
  assert.ok(!r.seen.includes("d.pdf"));
});

test("a folder that fails once is retried in a later segment and the pass still completes", async () => {
  let failed = false;
  const r = await runPass(fakeTree(), {}, { fail: (n) => n[1] === "N/proj/M" && !failed && (failed = true) });
  assert.deepEqual([...r.seen].sort(), ALL);
  assert.equal(r.cursor.segments, 2, "the retry waits for the next run");
  assert.equal(r.cursor.errors, 0);
  assert.equal(r.verdict.tombstone, true);
});

test("a folder that keeps failing ends the pass without tombstones", async () => {
  const r = await runPass(fakeTree(), {}, { fail: (n) => n[1] === "N/proj/M" });
  assert.equal(r.cursor.errors, 1);
  assert.ok(!r.seen.includes("f.pdf") && !r.seen.includes("h.pdf"));
  // complete (the walk reached its end) but nothing may be marked deleted:
  // f.pdf, g.pdf and h.pdf were not seen only because their folder was unreadable.
  assert.deepEqual(r.verdict, { action: "finish", complete: true, tombstone: false });
});

test("a folder too long for one listing leaves the pass incomplete, as before", async () => {
  const r = await runPass(fakeTree(), {}, { truncated: (n) => n[1] === "N/proj" });
  assert.deepEqual(r.verdict, { action: "finish", complete: false, tombstone: false });
});

test("extra pages of a folder count against the request budget", async () => {
  const cursor = newWalkCursor("2026-12-14T00:00:00.000Z", ROOTS, [[0, "sp-2", ""], [0, "sp-1", ""]]);
  const list = async (_root, node) => ({ files: [], folders: [], requests: node[1] === "sp-1" ? 5 : 1 });
  const seg = await runWalkSegment(cursor, base(list, { maxRequests: 5, concurrency: () => 1 }));
  assert.equal(seg.requests, 5);
  assert.equal(seg.stoppedBy, "requests");
  assert.deepEqual(seg.queue, [[0, "sp-2", ""]]);
});

test("a pass is abandoned after too many segments, or when nothing can be saved", () => {
  const c = { ...newWalkCursor("2026-12-14T00:00:00.000Z", ROOTS, START), segments: WALK_MAX_SEGMENTS };
  assert.deepEqual(walkVerdict(c), { action: "abandon" });
  assert.deepEqual(walkVerdict({ ...c, segments: 1 }), { action: "continue" });
  assert.deepEqual(walkVerdict({ ...c, segments: 1 }, { resumable: false }), { action: "abandon" });
  // Nothing left to read finishes whatever the count says.
  assert.equal(walkVerdict({ ...c, queue: [] }, { resumable: false }).action, "finish");
});

test("a run that keeps throwing gives the pass up after a few tries", () => {
  let c = newWalkCursor("2026-12-14T00:00:00.000Z", ROOTS, START);
  for (let i = 1; i < WALK_MAX_FAILS; i++) {
    const r = walkAfterFailure(c);
    assert.equal(r.abandon, false);
    assert.equal(r.cursor.fails, i);
    c = r.cursor;
  }
  assert.equal(walkAfterFailure(c).abandon, true);
  // A segment that worked clears the count.
  assert.equal(advanceWalkCursor(c, { queue: [], errors: 0, listingTruncated: false }, { files: 0, skippedImages: 0 }).fails, 0);
});

test("anything that is not a cursor this code wrote reads as none", () => {
  const good = newWalkCursor("2026-12-14T00:00:00.000Z", ROOTS, START);
  assert.deepEqual(parseWalkCursor(JSON.parse(JSON.stringify(good))), good);
  for (const bad of [
    null, undefined, "x", {}, { ...good, v: 2 }, { ...good, passStartedAt: "soon" },
    { ...good, roots: [{ k: "ftp" }] }, { ...good, queue: [[5, "x", ""]] }, { ...good, queue: [[0, 7, ""]] },
    { ...good, queue: "all" },
  ]) assert.equal(parseWalkCursor(bad), null);
});

// The sync itself lives in index.ts and cannot be run here; these hold the
// lines that keep a resumed walk from deleting files it has not reached.
test("the sync tombstones from the start of the PASS, and only when the verdict allows", () => {
  const src = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  const fn = src.slice(src.indexOf("async function syncProjectDocuments("), src.indexOf("// Breadth-first walk of ONE folder inside a name-based library"));
  assert.ok(fn.length > 500);
  assert.ok(fn.includes('verdict.action === "finish" && verdict.tombstone ? await tombstoneUnseen(scope, next.passStartedAt) : 0'));
  assert.equal(fn.split("tombstoneUnseen(").length - 1, 1, "one tombstone call, the guarded one");
  assert.ok(!fn.includes("projectTree("), "the capped one-shot walk is no longer what the sync runs");
  // A place that is not saved must not report the pass as in flight.
  assert.ok(fn.indexOf('await sbUpsert("pms_documents_sync"') < fn.indexOf("inProgress: true"));
  // Rows are stored before the cursor moves on.
  assert.ok(fn.indexOf("await upsertDocumentRows(rows)") < fn.indexOf("advanceWalkCursor(cursor, seg"));
});
