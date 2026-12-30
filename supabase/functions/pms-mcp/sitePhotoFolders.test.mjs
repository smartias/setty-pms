// Tests for sitePhotoFolders.ts and the two places in index.ts that use it.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { photoFolderOf, pictureFolderCounts, peopleInLabel, unloggedSitePhotos } from "./sitePhotoFolders.ts";

const staff = [{ name: "Joshen Thottam" }, { name: "Kevin Miller" }, { name: "Arjun K V" }, { name: "Shari Sharafi" }, { name: "Christian Cummings" }, { name: "Colleen Carter" }];
const today = "2026-12-30", since = "2026-12-23";
const proj = (o = {}) => ({ projectNumber: "SAPX260001.00", name: "Job", team: "NY", status: "In Progress", projectManager: "Pat Doe", milestones: [], ...o });
const row = (folder, o = {}) => ({ project_prefix: "sapx260001.00", folder_path: "05-SAPX260001.00_PHOTOS/01-Pictures/" + folder, pictures: 12, ...o });
const visit = (name, dueDate) => ({ name, dueDate, type: "non-billable", pctComplete: 100 });

test("the dated folder inside a photos folder is found, at any depth", () => {
  assert.deepEqual(photoFolderOf("05-SAPX176006.00_PHOTOS/01-Pictures/2026-11-23_JT/iCloud Photos from Joshen Thottam"),
    { path: "05-SAPX176006.00_PHOTOS/01-Pictures/2026-11-23_JT", folder: "2026-11-23_JT", date: "2026-11-23", label: "JT" });
  assert.equal(photoFolderOf("70-SAPX176021.00_CA/9. Photos/2026-09-08 Arjun-Kevin SVR-42/AKV").folder, "2026-09-08 Arjun-Kevin SVR-42");
  assert.equal(photoFolderOf("05-SAPX260001.00_PHOTOS/01-Pictures"), null);
  assert.equal(photoFolderOf("99-SAPX260001.00_OUTGOING/2026-12-16_Set"), null, "not a photos folder");
});

test("the walk keeps drive pictures by dated folder and nothing else", () => {
  const f = (name, folderPath, itemId = "az:NY.N:x") => ({ itemId, ext: name.split(".").pop(), folderPath });
  assert.deepEqual(pictureFolderCounts([
    f("a.jpg", "05-X_PHOTOS/01-Pictures/2026-12-22_JT"), f("b.HEIC", "05-X_PHOTOS/01-Pictures/2026-12-22_JT/more"),
    f("c.pdf", "05-X_PHOTOS/01-Pictures/2026-12-22_JT"), f("d.jpg", "05-X_PHOTOS/01-Pictures"),
    f("e.jpg", "05-X_PHOTOS/01-Pictures/2026-12-22_JT", "drive|item"), f("f.png", "23-X_M/details/2026-12-01"),
  ]), [{ folder_path: "05-X_PHOTOS/01-Pictures/2026-12-22_JT", pictures: 2, folder_id: null }]);
  assert.equal(pictureFolderCounts([{ itemId: "az:NY.N:SAP/2026/X/05-X_PHOTOS/01-Pictures/2026-12-22_JT/more/a.jpg", ext: "jpg", folderPath: "05-X_PHOTOS/01-Pictures/2026-12-22_JT/more" }])[0].folder_id,
    "az:NY.N:SAP/2026/X/05-X_PHOTOS/01-Pictures/2026-12-22_JT");
});

test("initials and first names are read from the staff list, never guessed", () => {
  assert.deepEqual(peopleInLabel("JT", staff), { people: ["Joshen Thottam"], unsure: [] });
  assert.deepEqual(peopleInLabel("AKV", staff).people, ["Arjun K V"]);
  assert.deepEqual(peopleInLabel("Shari and Arjun site visit", staff).people, ["Shari Sharafi", "Arjun K V"]);
  assert.deepEqual(peopleInLabel("Arjun-Kevin SVR-42", staff).people, ["Arjun K V", "Kevin Miller"]);
  assert.deepEqual(peopleInLabel("CC", staff), { people: [], unsure: ["CC (Christian Cummings or Colleen Carter)"] });
  assert.deepEqual(peopleInLabel("XY", staff), { people: [], unsure: ["XY"] });
  assert.deepEqual(peopleInLabel("pics from field", staff), { people: [], unsure: [] });
});

test("a folder with a clear name and no visit on record is offered as an entry", () => {
  const r = unloggedSitePhotos([row("2026-12-22_JT"), row("2026-12-22_JT/more"), row("2026-10-01_JT")], [proj()], staff, { today, since });
  assert.equal(r.folders, 1, "an old folder met for the first time is history");
  assert.deepEqual(r.notLogged[0].entry, { name: "Site Visit- Joshen", date: "2026-12-22", notes: "From drive photos folder: 2026-12-22_JT" });
  assert.equal(r.notLogged[0].reasons, undefined);
  const linked = unloggedSitePhotos([row("2026-12-22_JT", { folder_id: "az:NY.N:p/2026-12-22_JT" })], [proj()], staff, { today, since });
  assert.equal(linked.notLogged[0].entry.folderId, "az:NY.N:p/2026-12-22_JT");
});

test("a visit already logged that day is left alone; one with no names is offered a rename", () => {
  const named = unloggedSitePhotos([row("2026-12-22_JT")], [proj({ milestones: [visit("Site Visit- Joshen", "2026-12-22")] })], staff, { today, since });
  assert.deepEqual([named.alreadyLogged, named.notLogged.length, named.namesMissing.length], [1, 0, 0]);
  const bare = unloggedSitePhotos([row("2026-12-22_JT")], [proj({ milestones: [visit("Site Visit", "2026-12-22")] })], staff, { today, since });
  assert.deepEqual(bare.namesMissing[0].entry, { name: "Site Visit- Joshen", date: "2026-12-22", renameFrom: "Site Visit" });
});

test("anything unclear carries a reason and no entry", () => {
  const p = proj({ milestones: [visit("Site Visit- Kevin", "2026-12-21")] });
  const r = unloggedSitePhotos([row("2026-12-22_CC"), row("2026-12-23 pics from field")], [p], staff, { today, since });
  for (const x of r.notLogged) { assert.equal(x.entry, undefined); assert.ok(x.reasons.length); }
  assert.ok(r.notLogged.find((x) => x.date === "2026-12-22").loggedNearby.length);
  assert.equal(unloggedSitePhotos([row("2026-12-22_JT")], [proj({ team: "DC" })], staff, { today, since }).folders, 0, "NY only");
  assert.ok(unloggedSitePhotos([row("2026-12-22_JT")], [proj({ status: "On Hold" })], staff, { today, since }).notLogged[0].reasons[0].includes("On Hold"));
});

test("index.ts: the walk stores the folders, and the tool only reads", () => {
  const src = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  assert.match(src, /pictureFolderCounts\(seg\.files/);
  const tool = src.slice(src.indexOf('mcp.tool("list_unlogged_site_photos"'));
  const body = tool.slice(0, tool.indexOf("\nmcp.tool(", 10));
  assert.ok(body.includes("first_seen_at=gte."));
  assert.ok(!/updateProjectRecord|sbUpsert|sbPatch/.test(body), "read-only");
});
