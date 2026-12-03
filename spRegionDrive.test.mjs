// spRegionDrive.js: which SharePoint library a project's folder lives in.
//
//   node --test spRegionDrive.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

// A plain browser script: run it the way a page does and read the globals.
const SRC = readFileSync(new URL("./spRegionDrive.js", import.meta.url), "utf8");
const sandbox = { URL };
vm.runInNewContext(SRC, sandbox);
const { projectSpDrive, spUrlKey } = sandbox;
// Results come from another realm; compare as plain data.
const plain = (o) => JSON.parse(JSON.stringify(o));

const NY = {
  driveId: "b!NY",
  libraryUrl: "https://setty.sharepoint.com/sites/NYCProjects/Project%20Document%20Library",
};
const DC_ROW = {
  team: "DC", enabled: true, sp_drive_id: "b!DC",
  sp_library_url: "https://setty.sharepoint.com/sites/DCProjects/Project%20Document%20Library",
};
const BT_EMPTY = { team: "BT", enabled: true, sp_drive_id: null, sp_library_url: null };
const NY_ROW = { team: "NY", enabled: true, sp_drive_id: NY.driveId, sp_library_url: NY.libraryUrl };
const REGIONS = [NY_ROW, DC_ROW, BT_EMPTY];

test("an existing NY-site folder stays on NY, whatever the project's region", () => {
  const p = { team: "DC", projectFolderUrl: NY.libraryUrl + "/SAPX216004.00%20-%20MTA%20149th" };
  assert.deepEqual(plain(projectSpDrive(p, REGIONS, NY)), { driveId: "b!NY", libraryUrl: NY.libraryUrl, team: "NY", reason: "folder" });
  // Same with no NY row at all: the default library is a candidate too.
  assert.deepEqual(plain(projectSpDrive(p, [DC_ROW], NY)), { driveId: "b!NY", libraryUrl: NY.libraryUrl, team: null, reason: "folder" });
});

test("a folder on a region's own site uses that site", () => {
  const p = { team: "DC", projectFolderUrl: DC_ROW.sp_library_url + "/SAPX300001.00%20-%20New%20Job/" };
  assert.equal(projectSpDrive(p, REGIONS, NY).driveId, "b!DC");
  assert.equal(projectSpDrive(p, REGIONS, NY).reason, "folder");
});

test("no folder yet: the region's site once it is set up, NY until then", () => {
  assert.deepEqual(plain(projectSpDrive({ team: "dc" }, REGIONS, NY)),
    { driveId: "b!DC", libraryUrl: DC_ROW.sp_library_url, team: "DC", reason: "region" });
  assert.equal(projectSpDrive({ team: "BT" }, REGIONS, NY).reason, "default");
  assert.equal(projectSpDrive({ team: "BT" }, REGIONS, NY).driveId, "b!NY");
  assert.equal(projectSpDrive({ team: "" }, REGIONS, NY).reason, "default");
  assert.equal(projectSpDrive({}, [], NY).driveId, "b!NY");
  assert.equal(projectSpDrive(null, null, NY).driveId, "b!NY");
});

test("a disabled region, or one missing either field, is not routed to", () => {
  assert.equal(projectSpDrive({ team: "DC" }, [{ ...DC_ROW, enabled: false }], NY).reason, "default");
  assert.equal(projectSpDrive({ team: "DC" }, [{ ...DC_ROW, sp_drive_id: "" }], NY).reason, "default");
  assert.equal(projectSpDrive({ team: "DC" }, [{ ...DC_ROW, sp_library_url: "not a url" }], NY).reason, "default");
});

test("a folder on a library no region names falls back to NY (today's behaviour)", () => {
  const p = { team: "DC", projectFolderUrl: "https://setty.sharepoint.com/sites/Somewhere/Shared%20Documents/X" };
  assert.deepEqual(plain(projectSpDrive(p, REGIONS, NY)), { driveId: "b!NY", libraryUrl: NY.libraryUrl, team: null, reason: "folder-unknown" });
});

test("a library whose name only starts the same is not a match", () => {
  const lib2 = { team: "DC", enabled: true, sp_drive_id: "b!DC2", sp_library_url: NY.libraryUrl + "2" };
  const p = { team: "NY", projectFolderUrl: NY.libraryUrl + "2/SAPX1%20-%20x" };
  assert.equal(projectSpDrive(p, [NY_ROW, lib2], NY).driveId, "b!DC2");
  const q = { team: "NY", projectFolderUrl: NY.libraryUrl + "/SAPX1%20-%20x" };
  assert.equal(projectSpDrive(q, [NY_ROW, lib2], NY).driveId, "b!NY");
});

test("addresses compare without case, encoding, query or trailing slash", () => {
  assert.equal(spUrlKey("https://Setty.SharePoint.com/sites/NYCProjects/Project%20Document%20Library/?web=1"),
    "setty.sharepoint.com/sites/nycprojects/project document library");
  assert.equal(spUrlKey("https://setty.sharepoint.com/sites/NYCProjects/Project Document Library"),
    spUrlKey(NY.libraryUrl));
  assert.equal(spUrlKey("http://setty.sharepoint.com/sites/x"), "");
  assert.equal(spUrlKey("https://example.com/sites/x"), "");
  assert.equal(spUrlKey(""), "");
});

// ── SettyPMS.html uses the rule for every project-folder action ─────────────
const PMS = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("SettyPMS.html loads spRegionDrive.js before its own code", () => {
  const tag = PMS.indexOf('<script src="spRegionDrive.js"></script>');
  assert.ok(tag > 0, "script tag missing");
  assert.ok(tag < PMS.indexOf('type="text/x-pms-jsx"'), "must load before the JSX blocks");
});

test("project-folder actions ask for the project's library, not the fixed NY one", () => {
  // Functions that work inside a project folder must call resolveSpIdsFor.
  for (const name of [
    "createMilestoneSpFolder", "findExistingProjectFolder", "installProjectShortcuts",
    "createSharePointFolder", "saveEmailToSharePoint", "uploadCostDocument", "fileProposalDocx",
  ]) {
    const i = PMS.indexOf("async function " + name + "(");
    assert.ok(i > 0, name + " not found");
    const body = PMS.slice(i, PMS.indexOf("\n}\n", i));
    assert.ok(body.includes("resolveSpIdsFor(project)"), name + " does not use resolveSpIdsFor(project)");
    assert.ok(!/resolveSpIds\(\)/.test(body), name + " still calls resolveSpIds()");
  }
  // The only bare resolveSpIds() calls left are the firm-wide OneNote ones.
  const bare = [...PMS.matchAll(/await resolveSpIds\(\)/g)].length;
  assert.equal(bare, 2, "expected only the two OneNote calls to use the NY library directly");
});
