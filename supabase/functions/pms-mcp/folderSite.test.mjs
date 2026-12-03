// folderSite.ts: which region's site a project's existing folder is on.
//
//   node --test supabase/functions/pms-mcp/folderSite.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { libraryKey, teamOfFolderUrl, pickRecordedFolderUrl } from "./folderSite.ts";

const NY = "https://setty.sharepoint.com/sites/NYCProjects/Project%20Document%20Library";
const DC = "https://setty.sharepoint.com/sites/DCProjects/Project%20Document%20Library";
const BT = "https://setty.sharepoint.com/sites/BaltimoreProjects/Project%20Document%20Library";
const REGIONS = [
  { team: "NY", libraryUrl: NY }, { team: "DC", libraryUrl: DC }, { team: "BT", libraryUrl: BT },
  { team: "KB", libraryUrl: null },
];

test("a folder is matched to the region whose library holds it", () => {
  assert.equal(teamOfFolderUrl(NY + "/SAPX1%20-%20x", REGIONS), "NY");
  assert.equal(teamOfFolderUrl(DC + "/SAPX2%20-%20y/", REGIONS), "DC");
  assert.equal(teamOfFolderUrl(BT + "/SAPX3", REGIONS), "BT");
});

test("no folder, an unknown library, or a region without an address: no match", () => {
  assert.equal(teamOfFolderUrl("", REGIONS), null);
  assert.equal(teamOfFolderUrl(null, REGIONS), null);
  assert.equal(teamOfFolderUrl("https://setty.sharepoint.com/sites/Other/Shared%20Documents/x", REGIONS), null);
  assert.equal(teamOfFolderUrl(NY + "/x", [{ team: "KB", libraryUrl: null }]), null);
  assert.equal(teamOfFolderUrl(NY + "/x", []), null);
});

test("a library whose name only starts the same is not a match; the longest match wins", () => {
  assert.equal(teamOfFolderUrl(NY + "2/x", REGIONS), null);
  assert.equal(teamOfFolderUrl(NY + "/Sub/x", [{ team: "NY", libraryUrl: NY }, { team: "SUB", libraryUrl: NY + "/Sub" }]), "SUB");
});

test("addresses compare without case, encoding, query or trailing slash", () => {
  assert.equal(teamOfFolderUrl("https://Setty.SharePoint.com/sites/dcprojects/project document library/X?web=1", REGIONS), "DC");
  assert.equal(libraryKey("http://setty.sharepoint.com/sites/x"), "");
  assert.equal(libraryKey("https://example.com/sites/x"), "");
});

test("the project's recorded folder: exact number first, then the first that starts with it", () => {
  const rows = [
    { projectNumber: "SAPX256015.01", projectFolderUrl: DC + "/B" },
    { projectNumber: "SAPX256015.00", projectFolderUrl: NY + "/A" },
    { projectNumber: "SAPX999999.00", projectFolderUrl: "" },
  ];
  assert.equal(pickRecordedFolderUrl(rows, "sapx256015.00"), NY + "/A");
  assert.equal(pickRecordedFolderUrl(rows, "sapx256015"), DC + "/B");
  assert.equal(pickRecordedFolderUrl(rows, "sapx999999.00"), null);
  assert.equal(pickRecordedFolderUrl(rows, ""), null);
  assert.equal(pickRecordedFolderUrl(null, "x"), null);
});

// The same address rule the PMS pages use (spRegionDrive.js at the repo root).
test("libraryKey agrees with spUrlKey in spRegionDrive.js", () => {
  const src = readFileSync(new URL("../../../spRegionDrive.js", import.meta.url), "utf8");
  const ctx = { URL };
  vm.runInNewContext(src, ctx);
  for (const u of [NY, DC + "/SAPX2%20-%20y/", "https://Setty.SharePoint.com/sites/NYCProjects/Project Document Library/?web=1",
    "http://setty.sharepoint.com/sites/x", "https://example.com/sites/x", "", "not a url", NY + "/100%25%20CD"]) {
    assert.equal(libraryKey(u), ctx.spUrlKey(u), u);
  }
});

// Wiring (source text): the routing helpers must receive the project number,
// or a project whose folder sits on another region's site is searched on the
// wrong one.
import { readFileSync as _rf } from "node:fs";
import { test as _t } from "node:test";
import _assert from "node:assert/strict";
const _src = _rf(new URL("./index.ts", import.meta.url), "utf8");
_t("regionMap reads sp_library_url and siteForProject overrides only site + library", () => {
  _assert.match(_src, /sp_library_url/);
  _assert.match(_src, /async function siteForProject\(/);
  _assert.match(_src, /\{ \.\.\.base, siteId: other\.siteId, docLibrary: other\.docLibrary \}/);
});
_t("no routed call drops the project number", () => {
  _assert.doesNotMatch(_src, /effectiveRegionForTeam\(team\);/);
  _assert.doesNotMatch(_src, /docDriveId\(await teamForProject\((\w+)\)\);/);
  _assert.doesNotMatch(_src, /siteDrives\(await teamForProject\((\w+)\)\);/);
});
