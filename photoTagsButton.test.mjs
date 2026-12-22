// The Photos tab's "Tag photos" button sends pictures to Claude, and every
// call is paid. These checks keep the guards in place: nothing is sent until
// a person has chosen folders and ticked the warning, one press is capped,
// and already-tagged photos are skipped.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const body = (name) => {
  const m = src.match(new RegExp("\\n(?:async )?function " + name + "\\([\\s\\S]*?\\n}\\n"));
  assert.ok(m, name + " exists");
  return m[0];
};

test("only the dialog's run step calls the paid route", () => {
  assert.equal(src.split("tagOnePhoto(").length - 1, 2, "one definition and one call");
  const dialog = body("TagPhotosDialog");
  assert.ok(dialog.includes("tagOnePhoto("));
  assert.equal(src.split("PHOTO_TAGS_URL").length - 1, 2, "the URL is used in one place");
});

test("nothing is sent before folders are chosen and the warning is ticked", () => {
  const d = body("TagPhotosDialog");
  assert.match(d, /useState\(\{\}\);\s*\n\s*const \[step/, "no folder is ticked to start");
  assert.match(d, /<Btn onClick=\{count\} disabled=\{!chosen\.length\}>/);
  assert.match(d, /<Btn onClick=\{run\} disabled=\{!agreed\}>Start tagging<\/Btn>/);
  assert.match(d, /setAgreed\(false\);\s*\n\s*setStep\("confirm"\)/, "each count asks again");
  assert.match(d, /role="alert"/);
  assert.match(d, /paid request/);
  // counting lists folders but never calls the tagger
  const count = d.slice(d.indexOf("const count = async"), d.indexOf("const run = async"));
  assert.ok(!count.includes("tagOnePhoto(") && !count.includes(".jpeg()"));
});

test("one press is capped, skips tagged photos and stops on a refusal", () => {
  const d = body("TagPhotosDialog");
  assert.match(src, /const PHOTO_TAG_RUN_MAX = 300;/);
  assert.match(d, /plan\.todo\.slice\(0, PHOTO_TAG_RUN_MAX\)/);
  assert.match(d, /all\.filter\(it => !have\.has\(it\.key\)\)/);
  assert.match(d, /e\.status === 401 \|\| e\.status === 403 \|\| e\.status === 429/);
  assert.match(d, /Promise\.all\(\[worker\(\), worker\(\)\]\)/, "two at a time, no more");
});

test("drive keys match the connector's rule", () => {
  const k = body("drivePhotoTagKey");
  assert.match(k, /drivePhotoThumbPath/);
  assert.match(k, /"drive:" \+ path\.split\("\/"\)\.slice\(1\)/);
});

test("the chat route sends nothing from the page, and a missing API key stops the run", () => {
  const d = body("TagPhotosDialog");
  const chat = d.slice(d.indexOf('{step === "chat" && ('), d.indexOf('{step === "counting" && ('));
  assert.ok(chat.length > 300, "the chat step exists");
  assert.ok(!chat.includes("tagOnePhoto(") && !chat.includes("run}") && !chat.includes("fetch("));
  assert.match(d, /photo_tagging_plan/);
  assert.match(d, /save_photo_tags/);
  assert.match(d, /chosen\.map\(f => "- " \+ f\.label/, "only the ticked folders are named");
  assert.match(d, /disabled=\{!chosen\.length\}>Tag through Claude chat<\/Btn>/);
  assert.match(d, /e\.status === 429 \|\| e\.status === 503/);
});

test("a tagged photo says so on its tile and in its hover card", () => {
  const t = body("PhotoThumb");
  assert.match(t, /label: "Description", value: String\(claude\.description\)/);
  assert.match(t, /label: "Tags", value: claudeTags/);
  assert.match(t, /"Folder tags" : "Tags"/, "the upload batch's tags are not shown under the same label");
  assert.ok(!src.includes("What Claude sees") && !src.includes("Claude's tags"));
  assert.match(t, /aria-label="Tagged by Claude"/);
  assert.match(src, /claude=\{tagMap \? tagMap\.get\("sp:" \+ item\.id\) : null\}/);
  assert.match(body("DrivePhotoTile"), /\(opens in a new tab\)" \+ \(claude \?/);
});

test("the drive's Pictures folder is opened so one visit can be picked", () => {
  const isPics = new Function(body("photoTagIsPicturesFolder") + "; return photoTagIsPicturesFolder;")();
  for (const n of ["Pictures", "01-Pictures", "01_PICTURES", "Site Pics", "picture"]) assert.equal(isPics(n), true, n);
  for (const n of ["2026-01-06 Sam's Photos", "02-Videos", "Epics", ""]) assert.equal(isPics(n), false, n);
  const f = body("photoTagFolders");
  assert.match(f, /photoTagIsPicturesFolder\(sf\.name\) \|\| subs\.length === 1/);
  assert.match(f, /visits\.forEach\(v => out\.push\(/);
  // A folder that cannot be opened, or holds no folders, is still offered whole.
  assert.match(f, /catch \(_\) \{ out\.push\(whole\); continue; \}/);
  assert.match(f, /if \(!visits\.length\) \{ out\.push\(whole\); continue; \}/);
});
