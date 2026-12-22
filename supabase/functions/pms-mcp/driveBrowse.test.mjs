// driveBrowse.ts: the pure half of POST /pms-mcp/drive-browse (the PMS page
// lists a network-drive folder and opens its files without the VPN), plus
// drift anchors for the route in index.ts.
//
//   node --test supabase/functions/pms-mcp/driveBrowse.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  parseDriveBrowseBody, driveBrowseListing, isDriveNoiseFile, sameProjectNumber,
  DRIVE_BROWSE_MAX_ENTRIES, DRIVE_BROWSE_LINK_MINUTES,
} from "./driveBrowse.ts";

const here = dirname(fileURLToPath(import.meta.url));
const index = readFileSync(join(here, "index.ts"), "utf8");
const FOLDER = "SAP/2019/SAPX196006.00/70-SAPX196006.00_CA/8. RFIs/RFI-327 HVAC Seismic Joints";

test("a good request is accepted and the drive label is normalised", () => {
  const r = parseDriveBrowseBody({ projectNumber: " SAPX196006.00 ", drive: "n", folder: FOLDER });
  assert.deepEqual(r, { ok: true, req: { projectNumber: "SAPX196006.00", drive: "N", folder: FOLDER } });
});

test("backslashes and stray slashes in the folder are tidied", () => {
  const r = parseDriveBrowseBody({ projectNumber: "X1", drive: "N", folder: "\\SAP\\2019\\X1\\Outgoing\\" });
  assert.equal(r.ok && r.req.folder, "SAP/2019/X1/Outgoing");
});

test("a request that could leave the project folder is refused", () => {
  for (const folder of ["SAP/2019/X1/../X2/secret", "../etc", "SAP/./X1", "X1", "", "SAP/2019/ X1/a", "a/b\u0000c"]) {
    assert.equal(parseDriveBrowseBody({ projectNumber: "X1", drive: "N", folder }).ok, false, folder);
  }
});

test("missing fields are refused with a sentence", () => {
  assert.match(parseDriveBrowseBody(null).error, /project number/);
  assert.match(parseDriveBrowseBody({ projectNumber: "X1", folder: FOLDER }).error, /drive label/);
  assert.match(parseDriveBrowseBody({ projectNumber: "X1", drive: "N" }).error, /folder path/);
  assert.equal(parseDriveBrowseBody({ projectNumber: "X1", drive: "N", folder: "a/" + "b".repeat(700) }).ok, false);
});

test("listing: folders first, natural order, noise files dropped, paths joined", () => {
  const out = driveBrowseListing([
    { name: "RFI 10.pdf", type: "file", size: 5, modified: "2026-12-01T00:00:00.000Z" },
    { name: "RFI 2.pdf", type: "file", size: 7 },
    { name: "_pms-metadata.json", type: "file", size: 1 },
    { name: "Thumbs.db", type: "file" },
    { name: "~$draft.docx", type: "file" },
    { name: "Sketches", type: "folder" },
  ], FOLDER);
  assert.deepEqual(out.folders, [{ name: "Sketches", folder: FOLDER + "/Sketches" }]);
  assert.deepEqual(out.files.map((f) => f.name), ["RFI 2.pdf", "RFI 10.pdf"]);
  assert.deepEqual(out.files[1], { name: "RFI 10.pdf", path: FOLDER + "/RFI 10.pdf", size: 5, modified: "2026-12-01T00:00:00.000Z" });
  assert.equal(out.files[0].modified, null);
  assert.equal(out.truncated, false);
});

test("listing is capped and says so", () => {
  const many = Array.from({ length: DRIVE_BROWSE_MAX_ENTRIES + 5 }, (_, i) => ({ name: `f${i}.pdf`, type: "file" }));
  const out = driveBrowseListing(many, "a/b");
  assert.equal(out.files.length, DRIVE_BROWSE_MAX_ENTRIES);
  assert.equal(out.truncated, true);
  assert.equal(driveBrowseListing([], "a/b", true).truncated, true);
  assert.deepEqual(driveBrowseListing(null, "a/b"), { folders: [], files: [], truncated: false });
});

test("noise files and project number comparison", () => {
  assert.equal(isDriveNoiseFile("desktop.ini"), true);
  assert.equal(isDriveNoiseFile("report.pdf"), false);
  assert.equal(sameProjectNumber(" sapx196006.00", "SAPX196006.00"), true);
  assert.equal(sameProjectNumber("", ""), false);
  assert.equal(sameProjectNumber("A1", "A10"), false);
});

test("the route keeps its guards (drift anchors)", () => {
  const at = index.indexOf('app.post("/pms-mcp/drive-browse"');
  assert.ok(at > 0, "route is registered");
  const route = index.slice(at, index.indexOf("// ── Drive discovery", at));
  assert.match(route, /supabaseSessionEmail\(/, "checks the Supabase session");
  assert.match(route, /callerStore\.run\(\{ kind: "user", email/, "runs as the signed-in person");
  assert.match(route, /azurePathProject\(team, folder\)/, "applies the project gate");
  assert.match(route, /sameProjectNumber\(gate\.projectNumber, project\.projectNumber\)/, "folder must belong to the asked project");
  assert.match(route, /sameProjectNumber\(gate\.projectNumber, project\.driveNumber\)/, "or to the number the project's drive folder carries");
  assert.match(index, /"driveNumber:project->>driveNumber,"/, "the project list carries driveNumber, or the gate above never passes");
  assert.match(route, /by: email/, "links are minted under the person, so the gate re-runs on use");
  assert.ok(route.indexOf("azurePathProject(") < route.indexOf("listDirectory("), "gate runs before the share is read");
  assert.ok(DRIVE_BROWSE_LINK_MINUTES <= 30, "links are short-lived");
});
