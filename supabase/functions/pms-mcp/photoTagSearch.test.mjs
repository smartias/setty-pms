// search_field_photos reads the tags Claude wrote (pms_photo_tags). These
// check the matching, that a drive hit is traced back to the right drive by
// the SAME hash the pages name previews with, and that the tool only shows
// tags of projects the caller may see.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import vm from "node:vm";
import { matchPhotoTags, driveLabelForTag, spItemIdForTag, PHOTO_TAG_HITS_MAX, tagsNamedIn, equipmentMarksIn, photosBearingOn, summarizePhotoTags } from "./photoTagSearch.ts";
import { PHOTO_TAGS } from "./photoTags.ts";

const here = dirname(fileURLToPath(import.meta.url));
// The page's own naming rule, to make keys the way the browser does.
const browser = {};
vm.runInNewContext(readFileSync(join(here, "../../../drivePhotoImport.js"), "utf8"), browser);
const driveKey = (drive, folder, file) => "drive:" + browser.drivePhotoThumbPath("ab12cd34", drive, folder, file).split("/").slice(1).join("/").replace(/\.jpg$/, "");

const row = (o) => ({ project_id: "p1", photo_key: "sp:1", source: "sharepoint", folder: "2024-03-15 - Rough-In - Roof", name: "IMG_1.JPG", description: "", tags: [], discipline: "", nameplate: "", ...o });

test("every word must match; tags and nameplate outrank the folder name", () => {
  const rows = [
    row({ photo_key: "sp:a", description: "View of the roof.", folder: "Panel walk" }),
    row({ photo_key: "sp:b", description: "Electrical panel LP-1, door open.", tags: ["electrical panel"], nameplate: "SQUARE D NQ" }),
    row({ photo_key: "sp:c", description: "Rooftop unit on a curb.", tags: ["rooftop unit", "roof"], discipline: "Mechanical" }),
  ];
  assert.deepEqual(matchPhotoTags(rows, "panel").map((r) => r.photo_key), ["sp:b", "sp:a"]);
  assert.deepEqual(matchPhotoTags(rows, "square d").map((r) => r.photo_key), ["sp:b"]);
  assert.deepEqual(matchPhotoTags(rows, "rooftop mechanical").map((r) => r.photo_key), ["sp:c"]);
  assert.deepEqual(matchPhotoTags(rows, "panel chiller"), []);
  assert.deepEqual(matchPhotoTags(rows, "   "), []);
  assert.deepEqual(matchPhotoTags(null, "panel"), []);
  assert.ok(PHOTO_TAG_HITS_MAX <= 50);
});

test("a drive tag is traced to its drive by the pages' own hash", () => {
  const folder = "SAP/2019/SAPX196006.00/05-SAPX196006.00_PHOTOS/2024-03-15 Site Visit";
  const key = driveKey("N", folder, { name: "IMG_1.JPG", size: 123, modified: "2024-03-15T14:00:00.000Z" });
  assert.match(key, /^drive:[0-9a-f]{28}\/[0-9a-f]{28}$/);
  assert.equal(driveLabelForTag({ photo_key: key, folder }, ["P", "N"]), "N");
  assert.equal(driveLabelForTag({ photo_key: key, folder: "/" + folder + "/" }, ["n"]), "n");
  assert.equal(driveLabelForTag({ photo_key: key, folder }, ["P"]), null);
  assert.equal(driveLabelForTag({ photo_key: key, folder: folder + "/other" }, ["N"]), null);
  assert.equal(driveLabelForTag({ photo_key: "sp:abc", folder }, ["N"]), null);
});

test("only an sp: key gives a SharePoint item id", () => {
  assert.equal(spItemIdForTag({ photo_key: "sp:01ABC!23_x-y" }), "01ABC!23_x-y");
  assert.equal(spItemIdForTag({ photo_key: "drive:" + "a".repeat(28) + "/" + "b".repeat(28) }), "");
  assert.equal(spItemIdForTag({ photo_key: "sp:has space" }), "");
});

test("tags are shown only for projects the caller may see, and nothing here writes", () => {
  const src = readFileSync(join(here, "index.ts"), "utf8");
  const block = src.slice(src.indexOf("async function visiblePhotoTagRows("), src.indexOf('mcp.tool("search_field_photos"'));
  assert.ok(block.length > 500, "the helpers sit just above the tool");
  const rowsFn = block.slice(0, block.indexOf("type PhotoHitCache"));
  assert.match(rowsFn, /projectRefVisible\(/);
  assert.match(rowsFn, /return \{ rows: rows\.filter\(\(r\) => visible\.get/, "only visible projects' rows leave the loader");
  // every reader of the table goes through that loader
  assert.equal(src.split("pms_photo_tags?select=${cols}").length - 1, 1);
  for (const fn of ["taggedPhotoHits", "taggedPhotosForItem", "taggedPhotosSummary"]) {
    const body = block.slice(block.indexOf("async function " + fn + "("));
    assert.match(body.slice(0, 700), /visiblePhotoTagRows\(/, fn + " reads through the loader");
  }
  assert.ok(!/sbUpsert|sbPatch|sbPost|sbDelete|method:\s*"(POST|PUT|PATCH|DELETE)"/.test(block));
  const tool = src.slice(src.indexOf('mcp.tool("search_field_photos"'), src.indexOf("// ── view_photos: put actual images"));
  assert.match(tool, /taggedPhotoHits\(query, tagProjectIds\)/);
  assert.match(tool, /taggedPhotos: tagged\.photos/);
});

test("the RFI/submittal packet and the QA packet carry field photos, and a failure there never breaks a packet", () => {
  const src = readFileSync(join(here, "index.ts"), "utf8");
  // To the next tool, not a fixed length: the packet's wiring grows.
  const caAt = src.indexOf('mcp.tool("get_ca_review_packet"');
  const ca = src.slice(caAt, src.indexOf("mcp.tool(", caAt + 10));
  assert.match(ca, /taggedPhotosForItem\(String\(pid\), \[item\.title, question/);
  const qa = src.slice(src.indexOf('mcp.tool("get_qa_review_packet"'), src.indexOf('mcp.tool("find_latest_drawing_sets"'));
  assert.match(qa, /taggedPhotosSummary\(String\(pid\)\)/);
  for (const fn of ["taggedPhotosForItem", "taggedPhotosSummary"]) {
    const body = src.slice(src.indexOf("async function " + fn + "("));
    assert.match(body.slice(0, 1800), /\} catch \(e\) \{[\s\S]{0,200}return null;/, fn + " answers null on an error");
  }
});

test("an RFI question is matched by the tags it names and the equipment marks in it", () => {
  const q = "RFI-012: Existing rooftop units RTU-2 and RTU-3 conflict with the new ductwork shown on M-201. Please advise on site. See ASI 4.";
  assert.deepEqual(tagsNamedIn(q, PHOTO_TAGS), ["rooftop unit", "ductwork"]);
  assert.deepEqual(equipmentMarksIn(q), ["RTU-2", "RTU-3"]);   // not RFI-012, not ASI 4; M-201 has one letter
  assert.deepEqual(tagsNamedIn("Diffusers and grilles in the corridor", PHOTO_TAGS), ["diffuser or grille", "corridor"]);
  assert.deepEqual(tagsNamedIn("meet on site with people", PHOTO_TAGS), [], "words in every RFI do not count");
  const rows = [
    row({ photo_key: "sp:a", tags: ["roof"], description: "Roof membrane." }),
    row({ photo_key: "sp:b", tags: ["rooftop unit", "roof"], description: "Rooftop unit on a curb." }),
    row({ photo_key: "sp:c", tags: ["rooftop unit", "nameplate"], description: "Nameplate of RTU 2.", nameplate: "TRANE; RTU2" }),
    row({ photo_key: "sp:d", tags: ["electrical panel"], description: "Panel LP-1." }),
  ];
  const r = photosBearingOn(rows, q, PHOTO_TAGS);
  assert.deepEqual(r.hits.map((h) => h.row.photo_key), ["sp:c", "sp:b"]);
  assert.deepEqual(r.hits[0].why, ["RTU-2", "rooftop unit"]);
  assert.deepEqual(photosBearingOn(rows, "Please confirm the paint colour.", PHOTO_TAGS).hits, []);
});

test("a project's tags are summarized by discipline and most common tag", () => {
  const s = summarizePhotoTags([
    row({ discipline: "Mechanical", tags: ["rooftop unit", "roof"] }),
    row({ discipline: "Mechanical", tags: ["roof"] }),
    row({ discipline: "", tags: ["nameplate"] }),
  ]);
  assert.equal(s.tagged, 3);
  assert.deepEqual(s.byDiscipline, { Mechanical: 2 });
  assert.deepEqual(s.topTags.slice(0, 2), [{ tag: "roof", photos: 2 }, { tag: "nameplate", photos: 1 }]);
  assert.deepEqual(summarizePhotoTags(null), { tagged: 0, byDiscipline: {}, topTags: [] });
});

test("tagging from a chat: the connector stores what the caller saw, for a project they may edit, and calls no model", () => {
  const src = readFileSync(join(here, "index.ts"), "utf8");
  const block = src.slice(src.indexOf("const PHOTO_TAG_CHAT_MODEL"), src.indexOf('mcp.tool("view_photos"'));
  assert.ok(block.includes('mcp.tool("photo_tagging_plan"') && block.includes('mcp.tool("save_photo_tags"'));
  assert.ok(!/Anthropic\(|ANTHROPIC_API_KEY"\)|callPhotoTagger\(/.test(block), "no model call and no key read");
  const writer = block.slice(block.indexOf("async function photoTagWriter("), block.indexOf('mcp.tool("photo_tagging_plan"'));
  assert.match(writer, /c\.kind === "service" \|\| !c\.email/);
  assert.match(writer, /capFor\(await resolveCaps\(\), "projects\.edit", num\)/);
  const save = block.slice(block.indexOf('mcp.tool("save_photo_tags"'));
  assert.ok(save.indexOf("photoTagWriter(") < save.indexOf("sbUpsert("), "edit access is settled before anything is written");
  assert.match(save, /sameProjectNumber\(gate\.projectNumber, w\.num\)/, "a drive photo must be in that project's folder");
  assert.match(save, /drive !== spBase\.drive/, "a SharePoint photo must be in that project's folder");
  assert.match(save, /parsePhotoTagReply\(/, "tags are checked against the fixed list");
  assert.match(save, /\.max\(SAVE_PHOTO_TAGS_MAX\)/);
  // the same key rule as the PMS button, so a photo is never tagged twice under two keys
  assert.match(block, /"drive:" \+ path\.split\("\/"\)\.slice\(1\)\.join\("\/"\)\.replace/);
  assert.match(block, /return "sp:" \+ f\.id;/);
  // the button's route says so plainly when it has no key, before any call
  const route = src.slice(src.indexOf('app.post("/pms-mcp/photo-tags"'));
  assert.ok(route.indexOf("notConfigured: true") > 0 && route.indexOf("notConfigured: true") < route.indexOf("callPhotoTagger(folder"));
});

test("an equipment mark matches whole, not as the start of another mark", () => {
  const rows = [
    row({ photo_key: "sp:a", description: "Nameplate of RTU-20." }),
    row({ photo_key: "sp:b", description: "Unit RTU-2A on the east curb." }),
    row({ photo_key: "sp:c", nameplate: "TAG: RTU 2" }),
    row({ photo_key: "sp:d", name: "RTU2_nameplate.jpg" }),
    row({ photo_key: "sp:e", description: "ERTU-2 heat recovery unit." }),
  ];
  const r = photosBearingOn(rows, "Clearance at RTU-2 is short.", PHOTO_TAGS);
  assert.deepEqual(r.hits.map((h) => h.row.photo_key).sort(), ["sp:c", "sp:d"]);
});

test("untagged-only paging ends: failures are skipped cumulatively and an exhausted folder says so", () => {
  const src = readFileSync(join(here, "index.ts"), "utf8");
  const tool = src.slice(src.indexOf('mcp.tool("view_photos"'), src.indexOf("// ── view_drawing: put an actual SHEET"));
  assert.match(tool, /const tagNext = start \+ failed\.length;/);
  assert.match(tool, /if \(alreadyTagged != null && !page\.length\)/, "past the last photo it answers done, not an empty page");
  assert.match(tool, /couldNotBeShown/);
  const plan = src.slice(src.indexOf('mcp.tool("photo_tagging_plan"'), src.indexOf('mcp.tool("save_photo_tags"'));
  assert.match(plan, /driveFieldPhotoRows\(w\.num, \{ anyStorage: true \}\)/, "drive folders are listed for a SharePoint-region project too");
  assert.match(plan, /nextOffset/);
});
