// The text the RFI meaning search indexes (pms_ca_items_embed_text). The SQL
// itself is tried in a database; this keeps the two mistakes that were made
// from coming back.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const dir = new URL("../../migrations/", import.meta.url);
const newest = readdirSync(dir).filter(f => /^\d{14}_.*\.sql$/.test(f)).sort()
  .filter(f => /create or replace function public\.pms_ca_items_embed_text\(/.test(readFileSync(new URL(f, dir), "utf8"))).pop();
const sql = readFileSync(new URL(newest, dir), "utf8");
const body = sql.slice(sql.indexOf("create or replace function public.pms_ca_items_embed_text("));

test("every copy of the General Notations paragraph is removed, not the first only", () => {
  const rule = body.split("\n").find(l => !/^\s*--/.test(l) && /General Notations:.*This RFI, RFI response/.test(l));
  assert.ok(rule, "the General Notations rule is gone");
  assert.match(rule, /'gi'\),?\s*$/, "needs the g flag: an imported response holds the paragraph twice");
});

test("the Procore note is removed with and without its Question: label", () => {
  // Two rules on purpose: in a non-greedy pattern an optional tail never matches.
  assert.equal(body.split("\n").filter(l => /Received \\d\+ files\? from Procore/.test(l)).length, 2);
});

test("replacing the function is followed by a refresh of the stored hash", () => {
  assert.match(sql, /update public\.pms_ca_items[\s\S]*set subject = /);
  assert.match(body, /, 1500\), ''\)/);
});

test("abbreviations get their full name on a line after the subject, inside the 1,500 cut", () => {
  // After the subject so the cut cannot remove it; only when the full name is absent.
  assert.match(body, /concat_ws\(E'\\n', base\.s, 'Equipment: ' \|\| named\.x, base\.b/);
  assert.match(body, /~ a\.re\s+and [^\n]*!~\* a\.has/);
  assert.match(body, /'\\mACCUs\?\\M', 'air-cooled condensing unit', 'condensing unit'/);
});

test("a two-letter mark counts only as an equipment tag", () => {
  // EF, CU, HX and UH are also ordinary words: "EF-1" yes, "EF" alone no.
  const rows = [...body.matchAll(/\('\\m([A-Z]+)([^']*)', '[^']+', '[^']+'\)/g)];
  assert.ok(rows.length >= 30, "the abbreviation list is gone");
  for (const [, ab, tail] of rows) {
    if (ab.length === 2) assert.equal(tail, "[- ]?\\d", ab + " must need a number after it");
    else assert.equal(tail, "s?\\M", ab + " must be a whole word");
  }
  for (const ambiguous of ["AC", "FA", "FP", "HW", "EM", "RCP"]) {
    assert.ok(!rows.some(([, ab]) => ab === ambiguous), ambiguous + " has more than one meaning: leave it out");
  }
});
