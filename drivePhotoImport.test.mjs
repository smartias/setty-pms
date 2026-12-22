// drivePhotoImport.js: the rules behind "Bring pictures from the office drive".
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const SRC = fs.readFileSync(new URL("./drivePhotoImport.js", import.meta.url), "utf8");
const g = {};
vm.runInNewContext(SRC, g);
const plain = (v) => JSON.parse(JSON.stringify(v));

test("the project's folder on the drive is found from any indexed row", () => {
  const rows = [
    { drive: "N", folder: "SAP/2019/SAPX196006.00/02-SAPX196006.00_PM/05-Meeting Minutes" },
    { drive: "N", folder: "SAP/2019/SAPX196006.00/70-SAPX196006.00_CA/8. RFIs/RFI-327" },
    { drive: "I", folder: "DC/sapx196006.00 Tabler/OUTGOING/2024-01-02" },
    { drive: "N", folder: "SAPX196006.00/loose" },          // one segment: the route refuses it
    { drive: "N", folder: "SAP/2024/OTHER/8. RFIs" },       // another project's row
    null,
  ];
  assert.deepEqual(plain(g.driveProjectRoots(rows, " sapx196006.00 ")), [
    { drive: "N", folder: "SAP/2019/SAPX196006.00" },
    { drive: "I", folder: "DC/sapx196006.00 Tabler" },
  ]);
  assert.deepEqual(plain(g.driveProjectRoots(rows, "")), []);
  assert.deepEqual(plain(g.driveProjectRoots(null, "X")), []);
});

test("picture folders are picked by name", () => {
  const folders = ["02-X_PM", "05-X_PHOTOS", "Site Pictures", "pics", "EPICS", "70-X_CA"].map((name) => ({ name, folder: "a/b/" + name }));
  assert.deepEqual(plain(g.drivePhotoFolders(folders).map((f) => f.name)), ["05-X_PHOTOS", "Site Pictures", "pics"]);
});

test("a folder's date is read from its name, and only a real date", () => {
  const d = g.drivePhotoFolderDate;
  assert.equal(d("SAP/2019/X/05-X_PHOTOS/01-Pictures/2024-03-15 Site Visit"), "2024-03-15");
  assert.equal(d("20240315"), "2024-03-15");
  assert.equal(d("03-15-2024 walkthrough"), "2024-03-15");
  assert.equal(d("3.5.24 roof"), "2024-03-05");
  assert.equal(d("Site visit 2024_03_15/"), "2024-03-15");
  assert.equal(d("2024-13-40"), "");
  assert.equal(d("02-30-2024"), "");
  assert.equal(d("01-Pictures"), "");
  assert.equal(d("SAP/2019/X/2024-03-15/Roof"), "", "only the last segment counts");
});

test("pictures come in batches; videos and other files are counted, not copied", () => {
  const files = [];
  for (let i = 1; i <= 5; i++) files.push({ name: "IMG_" + i + ".JPG", size: 10 });
  files.push({ name: "clip.MOV", size: 999 }, { name: "notes.pdf", size: 5 }, { name: "a.heic", size: 1 }, { name: "" });
  const p = g.drivePhotoPlan(files, 4);
  assert.equal(p.pictures.length, 6);
  assert.equal(p.videos, 1);
  assert.equal(p.other, 1);
  assert.equal(p.bytes, 51);
  assert.deepEqual(plain(p.batches.map((b) => [b.from, b.to, b.files.length, b.bytes])), [[1, 4, 4, 40], [5, 6, 2, 11]]);
  assert.equal(g.drivePhotoPlan(null).batches.length, 0);
  assert.equal(g.drivePictureMime("x.JPG"), "image/jpeg");
  assert.equal(g.drivePictureMime("x.heic"), "image/heic");
  assert.equal(g.isDrivePicture("x.pdf"), false);
});

test("a thumbnail's Storage path starts with the project and changes with the picture", () => {
  const f = { name: "IMG_0001.JPG", size: 4000000, modified: "2024-03-15T14:00:00Z" };
  const p = g.drivePhotoThumbPath("ab12cd34", "N", "SAP/2019/X/05-X_PHOTOS/2024-03-15", f);
  assert.match(p, /^ab12cd34\/[0-9a-f]{28}\/[0-9a-f]{28}\.jpg$/);
  // Same picture, however the drive or folder is spelled.
  assert.equal(g.drivePhotoThumbPath("ab12cd34", "n", "/sap/2019/x/05-x_photos/2024-03-15/", { ...f, name: "img_0001.jpg" }), p);
  // Replaced on the drive, another folder or another project: another thumbnail.
  assert.notEqual(g.drivePhotoThumbPath("ab12cd34", "N", "SAP/2019/X/05-X_PHOTOS/2024-03-15", { ...f, size: 4000001 }), p);
  assert.notEqual(g.drivePhotoThumbPath("ab12cd34", "N", "SAP/2019/X/05-X_PHOTOS/2024-03-16", f), p);
  assert.notEqual(g.drivePhotoThumbPath("zz99zz99", "N", "SAP/2019/X/05-X_PHOTOS/2024-03-15", f).split("/")[0], "ab12cd34");
  // Nothing is kept without a project id that is safe as a folder name.
  assert.equal(g.drivePhotoThumbPath("", "N", "a/b", f), "");
  assert.equal(g.drivePhotoThumbPath("../other", "N", "a/b", f), "");
  assert.equal(g.drivePhotoThumbPath("a/b", "N", "a/b", f), "");
  assert.equal(g.drivePhotoThumbPath("ab12cd34", "N", "a/b", { name: "" }), "");
  assert.notEqual(g.drivePhotoHash("a"), g.drivePhotoHash("b"));
  assert.equal(g.drivePhotoHash("a"), g.drivePhotoHash("a"));
});

test("a thumbnail keeps the picture's shape and never enlarges it", () => {
  assert.deepEqual(plain(g.drivePhotoThumbSize(4000, 3000, 320)), { w: 320, h: 240 });
  assert.deepEqual(plain(g.drivePhotoThumbSize(3000, 4000, 320)), { w: 240, h: 320 });
  assert.deepEqual(plain(g.drivePhotoThumbSize(200, 100, 320)), { w: 200, h: 100 });
  assert.deepEqual(plain(g.drivePhotoThumbSize(0, 100, 320)), { w: 0, h: 0 });
  assert.deepEqual(plain(g.drivePhotoThumbSize(10000, 10)), { w: g.DRIVE_PHOTO_THUMB_PX, h: 1 });
});

test("the page loads the helper with the version the helper carries", () => {
  const html = fs.readFileSync(new URL("./SettyFieldPhotos.html", import.meta.url), "utf8");
  const m = /<script src="drivePhotoImport\.js\?v=([^"]+)"><\/script>/.exec(html);
  assert.ok(m, "SettyFieldPhotos.html loads drivePhotoImport.js");
  assert.equal(m[1], g.DRIVE_PHOTO_IMPORT_VERSION);
});
