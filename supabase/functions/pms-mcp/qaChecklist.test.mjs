// Tests pinning the QA-checklist-as-content seam (get_qa_checklist).
//
//   node supabase/functions/pms-mcp/qaChecklist.test.mjs
//
// The checklist itself lives in the pms_qa_checklist table (seeded from
// SettyPMS.html's CHECKLIST_TEMPLATES with the same item ids). These are
// drift anchors: the migration, the tool, and the app template must keep
// agreeing on the contract.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(here, "index.ts"), "utf8");
const migration = readFileSync(join(here, "../../migrations/20260907120000_qa_checklist_content.sql"), "utf8");
const app = readFileSync(join(here, "../../../SettyPMS.html"), "utf8");

// The tool exists, reads only enabled rows in section order, and never
// claims completion authority.
for (const anchor of [
  'mcp.tool("get_qa_checklist"',
  '"pms_qa_checklist?select=item_id,section,sort,text,details,automation,automation_hint,source,phases"',
  '"&enabled=eq.true&order=sort,item_id"',
  "a human signs off",
  // Ripple rules ride along from their table; a missing table never blocks.
  '"pms_qa_ripple_rules?select=parameter,ripples_to&enabled=eq.true&order=sort"',
  "rules are additive",
  // Phase gate: an item with no phases restriction applies at EVERY phase —
  // the filter must never drop unrestricted items.
  "!Array.isArray(r.phases) || r.phases.length === 0",
] ) {
  assert.ok(src.includes(anchor), `index.ts lost anchor: ${anchor}`);
}

// The migration carries the three-class automation contract, admin-only
// writes, authenticated reads, and provenance for lesson-sourced rows.
for (const anchor of [
  "create table if not exists public.pms_qa_checklist",
  "check (automation in ('auto','assisted','manual'))",
  "create policy qa_checklist_read on public.pms_qa_checklist for select to authenticated",
  "using (is_pms_admin()) with check (is_pms_admin())",
  "source          text not null default 'seed'",
  "on conflict (item_id) do nothing;",
] ) {
  assert.ok(migration.includes(anchor), `migration lost anchor: ${anchor}`);
}

// Every item id in the app's code template is present in the seed — the ids
// are the join key to per-project check-off state (project.checklists), so
// the seed may grow but must never lose one the app knows.
const appIds = [...app.matchAll(/id: "(qa-\d+)"/g)].map((m) => m[1]);
assert.ok(appIds.length >= 120, `app template looks truncated: ${appIds.length} ids`);
const seedIds = new Set([...migration.matchAll(/\('(qa-\d+)','deliverable-qa'/g)].map((m) => m[1]));
for (const id of appIds) assert.ok(seedIds.has(id), `seed is missing app checklist item ${id}`);
assert.equal(seedIds.size, new Set(appIds).size, "seed and app template disagree on item count");

// The seed's automation classes stay within the contract, and the mechanical
// tier names real tools.
const autoHints = [...migration.matchAll(/,'auto','([^']+)'\)/g)].map((m) => m[1]);
assert.ok(autoHints.length >= 15, `auto tier shrank to ${autoHints.length}`);
for (const hint of autoHints) {
  assert.ok(/search_drawings|read_drawing_schedule|find_equipment|extract_sheet_index|pms_drawing_text|read_document|drawing index/.test(hint),
    `auto hint names no tool: ${hint}`);
}

// RFI prevention items (qa-600 series, 2026-11-16): written from a real RFI
// log, phase-restricted to the sets that carry the content, and marked so the
// next project's lessons can be added and counted the same way.
{
  const rfi = readFileSync(join(here, "../../migrations/20261116180000_qa_rfi_prevention_items.sql"), "utf8");
  for (const id of ["qa-600", "qa-601", "qa-602", "qa-603"]) assert.ok(rfi.includes(`('${id}','deliverable-qa','RFI Prevention',`), `missing ${id}`);
  assert.equal(rfi.split("'rfi-lesson','qa-rfi-review-2026-11-16'").length - 1, 4);
  assert.ok(rfi.includes("on conflict (item_id) do nothing;"));
  // A schematic set has no spec book: the spec item is not asked of DD.
  assert.ok(/'qa-602'[\s\S]*?'\["CD","Permit","Bid","Addendum"\]'::jsonb,'rfi-lesson'/.test(rfi));
  // Every details value is valid JSON (a broken array would fail the insert).
  // Each sits on one line between the item text and its automation class.
  const details = [...rfi.matchAll(/\n '(\[.*\])'::jsonb,\n 'assisted'/g)].map((m) => JSON.parse(m[1].replace(/''/g, "'")));
  assert.equal(details.length, 4);
  for (const d of details) assert.ok(Array.isArray(d) && d.length >= 3);
  // The skill carries the method for each, and says where QA stops.
  const skill = readFileSync(join(here, "../../../.claude/skills/qa-coordination-review/SKILL.md"), "utf8");
  for (const id of ["qa-600", "qa-601", "qa-602", "qa-603"]) assert.ok(skill.includes(`**${id} `), `skill has no method for ${id}`);
  assert.ok(skill.includes("## What QA is for — and where it stops"));
  assert.ok(!/post-bid cost posture/i.test(skill), "the QA skill carries construction-phase guidance again");
}

// Cross-discipline items (qa-610 series, 2026-11-16): the skill's X checks on
// the checklist, so each shows in the PMS and gets a tracked result.
{
  const x = readFileSync(join(here, "../../migrations/20261116220000_qa_cross_discipline_items.sql"), "utf8");
  const ids = ["qa-610", "qa-611", "qa-612", "qa-613", "qa-614", "qa-615", "qa-616"];
  for (const id of ids) assert.ok(x.includes(`('${id}','deliverable-qa','Cross-Discipline Coordination',`), `missing ${id}`);
  assert.equal(x.split("'rfi-lesson','qa-rfi-review-2026-11-16-bpl'").length - 1, 7);
  assert.ok(x.includes("on conflict (item_id) do nothing;"));
  const details = [...x.matchAll(/\n '(\[.*\])'::jsonb,\n 'assisted'/g)].map((m) => JSON.parse(m[1].replace(/''/g, "'")));
  assert.equal(details.length, 7);
  for (const d of details) assert.ok(Array.isArray(d) && d.length >= 3);
  const skill = readFileSync(join(here, "../../../.claude/skills/qa-coordination-review/SKILL.md"), "utf8");
  for (const id of ids) assert.ok(skill.includes("`" + id + "`"), `skill does not map ${id}`);
  assert.ok(skill.includes("revise_qa_finding_action"));
}

// Bidder's eye items (qa-620 series, 2026-11-16): the set read as someone who
// has to price it. Not asked of a DD set.
{
  const b = readFileSync(join(here, "../../migrations/20261116231000_qa_bidders_eye_items.sql"), "utf8");
  const ids = ["qa-620", "qa-621", "qa-622", "qa-623", "qa-624"];
  for (const id of ids) assert.ok(b.includes(`('${id}','deliverable-qa','Bidder''s Eye',`), `missing ${id}`);
  assert.equal(b.split("'[\"CD\",\"Permit\",\"Bid\",\"Addendum\"]'::jsonb,'rfi-lesson','qa-rfi-review-2026-11-16-tabler-bid'").length - 1, 5);
  assert.ok(b.includes("on conflict (item_id) do nothing;"));
  const details = [...b.matchAll(/\n '(\[.*\])'::jsonb,\n 'assisted'/g)].map((m) => JSON.parse(m[1].replace(/''/g, "'")));
  assert.equal(details.length, 5);
  for (const d of details) assert.ok(Array.isArray(d) && d.length >= 4);
  const skill = readFileSync(join(here, "../../../.claude/skills/qa-coordination-review/SKILL.md"), "utf8");
  for (const id of ids) assert.ok(skill.includes(`**${id} `), `skill has no method for ${id}`);
  assert.ok(skill.includes("Try to disprove each finding before it goes on the list"));
}

// RFI history items (qa-630 series, 2026-11-16): the five kinds of preventable
// RFI that matched no checklist item when 25 projects' logs were tagged.
{
  const b = readFileSync(join(here, "../../migrations/20261116240000_qa_rfi_history_items.sql"), "utf8");
  const ids = ["qa-630", "qa-631", "qa-632", "qa-633", "qa-634"];
  for (const id of ids) assert.ok(b.includes(`('${id}','deliverable-qa','RFI History',`), `missing ${id}`);
  assert.equal(b.split("::jsonb,'rfi-lesson','qa-rfi-review-2026-11-16-rfi-history'").length - 1, 5);
  assert.ok(b.includes("on conflict (item_id) do nothing;"));
  const details = [...b.matchAll(/\n '(\[.*\])'::jsonb,\n 'assisted'/g)].map((m) => JSON.parse(m[1].replace(/''/g, "'")));
  assert.equal(details.length, 5);
  for (const d of details) assert.ok(Array.isArray(d) && d.length >= 4);
  const phases = [...b.matchAll(/\n '(\[[^\n]*\])'::jsonb,'rfi-lesson'/g)].map((m) => JSON.parse(m[1]));
  assert.equal(phases.length, 5);
  for (const ph of phases) for (const x of ph) assert.ok(["DD", "CD", "Permit", "Bid", "Addendum"].includes(x), `unknown phase ${x}`);
  const skill = readFileSync(join(here, "../../../.claude/skills/qa-coordination-review/SKILL.md"), "utf8");
  for (const id of ids) assert.ok(skill.includes(`**${id} `), `skill has no method for ${id}`);
}

// Three more RFI history items (qa-635 to qa-637, 2026-11-24): the kinds that
// still matched nothing after the qa-630 series, approved for the 2027 goal.
{
  const b = readFileSync(join(here, "../../migrations/20261124150000_qa_rfi_history_items_2027.sql"), "utf8");
  const ids = ["qa-635", "qa-636", "qa-637"];
  for (const id of ids) assert.ok(b.includes(`('${id}','deliverable-qa','RFI History',`), `missing ${id}`);
  assert.equal(b.split("::jsonb,'rfi-lesson','qa-rfi-review-2026-11-24-rfi-history'").length - 1, 3);
  assert.ok(b.includes("on conflict (item_id) do nothing;"));
  const details = [...b.matchAll(/\n '(\[.*\])'::jsonb,\n 'assisted'/g)].map((m) => JSON.parse(m[1].replace(/''/g, "'")));
  assert.equal(details.length, 3);
  for (const d of details) assert.ok(Array.isArray(d) && d.length >= 4);
  const phases = [...b.matchAll(/\n '(\[[^\n]*\])'::jsonb,'rfi-lesson'/g)].map((m) => JSON.parse(m[1]));
  assert.equal(phases.length, 3);
  for (const ph of phases) for (const x of ph) assert.ok(["DD", "CD", "Permit", "Bid", "Addendum"].includes(x), `unknown phase ${x}`);
  // Sorts after the qa-630 series (1800 to 1840) in the same section.
  assert.deepEqual([...b.matchAll(/'RFI History',(\d+),/g)].map((m) => Number(m[1])), [1850, 1860, 1870]);
  const skill = readFileSync(join(here, "../../../.claude/skills/qa-coordination-review/SKILL.md"), "utf8");
  for (const id of ids) assert.ok(skill.includes(`**${id} `), `skill has no method for ${id}`);
}

// One more RFI history item (qa-639, 2026-11-24): fire alarm against
// mechanical. qa-638 (schedule arithmetic) took the other kind found in the
// same reading, so this file adds one row only.
{
  const b = readFileSync(join(here, "../../migrations/20261124210000_qa_fa_mechanical_agreement_item.sql"), "utf8");
  assert.ok(b.includes("('qa-639','deliverable-qa','RFI History',1890,"), "missing qa-639");
  assert.ok(!b.includes("('qa-638'"), "qa-638 belongs to 20261124200000_qa_schedule_arithmetic_item.sql");
  assert.equal(b.split("::jsonb,'rfi-lesson','qa-rfi-review-2026-11-24-fa-mechanical'").length - 1, 1);
  assert.ok(b.includes("on conflict (item_id) do nothing;"));
  const details = [...b.matchAll(/\n '(\[.*\])'::jsonb,\n 'assisted'/g)].map((m) => JSON.parse(m[1].replace(/''/g, "'")));
  assert.equal(details.length, 1);
  assert.ok(details[0].length >= 4);
  const phases = [...b.matchAll(/\n '(\[[^\n]*\])'::jsonb,'rfi-lesson'/g)].map((m) => JSON.parse(m[1]));
  assert.equal(phases.length, 1);
  for (const x of phases[0]) assert.ok(["DD", "CD", "Permit", "Bid", "Addendum"].includes(x), `unknown phase ${x}`);
  assert.ok(!b.includes("\r"), "migrations are LF");
  const skill = readFileSync(join(here, "../../../.claude/skills/qa-coordination-review/SKILL.md"), "utf8");
  assert.ok(skill.includes("**qa-639 "), "skill has no method for qa-639");
  assert.equal(skill.split("**qa-638 ").length - 1, 1, "one method for qa-638, the schedule arithmetic one");
}

// Design narrative as read (Step 5b): the review writes a brief account of the
// design from the drawings alone and stores it on the review row, with the
// item-by-item checklist results; the QA tab shows both. No report document
// is written unless asked for. The design-narrative skill must not take the
// QA narrative for an engineer's prior narrative.
{
  const skill = readFileSync(join(here, "../../../.claude/skills/qa-coordination-review/SKILL.md"), "utf8");
  assert.ok(skill.includes("## Step 5b — Design narrative as read from the drawings"));
  assert.ok(skill.includes("not stated on the drawings"));
  assert.ok(skill.includes("## Step 7 — Record in the PMS"));
  assert.ok(skill.includes("**Do not produce a report document**"));
  assert.ok(!skill.includes("the filed report (`file_qa_report`)"), "the skill files a report by default again");
  const pms = readFileSync(join(here, "../../../SettyPMS.html"), "utf8");
  assert.ok(pms.includes("checklistResults") && pms.includes("designNarrative"), "the QA tab prompt does not ask for the checklist results and the narrative");
  assert.ok(!pms.includes("then file the report with file_qa_report"), "the QA tab prompt still asks for a filed report");
  const bod = readFileSync(join(here, "../../../.claude/skills/design-narrative/SKILL.md"), "utf8");
  assert.ok(bod.includes("NOT a prior narrative"));
}

console.log("qaChecklist.test.mjs: all assertions passed");

// Electrical RFI items from the Hunters Point bid RFIs (2026-12-01): qa-604 and
// qa-605 in RFI Prevention, qa-625 in Bidder's Eye. Phases copy the neighbour
// (qa-600 every phase; qa-624 not DD). Not primeOnly: details is an array.
{
  const h = readFileSync(join(here, "../../migrations/20261201130000_qa_electrical_rfi_items_hunters_point.sql"), "utf8");
  assert.ok(h.includes("('qa-604','deliverable-qa','RFI Prevention',1540,"), "missing qa-604");
  assert.ok(h.includes("('qa-605','deliverable-qa','RFI Prevention',1550,"), "missing qa-605");
  assert.ok(h.includes("('qa-625','deliverable-qa','Bidder''s Eye',1750,"), "missing qa-625");
  assert.equal(h.split("'rfi-lesson','qa-rfi-review-2026-12-01-hunters-point-bid'").length - 1, 3);
  assert.equal(h.split("'[\"DD\",\"CD\",\"Permit\",\"Bid\",\"Addendum\"]'::jsonb,'rfi-lesson'").length - 1, 1);
  assert.equal(h.split("'[\"CD\",\"Permit\",\"Bid\",\"Addendum\"]'::jsonb,'rfi-lesson'").length - 1, 2);
  assert.ok(h.includes("on conflict (item_id) do nothing;"));
  assert.ok(!h.includes("primeOnly\": true") && !h.includes("'{"), "these items must not be primeOnly");
  const details = [...h.matchAll(/\n '(\[.*\])'::jsonb,\n 'assisted'/g)].map((m) => JSON.parse(m[1].replace(/''/g, "'")));
  assert.equal(details.length, 3);
  for (const d of details) assert.ok(Array.isArray(d) && d.length >= 4);
  const skill = readFileSync(join(here, "../../../.claude/skills/qa-coordination-review/SKILL.md"), "utf8");
  for (const id of ["qa-604", "qa-605", "qa-625"]) assert.ok(skill.includes(`**${id} `), `skill has no method for ${id}`);
  assert.ok(skill.includes("the six **RFI prevention checks**"));
  assert.ok(skill.includes("Run the six checklist items"));
}

// ── Codes & Local Laws (NYC), drafted switched off (2026-12-02) ──────────────
// Eight items a QA admin verifies against the current code text and switches
// on. They must arrive disabled, in their own section, and never carry an
// edition or threshold of their own (those come from the code reference
// entries).
{
  const nyc = readFileSync(join(here, "../../migrations/20261202130000_qa_nyc_codes_local_laws_draft.sql"), "utf8");
  const ids = ["qa-660", "qa-661", "qa-662", "qa-663", "qa-664", "qa-665", "qa-666", "qa-667"];
  for (const id of ids) {
    const row = new RegExp(`\\('${id}','deliverable-qa','Codes & Local Laws \\(NYC\\)',\\d+,[\\s\\S]*?'code-draft','nyc-codes-draft-2026-12-02',false\\)`);
    assert.ok(row.test(nyc), `${id} missing, not in the NYC section, or not switched off`);
  }
  assert.equal((nyc.match(/,false\)/g) || []).length, ids.length, "every NYC item is inserted with enabled = false");
  assert.ok(nyc.includes("on conflict (item_id) do nothing"), "re-running the migration never overwrites an admin's edit");
  assert.ok(!/in force (?:since|from) \d{4}/i.test(nyc), "items do not hardcode which edition is in force");
  const skill = readFileSync(join(here, "../../../.claude/skills/qa-coordination-review/SKILL.md"), "utf8");
  assert.ok(skill.includes("Codes & Local Laws (NYC)"), "the skill explains how the NYC section is applied");
}
console.log("qaChecklist.test.mjs: NYC codes draft assertions passed");
