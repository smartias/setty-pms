// The risk level a Claude review saves is shown, not computed, by the pages.
//   node --test caRiskChip.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const pms = readFileSync(new URL("SettyPMS.html", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const tracker = readFileSync(new URL("RFISubmittalSync_Preview.html", import.meta.url), "utf8");
const fn = (src, name) => { const i = src.indexOf("function " + name + "("); assert.ok(i >= 0, name); let d = 0, j = src.indexOf("{", src.indexOf(")", i)); const s = j; for (; j < src.length; j++) { if (src[j] === "{") d++; else if (src[j] === "}" && --d === 0) break; } return src.slice(i, j + 1); };

test("caRiskOf reads a saved level and ignores anything else", () => {
  const style = /const CA_RISK_STYLE = \{[\s\S]*?\n\};/.exec(pms)[0];
  const caRiskOf = new Function(style + fn(pms, "caRiskOf") + "; return caRiskOf;")();
  assert.equal(caRiskOf(null), null);
  assert.equal(caRiskOf({}), null, "a review saved before the level existed");
  assert.equal(caRiskOf({ risk: { level: "urgent" } }), null);
  const r = caRiskOf({ risk: { level: "high", reasons: ["2 cost red flags", "", null] } });
  assert.deepEqual([r.level, r.label, r.reasons], ["high", "High risk", ["2 cost red flags"]]);
  assert.equal(caRiskOf({ risk: { level: "low" } }).label, "Routine");
});

test("the list and the panel show every level, and neither page rates", () => {
  const chip = fn(pms, "CaRiskChip");
  assert.doesNotMatch(chip, /r\.level === "low"/, "green shows too");
  assert.match(fn(pms, "AiReviewMark"), /<CaRiskChip ai=\{item && item\.aiReview\} quiet \/>/);
  // The chip stays on a high-risk row while a re-review is waiting, not only when the review is ready.
  assert.match(fn(pms, "AiReviewMark"), /st\.state === "ready" \|\| \(caRiskOf\(item && item\.aiReview\) \|\| \{\}\)\.loud\)/);
  assert.match(pms, /🤖 Claude review<\/span>\n\s*<CaRiskChip ai=\{ai\} \/>/);
  assert.match(tracker, /🤖 Claude review<\/strong>\$\{caRiskChipHtml\(ai\)\}/);
  assert.match(fn(tracker, "caRiskChipHtml"), /esc\(/, "the reasons are escaped");
  for (const src of [pms, tracker]) assert.doesNotMatch(src, /rateCaRisk|caRiskSignals/, "the level comes from the connector");
});

test("critical and high stand out: a heavier chip with a warning sign and a banner with the reasons", () => {
  const chip = fn(pms, "CaRiskChip");
  assert.match(chip, /fontWeight: high \? 800 : 700/);
  assert.match(chip, /high \? "⚠ " : ""/);
  const why = fn(pms, "CaRiskReasons");
  assert.match(why, /if \(!r\.loud\) return/, "the lower levels stay a quiet line");
  assert.match(why, /role="alert"/);
  assert.match(why, /r\.reasons\.map/);
  assert.match(pms, /<CaRiskReasons ai=\{ai\} \/>/);
  const banner = fn(tracker, "caRiskBannerHtml");
  assert.match(banner, /if\(!st\|\|!st\[2\]\) return ""/);
  assert.match(banner, /esc\(x\)/, "the reasons are escaped");
  assert.match(tracker, /h\+=caRiskBannerHtml\(ai\);/);
});

test("an open critical item tints its whole list row; nothing else does", () => {
  const style = /const CA_RISK_STYLE = \{[\s\S]*?\n\};/.exec(pms)[0];
  const caRiskRow = new Function("caIsOpenStatus", style + fn(pms, "caRiskOf") + fn(pms, "caRiskRow") + "; return caRiskRow;")((isRFI, st) => st === "Open");
  const high = { status: "Open", aiReview: { risk: { level: "critical", reasons: ["1 life-safety red flag"] } } };
  const row = caRiskRow(high, true);
  assert.match(row.background, /rgba\(/);
  assert.match(row.edge, /^inset 5px 0 0 /);
  assert.match(row.title, /Critical: 1 life-safety red flag/);
  assert.equal(caRiskRow({ ...high, status: "Closed" }, true), null, "a closed item is not tinted");
  assert.equal(caRiskRow({ status: "Open", aiReview: { risk: { level: "medium" } } }, true), null);
  assert.equal(caRiskRow({ status: "Open", aiReview: { risk: { level: "high" } } }, true), null, "red rows are for the most severe only");
  assert.equal(caRiskRow({ status: "Open" }, false), null);
  // withFresh: a review that arrives while the list is open tints its row at once.
  assert.equal((pms.match(/background: caRiskRow\(withFresh\((r\), true|s\), false)\) \? /g) || []).length, 2, "the RFI and the submittal list both use it");
  assert.equal((pms.match(/boxShadow: caRiskRow\(withFresh\(/g) || []).length, 2);
  assert.doesNotMatch(pms, /caRiskRow\([rs], /, "never the stored item without the fresh review");
});

test("the Tracker's list tints an open critical row too", () => {
  const high = new Function("OPEN_STATUSES", /const CA_RISK_STYLE=\{.*\};/.exec(tracker)[0] + fn(tracker, "caRiskRowHigh") + "; return caRiskRowHigh;")(["Open", "Received"]);
  assert.equal(high({ status: "Open", aiReview: { risk: { level: "critical" } } }), true);
  assert.equal(high({ status: "Closed", aiReview: { risk: { level: "critical" } } }), false);
  assert.equal(high({ status: "Open", aiReview: { risk: { level: "high" } } }), false);
  assert.equal(high({ status: "Open", aiReview: { risk: { level: "medium" } } }), false);
  assert.equal(high({ status: "Open" }), false);
  assert.match(tracker, /tbody tr\.riskhigh td \{ background:/);
  assert.match(tracker, /tbody tr\.riskhigh td:first-child \{ box-shadow:inset 5px 0 0 /);
  assert.match(tracker, /class="click\$\{nw\}\$\{lateRow\}\$\{riskRow\}"/);
  assert.equal((tracker.match(/\$\{aiMark\}\$\{riskChip\}/g) || []).length, 2, "RFI and submittal rows carry the chip");
});

test("six levels in both pages, red for the most severe only; the stored names are the connector's", () => {
  const style = pms.slice(pms.indexOf("const CA_RISK_STYLE = {"), pms.indexOf("function caRiskOf"));
  for (const [k, label] of [["critical", "Critical"], ["high", "High risk"], ["elevated", "Elevated"], ["medium", "Moderate"], ["caution", "Minor items"], ["low", "Routine"]]) {
    assert.match(style, new RegExp(k + ': \\{ label: "' + label + '"'), k);
    assert.match(tracker, new RegExp(k + ':\\["' + label + '"'), k);
  }
  const caRiskOf = new Function(/const CA_RISK_STYLE = \{[\s\S]*?\n\};/.exec(pms)[0] + fn(pms, "caRiskOf") + "; return caRiskOf;")();
  assert.equal(caRiskOf({ risk: { level: "caution", reasons: [] } }).label, "Minor items");
  assert.deepEqual([caRiskOf({ risk: { level: "critical" } }).top, caRiskOf({ risk: { level: "high" } }).top, caRiskOf({ risk: { level: "high" } }).loud], [true, undefined, true]);
  assert.match(style, /critical: \{ label: "Critical", color: "var\(--c-e5534b\)"/, "red is the top level only");
});

test("the Team Dashboard's RFI and submittal rows and the Tracker's lists carry every colour", () => {
  assert.match(pms, /const dashRisk = dashCaItem \? caRiskRow\(dashCaItem, m\.type === "rfi"\) : null;/);
  assert.match(pms, /\{dashCaItem && <CaRiskChip ai=\{dashCaItem\.aiReview\} quiet \/>\}/);
  assert.match(tracker, /const riskChip=caRiskChipHtml\(r\.aiReview\)\?/, "not only on high rows; the all-projects view uses the same row");
});

// The user, 2026-12-29: counts by colour on the dashboard tiles. Open items
// only; a count is a filter the person presses, never a default.
test("the count row under the tiles counts open items by level, in both pages", () => {
  const style = /const CA_RISK_STYLE = \{[\s\S]*?\n\};/.exec(pms)[0];
  const order = /const CA_RISK_ORDER = \[[^\]]*\];/.exec(pms)[0];
  const tally = new Function("caIsOpenStatus", style + order + fn(pms, "caRiskOf") + fn(pms, "caRiskKey") + fn(pms, "caRiskTally") + fn(pms, "caRiskTallyRows") + "; return caRiskTally;")(
    (isRFI, st) => ["Open", "Under Review"].includes(st));
  const items = [
    { status: "Open", aiReview: { risk: { level: "critical" } } },
    { status: "Open", aiReview: { risk: { level: "low" } } },
    { status: "Under Review", aiReview: { risk: { level: "low" } } },
    { status: "Open" },
    { status: "Open", aiReview: {} },
    { status: "Closed", aiReview: { risk: { level: "critical" } } },
  ];
  const t = tally(items, true);
  assert.deepEqual([t.critical, t.high, t.low, t.none, t.reviewed], [1, 0, 2, 2, 3], "a closed item is not counted");

  const trOrder = /const CA_RISK_ORDER=\[[^\]]*\];/.exec(tracker)[0];
  const trStyle = /const CA_RISK_STYLE=\{[^\n]*\};/.exec(tracker)[0];
  const trTally = new Function("OPEN_STATUSES", trStyle + trOrder + fn(tracker, "caRiskKey") + fn(tracker, "caRiskTally") + "; return caRiskTally;")(["Open", "Under Review"]);
  const u = trTally(items);
  assert.deepEqual([u.critical, u.high, u.low, u.none, u.reviewed], [1, 0, 2, 2, 3], "the Tracker counts the same way");
  assert.deepEqual(JSON.parse(trOrder.slice(trOrder.indexOf("["), -1)), JSON.parse(order.slice(order.indexOf("["), -1)), "same order in both pages");

  // Not drawn with nothing to count, and off until pressed.
  assert.match(fn(pms, "CaRiskTally"), /if \(!t\.reviewed && !picked\) return null;/);
  // The pressed count stays on screen when it drops to zero, so it can be pressed off.
  assert.match(fn(pms, "CaRiskTally"), /t\[k\] > 0 \|\| k === picked/);
  assert.match(fn(tracker, "renderRiskTally"), /t\[k\]>0\|\|FILTER\.risk===k/);
  assert.match(fn(tracker, "renderRiskTally"), /if\(!t\.reviewed\)\{ el\.style\.display="none";/);
  assert.match(tracker, /unassigned:false,risk:""\}\)/, "the Tracker opens with no level picked");
  // A review that landed while the tab was open is counted and filtered as the row shows it.
  assert.match(fn(pms, "caListFilter"), /indexOf\("risk:"\) === 0 && \(!openSet\.includes\(r\.status\) \|\| caRiskKey\(ctx\.fresh \? ctx\.fresh\(r\) : r\) !== st\.quick\.slice\(5\)\)/);
  assert.equal((pms.match(/<CaRiskTally items=\{(rfis|subs)\.map\(withFresh\)\}/g) || []).length, 2, "on the RFI and the Submittals tab");
  assert.equal((pms.match(/const listCtx\s*= \{[^\n]*fresh: withFresh \};/g) || []).length, 2);
});

// The Team Dashboard counts the RFIs and submittals its other filters leave on
// the list, and a pressed count narrows the list; off to start.
test("the Team Dashboard has the same count row", () => {
  const dash = fn(pms, "Dashboard");
  assert.match(dash, /const \[dashRiskFilter, setDashRiskFilter\] = useState\(""\);/);
  assert.match(dash, /caRiskTallyRows\(allMilestones\.filter\(m => isCaRow\(m\) && dashPass\(m\)\)\.map\(dashCaItemOf\)\)/, "counts what the other filters leave");
  assert.match(dash, /<CaRiskTally tally=\{dashRiskTally\}/);
  assert.match(dash, /setDashDueFilter\("All"\); setDashRiskFilter\(""\);/, "Clear filters clears it");
  assert.match(fn(pms, "CaRiskTally"), /const t = tally \|\| caRiskTally\(items, isRFI\);/);
});
