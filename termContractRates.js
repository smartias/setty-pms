// termContractRates.js: the hourly rates of a term contract, and how they
// reach its task orders.
//
// A Term Contracts entry (pms_meta, `termContracts`) carries `rateLists`:
//   [{ id, from: "YYYY-MM-DD" | "", note, sheetUrl, rates: [{ role, rate }] }]
// Each list applies from its date until the next one starts; a blank date
// means "from the beginning". An escalation is a NEW list, so the old rates
// stay on record. `rateEscalation` ("yearly" | "none" | "") and
// `rateEscalationPct` only drive a reminder: nothing raises a rate by itself,
// because some agencies have to approve the new rates first.
//
// A task order reads its contract's list in force TODAY, awarded or not (the
// user's choice, 2026-12-29: open task orders move to the new rates). It is
// read, never copied, so it moves on the new list's start date. Two things do
// not move: a project marked `ratesOwn`, and a finalized proposal, which keeps
// the rates it was finalized with. No fee is recalculated.
//
// A plain <script src> (not a module): SettyPMS.html loads it. Bump
// TERM_CONTRACT_RATES_VERSION and the ?v= together.
// Tests: termContractRates.test.mjs.
var TERM_CONTRACT_RATES_VERSION = "2026-12-29a";
var TCR_DUE_DAYS = 30;

function tcrText(v) { return String(v == null ? "" : v).trim(); }
function tcrRound(n) { return Math.round((n + 1e-9) * 100) / 100; }
function tcrIsDate(s) { return /^\d{4}-\d{2}-\d{2}$/.test(s); }

// "$1,234.50" -> 1234.5; anything that is not one plain amount -> null.
function tcrAmount(v) {
  if (typeof v === "number") return isFinite(v) ? v : null;
  var m = tcrText(v).replace(/[$,\s]/g, "").replace(/\/?(hr|hour)\.?$/i, "");
  return /^\d*\.?\d+$/.test(m) ? Number(m) : null;
}

// The rows of a list that say something: a role and a rate above zero.
function tcrRows(list) {
  var out = [];
  ((list && Array.isArray(list.rates)) ? list.rates : []).forEach(function (r) {
    var role = tcrText(r && r.role), rate = tcrAmount(r && r.rate);
    if (role && rate > 0) out.push({ role: role, rate: rate });
  });
  return out;
}

// The contract's usable lists, oldest first (undated = the beginning).
function tcrLists(tc) {
  return ((tc && Array.isArray(tc.rateLists)) ? tc.rateLists : [])
    .filter(function (l) { return tcrRows(l).length; })
    .slice().sort(function (a, b) { return tcrText(a.from) < tcrText(b.from) ? -1 : tcrText(a.from) > tcrText(b.from) ? 1 : 0; });
}

// The list in force on a day ("YYYY-MM-DD"), or null when none has started.
function tcrListOn(tc, day) {
  var hit = null;
  tcrLists(tc).forEach(function (l) { if (tcrText(l.from) <= day) hit = l; });
  return hit;
}
function tcrNextList(tc, day) {
  return tcrLists(tc).filter(function (l) { return tcrText(l.from) > day; })[0] || null;
}

// A new list, every rate raised by `pct` percent, to the cent.
function tcrEscalate(list, pct, from, id) {
  var p = Number(pct) || 0;
  return {
    id: id, from: tcrText(from), sheetUrl: "",
    note: "Escalated " + p + "% from the " + (tcrText(list && list.from) || "first") + " rates",
    rates: tcrRows(list).map(function (r) { return { role: r.role, rate: tcrRound(r.rate * (1 + p / 100)) }; }),
  };
}

// Base pay to billed rate, the way agency cost forms do it: overhead is a
// percent of pay, profit a percent of pay plus overhead.
function tcrLoad(rates, overheadPct, profitPct) {
  var k = (1 + (Number(overheadPct) || 0) / 100) * (1 + (Number(profitPct) || 0) / 100);
  return (rates || []).map(function (r) {
    var n = tcrAmount(r && r.rate);
    return Object.assign({}, r, n > 0 ? { rate: tcrRound(n * k) } : {});
  });
}

// Rows copied out of Excel (tab between cells) or typed "Role  123.45".
// { rates, skipped }: a line with no role or no amount is skipped and named.
function tcrParse(text) {
  var rates = [], skipped = [];
  String(text || "").split(/\r?\n/).forEach(function (line) {
    if (!line.trim()) return;
    var cells = line.split("\t").map(tcrText).filter(Boolean);
    if (cells.length < 2) {
      var m = line.trim().match(/^(.*?\S)[\s:|]+(\$?\s*[\d,]*\.?\d+)(?:\s*\/\s*(?:hr|hour)\.?)?$/i);
      cells = m ? [m[1], m[2]] : cells;
    }
    var role = cells.filter(function (c) { return tcrAmount(c) === null && /[a-z]/i.test(c); })[0];
    var amounts = cells.map(tcrAmount).filter(function (n) { return n > 0; });
    // Two different amounts on one line (hours and a rate, or two years):
    // which one is the rate is for a person to say.
    var one = amounts.length && amounts.every(function (n) { return n === amounts[0]; });
    if (role && one) rates.push({ role: role.replace(/:$/, ""), rate: amounts[0] });
    else skipped.push(line.trim().replace(/\t+/g, "  "));
  });
  return { rates: rates, skipped: skipped };
}

function tcrAddYear(day) {
  var d = new Date(day + "T00:00:00Z");
  d.setUTCFullYear(d.getUTCFullYear() + 1);
  return d.toISOString().slice(0, 10);
}

// When the next yearly escalation is due: { date, due } or null. Counted from
// the newest list, so entering the next one (even ahead of time) clears it. A
// contract that has ended, or is not marked yearly, is never due.
function tcrEscalationDue(tc, today) {
  if (!tc || tc.rateEscalation !== "yearly") return null;
  var lists = tcrLists(tc), last = lists[lists.length - 1];
  if (!last || !tcrIsDate(tcrText(last.from))) return null;
  var date = tcrAddYear(last.from), end = tcrText(tc.expirationDate).slice(0, 10);
  if (tcrIsDate(end) && (end < today || end < date)) return null;
  return { date: date, due: (Date.parse(date) - Date.parse(today)) / 86400000 <= TCR_DUE_DAYS };
}

// The page's filter: "missing" = no usable list, "due" = escalation due.
function tcrInFilter(tc, filter, today) {
  if (filter === "missing") return !tcrLists(tc).length;
  if (filter === "due") { var d = tcrEscalationDue(tc, today); return !!(d && d.due); }
  return true;
}

// What the form saves: blank rows dropped, rates as numbers, lists with no
// usable row dropped.
function tcrClean(tc) {
  if (!tc || !Array.isArray(tc.rateLists)) return tc;
  return Object.assign({}, tc, {
    rateLists: tcrLists(tc).map(function (l) {
      return { id: l.id, from: tcrText(l.from), note: tcrText(l.note), sheetUrl: tcrText(l.sheetUrl), rates: tcrRows(l) };
    }),
  });
}

// Two lists starting the same day: only one can be in force.
function tcrProblem(tc) {
  var seen = {}, bad = "";
  tcrLists(tc).forEach(function (l) {
    var k = tcrText(l.from) || "no start date";
    if (seen[k]) bad = "Two rate lists have the same start (" + k + "). Give each its own date.";
    seen[k] = true;
  });
  return bad;
}

function tcrContractOf(project, termContracts) {
  if (!project || !project.isTaskOrder || !project.taskOrderTermContractId) return null;
  return (termContracts || []).filter(function (t) { return t && t.id === project.taskOrderTermContractId; })[0] || null;
}

// The contract rates a task order is on: { tc, list, rates, next }, or null
// when it is not a task order, keeps its own, or its contract has none yet.
function tcrForProject(project, termContracts, today) {
  if (!project || project.ratesOwn) return null;
  var tc = tcrContractOf(project, termContracts), list = tc && tcrListOn(tc, today);
  return list ? { tc: tc, list: list, rates: tcrRows(list), next: tcrNextList(tc, today) } : null;
}

// The rates to show or print for a project; null = Setty's standard rates.
// `proposal`: a finalized proposal keeps the rates it was finalized with.
function tcrRatesOf(project, termContracts, today, proposal) {
  var hit = tcrForProject(project, termContracts, today);
  var fin = project && project.proposalFinalized;
  if (hit && proposal && fin && Array.isArray(fin.hourlyRates) && fin.hourlyRates.length) return fin.hourlyRates;
  if (hit) return hit.rates;
  return project && Array.isArray(project.hourlyRates) && project.hourlyRates.length ? project.hourlyRates : null;
}

var TermContractRates = {
  VERSION: TERM_CONTRACT_RATES_VERSION, DUE_DAYS: TCR_DUE_DAYS,
  rows: tcrRows, lists: tcrLists, listOn: tcrListOn, nextList: tcrNextList,
  escalate: tcrEscalate, load: tcrLoad, parse: tcrParse, addYear: tcrAddYear,
  escalationDue: tcrEscalationDue, inFilter: tcrInFilter, clean: tcrClean, problem: tcrProblem,
  contractOf: tcrContractOf, forProject: tcrForProject, ratesOf: tcrRatesOf,
};
if (typeof window !== "undefined") window.TermContractRates = TermContractRates;
if (typeof module !== "undefined" && module.exports) module.exports = TermContractRates;
