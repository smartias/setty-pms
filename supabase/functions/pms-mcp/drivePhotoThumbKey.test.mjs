// drivePhotoThumbKey.ts must name a preview exactly as the browser does
// (drivePhotoImport.js at the repo root), or view_photos never finds one.
//
//   node --test supabase/functions/pms-mcp/drivePhotoThumbKey.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import vm from "node:vm";
import { drivePhotoHash, drivePhotoThumbPath, DRIVE_PHOTO_THUMBS_BUCKET, PREVIEW_PAGE_MAX, PREVIEW_PAGE_FULL_FALLBACKS } from "./drivePhotoThumbKey.ts";

const here = dirname(fileURLToPath(import.meta.url));
const browser = {};
vm.runInNewContext(readFileSync(join(here, "../../../drivePhotoImport.js"), "utf8"), browser);
const index = readFileSync(join(here, "index.ts"), "utf8");

const FOLDER = "SAP/2019/SAPX196006.00/05-SAPX196006.00_PHOTOS/2024-03-15 Site Visit";
const CASES = [
  ["ab12cd34", "N", FOLDER, { name: "IMG_0001.JPG", size: 4821337, modified: "2024-03-15T14:00:00.000Z" }],
  ["ab12cd34", "n", "/" + FOLDER + "/", { name: "img_0001.jpg", size: 4821337, modified: "2024-03-15T14:00:00.000Z" }],
  ["Zz_9-9zz", "SAOP", "2026/SIPX262012.00/Photos", { name: "Café – roof №3.HEIC", size: 0, modified: null }],
  ["ab12cd34", "I", FOLDER, { name: "a.png", size: null, modified: "" }],
  ["", "N", FOLDER, { name: "a.png", size: 1, modified: "x" }],
  ["bad id!", "N", FOLDER, { name: "a.png", size: 1, modified: "x" }],
  ["ab12cd34", "N", FOLDER, { name: "", size: 1, modified: "x" }],
];

test("the hash matches the browser's", () => {
  for (const s of ["", "a", "n|sap/2019", "Café – roof №3.HEIC|0|", "x".repeat(500)]) {
    assert.equal(drivePhotoHash(s), browser.drivePhotoHash(s), JSON.stringify(s));
    assert.match(drivePhotoHash(s), /^[0-9a-f]{28}$/);
  }
});

test("a preview's path matches the browser's, picture by picture", () => {
  for (const [pid, drive, folder, file] of CASES) {
    assert.equal(drivePhotoThumbPath(pid, drive, folder, file), browser.drivePhotoThumbPath(pid, drive, folder, file), JSON.stringify([pid, drive, file]));
  }
  assert.equal(drivePhotoThumbPath("ab12cd34", "N", FOLDER, CASES[0][3]), drivePhotoThumbPath("ab12cd34", "n", "/" + FOLDER + "/", CASES[1][3]));
  assert.equal(drivePhotoThumbPath("", "N", FOLDER, { name: "a.png" }), "");
  assert.match(drivePhotoThumbPath("ab12cd34", "N", FOLDER, CASES[0][3]), /^ab12cd34\/[0-9a-f]{28}\/[0-9a-f]{28}\.jpg$/);
});

test("view_photos reads previews only after the project gate, from the private bucket", () => {
  assert.equal(DRIVE_PHOTO_THUMBS_BUCKET, "drive-photo-thumbs");
  assert.ok(PREVIEW_PAGE_FULL_FALLBACKS < PREVIEW_PAGE_MAX);
  const at = index.indexOf('mcp.tool("view_photos"');
  const body = index.slice(at, index.indexOf("// ── view_drawing:", at));
  assert.ok(body.includes("savedDrivePreview("), "view_photos uses the kept previews");
  assert.ok(body.indexOf("azurePathProject(") < body.indexOf("savedDrivePreview("), "the project gate runs first");
  const fn = index.slice(index.indexOf("async function savedDrivePreview("), at);
  assert.ok(fn.includes("/storage/v1/object/${DRIVE_PHOTO_THUMBS_BUCKET}/"), "reads the private bucket");
  assert.ok(!/method:\s*"(POST|PUT|DELETE)"/.test(fn), "the connector never writes or removes a preview");
});
