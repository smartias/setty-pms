// Tests for ocrPages.ts (PDF pages with no text layer).
//
//   node --test supabase/functions/pms-mcp/ocrPages.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { needsOcr, pageImageMarker, pageImagesNote, PAGE_IMAGES_MAX_PER_CALL } from "./ocrPages.ts";

const here = dirname(fileURLToPath(import.meta.url));

test("needsOcr: blank and near-blank pages, not real text", () => {
  assert.equal(needsOcr(""), true);
  assert.equal(needsOcr(null), true);
  assert.equal(needsOcr("  E-651.00  \n "), true);
  assert.equal(needsOcr("PANELBOARD SCHEDULE NOTES: 1. PROVIDE SPD PER SPECIFICATION 26 51 19"), false);
});

test("the marker says where the image is, or how to get it", () => {
  assert.match(pageImageMarker(5, 2), /page 5 is attached as image 2/);
  assert.match(pageImageMarker(9, null), new RegExp(`not attached \\(limit ${PAGE_IMAGES_MAX_PER_CALL} per call\\); call again with pages:"9"`));
});

test("pageImagesNote reports attached, over-limit and unsearched pages; null when none", () => {
  assert.equal(pageImagesNote([], []), null);
  assert.match(pageImagesNote([3, 4], []), /Page\(s\) 3, 4 have no text layer.*attached after the text/);
  assert.match(pageImagesNote([], [7, 8]), /7, 8 also have no text layer and were not attached/);
  assert.match(pageImagesNote([], [], [2, 5]), /2 page\(s\) .*could not be searched/);
});

test("drift: the connector attaches page images and calls no model for them", () => {
  const idx = readFileSync(join(here, "index.ts"), "utf8");
  assert.match(idx, /from "\.\/ocrPages\.ts"/);
  assert.match(idx, /needsOcr\(t\)/);
  assert.ok(!/ocrPdfPage\(/.test(idx), "the server-side OCR call is gone");
  assert.ok(!/OCR_SYSTEM_PROMPT/.test(idx), "the OCR prompt is gone");
  // BUILD names the deployed copy (buildLabel.ts); it is not a hand-written slug.
  assert.match(idx, /const BUILD = buildLabel\(/);
});
