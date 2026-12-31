// Tests for caItems.ts: how search_rfis_submittals classifies a query for the
// search_ca_items RPC, builds its arguments, maps rows back, and summarises a
// reconcile pass. The SQL side is covered by supabase/ca-items-local-test.sql.
import { strict as assert } from "node:assert";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  classifyCaQuery, buildCaSearchArgs, caRowToItem, trimCaSearchRows, CA_LIST_SNIPPET, CA_LINK_NOTE, caTotalOf, caMeaningOnlyNote, CA_MEANING_ONLY_NOTE, clampCaLimit, summarizeReconcile,
  vectorLiteral, isEmbedding, summarizeEmbedRun, runEmbedPass, emailEmbedStoreRow, emailEmbedLabel,
  CA_SEARCH_DEFAULT_LIMIT, CA_SEARCH_MAX_LIMIT, CA_EMBED_DIMS, CA_MIN_SIMILARITY,
} from "./caItems.ts";

test("an item-number token is a number query, with the type the prefix implies", () => {
  assert.deepEqual(classifyCaQuery("RFI-012"), { number: "RFI-012", typeHint: "rfi" });
  assert.deepEqual(classifyCaQuery("rfi 12"), { number: "rfi 12", typeHint: "rfi" });
  assert.deepEqual(classifyCaQuery("R-7"), { number: "R-7", typeHint: "rfi" });
  assert.deepEqual(classifyCaQuery("SUB-004"), { number: "SUB-004", typeHint: "submittal" });
  assert.deepEqual(classifyCaQuery("Submittal #4"), { number: "Submittal #4", typeHint: "submittal" });
  assert.deepEqual(classifyCaQuery("SUB-004.1"), { number: "SUB-004.1", typeHint: "submittal" });
  assert.deepEqual(classifyCaQuery("012"), { number: "012" }, "a bare number has no type hint");
  assert.deepEqual(classifyCaQuery("  12  "), { number: "12" });
});

test("a spec section is a spec query, as digits, whatever the separators", () => {
  assert.deepEqual(classifyCaQuery("23 09 23"), { spec: "230923" });
  assert.deepEqual(classifyCaQuery("23-09-23"), { spec: "230923" });
  assert.deepEqual(classifyCaQuery("230923"), { spec: "230923" });
  assert.deepEqual(classifyCaQuery("23 09 23.13"), { spec: "23092313" });
});

test("everything else is prose; sheet and equipment tags are not item numbers", () => {
  assert.deepEqual(classifyCaQuery("fire smoke damper"), { text: "fire smoke damper" });
  assert.deepEqual(classifyCaQuery("M-401"), { text: "M-401" });
  assert.deepEqual(classifyCaQuery("AHU-3"), { text: "AHU-3" });
  assert.deepEqual(classifyCaQuery("RFI-012 damper"), { text: "RFI-012 damper" });
  assert.deepEqual(classifyCaQuery("  chiller   piping "), { text: "chiller piping" }, "whitespace collapses");
  assert.deepEqual(classifyCaQuery(""), {});
  assert.deepEqual(classifyCaQuery(undefined), {});
  assert.deepEqual(classifyCaQuery(null), {});
});

test("the limit clamps like the tool always has", () => {
  assert.equal(clampCaLimit(undefined), CA_SEARCH_DEFAULT_LIMIT);
  assert.equal(clampCaLimit(NaN), CA_SEARCH_DEFAULT_LIMIT);
  assert.equal(clampCaLimit(0), 1);
  assert.equal(clampCaLimit(-5), 1);
  assert.equal(clampCaLimit(7.9), 7);
  assert.equal(clampCaLimit(1000), CA_SEARCH_MAX_LIMIT);
});

test("RPC arguments: one query shape, filters passed through, type hint only when none given", () => {
  const { args, mode } = buildCaSearchArgs({ query: "RFI-012", rowIds: ["p1", "p2", "p1", ""], openOnly: true, limit: 5 });
  assert.equal(mode, "number");
  assert.deepEqual(args, {
    p_row_ids: ["p1", "p2"], p_text: null, p_number: "RFI-012", p_spec: null, p_type: "rfi",
    p_status: null, p_discipline: null, p_open_only: true, p_limit: 5,
  });

  const explicit = buildCaSearchArgs({ query: "RFI-012", rowIds: ["p1"], type: "submittal" });
  assert.equal(explicit.args.p_type, "submittal", "an explicit type wins over the prefix");

  const prose = buildCaSearchArgs({ query: "dampers", rowIds: ["p1"], status: " Open ", discipline: "Mechanical" });
  assert.equal(prose.mode, "text");
  assert.equal(prose.args.p_text, "dampers");
  assert.equal(prose.args.p_status, "Open", "filters are trimmed");
  assert.equal(prose.args.p_discipline, "Mechanical");
  assert.equal(prose.args.p_open_only, false);
  assert.equal(prose.args.p_limit, CA_SEARCH_DEFAULT_LIMIT);

  const spec = buildCaSearchArgs({ query: "23 09 23", rowIds: ["p1"] });
  assert.equal(spec.mode, "spec");
  assert.equal(spec.args.p_spec, "230923");

  const list = buildCaSearchArgs({ rowIds: ["p1"] });
  assert.equal(list.mode, "list");
  assert.equal(list.args.p_text, null);
  assert.equal(list.args.p_number, null);
  assert.equal(list.args.p_spec, null);

  assert.deepEqual(buildCaSearchArgs({ rowIds: [] }).args.p_row_ids, [], "no visible projects sends an empty list, never null");
});

const ROW = {
  project_row_id: "row-1", project_number: "24-0117", item_type: "rfi", item_id: "r1",
  number: "RFI-001", subject: "Fire smoke damper", discipline: "Mechanical", spec_section: null,
  status: "Closed", is_open: false, date_received: "2026-09-01", due_date: "2026-09-08",
  date_closed: "2026-09-05", link_count: 1, has_ai_review: true, rank: 0.123456, snippet: "Use a [damper]",
};

test("a row maps to the keys the in-memory path has always returned", () => {
  const item = caRowToItem(ROW, true);
  assert.deepEqual(item, {
    project: "24-0117", type: "rfi", number: "RFI-001", subject: "Fire smoke damper",
    discipline: "Mechanical", specSection: undefined, status: "Closed",
    dueDate: "2026-09-08", received: "2026-09-01", closed: "2026-09-05",
    snippet: "Use a [damper]", rank: 0.123,
    linkCount: 1, linkNote: "Has linked items — read_rfi_submittal shows them.",
    aiReviewed: true,
  });
  const listed = caRowToItem({ ...ROW, project_number: null, subject: "  ", link_count: 0, has_ai_review: false, rank: 0 }, false);
  assert.equal(listed.project, "row-1", "a project without a number falls back to the row id");
  assert.equal(listed.subject, "—");
  assert.equal("rank" in listed, false, "no rank on a plain listing");
  assert.equal("linkCount" in listed, false);
  assert.equal("aiReviewed" in listed, false);
});

test("a reconcile pass is summarised with the projects that needed repair and the failures", () => {
  const s = summarizeReconcile([
    { project_row_id: "a", written: 0, error: null },
    { project_row_id: "b", written: 3, error: null },
    { project_row_id: "c", written: -1, error: "23502: null value" },
  ]);
  assert.deepEqual(s, { projects: 3, written: 3, repaired: ["b"], failed: [{ project: "c", error: "23502: null value" }] });
  assert.deepEqual(summarizeReconcile(null), { projects: 0, written: 0, repaired: [], failed: [] });
});

test("the total comes off the first row and is null when the rows carry none", () => {
  assert.equal(caTotalOf([{ total: 46 }, { total: 46 }]), 46);
  assert.equal(caTotalOf([{ total: "2879" }]), 2879, "PostgREST sends bigint as a string");
  assert.equal(caTotalOf([{}]), null, "an older function without the column");
  assert.equal(caTotalOf([]), null);
  assert.equal(caTotalOf(null), null);
  assert.equal(caTotalOf([{ total: "x" }]), null);
});

const UNIT = new Float32Array(CA_EMBED_DIMS); UNIT[0] = 1;

test("an embedding is trusted only with the column's shape", () => {
  assert.equal(isEmbedding(UNIT), true);
  assert.equal(isEmbedding(Array.from(UNIT)), true);
  assert.equal(isEmbedding(new Float32Array(CA_EMBED_DIMS - 1)), false, "wrong length");
  assert.equal(isEmbedding(null), false);
  assert.equal(isEmbedding("[1,2]"), false);
  const nan = Array.from(UNIT); nan[5] = NaN;
  assert.equal(isEmbedding(nan), false, "NaN");
});

test("the vector literal is what PostgREST expects", () => {
  assert.equal(vectorLiteral([0.5, 1, -0.25]), "[0.5,1,-0.25]");
  assert.equal(vectorLiteral(new Float32Array([1, 0])), "[1,0]");
  assert.equal(vectorLiteral(UNIT).split(",").length, CA_EMBED_DIMS);
});

test("an embedding turns a prose query into hybrid mode, and nothing else", () => {
  const prose = buildCaSearchArgs({ query: "damper pushback", rowIds: ["p1"], embedding: UNIT });
  assert.equal(prose.mode, "hybrid");
  assert.equal(prose.args.p_text, "damper pushback");
  assert.equal(prose.args.p_embedding, vectorLiteral(UNIT));
  assert.equal(prose.args.p_min_similarity, CA_MIN_SIMILARITY);

  const floor = buildCaSearchArgs({ query: "damper", rowIds: ["p1"], embedding: UNIT, minSimilarity: 0.6 });
  assert.equal(floor.args.p_min_similarity, 0.6);
  const badFloor = buildCaSearchArgs({ query: "damper", rowIds: ["p1"], embedding: UNIT, minSimilarity: 7 });
  assert.equal(badFloor.args.p_min_similarity, CA_MIN_SIMILARITY, "an out-of-range floor falls back to the default");

  for (const query of ["RFI-012", "23 09 23", "", undefined]) {
    const r = buildCaSearchArgs({ query, rowIds: ["p1"], embedding: UNIT });
    assert.notEqual(r.mode, "hybrid", `no hybrid for ${JSON.stringify(query)}`);
    assert.equal("p_embedding" in r.args, false, `no embedding sent for ${JSON.stringify(query)}`);
  }
  const malformed = buildCaSearchArgs({ query: "damper", rowIds: ["p1"], embedding: [1, 2, 3] });
  assert.equal(malformed.mode, "text", "a malformed embedding is dropped, not sent");
  assert.equal("p_embedding" in malformed.args, false);
});

test("an embed run is summarised with its budget flag", () => {
  assert.deepEqual(summarizeEmbedRun({ queued: 200, embedded: 198, failed: 2, batches: 1, ms: 1234.6 }),
    { queued: 200, embedded: 198, failed: 2, batches: 1, ms: 1235 });
  const early = summarizeEmbedRun({ queued: 400, embedded: 200, failed: 0, batches: 1, ms: 25000, stoppedEarly: true });
  assert.equal(early.stoppedEarly, true);
  assert.match(String(early.note), /next call/);
});

// ── the embed pass ───────────────────────────────────────────────────────────
// A fake queue of rows plus a fake clock; `embed` returns a unit vector so the
// store sees exactly what the route would send.
function embedHarness(total, { clockStep = 0, failIds = [], storeSkips = 0, embedThrows = false } = {}) {
  const queue = Array.from({ length: total }, (_, i) => ({ project_row_id: "p", item_type: "rfi", item_id: "r" + i, embed_text: "text " + i, embed_hash: "h" + i }));
  let t = 0;
  const stores = [];
  const opts = {
    maxRows: 1000, fetchSize: 10, storeEvery: 5, budgetMs: 1500,
    now: () => t,
    fetchRows: async (limit) => queue.splice(0, limit),
    embed: async (text) => {
      t += clockStep;
      const id = "r" + text.slice(5);
      if (embedThrows || failIds.includes(id)) throw new Error("model down");
      return UNIT;
    },
    store: async (rows) => { stores.push(rows.map((r) => r.item_id)); return Math.max(0, rows.length - storeSkips); },
    log: () => {},
  };
  return { opts, stores };
}

test("the embed pass stores in small groups and flushes the tail", async () => {
  const h = embedHarness(23);
  const out = await runEmbedPass(h.opts);
  assert.equal(out.queued, 23);
  assert.equal(out.embedded, 23);
  assert.equal(out.failed, 0);
  assert.deepEqual(h.stores.map((g) => g.length), [5, 5, 5, 5, 3], "five per write, the remainder at the end");
  assert.equal(out.batches, 5);
  assert.equal(out.stoppedEarly, undefined, "a drained queue is not an early stop");
});

test("the embed pass stops at the deadline and keeps what it already embedded", async () => {
  const h = embedHarness(100, { clockStep: 100 });   // 100 ms per row against a 1500 ms budget
  const out = await runEmbedPass(h.opts);
  assert.equal(out.stoppedEarly, true);
  assert.ok(out.embedded >= 15 && out.embedded <= 16, `embedded ${out.embedded}`);
  assert.equal(out.embedded, h.stores.flat().length, "everything embedded before the deadline was written");
  assert.match(String(out.note), /next call/);
});

test("the embed pass respects maxRows", async () => {
  const h = embedHarness(100);
  const out = await runEmbedPass({ ...h.opts, maxRows: 20 });
  assert.equal(out.queued, 20);
  assert.equal(out.embedded, 20);
});

test("a batch with no successes stops the pass instead of draining the queue through a dead model", async () => {
  const h = embedHarness(50, { embedThrows: true });
  const out = await runEmbedPass(h.opts);
  assert.equal(out.queued, 10, "one fetch, then stop");
  assert.equal(out.failed, 10);
  assert.equal(out.embedded, 0);
  assert.deepEqual(h.stores, []);
});

test("a single bad row is counted and skipped; a store that skips a moved row counts it as failed", async () => {
  const h = embedHarness(7, { failIds: ["r3"], storeSkips: 1 });
  const out = await runEmbedPass(h.opts);
  assert.equal(out.queued, 7);
  assert.equal(out.failed, 1 + 2, "one embed failure, plus one skipped row per store write (two writes)");
  assert.equal(out.embedded, 6 - 2);
  assert.deepEqual(h.stores.map((g) => g.length), [5, 1]);
});

test("the embed pass can store email rows: record_id, hash and vector, nothing else", async () => {
  const queue = [
    { record_id: "e1", embed_text: "chiller disconnect", embed_hash: "h1" },
    { record_id: "e2", embed_text: "", embed_hash: "h2" },
  ];
  const stores = []; const logs = [];
  const out = await runEmbedPass({
    maxRows: 10, fetchSize: 10, storeEvery: 5, budgetMs: 1500, now: () => 0,
    fetchRows: async (limit) => queue.splice(0, limit),
    embed: async (text) => { if (!text) throw new Error("empty"); return UNIT; },
    store: async (rows) => { stores.push(rows); return rows.length; },
    storeRow: emailEmbedStoreRow, label: emailEmbedLabel, log: (m) => logs.push(m),
  });
  assert.equal(out.queued, 2); assert.equal(out.embedded, 1); assert.equal(out.failed, 1);
  assert.equal(stores.length, 1);
  assert.deepEqual(Object.keys(stores[0][0]).sort(), ["embed_hash", "embedding", "record_id"]);
  assert.equal(stores[0][0].record_id, "e1"); assert.equal(stores[0][0].embed_hash, "h1");
  assert.match(stores[0][0].embedding, /^\[1,0,0,/);
  assert.match(logs[0], /^embed failed for email e2: empty/);
});

test("without storeRow the embed pass still sends the CA shape", async () => {
  const h = embedHarness(1);
  const stores = [];
  await runEmbedPass({ ...h.opts, store: async (rows) => { stores.push(rows); return rows.length; } });
  assert.deepEqual(Object.keys(stores[0][0]).sort(), ["embed_hash", "embedding", "item_id", "item_type", "project_row_id"]);
});

test("a row found by meaning carries its similarity, and says when no word matched", () => {
  const byMeaning = caRowToItem({ ...ROW, similarity: 0.83456, keyword_hit: false }, true);
  assert.equal(byMeaning.similarity, 0.835);
  assert.equal(byMeaning.keywordHit, false);
  const both = caRowToItem({ ...ROW, similarity: 0.9, keyword_hit: true }, true);
  assert.equal(both.similarity, 0.9);
  assert.equal("keywordHit" in both, false, "said only when false");
  const wordsOnly = caRowToItem({ ...ROW, similarity: null, keyword_hit: true }, true);
  assert.equal("similarity" in wordsOnly, false);
  const listed = caRowToItem({ ...ROW, similarity: null, keyword_hit: true }, false);
  assert.equal("similarity" in listed, false);
  assert.equal("keywordHit" in listed, false);
  const older = caRowToItem(ROW, true);
  assert.equal("similarity" in older, false, "the older function's rows are unchanged");
  assert.equal("keywordHit" in older, false);
});

test("an answer with no word match says the rows are only the closest by meaning", () => {
  const none = [{ keyword_hit: false }, { keyword_hit: false }];
  assert.equal(caMeaningOnlyNote(none, "hybrid"), CA_MEANING_ONLY_NOTE);
  assert.equal(caMeaningOnlyNote([{ keyword_hit: false }, { keyword_hit: true }], "hybrid"), null);
  assert.equal(caMeaningOnlyNote(none, "text"), null, "keyword-only search never claims a meaning match");
  assert.equal(caMeaningOnlyNote(none, "list"), null);
  assert.equal(caMeaningOnlyNote([], "hybrid"), null);
  assert.equal(caMeaningOnlyNote([{}, {}], "hybrid"), null, "rows from the older function carry no flag");
  assert.equal(caMeaningOnlyNote(null, "hybrid"), null);
});

test("20261124190000 adds similarity and keyword_hit to search_ca_items and changes nothing else", () => {
  const read = (f) => readFileSync(new URL("../../migrations/" + f, import.meta.url), "utf8");
  const mig = read("20261124190000_search_ca_items_similarity.sql");
  const body = (sql) => sql.slice(sql.indexOf("create function public.search_ca_items("), sql.indexOf("to service_role;", sql.indexOf("create function public.search_ca_items(")));
  const was = body(read("20261017150000_ca_items_embeddings.sql"));
  const now = body(mig)
    .replace("total bigint,\n  similarity real, keyword_hit boolean\n)", "total bigint\n)")
    .replace("as total,\n    f.similarity,\n    (f.lex_ix is not null) as keyword_hit\n", "as total\n");
  assert.equal(now, was, "apart from the two columns the function is the one already in production");
  assert.ok(mig.includes("drop function if exists public.search_ca_items(text[], text, text, text, text, text, text, boolean, integer, extensions.vector, real);"));
  assert.ok(/from public, anon, authenticated;\s+grant execute on function public\.search_ca_items\([^)]*\)\s+to service_role;/.test(mig), "grants are repeated after the drop");
  assert.ok(!mig.includes("\r"), "migrations are LF");
});

test("the meaning cut-off sits between the measured off-topic and on-topic scores", () => {
  // 2026-11-24, firm-wide: best rows of four off-topic questions, and the
  // sixth-best rows of five real ones.
  const offTopicBest = [0.774, 0.799, 0.807, 0.797];
  const onTopicSixth = [0.848, 0.852, 0.856, 0.849, 0.858];
  assert.ok(offTopicBest.every((x) => x < CA_MIN_SIMILARITY), "off-topic questions return nothing by meaning");
  assert.ok(onTopicSixth.every((x) => x >= CA_MIN_SIMILARITY), "real questions keep their rows");
  assert.equal(buildCaSearchArgs({ query: "radiator hookup question", rowIds: ["r"], embedding: new Array(CA_EMBED_DIMS).fill(0.1) }).args.p_min_similarity, 0.82);
});

test("the search answer says each thing once, and a plain list carries a short snippet", () => {
  const long = "The contractor asks whether the fire smoke damper at the corridor wall may be relocated. ".repeat(4);
  const row = caRowToItem({ ...ROW, date_closed: null, due_date: null, snippet: long }, true);
  const plain = caRowToItem({ ...ROW, link_count: 0, has_ai_review: false, discipline: null, snippet: "Short" }, false);
  const asked = trimCaSearchRows([row, plain], false);
  assert.equal(asked.linkNote, CA_LINK_NOTE, "the note about linked items is said once");
  assert.equal("linkNote" in asked.items[0], false);
  assert.equal(asked.items[0].linkCount, 1, "the row still says it has links");
  assert.equal("closed" in asked.items[0], false, "a field with no value is left out");
  assert.equal("dueDate" in asked.items[0], false);
  assert.equal("specSection" in asked.items[0], false);
  assert.equal(asked.items[0].snippet, long.slice(0, 300), "a row found by a question keeps its whole snippet");
  assert.equal(asked.items[0].rank, 0.123);
  assert.equal(asked.items[0].aiReviewed, true);
  assert.deepEqual(Object.keys(asked.items[1]), ["project", "type", "number", "subject", "status", "dueDate", "received", "closed", "snippet"]);
  const listed = trimCaSearchRows([row, plain], true);
  assert.equal(listed.items[0].snippet, long.slice(0, CA_LIST_SNIPPET).trimEnd() + "…");
  assert.equal(listed.items[1].snippet, "Short");
  assert.equal("linkNote" in trimCaSearchRows([plain], true), false, "no note when no row has links");
  assert.deepEqual(trimCaSearchRows([{ type: "rfi", possibleDuplicateOf: "RFI-2", keywordHit: false }], false).items[0],
    { type: "rfi", possibleDuplicateOf: "RFI-2", keywordHit: false }, "flags, false included, are kept");
  const before = JSON.stringify([row, row, plain]).length, after = JSON.stringify(listed).length + JSON.stringify(trimCaSearchRows([row], true).items[0]).length;
  assert.ok(after < before * 0.7, "a list is at least 30% smaller");
});
