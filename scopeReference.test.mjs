// After award the Scope tab opens as a page to read (ScopeReference), not the
// editor. These are the rules that keep it a reference: it writes nothing,
// pipeline projects never see it, and internal notes stay folded.
//
//   node --test scopeReference.test.mjs

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8").replace(/\r/g, "");
const m = page.match(/\nfunction ScopeReference\(\{ project, onEdit, onGo \}\) \{[\s\S]*?\n\}\n/);

test("ScopeReference exists and cannot save", () => {
  assert.ok(m, "ScopeReference not found");
  assert.ok(!/onChange|onUpdate|contentEditable/.test(m[0]), "the reference view must not edit or save the project");
});

test("stored HTML is cleaned before it is shown", () => {
  const raw = m[0].match(/dangerouslySetInnerHTML=\{\{ __html: ([^}]*) \}\}/g) || [];
  assert.ok(raw.length >= 3);
  for (const r of raw) assert.ok(/__html: (html|clean\()/.test(r), r);
  assert.ok(m[0].includes("const html = clean(secs[sc.key]);"));
});

test("only awarded projects with a locked scope open on it, and the editor stays one click away", () => {
  assert.ok(page.includes("const scopeAsReference = !isPipeline(project) && !!project.scopeLocked && !scopeEditing && proposalProgress(project).words > 0;"));
  assert.ok(page.includes("onEdit={() => setScopeEditing(true)}"));
  assert.ok(page.includes('{tab === "Scope" && !scopeAsReference && <ScopeView '));
});

test("internal notes are folded and fees need fees.view", () => {
  assert.ok(m[0].includes("SCOPE_SECTIONS.filter(sc => !sc.internal)"));
  assert.ok(/<details[\s\S]*Internal notes \(team only/.test(m[0]));
  assert.ok(m[0].includes('const showFees = pmsCan("fees.view");'));
  assert.ok(m[0].includes("if (showFees) { try { fee = proposalFeeData(project); }"));
});
