// get_project sends the scope once, as words, and leaves the pages' own
// bookkeeping behind (projectDetailTrim.ts).
//
//   node --test supabase/functions/pms-mcp/projectDetailTrim.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { scopeAsText, trimProjectDetail, SCOPE_BOXES, DETAIL_BOOKKEEPING } from "./projectDetailTrim.ts";

const HTML = '<div data-clause="inc-hvac" data-discipline="M" style="margin:0"><h3>Included&nbsp;Services</h3>' +
  '<p>Design of the <b>HVAC</b> system &amp; controls.</p><ul><li>One site visit</li><li>Two meetings</li></ul>' +
  '<table><tr><td>DD</td><td>$10,000</td></tr></table><style>p{color:red}</style></div>';

test("the scope comes out as its words, in order, with nothing dropped", () => {
  const t = scopeAsText(HTML);
  assert.equal(t, "Included Services\nDesign of the HVAC system & controls.\n- One site visit\n- Two meetings\nDD | $10,000");
  assert.ok(!/[<>]|data-clause|color:red/.test(t));
  const words = (s) => s.replace(/<style[\s\S]*?<\/style>/g, "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").match(/[A-Za-z0-9$,&.]+/g);
  assert.deepEqual(t.match(/[A-Za-z0-9$,&.]+/g), words(HTML));
  assert.equal(scopeAsText("<p>Intro</p><h2>Exclusions</h2><p>None</p>"), "Intro\n\nExclusions\nNone");
  for (const v of [null, undefined, 7, ""]) assert.equal(scopeAsText(v), "");
  assert.equal(scopeAsText("plain text, no markup"), "plain text, no markup");
});

test("a record with the joined scope loses the six boxes, which repeat it", () => {
  const rec = { name: "A", scopeContent: HTML, scopeIncluded: HTML, scopeExcluded: "", scopeInternalNotes: "<p>ask about fee</p>", invoices: [{ id: 1 }] };
  const out = trimProjectDetail(rec);
  assert.equal(out.scopeContent, scopeAsText(HTML));
  for (const k of SCOPE_BOXES) assert.equal(k in out, false, k);
  assert.equal(out.scopeInternalNotes, "ask about fee");
  assert.deepEqual(out.invoices, [{ id: 1 }]);
  assert.match(out._shaped, /every word is kept/);
  assert.match(out._shaped, /scopeIncluded/);
  assert.doesNotMatch(out._shaped, /scopeExcluded/);
});

test("with no joined scope the boxes stay, as words", () => {
  const out = trimProjectDetail({ scopeContent: "", scopeDescription: "<p>Lab fit-out</p>" });
  assert.equal(out.scopeDescription, "Lab fit-out");
  assert.equal("_shaped" in out, false);
});

test("the pages' bookkeeping is left out and named", () => {
  const out = trimProjectDetail({ name: "A", feeAuditLog: [{ action: "locked" }], scopeAuditLog: [], costDocFlags: [{ name: "x.pdf" }], shortcutsFingerprint: "abc" });
  for (const k of DETAIL_BOOKKEEPING) assert.equal(k in out, false, k);
  assert.equal(out._shaped, "Left out of this answer (still on the record): feeAuditLog, costDocFlags, shortcutsFingerprint.");
  assert.deepEqual(trimProjectDetail({ name: "B" }), { name: "B" });
});

test("get_project is the only caller, and it shapes a copy", () => {
  const index = readFileSync(new URL("index.ts", import.meta.url), "utf8");
  const fn = index.slice(index.indexOf("function slimProjectForDetail("), index.indexOf("// The Proposal folder a project's record links"));
  assert.match(fn, /const out: any = \{ \.\.\.p \};/);
  assert.match(fn, /return trimProjectDetail\(out\);/);
  assert.equal((index.match(/trimProjectDetail\(/g) || []).length, 1);
});
