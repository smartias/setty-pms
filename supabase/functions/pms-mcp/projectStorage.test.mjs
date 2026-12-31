// Tests for projectStorage.ts: the per-project "where are the files" setting.
import { strict as assert } from "node:assert";
import test from "node:test";
import { readFileSync } from "node:fs";
import { normaliseFileStorage, pickFileStorage, storageWalkPlan, driveFallbackWanted, preferDriveScope } from "./projectStorage.ts";

test("an empty or unknown value means the region's rule", () => {
  for (const v of [undefined, null, "", "auto", "Automatic", "onedrive", 3]) assert.equal(normaliseFileStorage(v), "auto");
  assert.equal(normaliseFileStorage(" Drive "), "drive");
  assert.equal(normaliseFileStorage("BOTH"), "both");
  assert.equal(normaliseFileStorage("sharepoint"), "sharepoint");
});

test("with no setting: SharePoint, plus the drive when the region has one; a drive region, its drive", () => {
  assert.deepEqual(storageWalkPlan("auto", "sharepoint", true), { sharepoint: true, drive: true }, "NY: SharePoint and N:");
  assert.deepEqual(storageWalkPlan("auto", "sharepoint", false), { sharepoint: true, drive: false });
  assert.deepEqual(storageWalkPlan("auto", "azure_files", true), { sharepoint: false, drive: true });
});

test("the project's setting wins over the region's rule", () => {
  assert.deepEqual(storageWalkPlan("drive", "sharepoint", true), { sharepoint: false, drive: true });
  assert.deepEqual(storageWalkPlan("both", "sharepoint", true), { sharepoint: true, drive: true });
  assert.deepEqual(storageWalkPlan("sharepoint", "azure_files", true), { sharepoint: true, drive: false });
  assert.deepEqual(storageWalkPlan("both", "azure_files", true), { sharepoint: true, drive: true });
});

test("asking for a drive the region does not have falls back to SharePoint, and says so", () => {
  for (const mode of ["drive", "both"]) {
    const plan = storageWalkPlan(mode, "sharepoint", false);
    assert.equal(plan.sharepoint, true);
    assert.equal(plan.drive, false);
    assert.match(plan.note, /no drive share registered/);
  }
});

test("the setting is read off the same project the region is: exact number, then prefix", () => {
  const rows = [
    { projectNumber: "SAPX266026.01", fileStorage: "both" },
    { projectNumber: "SAPX266026.00", fileStorage: "drive" },
    { projectNumber: "SAPX111111.00" },
  ];
  assert.equal(pickFileStorage(rows, "sapx266026.00"), "drive");
  assert.equal(pickFileStorage(rows, "SAPX266026"), "both", "a bare number takes the first that starts with it");
  assert.equal(pickFileStorage(rows, "sapx111111.00"), "auto");
  assert.equal(pickFileStorage(rows, "nope"), "auto");
  assert.equal(pickFileStorage(null, "x"), "auto");
});

test("projectTree plans its walk from the setting, and the PMS page no longer sets it", () => {
  const shipped = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  assert.ok(shipped.includes("storageWalkPlan(await fileStorageFor(numPrefix), region.kind, region.shares.length > 0)"));
  assert.ok(shipped.includes("fileStorage:project->>fileStorage"));
  assert.ok(shipped.includes("if (plan.drive && team) {"));
  // Drawings: the drive is the fallback, never a second copy of the same set.
  assert.ok(shipped.includes("if (plan.drive && !plan.sharepoint && team) return azureDrawingScope("));
  assert.ok(shipped.includes("if (driveFallbackWanted({ resolved, files: files.length, explicitSubfolder }) && plan.drive && team) {"));
  // The Overview tab's selector was removed on 2026-12-22 (1 of 678 projects
  // had ever set it). The connector still honours a stored value; the page
  // must not write the key.
  const page = readFileSync(new URL("../../../SettyPMS.html", import.meta.url), "utf8");
  assert.ok(!page.includes("fileStorage"), "the PMS page no longer sets project.fileStorage");
});

test("an empty SharePoint answer still reads the drive, and is not called complete", () => {
  // Folder or shortcut found, no PDF behind it.
  assert.equal(driveFallbackWanted({ resolved: true, files: 0, explicitSubfolder: false }), true);
  assert.equal(driveFallbackWanted({ resolved: false, files: 0, explicitSubfolder: true }), true);
  // Drawings found, or a named folder that is simply empty.
  assert.equal(driveFallbackWanted({ resolved: true, files: 3, explicitSubfolder: false }), false);
  assert.equal(driveFallbackWanted({ resolved: true, files: 0, explicitSubfolder: true }), false);
  assert.equal(preferDriveScope(true, { resolved: true, files: 5 }), true);
  assert.equal(preferDriveScope(true, { resolved: true, files: 0 }), false);
  assert.equal(preferDriveScope(false, { resolved: true, files: 0 }), true);
  assert.equal(preferDriveScope(false, { resolved: false, files: 0 }), false);
  const shipped = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  assert.match(shipped, /complete: ordered\.length > 0 && filesPending === 0/);
  assert.match(shipped, /complete: ordered\.length > 0 && cur\.filesPending === 0/);
});
