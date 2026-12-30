// Checklist results and the design narrative stored on a QA review row.
//
//   node --test supabase/functions/pms-mcp/qaChecklistResults.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cleanChecklistResults, normalizeDisposition, checklistCountsLine, QA_RESULT_NOTE_MAX, cleanUnreadSheets, cleanKnowledgeResults, uncitedFindingEntries, mergeChecklistResults, mergeKnowledgeResults } from "./qaChecklistResults.ts";

const here = new URL(".", import.meta.url);
const read = (p) => readFileSync(new URL(p, here), "utf8");

test("dispositions normalize, and unknown ones are refused", () => {
  assert.equal(normalizeDisposition("Clean"), "clean");
  assert.equal(normalizeDisposition("not  attempted"), "not attempted");
  assert.equal(normalizeDisposition("Not verified"), "not attempted");
  assert.equal(normalizeDisposition("N/A"), "n/a");
  assert.equal(normalizeDisposition("passed"), "clean");
  assert.equal(normalizeDisposition("looks fine"), null);
  assert.equal(normalizeDisposition(undefined), null);
});

test("one entry per item, the last one wins, bad rows are reported", () => {
  const { results, dropped, counts } = cleanChecklistResults([
    { itemId: "qa-001", disposition: "clean", note: "Title blocks on all 64 sheets" },
    { itemId: "qa-002", disposition: "finding", note: "P-3" },
    { itemId: "qa-001", disposition: "partial", note: "E book only" },
    { itemId: "qa-003", disposition: "maybe" },
    { disposition: "clean" },
    { itemId: "qa-004", disposition: "not attempted", note: "x".repeat(2000) },
  ]);
  assert.deepEqual(results.map((r) => r.itemId), ["qa-001", "qa-002", "qa-004"]);
  assert.equal(results[0].disposition, "partial");
  assert.equal(results[0].note, "E book only");
  assert.equal(results[2].note.length, QA_RESULT_NOTE_MAX);
  assert.equal(dropped.length, 2);
  assert.deepEqual(counts, { partial: 1, finding: 1, "not attempted": 1 });
  assert.deepEqual(cleanChecklistResults(undefined).results, []);
});

test("the counts line reads like the report header", () => {
  assert.equal(checklistCountsLine({ clean: 12, finding: 6, flag: 3, partial: 3, "not attempted": 105, "n/a": 4 }),
    "12 clean, 9 finding/flag, 3 partial, 105 not attempted, 4 n/a (of 133)");
  assert.equal(checklistCountsLine({}), "");
});

test("the tool, the migration, the tab and the skill all carry both fields", () => {
  const index = read("./index.ts");
  assert.match(index, /checklistResults: z\.union\(\[z\.array/);
  // A client holding an older copy of the tool sends new fields as text.
  assert.match(index, /function qaLooseNumber/);
  assert.match(index, /function qaLooseList/);
  assert.match(index, /const checklistIn = qaLooseList\(checklistResults\)/);
  assert.equal(index.split("reviewId: z.union([z.number(), z.string()])").length - 1, 2);
  assert.match(index, /designNarrative: z\.string/);
  assert.match(index, /checklist_results/);
  assert.match(index, /design_narrative/);
  const mig = read("../../migrations/20261117000000_qa_review_checklist_results.sql");
  assert.match(mig, /add column if not exists checklist_results jsonb/);
  assert.match(mig, /add column if not exists design_narrative\s+text/);
  const pms = read("../../../SettyPMS.html");
  assert.match(pms, /checklist_results/);
  assert.match(pms, /design_narrative/);
  const skill = read("../../../.claude/skills/qa-coordination-review/SKILL.md");
  assert.match(skill, /checklistResults/);
  assert.match(skill, /designNarrative/);
});

// ── unread sheets (the red "not read" box) ───────────────────────────────────

test("unread sheets: entries are trimmed, blanks dropped, plain strings accepted", () => {
  assert.deepEqual(cleanUnreadSheets([
    { sheet: " EM-100 ", reason: "  not zoomed " },
    { sheet: "", what: "x" },
    "EM-701",
    null,
  ]), [
    { sheet: "EM-100", reason: "not zoomed" },
    { sheet: "EM-701" },
  ]);
  assert.deepEqual(cleanUnreadSheets(null), []);
  assert.deepEqual(cleanUnreadSheets("EM-100"), []);
});

test("unread sheets: the same sheet twice merges into one row", () => {
  assert.deepEqual(cleanUnreadSheets([
    { sheet: "EM-601", what: "Panel schedule", reason: "zoomed render failed" },
    { sheet: "em-601", what: "Fixture schedule", reason: "zoomed render failed" },
  ]), [{ sheet: "EM-601", what: "Panel schedule; Fixture schedule", reason: "zoomed render failed" }]);
});

test("unread sheets: a whole-sheet entry covers a partial one", () => {
  assert.deepEqual(cleanUnreadSheets([
    { sheet: "EM-110", what: "Key notes" },
    { sheet: "EM-110", reason: "not rendered" },
  ]), [{ sheet: "EM-110", reason: "not rendered" }]);
});

// ── knowledge layer and project record results ───────────────────────────────
test("knowledge results: kinds and dispositions normalize, unknown ones are dropped", () => {
  const { results, dropped, counts } = cleanKnowledgeResults([
    { kind: "best practice", ref: "practice:5b86257d", title: "Plan marina service continuity", disposition: "Finding", note: " see #712 " },
    { kind: "email", ref: "email:2026-11-06 Dirscherl", title: "No upgrade to the 400A marina sub-panel", disposition: "clean", source: "S. Dirscherl (KCI)" },
    { kind: "Scope of work", ref: "scope:PMS", title: "One pedestal per floating dock", disposition: "flag" },
    { kind: "rumour", ref: "x", title: "y", disposition: "clean" },
    { kind: "lesson", ref: "lesson:1", title: "z", disposition: "maybe" },
    { kind: "lesson" },
  ]);
  assert.deepEqual(results.map((r) => [r.kind, r.disposition]), [["practice", "finding"], ["decision", "clean"], ["scope", "flag"]]);
  assert.equal(results[0].note, "see #712");
  assert.equal(results[1].source, "S. Dirscherl (KCI)");
  assert.equal(dropped.length, 3);
  assert.deepEqual(counts, { finding: 1, clean: 1, flag: 1 });
});

test("knowledge results: the same entry twice keeps the last", () => {
  const { results } = cleanKnowledgeResults([
    { kind: "standard", ref: "standard:fault-current", title: "State available fault current", disposition: "not attempted" },
    { kind: "standard", ref: "STANDARD:FAULT-CURRENT", title: "State available fault current", disposition: "finding", note: "#715" },
  ]);
  assert.equal(results.length, 1);
  assert.equal(results[0].disposition, "finding");
  assert.deepEqual(cleanKnowledgeResults(null).results, []);
});

// ── finding and flag entries must cite a punch-list row ──────────────────────
test("uncited findings: finding and flag entries need a #id that exists on the project", () => {
  const known = new Set([695, 712]);
  const got = uncitedFindingEntries(
    [
      { itemId: "qa-126", disposition: "finding", note: "No temporary power note; see #712." },
      { itemId: "qa-140", disposition: "finding", note: "Plan vs schedule disagree." },
      { itemId: "qa-062", disposition: "flag", note: "see #9999" },
      { itemId: "qa-003", disposition: "clean", note: "all six sheets present" },
      { itemId: "qa-020", disposition: "not attempted" },
      { itemId: "qa-600", disposition: "finding", note: "see #695 and #9998" },
    ],
    [
      { ref: "practice:5b86257d", disposition: "finding", note: "#712" },
      { ref: "email:2026-11-06", disposition: "flag", note: "still open" },
    ],
    known,
  );
  assert.deepEqual(got.map((g) => [g.where, g.ref]), [["checklist", "qa-140"], ["checklist", "qa-062"], ["knowledge", "email:2026-11-06"]]);
  assert.match(got[0].problem, /cites no punch-list row/);
  assert.match(got[1].problem, /#9999, not a finding on this project/);
  assert.deepEqual(uncitedFindingEntries(null, null, known), []);
});

test("a full review accounts for lessons, preferences, action items, minutes, emails and scope", async () => {
  const { missingRequiredSources, cleanKnowledgeResults } = await import("./qaChecklistResults.ts");
  // Review #121 on Skyport as first recorded: none of the record sources.
  const first = cleanKnowledgeResults([
    { kind: "standard", ref: "standard:heat-trace", title: "Heat trace", disposition: "finding", note: "#725" },
  ]).results;
  assert.deepEqual(missingRequiredSources(first).map((m) => m.source), ["lessons", "preferences", "actions", "minutes", "emails", "scope"]);
  assert.equal(missingRequiredSources(null).length, 6);
  const full = cleanKnowledgeResults([
    { kind: "lesson", ref: "lesson:71f41bdd", title: "Pedestal water", disposition: "clean", note: "P-110 shows it" },
    { kind: "preference", ref: "preference:none", title: "No NYCEDC plumbing preferences on file", disposition: "n/a", note: "search_agency_preferences NYCEDC returned none" },
    { kind: "action", ref: "action:12", title: "Confirm meter", disposition: "flag", note: "#733" },
    { kind: "minutes", ref: "minutes:2026-10-14 OAC", title: "Backflow at hydrant", disposition: "finding", note: "#735" },
    { kind: "email", ref: "email:2026-11-06 Dirscherl", title: "Pedestal make", disposition: "finding", note: "#734" },
    { kind: "scope", ref: "scope:ASR 2", title: "Marina utilities", disposition: "clean", note: "in set" },
  ]).results;
  assert.deepEqual(missingRequiredSources(full), []);
  // "Not attempted" with no reason does not count.
  const lazy = full.map((r) => r.kind === "lesson" ? { ...r, disposition: "not attempted", note: "" } : r);
  const m = missingRequiredSources(lazy);
  assert.equal(m.length, 1);
  assert.equal(m[0].source, "lessons");
  assert.match(m[0].problem, /no reason/);
  // The tool reports it.
  const src = read("index.ts");
  assert.match(src, /missingRequiredSources\(/);
  assert.match(src, /recordSourcesMissing/);
  assert.match(src, /Not checked: \$\{sourcesMissing/, "the person running QA sees the gap in doneMessage, not only Claude");
  const skill = read("../../../.claude/skills/qa-coordination-review/SKILL.md");
  assert.match(skill, /recordSourcesMissing/);
});

test("the skill forbids direct database writes and says how to carry results forward", () => {
  // Review #122 (Skyport, 2026-12-02) wrote its checklist by SQL, skipping the
  // connector's citation and record-source checks.
  const skill = read("../../../.claude/skills/qa-coordination-review/SKILL.md");
  assert.match(skill, /Everything goes through those tools, never around them\./);
  assert.match(skill, /Carried forward from #<review id> \(file unchanged\):/);
  assert.match(skill, /never a reason to write to the database directly/);
});

test("get_qa_review reads one review back, filtered by part, item, disposition and kind", async () => {
  const { shapeQaReview } = await import("./qaChecklistResults.ts");
  const row = {
    id: 122, project: "SAPX236010.00", set_name: "Electrical 12-01 + Plumbing 07-21", phase: "CD", kind: "review", status: "complete", run_at: "2026-12-02T20:02:52Z",
    coverage: "Combined E + P re-run", design_narrative: "Scope: ...",
    checklist_results: [
      { itemId: "qa-630", disposition: "finding", note: "#741" }, { itemId: "qa-001", disposition: "clean", note: "Title blocks" },
      { itemId: "qa-218", disposition: "flag", note: "#724" },
    ],
    knowledge_results: [{ kind: "lesson", ref: "lesson:1", title: "x", disposition: "flag", note: "#735" }, { kind: "decision", ref: "minutes:2023-05-16", title: "y", disposition: "partial" }],
    unread_sheets: [],
  };
  const all = shapeQaReview(row);
  assert.equal(all.review.id, 122);
  assert.equal(all.checklist.total, 3);
  assert.deepEqual(all.checklist.counts, { finding: 1, clean: 1, flag: 1 });
  assert.equal(all.designNarrative, "Scope: ...");
  const one = shapeQaReview(row, { parts: ["checklist"], items: ["QA-630"] });
  assert.deepEqual(one.checklist.results.map((r) => r.itemId), ["qa-630"]);
  assert.equal(one.designNarrative, undefined, "only the parts asked for");
  assert.equal(one.checklist.total, 3, "counts describe the whole review even when filtered");
  assert.deepEqual(shapeQaReview(row, { disposition: "Flag" }).checklist.results.map((r) => r.itemId), ["qa-218"]);
  assert.deepEqual(shapeQaReview(row, { parts: ["knowledge"], kind: "decision" }).knowledge.results.map((r) => r.ref), ["minutes:2023-05-16"]);
  assert.equal(shapeQaReview({}).checklist.total, 0, "a review recorded before the columns existed reads as empty");
  const src = read("index.ts");
  assert.match(src, /mcp\.tool\("get_qa_review"/);
  const tool = src.slice(src.indexOf('mcp.tool("get_qa_review"'), src.indexOf("mcp.tool(", src.indexOf('mcp.tool("get_qa_review"') + 10));
  assert.ok(!/sbInsert|sbPatch|sbUpsert|sbDelete/.test(tool), "read-only");
  assert.match(read("../../../.claude/skills/qa-coordination-review/SKILL.md"), /get_qa_review/);
});

// ── partial re-send with a reviewId ──────────────────────────────────────────

test("re-sending some checklist entries keeps the rest", () => {
  const stored = Array.from({ length: 134 }, (_, n) => ({ itemId: `qa-${n}`, disposition: "clean", note: `n${n}` }));
  const { results, counts } = mergeChecklistResults(stored, [
    { itemId: "qa-5", disposition: "finding", note: "#712" },
    { itemId: "qa-new", disposition: "flag" },
  ]);
  assert.equal(results.length, 135);
  assert.deepEqual(results[5], { itemId: "qa-5", disposition: "finding", note: "#712" });
  assert.deepEqual(results[133], stored[133]);
  assert.deepEqual(counts, { clean: 133, finding: 1, flag: 1 });
  assert.equal(mergeChecklistResults(null, stored).results.length, 134);
});

test("re-sending some knowledge entries keeps the rest", () => {
  const stored = [
    { kind: "lesson", ref: "lesson:1", title: "A", disposition: "clean" },
    { kind: "action", ref: "action:2", title: "B", disposition: "flag" },
  ];
  const { results } = mergeKnowledgeResults(stored, [{ kind: "action", ref: "action:2", title: "B", disposition: "clean" }]);
  assert.deepEqual(results.map((r) => [r.ref, r.disposition]), [["lesson:1", "clean"], ["action:2", "clean"]]);
});

test("the tool merges into the stored review", () => {
  const index = read("./index.ts");
  assert.match(index, /mergeChecklistResults\(review\.checklist_results/);
  assert.match(index, /mergeKnowledgeResults\(priorKnowledge/);
});
