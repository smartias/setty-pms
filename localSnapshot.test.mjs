// The browser copy of unsaved edits: only unsaved records, never on a change.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const src = page.slice(page.indexOf("function unsavedSnapshotState("), page.indexOf("function saveLocalSnapshot("));

test("only records the cloud does not have are kept", () => {
  const f = new Function("_projectJsonCache", src + "; return unsavedSnapshotState;")(new WeakMap());
  const a = { id: "a", name: "A" }, b = { id: "b", name: "B2" }, n = { id: "n" };
  const last = { projects: new Map([["a", JSON.stringify(a)], ["b", '{"id":"b","name":"B"}']]), clients: new Map([["c", '{"id":"c"}']]) };
  const r = f({ projects: [a, b, n], clients: [{ id: "c" }, { id: "d" }], staff: [1], termContracts: [2] }, last);
  assert.deepEqual(r.projects.map(p => p.id), ["b", "n"]);
  assert.deepEqual(r.clients.map(c => c.id), ["d"]);
  assert.deepEqual([r.staff, r.termContracts], [[1], [2]]);
});

test("a change to a project never writes the browser copy", () => {
  const at = page.indexOf("// ── Debounced auto-save (V2)");
  const effect = page.slice(at, page.indexOf("[projects, termContracts, staff, clients]);", at));
  assert.ok(effect.length > 200);
  assert.doesNotMatch(effect, /saveLocalSnapshot\(|writeSnapshot\(/);
  assert.equal(page.split("saveLocalSnapshot(").length - 1, 2, "its definition and writeSnapshot only");
});

test("a copy of unsaved records is never shown as the whole portfolio", () => {
  assert.match(page, /!hasRemoteData && localSnap && !localSnap\._changedOnly/);
  assert.match(page, /if \(localSnap && !localSnap\._changedOnly\)/);
});

test("the address and contract text boxes commit when left, not on each letter", () => {
  for (const f of ["projectAddress", "projectCity", "projectState", "primeProjectNumber", "rfpReference", "contractNumber", "taskOrderNumber", "contractNotes"])
    assert.doesNotMatch(page, new RegExp('Field\\("' + f + '", e\\.target\\.value\\)'), f);
});
