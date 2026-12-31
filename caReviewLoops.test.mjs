// The review loop read off the item's own stamps (caReviewLoops.js) and the
// Admin console tab that shows it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

globalThis.window = globalThis;
await import("./caReviewLoops.js");
const L = globalThis.CaReviewLoops;
const read = (f) => readFileSync(new URL(f, import.meta.url), "utf8");
const now = Date.parse("2026-12-31T12:00:00Z");
const at = (h) => new Date(now - h * 3600000).toISOString();
const kind = (r) => L.classify({ is_open: true, ...r }, now).kind;

test("a review's duration is start to save, and a chat left overnight is not a duration", () => {
  assert.equal(L.classify({ started_at: at(1), saved_at: at(0.9) }, now).runMs, 6 * 60000);
  assert.equal(L.classify({ started_at: at(30), saved_at: at(2) }, now).runMs, null);
  assert.equal(L.classify({ saved_at: at(2) }, now).runMs, null, "no start stamp, no duration");
  assert.equal(L.classify({ started_at: at(1), saved_at: at(2) }, now).runMs, null, "a re-review still running");
});

test("each open loop is named once, by the furthest stage the item reached", () => {
  assert.equal(kind({ started_at: at(1) }), null, "still inside its normal time");
  assert.equal(kind({ started_at: at(5) }), "stalled");
  assert.equal(kind({ started_at: at(5), saved_at: at(48) }), "stalled", "a re-review that never saved");
  assert.equal(kind({ started_at: at(50), saved_at: at(49) }), "not-sent");
  assert.equal(kind({ started_at: at(5), saved_at: at(4) }), null);
  assert.equal(kind({ saved_at: at(24 * 9), emailed_at: at(24 * 8) }), "no-response");
  assert.equal(kind({ saved_at: at(24 * 9), emailed_at: at(24 * 2) }), null, "emailed two days ago");
  assert.equal(kind({ saved_at: at(24 * 4), emailed_at: at(24 * 4), has_response: true }), "not-closed");
  assert.equal(kind({ saved_at: at(24 * 9), has_response: true, ready_at: at(24 * 4) }), "ready-not-closed");
  assert.equal(kind({ saved_at: at(24 * 9), has_response: true, ready_at: at(24) }), null);
  assert.equal(kind({ saved_at: at(24 * 30), is_open: false }), null, "a closed item is a closed loop");
});

test("the report gives the medians and lists the open loops in working order", () => {
  const rows = [
    { started_at: at(100), saved_at: at(99.9), emailed_at: at(98.9), is_open: false, date_closed: at(52).slice(0, 10), review_chars: 9000 },
    { started_at: at(90), saved_at: at(89.8), emailed_at: at(86.8), is_open: true, has_response: true, review_chars: 15000 },
    { started_at: at(80), saved_at: at(79.5), is_open: true },
    { started_at: at(6), is_open: true },
  ];
  const r = L.report(rows, now);
  assert.equal(r.items, 4); assert.equal(r.reviewed, 3); assert.equal(r.timed, 3);
  assert.equal(r.runMedianMin, 12); assert.equal(r.runP90Min, 30);
  assert.equal(r.saveToEmailMedianHours, 2);
  assert.equal(r.reviewCharsMedian, 12000);
  assert.deepEqual(r.open.map((o) => o.kind), ["stalled", "not-sent", "not-closed"]);
  assert.deepEqual(r.counts, { "stalled": 1, "not-sent": 1, "no-response": 0, "not-closed": 1, "ready-not-closed": 0 });
  assert.deepEqual(L.report([], now).runMedianMin, null);
  assert.equal(L.ago(now - 5 * 3600000, now), "5 hours");
  assert.equal(L.ago(now - 30 * 3600000, now), "1 day");
  assert.equal(L.ago(now - 80 * 3600000, now), "3 days");
});

test("the Admin console loads the file at its version and has the tab", () => {
  const admin = read("./SettyAdmin.html"), js = read("./caReviewLoops.js");
  const v = /CA_REVIEW_LOOPS_VERSION = "([^"]+)"/.exec(js)[1];
  assert.ok(admin.includes(`<script src="caReviewLoops.js?v=${v}"></script>`));
  assert.match(admin, /\{ key: "reviewloop", label: "[^"]*Telemetry" \}/);
  assert.match(admin, /reviewloop: renderReviewLoop/);
  assert.match(admin, /rpc\/pms_ca_review_loops/);
  const tab = admin.slice(admin.indexOf("async function renderReviewLoop"), admin.indexOf("async function renderDriveMap"));
  for (const k of Object.keys(L.KINDS)) assert.doesNotMatch(tab, new RegExp('"' + k + '"'), "the tab keeps no copy of the rules");
  assert.match(tab, /L\.report\(L\.ofType\(state\.reviewLoop \|\| \[\], kind\)\)/);
});

test("the migration reads only the record and adds the stalled-review check to the alert", () => {
  const sql = read("./supabase/migrations/20261231100000_ca_review_loops.sql");
  assert.match(sql, /create or replace function public\.pms_ca_review_loops\(p_days integer default 60\)/);
  assert.match(sql, /security invoker/);
  assert.doesNotMatch(sql, /create table/i, "no second record of a review");
  assert.match(sql, /-- 6\) Claude reviews that started and never saved/);
  assert.match(sql, /'ca-reviews-stalled'/);
  assert.match(sql, /having count\(\*\) >= 3/);
  // Checks 1 to 5 are carried over word for word from the last definition.
  const old = read("./supabase/migrations/20261214120000_pms_client_errors.sql");
  const body = (s) => /create or replace function public\.pms_cron_problems\(\)[\s\S]*?\$function\$([\s\S]*?)\$function\$/.exec(s)[1];
  const carried = body(old).slice(0, body(old).lastIndexOf("\n  return out;"));
  assert.ok(body(sql).startsWith(carried), "checks 1 to 5 unchanged");
});

test("RFIs and submittals are both in the report, and can be read one kind at a time", () => {
  const rows = [
    { item_type: "rfi", saved_at: "2026-12-30T10:10:00Z", started_at: "2026-12-30T10:00:00Z" },
    { item_type: "submittal", saved_at: "2026-12-30T10:30:00Z", started_at: "2026-12-30T10:00:00Z" },
    { item_type: "Submittal", saved_at: "2026-12-30T10:50:00Z", started_at: "2026-12-30T10:00:00Z" },
  ];
  assert.deepEqual(L.typeCounts(rows), { all: 3, rfi: 1, submittal: 2 });
  assert.equal(L.ofType(rows, "all").length, 3);
  assert.equal(L.ofType(rows, "nonsense").length, 3, "an unknown pick shows everything");
  assert.equal(L.report(L.ofType(rows, "all")).reviewed, 3);
  assert.equal(L.report(L.ofType(rows, "rfi")).runMedianMin, 10);
  assert.equal(L.report(L.ofType(rows, "submittal")).runMedianMin, 40);
  const page = readFileSync(new URL("./SettyAdmin.html", import.meta.url), "utf8");
  assert.ok(page.includes("L.ofType(state.reviewLoop || [], kind)"), "the tab filters through the shared rule");
  assert.ok(page.includes(`caReviewLoops.js?v=${L.VERSION}"`), "the page loads this version");
});

test("usage: a review's calls become a low and a high, and unsized or shared reviews stay out", () => {
  const U = L.USAGE;
  const r = { calls: 2, sized_calls: 2, chars: 8000, images: 1, reread_chars: 4000, reread_images: 0, review_chars: 4000 };
  const e = L.usageOf(r);
  // answers: 8000/4 + 1 picture; read again: 4000/4; written: 4000/4 x 3 + 2 x 150
  const answers = 2000 + U.imageTokens, reread = 1000, out = 3000 + 300;
  assert.equal(e.answerTokens, answers);
  assert.equal(e.low.tokens, answers + reread + 2 * U.low.fixedTokensPerStep + out);
  const want = (s) => (answers * s.input + (reread + 2 * s.fixedTokensPerStep) * s.cacheRead + out * s.output) / 1e6;
  assert.ok(Math.abs(e.low.dollars - want(U.low)) < 1e-9);
  assert.ok(Math.abs(e.high.dollars - want(U.high)) < 1e-9);
  assert.ok(e.high.dollars > e.low.dollars);
  // A call with no size on record: counted, never priced.
  assert.equal(L.usageOf({ calls: 3, sized_calls: 2, chars: 100 }), null);
  assert.equal(L.usageOf({ calls: 0, sized_calls: 0 }), null);
  const rep = L.usageReport([r, { ...r, calls: 40, sized_calls: 0 }, { ...r, shared_window: true, calls: 500, sized_calls: 500 }]);
  assert.equal(rep.reviews, 3);
  assert.equal(rep.shared, 1);
  assert.equal(rep.sized, 1);
  assert.equal(rep.callsMedian, 21, "the shared review's 500 calls are not in the median");
  assert.equal(rep.dollarsLowMedian, Math.round(want(U.low) * 100) / 100);
  const none = L.usageReport([{ calls: 40, sized_calls: 0 }]);
  assert.equal(none.callsMedian, 40);
  assert.equal(none.dollarsLowMedian, null, "no size on record means no cost shown");
});

test("usage: the function reads, stores nothing, and the tab says it is an estimate", () => {
  const sql = readFileSync(new URL("./supabase/migrations/20261231120000_ca_review_usage.sql", import.meta.url), "utf8");
  assert.match(sql, /security invoker/);
  assert.equal(/\b(insert|update|delete)\s/i.test(sql.replace(/^--.*$/gm, "")), false);
  assert.equal((sql.match(/as materialized/g) || []).length, 3);
  const page = readFileSync(new URL("./SettyAdmin.html", import.meta.url), "utf8");
  assert.ok(page.includes("/rest/v1/rpc/pms_ca_review_usage"));
  assert.ok(page.includes("an estimate, not a bill"));
  assert.ok(page.includes("L.usageReport(L.ofType(state.reviewUsage, kind))"));
});

test("tools: the ones that send the most text come first, and only real problems are marked", () => {
  const rows = [
    { tool: "quiet", calls: 100, failed: 1, empty: 2, repeated: 1, ms_median: 300, ms_p90: 900, sized: 100, chars_avg: 500, chars_max: 900, chars_total: 50000, images: 0 },
    { tool: "big", calls: 10, failed: 0, empty: 0, repeated: 0, ms_median: 2000, ms_p90: 9000, sized: 10, chars_avg: 15000, chars_max: 40000, chars_total: 150000, images: 4 },
    { tool: "broken", calls: 40, failed: 4, empty: 20, repeated: 12, ms_median: 200, ms_p90: 400, sized: 0, chars_avg: null, chars_max: null, chars_total: null, images: 0 },
    { tool: "rare", calls: 2, failed: 2, empty: 0, repeated: 0, ms_median: 100, ms_p90: 100, sized: 0, chars_total: null },
  ];
  const rep = L.toolReport(rows);
  assert.deepEqual(rep.tools.map((o) => o.row.tool), ["big", "quiet", "broken", "rare"]);
  assert.equal(rep.tools[0].share, 0.75);
  assert.deepEqual(rep.tools[0].flags, ["slow"]);
  assert.deepEqual(rep.tools[1].flags, [], "1 failure in 100 is not marked");
  assert.deepEqual(rep.tools[2].flags, ["fails", "empty", "repeated"]);
  assert.deepEqual(rep.tools[3].flags, [], "two calls are too few to mark");
  assert.equal(rep.calls, 152); assert.equal(rep.failed, 7); assert.equal(rep.flagged, 2); assert.equal(rep.sized, true);
  const unsized = L.toolReport([{ tool: "a", calls: 3 }, { tool: "b", calls: 9 }]);
  assert.deepEqual(unsized.tools.map((o) => o.row.tool), ["b", "a"], "by calls until sizes are on record");
  assert.equal(unsized.sized, false); assert.equal(unsized.tools[0].share, null);
  for (const f of Object.keys(L.TOOL_FLAGS)) assert.ok(L.TOOL_FLAGS[f]);
});

test("tools: the function returns counts only", () => {
  const sql = readFileSync(new URL("./supabase/migrations/20261231130000_mcp_tool_usage.sql", import.meta.url), "utf8");
  const code = sql.replace(/^--.*$/gm, "");
  assert.match(code, /security invoker/);
  const cols = /returns table \(([\s\S]*?)\)\s*language/.exec(code)[1];
  assert.equal(/email|project|query|detail/.test(cols), false, "no person, project or question in what it returns");
  assert.equal(/\b(insert|update|delete)\s/i.test(code), false);
  const page = readFileSync(new URL("./SettyAdmin.html", import.meta.url), "utf8");
  assert.ok(page.includes("/rest/v1/rpc/pms_mcp_tool_usage"));
  assert.ok(page.includes("L.toolReport(state.toolUsage)"));
});

test("skills: counted by the tool only they use, never guessed", () => {
  const rows = [
    { tool: "get_ca_review_packet", calls: 225, sessions: 64, people: 15 },
    { tool: "save_ca_review", calls: 137, sessions: 34, people: 5 },
    { tool: "file_meeting_minutes", calls: 3, sessions: 3, people: 2 },
    { tool: "find_document", calls: 975, sessions: 300, people: 20 },
  ];
  const rep = L.skillReport(rows);
  assert.equal(rep[0].skill, "submittal-rfi-review");
  assert.equal(rep[0].sessions, 64); assert.equal(rep[0].people, 15);
  assert.equal(rep[0].start.calls, 225); assert.equal(rep[0].save.calls, 137);
  assert.equal(rep[1].skill, "meeting-minutes");
  const qa = rep.find((s) => s.skill === "pms-checker");
  assert.equal(qa.used, false, "no calls of its tools means not used, not a guess");
  // Every skill in the repo is either counted by its own tool or named as not countable.
  const dirs = readdirSync(new URL("./.claude/skills/", import.meta.url), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  const known = new Set([...L.WORK.map((w) => w.skill).filter(Boolean), ...L.UNSEEN_SKILLS]);
  for (const d of dirs) assert.ok(known.has(d), d + " is in WORK or UNSEEN_SKILLS");
  // A marker tool belongs to one line only, and exists in the connector.
  const index = readFileSync(new URL("./supabase/functions/pms-mcp/index.ts", import.meta.url), "utf8");
  const tools = L.WORK.flatMap((w) => [w.start, w.save].filter(Boolean));
  assert.equal(new Set(tools).size, tools.length);
  for (const t of tools) assert.ok(index.includes(`"${t}"`), t + " is a connector tool");
  const sql = readFileSync(new URL("./supabase/migrations/20261231130000_mcp_tool_usage.sql", import.meta.url), "utf8");
  assert.match(sql, /people integer, sessions integer/);
});

test("add-in: actions in plain words, busiest first, an unknown one kept", () => {
  const rows = [
    { operation: "rfi-new", uses: 12, people: 3, failed: 0, partial: 1, ms_median: 6500, ms_p90: 7700, newest_version: "2026-12-23-a" },
    { operation: "email-autolog", uses: 3327, people: 29, failed: 26, partial: 0, ms_median: 885, ms_p90: 2963, newest_version: "2026-12-30-b" },
    { operation: "attachment-backfill", uses: 98, people: 36, failed: 1, partial: 0, ms_median: 1060, ms_p90: 60296, newest_version: "2026-12-30-b" },
    { operation: "email-sp", uses: 62, people: 5, failed: 4, partial: 4, ms_median: 6120, ms_p90: 12992 },
    { operation: "something-new", uses: 2, people: 1, failed: 2 },
  ];
  const rep = L.addinReport(rows);
  assert.deepEqual(rep.ops.map((o) => o.row.operation), ["email-autolog", "attachment-backfill", "email-sp", "rfi-new", "something-new"]);
  assert.equal(rep.ops[0].label, "Email filed to a project automatically");
  assert.deepEqual(rep.ops[0].flags, [], "26 of 3,327 is under the line");
  assert.deepEqual(rep.ops[1].flags, ["slow"]);
  assert.deepEqual(rep.ops[2].flags, ["fails"]);
  assert.equal(rep.ops[4].label, "something-new");
  assert.deepEqual(rep.ops[4].flags, [], "two uses are too few to mark");
  assert.equal(rep.uses, 3501); assert.equal(rep.failed, 33); assert.equal(rep.people, 36);
  assert.equal(rep.newestVersion, "2026-12-30-b");
  const sql = readFileSync(new URL("./supabase/migrations/20261231140000_addin_usage.sql", import.meta.url), "utf8").replace(/^--.*$/gm, "");
  assert.match(sql, /security invoker/);
  const cols = /returns table \(([\s\S]*?)\)\s*language/.exec(sql)[1];
  assert.equal(/email|project|msg|detail|error/.test(cols), false, "counts only");
  const page = readFileSync(new URL("./SettyAdmin.html", import.meta.url), "utf8");
  assert.ok(page.includes("/rest/v1/rpc/pms_addin_usage") && page.includes("L.addinReport(state.addinUsage)"));
});

test("tool cost: one typical answer, low to high, and times the calls", () => {
  const U = L.USAGE;
  assert.equal(L.toolCost({ tool: "a", calls: 9 }), null);
  const c = L.toolCost({ tool: "read_document", calls: 100, sized: 10, chars_avg: 20000, images: 5 });
  const tokens = 20000 / U.charsPerToken + 0.5 * U.imageTokens;
  assert.equal(c.tokens, Math.round(tokens));
  assert.ok(Math.abs(c.low - tokens * (U.low.input + U.rereadStepsLow * U.low.cacheRead) / 1e6) < 1e-12);
  assert.ok(Math.abs(c.high - tokens * (U.high.input + U.rereadStepsHigh * U.high.cacheRead) / 1e6) < 1e-12);
  assert.ok(c.low < c.high);
  assert.ok(Math.abs(c.periodHigh - c.high * 100) < 1e-9);
  const rep = L.toolReport([{ tool: "a", calls: 3 }, { tool: "b", calls: 2, sized: 2, chars_avg: 400, chars_total: 800 }]);
  assert.equal(rep.tools[0].row.tool, "b");
  assert.ok(rep.tools[0].cost && rep.tools[1].cost === null);
  const page = readFileSync(new URL("./SettyAdmin.html", import.meta.url), "utf8");
  assert.match(page, /Rough cost<\/th>/);
  assert.match(page, /It is not a bill/);
});

test("cost per day and month: by kind of work, with and without the heaviest user", () => {
  const U = L.USAGE;
  assert.ok(L.usageMarkers().includes("get_ca_review_packet") && L.usageMarkers().includes("save_scope_record"));
  assert.equal(new Set(L.usageMarkers()).size, L.usageMarkers().length);
  assert.equal(L.workOfMarker("save_ca_review").skill, "submittal-rfi-review");
  assert.equal(L.workOfMarker(null), null);
  assert.equal(L.workOfMarker("read_document"), null);
  const row = (day, marker, heaviest, calls) => ({ day, marker, heaviest, calls, sized_calls: 0, chars: calls * 8000, images: 0,
    reread_low_chars: calls * 8000 * 5, reread_low_images: 0, reread_high_chars: calls * 8000 * 20, reread_high_images: 0 });
  const rep = L.dailyReport([row("2026-12-01", "get_ca_review_packet", true, 60), row("2026-12-01", "save_ca_review", false, 10),
    row("2026-12-02", null, false, 30), row("2026-12-02", "record_qa_findings", true, 20)], 30);
  assert.equal(rep.all.calls, 120);
  assert.deepEqual(rep.work.map((g) => g.label), ["RFI and submittal review", "PMS Checker (QA review)", L.OTHER_WORK]);
  assert.equal(rep.work[0].calls, 70, "start and save tools are one kind of work");
  assert.equal(rep.work[0].skill, "submittal-rfi-review");
  const one = L.groupCost(row("d", null, false, 120));
  const tokens = 120 * 8000 / U.charsPerToken;
  const low = (tokens * U.low.input + (tokens * 5 + 120 * U.low.fixedTokensPerStep) * U.low.cacheRead + 120 * U.outputTokensPerCall * U.low.output) / 1e6;
  assert.ok(Math.abs(one.low - low) < 1e-9);
  assert.ok(Math.abs(rep.all.period.low - low) < 1e-9, "the parts add up to the whole");
  assert.ok(Math.abs(rep.all.perDay.low - low / 30) < 1e-9);
  assert.ok(Math.abs(rep.all.perMonth.high - rep.all.perDay.high * 30) < 1e-9);
  assert.ok(rep.all.period.low < rep.all.period.high);
  assert.equal(rep.all.daysUsed, 2);
  assert.equal(rep.all.busiest.day, "2026-12-01");
  assert.ok(Math.abs(rep.heaviestShare - 80 / 120) < 1e-9);
  assert.equal(rep.rest.calls, 40, "everyone but the person with the most calls");
  assert.equal(L.dailyReport([row("d", null, true, 1), row("d", null, false, 9)], 30).rest, null, "no second row when nobody stands out");
  assert.equal(L.dailyReport([], 30).all.calls, 0);
  const sql = readFileSync(new URL("./supabase/migrations/20261231160000_mcp_usage_daily.sql", import.meta.url), "utf8").replace(/^--.*$/gm, "");
  assert.match(sql, /security invoker/);
  const cols = /returns table \(([\s\S]*?)\)\s*language/.exec(sql)[1];
  assert.equal(/email|who|project|query|detail/.test(cols), false, "counts only");
  const page = readFileSync(new URL("./SettyAdmin.html", import.meta.url), "utf8");
  assert.ok(page.includes("/rest/v1/rpc/pms_mcp_usage_daily") && page.includes("L.dailyReport(state.usageDaily, days)"));
  assert.match(page, /Rough cost per day and per month/);
  assert.ok(page.includes(`caReviewLoops.js?v=${L.VERSION}`));
});

test("usage totals are added up in the database, not from fetched rows", () => {
  const page = readFileSync(new URL("./SettyAdmin.html", import.meta.url), "utf8");
  assert.ok(page.includes("/rest/v1/rpc/pms_mcp_audit_summary"));
  assert.ok(!/pms_mcp_telemetry\?[^"]*limit=1000/.test(page));
});

test("the Telemetry overview ignores the RFI / submittal pick", () => {
  const page = readFileSync(new URL("./SettyAdmin.html", import.meta.url), "utf8");
  const overview = page.slice(page.indexOf("// Overview: the headline numbers"), page.indexOf("const body = {", page.indexOf("// Overview: the headline numbers")));
  assert.ok(overview.includes("L.report(state.reviewLoop || [])"));
  assert.doesNotMatch(overview, /\brep\.(reviewed|open)/);
});
