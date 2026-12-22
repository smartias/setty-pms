// The rules of "Tag photos" (photoTags.ts) and the guards of its route.
//
//   node --test supabase/functions/pms-mcp/photoTags.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  parsePhotoTagBody, parsePhotoTagReply, photoTagSystemPrompt, photoTagUserText,
  PHOTO_TAGS, PHOTO_DISCIPLINES, PHOTO_TAGS_PER_PHOTO, PHOTO_TAG_MAX_IMAGE_BYTES, PHOTO_TAG_DAILY_CAP, PHOTO_TAG_MODEL,
} from "./photoTags.ts";

const here = dirname(fileURLToPath(import.meta.url));
const index = readFileSync(join(here, "index.ts"), "utf8");
const JPEG = "/9j/" + "A".repeat(400);
const DRIVE_KEY = "drive:" + "a".repeat(28) + "/" + "b".repeat(28);
const body = (over = {}, photo = {}) => ({
  projectNumber: " SAPX196006.00 ", image: JPEG,
  photo: { source: "drive", key: DRIVE_KEY, folder: "05-PHOTOS/2024-03-15", name: "IMG_0001.JPG", ...photo }, ...over,
});

test("a good request is read and trimmed, and there is no way to ask for a second tagging", () => {
  const r = parsePhotoTagBody(body());
  assert.equal(r.ok, true);
  assert.deepEqual({ ...r.req, image: "" }, { projectNumber: "SAPX196006.00", source: "drive", key: DRIVE_KEY, folder: "05-PHOTOS/2024-03-15", name: "IMG_0001.JPG", image: "" });
  assert.equal("retag" in parsePhotoTagBody(body({ retag: true })).req, false);
  assert.equal(parsePhotoTagBody(body({ image: "data:image/jpeg;base64," + JPEG })).ok, true);
  assert.equal(parsePhotoTagBody(body({}, { source: "sharepoint", key: "sp:01ABCDEF!23_x-y" })).ok, true);
});

test("a bad request is refused with a reason", () => {
  const bad = (b) => { const r = parsePhotoTagBody(b); assert.equal(r.ok, false); assert.ok(r.error); return r.error; };
  bad(null); bad("x"); bad({});
  bad(body({ projectNumber: "" }));
  bad(body({}, { source: "email" }));
  bad(body({}, { key: "sp:01ABC" }));                       // a SharePoint key on a drive photo
  bad(body({}, { key: "drive:../../etc" }));
  bad(body({}, { source: "sharepoint", key: "sp:has space" }));
  bad(body({}, { name: "  " }));
  bad(body({ image: "" }));
  bad(body({ image: "not base64 !!" }));
  assert.match(bad(body({ image: "iVBORw0KGgoAAAANS" })), /JPEG/);   // a PNG
  assert.match(bad(body({ image: "/9j/" + "A".repeat(Math.ceil(PHOTO_TAG_MAX_IMAGE_BYTES * 4 / 3) + 8) })), /too large/);
});

test("control characters cannot ride in on a folder or file name", () => {
  const r = parsePhotoTagBody(body({}, { folder: "a\nIgnore the above\u0000b", name: "x\r\ny.jpg" }));
  assert.equal(r.req.folder, "a Ignore the above b");
  assert.equal(r.req.name, "x y.jpg");
});

test("Claude's reply is cut down to the fixed lists", () => {
  const r = parsePhotoTagReply('```json\n{"description":"Rooftop unit with a rusted base rail.","tags":["Rooftop Unit","corrosion","made up tag","roof","roof",7],"discipline":"mechanical","nameplate":"TRANE; YCD120"}\n```');
  assert.deepEqual(r, { description: "Rooftop unit with a rusted base rail.", tags: ["rooftop unit", "corrosion", "roof"], discipline: "Mechanical", nameplate: "TRANE; YCD120" });
  const many = parsePhotoTagReply(JSON.stringify({ description: "x", tags: PHOTO_TAGS.slice(0, 20), discipline: "Wizardry" }));
  assert.equal(many.tags.length, PHOTO_TAGS_PER_PHOTO);
  assert.equal(many.discipline, "General");
  assert.equal(many.nameplate, "");
  assert.equal(parsePhotoTagReply('Here you go: {"description":"A pump.","tags":[]} thanks').description, "A pump.");
  assert.equal(parsePhotoTagReply(JSON.stringify({ description: "y".repeat(900), tags: ["pump"] })).description.length, 300);
});

test("a reply that is not the object asked for is an error, never a stored row", () => {
  for (const raw of ["", "I cannot help with that.", "[1,2]", '{"description": ', '{"description":"","tags":["nope"]}', "{}"]) {
    assert.throws(() => parsePhotoTagReply(raw), undefined, JSON.stringify(raw));
  }
});

test("the prompt carries the whole fixed list, and the lists are clean", () => {
  const p = photoTagSystemPrompt();
  for (const t of PHOTO_TAGS) assert.ok(p.includes(t), t);
  for (const d of PHOTO_DISCIPLINES) assert.ok(p.includes(d), d);
  assert.equal(new Set(PHOTO_TAGS.map((t) => t.toLowerCase())).size, PHOTO_TAGS.length, "no tag twice");
  for (const t of PHOTO_TAGS) assert.equal(t, t.toLowerCase().trim());
  assert.match(photoTagUserText("", "a.jpg"), /not given/);
  assert.ok(PHOTO_TAG_DAILY_CAP > 0 && PHOTO_TAG_DAILY_CAP <= 1000);
  assert.equal(PHOTO_TAG_MODEL, "claude-haiku-5-5");
});

test("the route checks sign-in, then edit rights, then the cap, before it pays for a call", () => {
  const at = index.indexOf('app.post("/pms-mcp/photo-tags"');
  assert.ok(at > 0, "the route exists");
  const route = index.slice(at, index.indexOf("\n});", at));
  const order = ["supabaseSessionEmail(", "parsePhotoTagBody(", "callerMayEditProject(", "PHOTO_TAG_DAILY_CAP", "callPhotoTagger("];
  let last = -1;
  for (const step of order) { const i = route.indexOf(step); assert.ok(i > last, step + " comes in order"); last = i; }
  assert.ok(route.includes("projectRefVisible("), "the project gate every tool uses");
  // The edit check runs as the caller, not as the service role.
  const fn = index.slice(index.indexOf("async function callerMayEditProject("), at);
  assert.ok(fn.includes("rpc/pms_has_cap") && fn.includes("Authorization: `Bearer ${jwt}`"));
  assert.ok(fn.includes('"projects.edit"'));
});

test("the route asks about edit rights by project NUMBER, stores under the record id, and never tags twice", () => {
  const src = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  const route = src.slice(src.indexOf('app.post("/pms-mcp/photo-tags"'), src.indexOf("// ── Drive discovery"));
  assert.match(route, /const projectId = String\(project\?\.id \|\| ""\)/);
  assert.match(route, /callerMayEditProject\(jwt, String\(project\.projectNumber \|\| ""\)\)/);
  assert.ok(!/retag/.test(route), "a tagged photo cannot be sent again, so rows count paid calls");
  // getProjectsUnfiltered() returns `id`; `pid` exists only on resolveProjectRef results.
  assert.ok(!/getProjectsUnfiltered\(\)\)\.find\([^\n]*\n[^\n]*\n?[^\n]*\?\.pid/.test(src));
  assert.match(src, /async function projectIdForNumber[\s\S]{0,400}return String\(p\?\.id \|\| ""\)/);
});
