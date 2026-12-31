// The review loop of an RFI or submittal, read off its own record: received,
// Claude's review started and saved, emailed to the reviewers, response
// written, handed to CA, closed. Nothing here is stored: every time comes from
// a stamp the item already carries (aiReviewStarted, aiReview.at,
// assignEmailed, answerReady, the dates), so there is no second record to
// reconcile. The Admin console's "Review loop" tab reads the rows from
// pms_ca_review_loops() and this file says how long each stage took and where
// a loop is open. A plain <script src> (window.CaReviewLoops). Tests:
// caReviewLoops.test.mjs. Bump CA_REVIEW_LOOPS_VERSION and the ?v= in
// SettyAdmin.html together.
//
// The PMS sees its own stamps only. On a job that issues through Procore or
// Newforma it does not see the send, so "response written, still open" can be
// an item that went out and was never closed here.
(function (root) {
  "use strict";
  var CA_REVIEW_LOOPS_VERSION = "8";
  var HOUR = 3600000, DAY = 24 * HOUR;
  // A review that takes longer than this was not one sitting: the chat was
  // left and picked up later, so it is not counted as a duration.
  var RUN_MAX_MS = 3 * HOUR;
  var STALLED_AFTER_MS = 2 * HOUR;
  var NOT_SENT_AFTER_MS = DAY;
  var NO_RESPONSE_AFTER_MS = 7 * DAY;
  var NOT_CLOSED_AFTER_MS = 3 * DAY;

  function ms(v) { var t = v ? Date.parse(v) : NaN; return isNaN(t) ? null : t; }

  // The open loops, in the order a reviewer would work them.
  var KINDS = {
    "stalled": "Review started, never saved",
    "not-sent": "Review saved, not sent to a reviewer",
    "no-response": "With the reviewer, no response yet",
    "not-closed": "Response written, still open",
    "ready-not-closed": "Handed to CA, still open",
  };

  // Only a review that never saved is shown as a failure; the rest are waits.
  var PILL = { "stalled": "bad", "not-sent": "warn", "no-response": "warn", "not-closed": "warn", "ready-not-closed": "warn" };

  // One row from pms_ca_review_loops() -> { runMs, kind, since }.
  // kind is null when the loop is closed or still inside its normal time.
  function classify(r, nowMs) {
    var now = nowMs == null ? Date.now() : nowMs;
    var started = ms(r.started_at), saved = ms(r.saved_at), emailed = ms(r.emailed_at), ready = ms(r.ready_at);
    var runMs = started != null && saved != null && saved > started && saved - started <= RUN_MAX_MS ? saved - started : null;
    var kind = null, since = null;
    // A start with no save after it. A re-review counts: the start is newer
    // than the review on the item.
    if (started != null && (saved == null || started > saved)) {
      if (now - started > STALLED_AFTER_MS) { kind = "stalled"; since = started; }
    } else if (saved != null && r.is_open) {
      if (ready != null) { if (now - ready > NOT_CLOSED_AFTER_MS) { kind = "ready-not-closed"; since = ready; } }
      else if (r.has_response) { if (now - saved > NOT_CLOSED_AFTER_MS) { kind = "not-closed"; since = saved; } }
      else if (emailed == null) { if (now - saved > NOT_SENT_AFTER_MS) { kind = "not-sent"; since = saved; } }
      else if (now - Math.max(saved, emailed) > NO_RESPONSE_AFTER_MS) { kind = "no-response"; since = Math.max(saved, emailed); }
    }
    return { runMs: runMs, kind: kind, since: since };
  }

  function median(list) {
    var a = list.filter(function (x) { return x != null && !isNaN(x); }).sort(function (x, y) { return x - y; });
    if (!a.length) return null;
    var m = Math.floor(a.length / 2);
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  }
  function percentile(list, p) {
    var a = list.filter(function (x) { return x != null && !isNaN(x); }).sort(function (x, y) { return x - y; });
    if (!a.length) return null;
    return a[Math.min(a.length - 1, Math.ceil(p * a.length) - 1)];
  }

  // The whole report: how long the stages take, and the open loops.
  function report(rows, nowMs) {
    var list = Array.isArray(rows) ? rows : [];
    var runs = [], toEmail = [], toClose = [], chars = [], open = [];
    list.forEach(function (r) {
      var c = classify(r, nowMs);
      var saved = ms(r.saved_at), emailed = ms(r.emailed_at), closed = ms(r.date_closed);
      if (c.runMs != null) runs.push(c.runMs);
      if (saved != null && emailed != null && emailed > saved) toEmail.push(emailed - saved);
      if (saved != null && closed != null && !r.is_open && closed + DAY > saved) toClose.push(Math.max(0, closed + DAY - saved));
      if (saved != null && r.review_chars) chars.push(Number(r.review_chars));
      if (c.kind) open.push({ row: r, kind: c.kind, since: c.since });
    });
    var order = Object.keys(KINDS);
    open.sort(function (a, b) { return order.indexOf(a.kind) - order.indexOf(b.kind) || a.since - b.since; });
    var counts = {};
    order.forEach(function (k) { counts[k] = open.filter(function (o) { return o.kind === k; }).length; });
    return {
      items: list.length,
      reviewed: list.filter(function (r) { return ms(r.saved_at) != null; }).length,
      timed: runs.length,
      runMedianMin: runs.length ? Math.round(median(runs) / 60000) : null,
      runP90Min: runs.length ? Math.round(percentile(runs, 0.9) / 60000) : null,
      saveToEmailMedianHours: toEmail.length ? Math.round(median(toEmail) / HOUR * 10) / 10 : null,
      saveToCloseMedianDays: toClose.length ? Math.round(median(toClose) / DAY * 10) / 10 : null,
      reviewCharsMedian: chars.length ? Math.round(median(chars)) : null,
      open: open, counts: counts,
    };
  }

  // The tab covers RFIs and submittals together, or one kind at a time. An
  // RFI review and a submittal review are different work, so their times are
  // worth reading apart. Anything not logged as an RFI is a submittal.
  var TYPES = { all: "RFIs and submittals", rfi: "RFIs", submittal: "Submittals" };
  function typeOf(r) { return String(r && r.item_type || "").toLowerCase() === "rfi" ? "rfi" : "submittal"; }
  function ofType(rows, type) {
    var list = Array.isArray(rows) ? rows : [];
    return type === "rfi" || type === "submittal" ? list.filter(function (r) { return typeOf(r) === type; }) : list;
  }
  // { all, rfi, submittal }: how many rows of each, for the picker's labels.
  function typeCounts(rows) {
    var list = Array.isArray(rows) ? rows : [];
    var rfi = list.filter(function (r) { return typeOf(r) === "rfi"; }).length;
    return { all: list.length, rfi: rfi, submittal: list.length - rfi };
  }

  // "3 days", "5 hours": how long a loop has been open.
  function ago(sinceMs, nowMs) {
    var d = (nowMs == null ? Date.now() : nowMs) - sinceMs;
    if (d >= 2 * DAY) return Math.floor(d / DAY) + " days";
    if (d >= DAY) return "1 day";
    var h = Math.max(1, Math.floor(d / HOUR));
    return h + (h === 1 ? " hour" : " hours");
  }

  // ── What a review uses, as a rough range ──
  // Reviews run in a Claude chat on a seat, so there is NO charge per review
  // and the PMS cannot see the chat's real token count. What it can see is
  // the connector's side: each call and how much it sent back
  // (pms_ca_review_usage). These figures turn that into tokens and into what
  // the same work would cost at API list prices, as a low and a high. Every
  // number here is an assumption; change one and the page changes with it.
  var USAGE = {
    pricesAsOf: "2026-12-10",       // list prices, US$ per million tokens
    charsPerToken: 4,               // English text and JSON, roughly
    imageTokens: 1500,              // one drawing or photo view, roughly
    outputFactor: 3,                // words written in the chat per character of saved review
    outputTokensPerCall: 150,       // the request the chat writes for each call
    // One answer is read once as new text and again on every later step of
    // the chat. Low: few steps follow it. High: it came early in a long run
    // (a review makes about 42 calls).
    rereadStepsLow: 10,
    rereadStepsHigh: 40,
    // Low: the smaller model, and the chat loads only the skill each step.
    // High: the larger model, and the chat also carries every tool description.
    low: { model: "Sonnet 5.6", input: 2, output: 10, cacheRead: 0.10, fixedTokensPerStep: 11000 },
    high: { model: "Opus 5.6", input: 4, output: 20, cacheRead: 0.20, fixedTokensPerStep: 58000 },
  };
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  // One review's estimate, or null when a call in its window has no size on
  // record (calls made before 2026-12-31 have none).
  function usageOf(r) {
    var calls = num(r && r.calls);
    if (!calls || num(r.sized_calls) < calls) return null;
    var answers = num(r.chars) / USAGE.charsPerToken + num(r.images) * USAGE.imageTokens;
    var reread = num(r.reread_chars) / USAGE.charsPerToken + num(r.reread_images) * USAGE.imageTokens;
    var output = num(r.review_chars) / USAGE.charsPerToken * USAGE.outputFactor + calls * USAGE.outputTokensPerCall;
    function side(s) {
      var fixed = calls * s.fixedTokensPerStep;
      return {
        tokens: Math.round(answers + reread + fixed + output),
        dollars: (answers * s.input + (reread + fixed) * s.cacheRead + output * s.output) / 1e6,
      };
    }
    return { calls: calls, answerTokens: Math.round(answers), low: side(USAGE.low), high: side(USAGE.high) };
  }
  // The card's numbers. Reviews that shared their window with another review
  // on the same project are counted (shared) and left out of the medians.
  function usageReport(rows) {
    var list = Array.isArray(rows) ? rows : [];
    var own = list.filter(function (r) { return !r.shared_window; });
    var est = own.map(usageOf).filter(Boolean);
    function col(f) { return est.map(f); }
    function money(v) { return v == null ? null : Math.round(v * 100) / 100; }
    return {
      reviews: list.length,
      shared: list.length - own.length,
      callsMedian: own.length ? Math.round(median(own.map(function (r) { return num(r.calls); }))) : null,
      callsP90: own.length ? Math.round(percentile(own.map(function (r) { return num(r.calls); }), 0.9)) : null,
      sized: est.length,
      answerTokensMedian: est.length ? Math.round(median(col(function (e) { return e.answerTokens; }))) : null,
      tokensLowMedian: est.length ? Math.round(median(col(function (e) { return e.low.tokens; }))) : null,
      tokensHighMedian: est.length ? Math.round(median(col(function (e) { return e.high.tokens; }))) : null,
      dollarsLowMedian: est.length ? money(median(col(function (e) { return e.low.dollars; }))) : null,
      dollarsHighMedian: est.length ? money(median(col(function (e) { return e.high.dollars; }))) : null,
      dollarsLowP90: est.length ? money(percentile(col(function (e) { return e.low.dollars; }), 0.9)) : null,
      dollarsHighP90: est.length ? money(percentile(col(function (e) { return e.high.dollars; }), 0.9)) : null,
    };
  }

  // ── The call log by tool (pms_mcp_tool_usage) ──
  // What to look at first: a tool that fails, one that often finds nothing,
  // one that is slow, and the ones that send the most text. The lines are
  // deliberately high so the table is not a wall of warnings.
  var TOOL_FLAGS = { fails: "Fails", empty: "Often empty", slow: "Slow", repeated: "Asked twice" };
  var TOOL_LIMITS = { failRate: 0.05, failMin: 3, emptyRate: 0.3, emptyMin: 5, slowMs: 8000, repeatRate: 0.2, repeatMin: 5 };
  function toolFlags(r) {
    var calls = num(r && r.calls), out = [];
    if (!calls) return out;
    if (num(r.failed) >= TOOL_LIMITS.failMin && num(r.failed) / calls >= TOOL_LIMITS.failRate) out.push("fails");
    if (num(r.empty) >= TOOL_LIMITS.emptyMin && num(r.empty) / calls >= TOOL_LIMITS.emptyRate) out.push("empty");
    if (num(r.ms_p90) >= TOOL_LIMITS.slowMs) out.push("slow");
    if (num(r.repeated) >= TOOL_LIMITS.repeatMin && num(r.repeated) / calls >= TOOL_LIMITS.repeatRate) out.push("repeated");
    return out;
  }
  // What ONE typical answer of a tool costs a chat: its tokens (text, plus
  // pictures at USAGE.imageTokens each), read once at the input price and then
  // again at the cached price on the steps that follow. Low and high are the
  // two models and the two step counts in USAGE. `period` is that range times
  // the calls in the period, as if every call were typical. Null until the
  // tool has a sized call. An estimate at list prices, not a bill.
  function toolCost(r) {
    var sized = num(r && r.sized), calls = num(r && r.calls);
    if (!sized) return null;
    var tokens = num(r.chars_avg) / USAGE.charsPerToken + num(r.images) / sized * USAGE.imageTokens;
    function per(s, steps) { return tokens * (s.input + steps * s.cacheRead) / 1e6; }
    var low = per(USAGE.low, USAGE.rereadStepsLow), high = per(USAGE.high, USAGE.rereadStepsHigh);
    return { tokens: Math.round(tokens), low: low, high: high, periodLow: low * calls, periodHigh: high * calls };
  }
  // Rows in the order worth reading: most text sent first once sizes are on
  // record, most calls first until then. `share` is a tool's part of all the
  // text sent in the period.
  function toolReport(rows) {
    var list = (Array.isArray(rows) ? rows : []).filter(function (r) { return r && r.tool; });
    var total = list.reduce(function (s, r) { return s + num(r.chars_total); }, 0);
    var out = list.map(function (r) {
      return { row: r, flags: toolFlags(r), share: total ? num(r.chars_total) / total : null, cost: toolCost(r) };
    });
    out.sort(function (a, b) {
      return num(b.row.chars_total) - num(a.row.chars_total) || num(b.row.calls) - num(a.row.calls) || String(a.row.tool).localeCompare(String(b.row.tool));
    });
    return {
      tools: out, sized: total > 0,
      calls: list.reduce(function (s, r) { return s + num(r.calls); }, 0),
      failed: list.reduce(function (s, r) { return s + num(r.failed); }, 0),
      empty: list.reduce(function (s, r) { return s + num(r.empty); }, 0),
      flagged: out.filter(function (o) { return o.flags.length; }).length,
    };
  }

  // ── Which skills are used, as far as the connector can tell ──
  // The connector is never told which skill a chat loaded. Some skills have a
  // tool only they use (the review packet, the save), so calls of that tool
  // stand in for the skill. `start` is the tool a run opens with, `save` the
  // one it ends with. A skill with no tool of its own cannot be counted and
  // is listed under UNSEEN_SKILLS so the card says so.
  var WORK = [
    { skill: "submittal-rfi-review", label: "RFI and submittal review", start: "get_ca_review_packet", save: "save_ca_review" },
    { skill: "pms-checker", label: "PMS Checker (QA review)", start: "get_qa_review_packet", save: "record_qa_findings" },
    { skill: "cost-estimate-review", label: "Cost estimate review", start: "get_cost_estimate_packet", save: "save_cost_estimate_review" },
    { skill: "review-comment-responses", label: "Review comment responses", save: "save_comment_responses" },
    { skill: "meeting-minutes", label: "Meeting minutes", save: "file_meeting_minutes" },
    { skill: null, label: "Proposal set-up from the request", save: "save_proposal_intake" },
    { skill: null, label: "Add service drafted in Claude", start: "get_add_service_template", save: "log_add_service_draft" },
    { skill: null, label: "Photo tagging through a chat", start: "photo_tagging_plan", save: "save_photo_tags" },
    { skill: null, label: "Scope reconstructed from the records", save: "save_scope_record" },
  ];
  var UNSEEN_SKILLS = ["invoice-tracking", "design-narrative", "project-risk-review"];
  function skillReport(rows) {
    var by = {};
    (Array.isArray(rows) ? rows : []).forEach(function (r) { if (r && r.tool) by[r.tool] = r; });
    function pick(tool) {
      var r = tool && by[tool];
      return r ? { tool: tool, calls: num(r.calls), sessions: num(r.sessions), people: num(r.people) } : null;
    }
    var out = WORK.map(function (w) {
      var start = pick(w.start), save = pick(w.save);
      var main = save || start;
      return { skill: w.skill, label: w.label, start: start, save: save,
        sessions: Math.max(start ? start.sessions : 0, save ? save.sessions : 0),
        people: Math.max(start ? start.people : 0, save ? save.people : 0),
        used: !!main };
    });
    out.sort(function (a, b) { return b.sessions - a.sessions || String(a.label).localeCompare(String(b.label)); });
    return out;
  }

  // ── Rough cost by day and by month (pms_mcp_usage_daily) ──
  // The tools that tell one kind of work from another: the page sends this
  // list to the database, which says which of them each chat used.
  var OTHER_WORK = "Everything else (questions, searches, look-ups)";
  function usageMarkers() {
    var out = [];
    WORK.forEach(function (w) { [w.start, w.save].forEach(function (t) { if (t && out.indexOf(t) < 0) out.push(t); }); });
    return out;
  }
  // The kind of work a call was filed under, from its marker tool: the line
  // of WORK that names it. No marker, or one the list does not know: null.
  function workOfMarker(marker) {
    if (!marker) return null;
    for (var i = 0; i < WORK.length; i++) {
      if (WORK[i].start === marker || WORK[i].save === marker) return WORK[i];
    }
    return null;
  }
  // Low and high dollars for a group of calls: answers read once, read again
  // on the later calls of the same chat (at most rereadStepsLow / High of them), what the chat carries on every call
  // (the skill; in the high case every tool description too) and the request
  // it writes for each call. Steps with no connector call are not in the log,
  // so they are not in the figure.
  function groupCost(g) {
    var calls = num(g.calls);
    var answers = num(g.chars) / USAGE.charsPerToken + num(g.images) * USAGE.imageTokens;
    var output = calls * USAGE.outputTokensPerCall;
    function side(s, chars, images) {
      var reread = num(chars) / USAGE.charsPerToken + num(images) * USAGE.imageTokens;
      return (answers * s.input + (reread + calls * s.fixedTokensPerStep) * s.cacheRead + output * s.output) / 1e6;
    }
    return { low: side(USAGE.low, g.reread_low_chars, g.reread_low_images),
      high: side(USAGE.high, g.reread_high_chars, g.reread_high_images) };
  }
  var MONTH_DAYS = 30;
  var HEAVIEST_SHARE_MIN = 0.2;
  function dailyReport(rows, days) {
    var list = Array.isArray(rows) ? rows : [];
    var period = Math.max(1, num(days) || 30);
    function blank(label, skill) {
      return { label: label, skill: skill || null, calls: 0, sized: 0, chars: 0, images: 0, reread_low_chars: 0, reread_low_images: 0, reread_high_chars: 0, reread_high_images: 0, byDay: {} };
    }
    var all = blank("Whole connector"), rest = blank("Without the heaviest user"), by = {}, order = [], heavyCalls = 0;
    function add(g, r) {
      g.calls += num(r.calls); g.sized += num(r.sized_calls);
      g.chars += num(r.chars); g.images += num(r.images);
      g.reread_low_chars += num(r.reread_low_chars); g.reread_low_images += num(r.reread_low_images);
      g.reread_high_chars += num(r.reread_high_chars); g.reread_high_images += num(r.reread_high_images);
      var c = groupCost(r), d = String(r.day || "");
      if (!g.byDay[d]) g.byDay[d] = { low: 0, high: 0 };
      g.byDay[d].low += c.low; g.byDay[d].high += c.high;
    }
    list.forEach(function (r) {
      var w = workOfMarker(r.marker), key = w ? w.label : OTHER_WORK;
      if (!by[key]) { by[key] = blank(key, w && w.skill); by[key].other = !w; order.push(key); }
      add(by[key], r); add(all, r);
      if (r.heaviest === true) heavyCalls += num(r.calls); else add(rest, r);
    });
    function finish(g) {
      var c = groupCost(g), busiest = null;
      Object.keys(g.byDay).forEach(function (d) { if (!busiest || g.byDay[d].high > busiest.high) busiest = { day: d, low: g.byDay[d].low, high: g.byDay[d].high }; });
      return { label: g.label, skill: g.skill, other: !!g.other, calls: g.calls,
        sizedShare: g.calls ? g.sized / g.calls : null,
        period: c, perDay: { low: c.low / period, high: c.high / period },
        perMonth: { low: c.low / period * MONTH_DAYS, high: c.high / period * MONTH_DAYS },
        daysUsed: Object.keys(g.byDay).length, busiest: busiest };
    }
    var work = order.map(function (k) { return finish(by[k]); });
    work.sort(function (a, b) { return (a.other ? 1 : 0) - (b.other ? 1 : 0) || b.period.high - a.period.high; });
    // `rest` only when one person stands out: a fifth of the calls or more.
    var share = all.calls ? heavyCalls / all.calls : 0;
    return { days: period, monthDays: MONTH_DAYS, all: finish(all), work: work,
      heaviestShare: share, rest: share >= HEAVIEST_SHARE_MIN ? finish(rest) : null };
  }

  // ── The Outlook pane's own log (pms_addin_usage) ──
  // What each recorded action is, in the words the pane uses. An action the
  // list does not know is shown under its own name, never dropped.
  var ADDIN_OPS = {
    "email-autolog": "Email filed to a project automatically",
    "email-record": "Email filed to a project by hand",
    "email-sp": "Email and attachments saved to SharePoint",
    "email-backfill-sent": "Sent email picked up later",
    "attachment-backfill": "Attachments added to an email already filed",
    "attachment-descriptions": "Attachment descriptions saved",
    "proposal-attachments": "Request attachments saved for a proposal",
    "rfi-new": "RFI logged from an email",
    "rfi-existing": "Email added to an RFI already logged",
    "rfi-response": "RFI response filed",
    "sub-new": "Submittal logged from an email",
    "sub-existing": "Email added to a submittal already logged",
    "sub-response": "Submittal return filed",
    "new-opportunity": "New opportunity created",
  };
  var ADDIN_LIMITS = { failRate: 0.05, failMin: 3, slowMs: 30000 };
  function addinFlags(r) {
    var uses = num(r && r.uses), out = [];
    if (!uses) return out;
    if (num(r.failed) >= ADDIN_LIMITS.failMin && num(r.failed) / uses >= ADDIN_LIMITS.failRate) out.push("fails");
    if (num(r.ms_p90) >= ADDIN_LIMITS.slowMs) out.push("slow");
    return out;
  }
  function addinReport(rows) {
    var list = (Array.isArray(rows) ? rows : []).filter(function (r) { return r && r.operation; });
    var out = list.map(function (r) { return { row: r, label: ADDIN_OPS[r.operation] || String(r.operation), flags: addinFlags(r) }; });
    out.sort(function (a, b) { return num(b.row.uses) - num(a.row.uses) || String(a.label).localeCompare(String(b.label)); });
    var newest = list.map(function (r) { return String(r.newest_version || ""); }).sort().pop() || null;
    return {
      ops: out, newestVersion: newest,
      uses: list.reduce(function (s, r) { return s + num(r.uses); }, 0),
      failed: list.reduce(function (s, r) { return s + num(r.failed); }, 0),
      // Everyone files email, so the busiest action's people is the nearest
      // count of people using the pane; the function gives no overall figure.
      people: list.reduce(function (m, r) { return Math.max(m, num(r.people)); }, 0),
    };
  }

  root.CaReviewLoops = { OTHER_WORK: OTHER_WORK, usageMarkers: usageMarkers, workOfMarker: workOfMarker, groupCost: groupCost, dailyReport: dailyReport, ADDIN_OPS: ADDIN_OPS, ADDIN_LIMITS: ADDIN_LIMITS, addinFlags: addinFlags, addinReport: addinReport, WORK: WORK, UNSEEN_SKILLS: UNSEEN_SKILLS, skillReport: skillReport, TOOL_FLAGS: TOOL_FLAGS, TOOL_LIMITS: TOOL_LIMITS, toolFlags: toolFlags, toolCost: toolCost, toolReport: toolReport, USAGE: USAGE, usageOf: usageOf, usageReport: usageReport, VERSION: CA_REVIEW_LOOPS_VERSION, KINDS: KINDS, PILL: PILL, classify: classify, report: report, ago: ago, TYPES: TYPES, typeOf: typeOf, ofType: ofType, typeCounts: typeCounts, median: median, percentile: percentile,
    STALLED_AFTER_MS: STALLED_AFTER_MS, RUN_MAX_MS: RUN_MAX_MS };
})(typeof window !== "undefined" ? window : globalThis);
