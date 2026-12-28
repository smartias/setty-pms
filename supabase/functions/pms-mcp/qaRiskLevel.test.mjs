// A QA finding's risk level is a generated column: one rule, in the
// migration. This checks the rule's shape and that the tools and the page
// feed and show it. The SQL itself was run against Postgres 16 when written.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { CA_RISK_LEVELS } from "./caRisk.ts";

const here = new URL(".", import.meta.url);
const migDir = new URL("../../migrations/", here);
const file = readdirSync(migDir).find((f) => f.endsWith("_qa_findings_risk_level.sql"));
const sql = readFileSync(new URL(file, migDir), "utf8");
const idx = readFileSync(new URL("index.ts", here), "utf8");
const page = readFileSync(new URL("../../../SettyPMS.html", here), "utf8");

test("the column is generated and uses the six level names", () => {
  assert.match(sql, /add column if not exists risk_level text generated always as \(/);
  const named = [...new Set([...sql.slice(sql.indexOf("generated always")).matchAll(/then '([a-z]+)'|else '([a-z]+)'/g)].map((m) => m[1] || m[2]))];
  assert.deepEqual(named.sort(), [...CA_RISK_LEVELS].sort());
  assert.match(sql, /cost_size is null or cost_size in \('small', 'moderate', 'large'\)/);
});

test("what it would cost us if missed sorts a QA finding", () => {
  const rule = sql.slice(sql.indexOf("generated always")).replace(/\s+/g, " ");
  assert.match(rule, /when severity = 'life-safety' or \(severity = 'cost' and cost_size = 'large'\) then 'critical'/);
  assert.match(rule, /when \(severity = 'cost' and cost_size = 'moderate'\) or schedule_impact then 'high'/);
  assert.match(rule, /when severity in \('cost', 'agency'\) then 'elevated'/);
  assert.match(rule, /when severity = 'rfi-bait' then 'medium' when severity = 'polish' then 'caution' else 'low'/);
  // A row mirrored from an RFI or submittal review is not ours unless marked.
  assert.match(rule, /when source in \('rfi', 'submittal'\) and design_error is not true then case .*? then 'medium' when severity is null then 'low' else 'caution' end/);
});

test("the tools feed it and never write it", () => {
  assert.match(idx, /\.\.\.\(f\.costSize \? \{ cost_size: f\.costSize \} : \{\}\)/);
  assert.match(idx, /\.\.\.\(f\.scheduleImpact === true \? \{ schedule_impact: true \} : \{\}\)/);
  assert.match(idx, /designError === true \? \{ design_error: true \}/);
  assert.doesNotMatch(idx, /risk_level\s*:/, "risk_level is generated: an insert or patch that names it is refused");
});

test("the QA tab shows the level with the review colours, on open findings only", () => {
  assert.match(page, /const qaRisk = CA_RISK_STYLE\[f\.risk_level\] \|\| null;/);
  assert.match(page, /\{qaRisk && isOpen && /);
});
