// Schedules pasted onto a sheet as pictures (scheduleImages.ts).
//
//   node --test supabase/functions/pms-mcp/scheduleImages.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { imageTableRegions, IMAGE_TABLE_MAX_REGIONS } from "./scheduleImages.ts";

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

// ── Rotated pages (Homeport E-651.00, 2026-12-03) ───────────────────────────
// An AutoCAD plot: a 1728 x 2592 pt portrait page with /Rotate 270 (PDFium
// rotation 3), shown as a 2592 x 1728 landscape sheet. PDFium reported these
// image bounds in the unrotated user space; the four large ones are the
// mechanical and plumbing equipment connection schedules and the interior and
// exterior lighting fixture schedules, the small ones logos. Until this fix
// rotated pages were skipped, so the four schedules were never attached.
import { allImageTableRegions, displayBox, displayPoint, displaySize } from "./scheduleImages.ts";

const UW = 1728, UH = 2592, ROT = 3;
const e651 = [
  { l: 1149, b: 332, r: 1676, t: 1414 },  // interior lighting fixture schedule
  { l: 850, b: 331, r: 1122, t: 1414 },   // exterior lighting fixture schedule
  { l: 1626, b: 88, r: 1678, t: 236 },    // logos and seal
  { l: 940, b: 164, r: 998, t: 254 },
  { l: 1186, b: 86, r: 1247, t: 238 },
  { l: 1314, b: 89, r: 1359, t: 233 },
  { l: 43, b: 1441, r: 454, t: 2503 },    // plumbing equipment connection schedule
  { l: 486, b: 1438, r: 1677, t: 2505 },  // mechanical equipment connection schedule
];

test("displayPoint turns user space into the displayed page for every quarter turn", () => {
  // The user-space origin (bottom-left of the unrotated page) lands on the
  // displayed page's bottom-left, top-left, top-right and bottom-right.
  assert.deepEqual(displayPoint(0, 0, 0, UW, UH), [0, 0]);
  assert.deepEqual(displayPoint(0, 0, 1, UW, UH), [0, UW]);
  assert.deepEqual(displayPoint(0, 0, 2, UW, UH), [UW, UH]);
  assert.deepEqual(displayPoint(0, 0, 3, UW, UH), [UH, 0]);
  assert.deepEqual(displaySize(3, UW, UH), { w: UH, h: UW });
  assert.deepEqual(displaySize(2, UW, UH), { w: UW, h: UH });
});

test("a /Rotate 270 sheet: its four pasted schedules are found, in reading order", () => {
  const disp = displaySize(ROT, UW, UH);
  const boxes = e651.map((b) => displayBox(b, ROT, UW, UH));
  // A title-block word at user (1700, 300) sits bottom-right once displayed,
  // nowhere near the schedules.
  const [tx, ty] = displayPoint(1700, 300, ROT, UW, UH);
  const got = allImageTableRegions(boxes, [{ str: "E-651.00", x: tx, y: ty }], disp.w, disp.h);
  assert.equal(got.length, 4);
  const near = (a, b) => Math.abs(a - b) < 0.01;
  // mechanical (top left), interior lighting (top right), exterior lighting
  // (under it), plumbing (bottom left): fractions of the displayed sheet.
  const want = [
    { fx: 0.031, fy: 0.026, fw: 0.416, fh: 0.696 },
    { fx: 0.452, fy: 0.027, fw: 0.422, fh: 0.312 },
    { fx: 0.452, fy: 0.347, fw: 0.422, fh: 0.164 },
    { fx: 0.032, fy: 0.734, fw: 0.414, fh: 0.245 },
  ];
  got.forEach((g, i) => {
    for (const k of ["fx", "fy", "fw", "fh"]) assert.ok(near(g.box[k], want[i][k]), `region ${i + 1} ${k}: ${g.box[k]}`);
  });
});

test("text over a rotated picture is counted in the displayed frame", () => {
  const disp = displaySize(ROT, UW, UH);
  const mech = displayBox(e651[7], ROT, UW, UH);
  // Five words inside the mechanical schedule's user-space box: it is text,
  // not a picture, once they are placed on the displayed page.
  const words = [600, 800, 1000, 1200, 1400].map((x, i) => {
    const [dx, dy] = displayPoint(x, 2000, ROT, UW, UH);
    return { str: "W" + i, x: dx, y: dy };
  });
  assert.equal(allImageTableRegions([mech], words, disp.w, disp.h).length, 0);
});

test("pictures past the per-page cap are still counted by allImageTableRegions", () => {
  const five = [0, 1, 2, 3, 4].map((i) => ({ l: 100, b: 100 + i * 300, r: 900, t: 350 + i * 300 }));
  assert.equal(allImageTableRegions(five, [], W, H).length, 5);
  assert.equal(imageTableRegions(five, [], W, H).length, IMAGE_TABLE_MAX_REGIONS);
});
