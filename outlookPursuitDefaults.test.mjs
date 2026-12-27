// A pursuit created from the Outlook pane has no phase schedule; the PMS gives
// it the default one on load (withOutlookPursuitDefaults in SettyPMS.html).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const a = page.indexOf("function withOutlookPursuitDefaults");
const src = page.slice(a, page.indexOf("\n}\n", a) + 3);
let n = 0;
const fill = new Function("newProject", "buildSchedule", "DEFAULT_PHASES", "uid", src + "\nreturn withOutlookPursuitDefaults;")(
  o => ({ id: "x", name: "New Project", startDate: "2026-01-01", milestones: [], feeType: "Lump Sum", phases: ["tpl"], ...o }),
  (start, phases) => phases.map(p => ({ ...p, start })),
  [{ code: "SD" }, { code: "DD" }],
  () => "id" + (++n));

test("a pursuit from Outlook gets the default schedule and missing fields, and keeps what it has", () => {
  const p = { id: "addin-1", name: "Res Hall Master Plan", prime: "Liro", createdVia: "outlook", phases: [], startDate: "2026-12-27", proposalFolderUrl: "https://x" };
  const out = fill(p);
  assert.equal(out.id, "addin-1");
  assert.equal(out.name, "Res Hall Master Plan");
  assert.equal(out.prime, "Liro");
  assert.equal(out.proposalFolderUrl, "https://x");
  assert.equal(out.feeType, "Lump Sum");
  assert.deepEqual(out.phases.map(x => x.code + "|" + x.start + "|" + x.pctComplete), ["SD|2026-12-27|0", "DD|2026-12-27|0"]);
  assert.ok(out.phases.every(x => x.id));
});

test("every other record is returned untouched", () => {
  const made = { id: "1", createdVia: "outlook", phases: [{ code: "SD" }] };
  assert.equal(fill(made), made);
  const pms = { id: "2", phases: [] };
  assert.equal(fill(pms), pms);
  assert.equal(fill(null), null);
});

test("it runs where project rows are loaded", () => {
  assert.match(page, /r\.project \? withOutlookPursuitDefaults\(\{ \.\.\.r\.project, team: r\.team \|\| null \}\) : null/);
});
