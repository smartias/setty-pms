// Schedules pasted onto a sheet as pictures (scheduleImages.ts).
//
//   node --test supabase/functions/pms-mcp/scheduleImages.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { imageTableRegions, parseImageTables, IMAGE_TABLE_MAX_REGIONS } from "./scheduleImages.ts";

// Skyport EM-601 (36x24 sheet, 2592x1728 pt): three pasted pictures (fixture
// schedule, panel schedule, voltage drop table) and the riser text beside them.
const W = 2592, H = 1728;
const fixture = { l: 152, b: 1450, r: 1560, t: 1660 };
const panel = { l: 304, b: 824, r: 1203, t: 1433 };
const vdrop = { l: 1335, b: 903, r: 2254, t: 1433 };
const riser = [{ str: "PIER DISTRIBUTION PANEL", x: 565, y: 303 }, { str: "SLIP 1", x: 1095, y: 666 }];

test("the large pictures with no text over them are found, top to bottom then left to right", () => {
  const got = imageTableRegions([vdrop, panel, fixture], riser, W, H);
  assert.deepEqual(got.map((g) => g.pt), [fixture, panel, vdrop]);
  assert.ok(got.every((g) => g.textInside === 0));
});

test("regions come back as top-left fractions with a little padding", () => {
  const [g] = imageTableRegions([panel], [], W, H);
  assert.ok(Math.abs(g.box.fx - (304 - 6) / W) < 1e-9);
  assert.ok(Math.abs(g.box.fy - (H - 1433 - 6) / H) < 1e-9);
  assert.ok(Math.abs(g.box.fw - (1203 - 304 + 12) / W) < 1e-9);
  assert.ok(Math.abs(g.box.fh - (1433 - 824 + 12) / H) < 1e-9);
});

test("small images (logos, seals) and pictures with text over them are left out", () => {
  const logo = { l: 2300, b: 1500, r: 2400, t: 1560 };
  const background = { l: 100, b: 100, r: 900, t: 600 };
  const text = Array.from({ length: 12 }, (_, i) => ({ str: "EF-" + i, x: 200 + i * 40, y: 300 }));
  assert.deepEqual(imageTableRegions([logo, background], text, W, H), []);
});

test("a picture placed twice is read once, and the count is capped", () => {
  assert.equal(imageTableRegions([panel, { ...panel }], [], W, H).length, 1);
  const many = Array.from({ length: 8 }, (_, i) => ({ l: 100, b: 100 + i * 200, r: 600, t: 280 + i * 200 }));
  assert.equal(imageTableRegions(many, [], W, H).length, IMAGE_TABLE_MAX_REGIONS);
  assert.deepEqual(imageTableRegions([panel], [], 0, 0), []);
});

test("the transcription parses into tables marked as read from a picture", () => {
  const answer = "```json\n" + JSON.stringify({ tables: [{
    title: "PANEL: PIER DISTRIBUTION PANEL (N)",
    details: ["PANEL VOLTAGE: 120/208V", "BUS/MAIN (AMPS): 400A MCB", ""],
    rows: [["CKT", "A", "P", "DESCRIPTION"], ["1", "200", "3", "EXISTING LOAD"], ["", "", "", ""], ["7", 100, "2", "SLIP - 1"]],
    notes: ["X= 1ST 10KVA @ 100%"],
  }, { title: "EMPTY", rows: [] }] }) + "\n```";
  const [t, ...rest] = parseImageTables(answer);
  assert.equal(rest.length, 0, "a table with no rows is dropped");
  assert.equal(t.title, "PANEL: PIER DISTRIBUTION PANEL (N)");
  assert.equal(t.source, "image-ocr");
  assert.equal(t.columns, 4);
  assert.deepEqual(t.rows, [["CKT", "A", "P", "DESCRIPTION"], ["1", "200", "3", "EXISTING LOAD"], ["7", "100", "2", "SLIP - 1"]]);
  assert.deepEqual(t.details, ["PANEL VOLTAGE: 120/208V", "BUS/MAIN (AMPS): 400A MCB"]);
  assert.deepEqual(t.notes, ["X= 1ST 10KVA @ 100%"]);
});

test("an answer that is not tables gives no tables", () => {
  assert.deepEqual(parseImageTables("I could not read this."), []);
  assert.deepEqual(parseImageTables('{"tables": "none"}'), []);
  assert.deepEqual(parseImageTables("{not json}"), []);
  assert.deepEqual(parseImageTables(""), []);
  assert.equal(parseImageTables(JSON.stringify({ tables: [{ rows: [["a"]] }] }))[0].title, "Untitled table (picture)");
});
