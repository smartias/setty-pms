// The review loop read off the item's own stamps (caReviewLoops.js) and the
// Admin console tab that shows it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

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
  assert.match(admin, /\{ key: "reviewloop", label: "[^"]*Review loop" \}/);
  assert.match(admin, /reviewloop: renderReviewLoop/);
  assert.match(admin, /rpc\/pms_ca_review_loops/);
  const tab = admin.slice(admin.indexOf("async function renderReviewLoop"), admin.indexOf("async function renderDriveMap"));
  for (const k of Object.keys(L.KINDS)) assert.doesNotMatch(tab, new RegExp('"' + k + '"'), "the tab keeps no copy of the rules");
  assert.match(tab, /L\.report\(L\.ofType\(state\.reviewLoop, kind\)\)/);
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
  assert.ok(page.includes("L.ofType(state.reviewLoop, kind)"), "the tab filters through the shared rule");
  assert.ok(page.includes(`caReviewLoops.js?v=${L.VERSION}"`), "the page loads this version");
});
