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
const { projectSpDrive, projectSpDriveChecked, spUrlKey } = sandbox;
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
  const tag = PMS.indexOf('<script src="spRegionDrive.js?v=');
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

test("without region settings, only a certain-NY answer is given", () => {
  const nyFolder = { team: "DC", projectFolderUrl: NY.libraryUrl + "/SAPX1%20-%20x" };
  assert.equal(projectSpDriveChecked(nyFolder, null, NY).driveId, "b!NY");
  assert.equal(projectSpDriveChecked({ team: "NY" }, null, NY).driveId, "b!NY");
  assert.equal(projectSpDriveChecked({ team: "" }, null, NY).driveId, "b!NY");
  assert.throws(() => projectSpDriveChecked({ team: "DC" }, null, NY), /region settings/);
  const dcFolder = { team: "DC", projectFolderUrl: DC_ROW.sp_library_url + "/SAPX2%20-%20y" };
  assert.throws(() => projectSpDriveChecked(dcFolder, null, NY), /region settings/);
  // With settings loaded it is projectSpDrive.
  assert.equal(projectSpDriveChecked({ team: "DC" }, REGIONS, NY).driveId, "b!DC");
  assert.equal(projectSpDriveChecked(dcFolder, [], NY).reason, "folder-unknown");
});

// ── Field Photos, Site Report and Transmittal use the rule too ──────────────
const page = (f) => readFileSync(new URL("./" + f, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const NY_DRIVE = "b!ZARYqukTtE6K1Mpv9bngAehneskb-yNKopp1Ol1X1BBnJPKsNGM-TaGmbGiL3ZaU";

for (const f of ["SettyFieldPhotos.html", "SiteReport.html", "transmittal.html"]) {
  test(f + " loads spRegionDrive.js and names the NY library only as the fallback", () => {
    const html = page(f);
    assert.ok(html.includes('<script src="spRegionDrive.js"></script>'), "script tag missing");
    assert.ok(html.includes("projectSpDriveChecked("), "does not ask projectSpDriveChecked");
    // The NY drive id appears once, as the NY_DRIVE_ID constant.
    assert.equal(html.split(NY_DRIVE).length - 1, 1, "NY drive id used more than once");
    assert.match(html, new RegExp('const NY_DRIVE_ID\\s*= "' + NY_DRIVE.replace(/[!-]/g, "\\$&") + '"'));
    assert.ok(!/\bDRIVE_ID\b/.test(html.replace(/NY_DRIVE_ID/g, "")), "a bare DRIVE_ID is still used");
    assert.ok(!html.includes("/sites/NYCProjects:"), "still looks the NY site up at runtime");
  });
}

// transmittal.html's folderLocation, run on its own.
{
  const html = page("transmittal.html");
  const fn = (name, endMarker) => {
    const i = html.indexOf("function " + name + "(");
    assert.ok(i > 0, name + " not found");
    return html.slice(i, html.indexOf(endMarker, i));
  };
  const code = [
    fn("safeDecodeFolderUrl", "\n}\n") + "\n}\n",
    'const LIB_PREFIX = "Project Document Library/";',
    'const NY_DRIVE_ID = "b!NY"; const NY_LIBRARY_URL = ' + JSON.stringify(NY.libraryUrl) + ";",
    "let pmsRegions = [], pmsRegionsRead = false;",
    fn("spRegionsOrNull", "\n// Where a SharePoint"),
    fn("folderLocation", "\n// The path part only"),
    "globalThis.setRegions = (rows, ok) => { pmsRegions = rows; pmsRegionsRead = ok; };",
    "globalThis.folderLocation = folderLocation;",
  ].join("\n");
  const ctx = { URL };
  vm.runInNewContext(SRC + "\n" + code, ctx);

  test("transmittal folderLocation: each folder in its own library", () => {
    ctx.setRegions([NY_ROW, DC_ROW, BT_EMPTY], true);
    assert.deepEqual(plain(ctx.folderLocation(DC_ROW.sp_library_url + "/SAPX3%20-%20Job/Outgoing/")),
      { driveId: "b!DC", libraryUrl: DC_ROW.sp_library_url, path: "SAPX3 - Job/Outgoing" });
    assert.equal(ctx.folderLocation(NY.libraryUrl + "/SAPX1%20-%20x/Outgoing").path, "SAPX1 - x/Outgoing");
    // Sharing links carry the path after "/:f:/r".
    const share = "https://setty.sharepoint.com/:f:/r/sites/DCProjects/Project%20Document%20Library/SAPX3%20-%20Job?e=abc";
    assert.equal(ctx.folderLocation(share).driveId, "b!DC");
    assert.equal(ctx.folderLocation(share).path, "SAPX3 - Job");
    // Not a project library at all.
    assert.equal(ctx.folderLocation("https://setty.sharepoint.com/sites/Other/Shared%20Documents/x"), null);
    assert.equal(ctx.folderLocation(""), null);
  });

  test("transmittal folderLocation: unread region settings refuse anything not certainly NY", () => {
    ctx.setRegions([], true);   // signed out: the table reads empty
    assert.equal(ctx.folderLocation(NY.libraryUrl + "/SAPX1%20-%20x").driveId, "b!NY");
    assert.throws(() => ctx.folderLocation(DC_ROW.sp_library_url + "/SAPX3%20-%20Job"), /region settings/);
    ctx.setRegions([NY_ROW, DC_ROW], false);   // the read failed
    assert.throws(() => ctx.folderLocation(DC_ROW.sp_library_url + "/SAPX3%20-%20Job"), /region settings/);
  });
}

// ── Admin onboarding grants the regions' libraries too ──────────────────────
{
  const admin = readFileSync(new URL("./SettyAdmin.html", import.meta.url), "utf8");
  const i = admin.indexOf("const SP_DRIVES = [");
  const j = admin.indexOf("let _msalApp = null;");
  assert.ok(i > 0 && j > i, "SP_DRIVES / spDrivesToGrant not found");
  const make = (rows, fail) => {
    const ctx = { sb: async () => { if (fail) throw new Error("GET 401: nope"); return rows; } };
    vm.runInNewContext(admin.slice(i, j) + "\nglobalThis.spDrivesToGrant = spDrivesToGrant;", ctx);
    return ctx.spDrivesToGrant;
  };
  const NY_ID = "b!ZARYqukTtE6K1Mpv9bngAehneskb-yNKopp1Ol1X1BBnJPKsNGM-TaGmbGiL3ZaU";

  test("onboarding: the NY libraries plus each enabled region's own", async () => {
    const r = await make([
      { team: "NY", region_name: "New York", enabled: true, sp_drive_id: NY_ID },       // repeats the first NY library
      { team: "DC", region_name: "Washington DC", enabled: true, sp_drive_id: "b!DC", sp_contracts_drive_id: "b!DCcon" },
      { team: "BT", region_name: "Baltimore", enabled: true, sp_drive_id: "b!BT" },
      { team: "XX", region_name: "Not set up", enabled: true, sp_drive_id: null },
      { team: "YY", region_name: "Switched off", enabled: false, sp_drive_id: "b!YY" },
    ])();
    assert.deepEqual(plain(r.drives.map((d) => d.label)), [
      "Project Document Library", "Proposals", "Contracts",
      "Washington DC project library", "Washington DC contract library", "Baltimore project library"]);
    assert.equal(r.problem, "");
  });

  test("onboarding: an unreadable region list is reported, the NY libraries still go", async () => {
    const r = await make(null, true)();
    assert.equal(r.drives.length, 3);
    assert.match(r.problem, /region libraries/);
  });

  test("onboarding: nothing counts libraries from the fixed list any more", () => {
    assert.ok(!/SP_DRIVES\.length/.test(admin));
  });
}

// ── Contract folders ────────────────────────────────────────────────────────
{
  const { contractSpDrive } = sandbox;
  const NYC = { driveId: "b!NYcon", libraryUrl: "https://setty.sharepoint.com/sites/NYCProjects/Contract%20Library" };
  const DC = { ...DC_ROW, sp_contracts_drive_id: "b!DCcon", sp_contracts_library_url: "https://setty.sharepoint.com/sites/DCProjects/Contracts" };

  test("a contract folder goes to its region's contract library, else NY", () => {
    assert.equal(contractSpDrive("dc", [NY_ROW, DC, BT_EMPTY], NYC).driveId, "b!DCcon");
    for (const [team, rows] of [["BT", [DC, BT_EMPTY]], ["", [DC]], [null, [DC]], ["NY", null], ["DC", [DC_ROW]], ["DC", [{ ...DC, enabled: false }]]])
      assert.equal(contractSpDrive(team, rows, NYC).driveId, "b!NYcon", String(team));
  });

  test("region settings not readable: a DC contract folder is refused, not guessed", () => {
    assert.throws(() => contractSpDrive("DC", null, NYC), /region settings/);
  });

  test("the PMS asks that rule in both places, and nothing else uses the NY id", () => {
    const pms = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8");
    assert.equal(pms.split("await resolveContractLibrary(").length - 1, 2);
    assert.equal(pms.split("SP_CONTRACTS_DRIVE_ID").length - 1, 2);
  });
}
