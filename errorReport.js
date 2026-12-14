// errorReport.js: tells us when a page breaks in someone's browser.
//
// A JavaScript error, a promise nobody caught, or a <script>/<link> that failed
// to load becomes one row in public.pms_client_errors (migration
// 20261214120000). Until this existed a blank page on a user's machine left no
// trace anywhere.
//
// Rules:
//   - Loaded as the FIRST <script> of a page (plain script, not a module) so
//     it is listening before anything else can fail. It finds setty-auth.js
//     (window.settyAuth) only when it sends, so the order between the two
//     does not matter beyond that.
//   - Only a signed-in user's errors are sent (the table's insert policy).
//     Errors seen before sign-in wait in memory and go out once the session
//     exists; if the user never signs in they are dropped.
//   - At most MAX_PER_LOAD rows per page load, one per distinct error.
//   - Never stores what the user typed. Addresses lose their query and hash
//     (a sign-in redirect carries tokens there), and anything shaped like a
//     token or an email is blanked out of the message and stack.
//   - Reporting must never break the page: every path here swallows its own
//     failures, and a missing table or a refused insert turns it off quietly.
//
// Manual use from a catch block: window.settyReportError(err, "what failed").
// Tests: errorReport.test.mjs.
(function (root) {
  "use strict";

  var TABLE = "pms_client_errors";
  var MAX_PER_LOAD = 10;
  var MAX_MESSAGE = 500;
  var MAX_STACK = 4000;
  var MAX_SOURCE = 300;

  // Browser chatter that is not a fault in our pages.
  var NOISE = [
    /^ResizeObserver loop/i,
    // What a browser reports for an error inside a script from another site
    // that was loaded without crossorigin: no message, no file, nothing to fix.
    /^Script error\.?$/i,
  ];

  function clip(s, n) {
    s = String(s == null ? "" : s);
    return s.length > n ? s.slice(0, n) : s;
  }

  // An address without its query and hash.
  function scrubUrl(u) {
    var s = String(u == null ? "" : u);
    var cut = s.search(/[?#]/);
    return cut < 0 ? s : s.slice(0, cut);
  }

  // Blank out anything that could be a credential or a person's address.
  function scrubText(s) {
    return String(s == null ? "" : s)
      .replace(/\beyJ[\w-]{8,}\.[\w-]{8,}(\.[\w-]*)?/g, "[token]")
      .replace(/\b(access_token|refresh_token|id_token|code|apikey|sig)=[^&\s"')]+/gi, "$1=[redacted]")
      .replace(/\bBearer\s+[\w.~+\/-]+=*/gi, "Bearer [redacted]")
      .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "[email]")
      .replace(/(https?:\/\/[^\s"')?#]+)[?#][^\s"')]*/g, "$1");
  }

  function pageName(pathname) {
    var p = String(pathname || "").split("/").pop() || "";
    return clip(p || "(index)", 80);
  }

  function isNoise(message) {
    var m = String(message || "").trim();
    if (!m) return true;
    for (var i = 0; i < NOISE.length; i++) if (NOISE[i].test(m)) return true;
    return false;
  }

  // One table row from what the browser gave us, or null for noise.
  //   kind: "error" | "rejection" | "resource" | "manual"
  //   raw:  { message, source, line, col, stack }
  //   ctx:  { pathname, appVersion, userAgent }
  function normalize(kind, raw, ctx) {
    raw = raw || {};
    ctx = ctx || {};
    var message = clip(scrubText(raw.message).trim(), MAX_MESSAGE);
    if (isNoise(message)) return null;
    var line = parseInt(raw.line, 10);
    var col = parseInt(raw.col, 10);
    return {
      page: pageName(ctx.pathname),
      app_version: clip(ctx.appVersion || "", 120) || null,
      kind: kind,
      message: message,
      source: clip(scrubUrl(raw.source), MAX_SOURCE) || null,
      line_no: line > 0 ? line : null,
      col_no: col > 0 ? col : null,
      stack: clip(scrubText(raw.stack), MAX_STACK) || null,
      user_agent: clip(ctx.userAgent || "", 300) || null,
    };
  }

  // Two rows with the same fingerprint are the same fault.
  function fingerprint(row) {
    return [row.kind, row.message, row.source || "", row.line_no || "", row.col_no || ""].join("|");
  }

  // What an error event, a rejection or a thrown value says about itself.
  function describe(value) {
    if (value && typeof value === "object") {
      var msg = value.message != null ? value.message : (value.error_description || value.error || "");
      if (!msg) { try { msg = JSON.stringify(value); } catch (_) { msg = String(value); } }
      return { message: (value.name && value.name !== "Error" ? value.name + ": " : "") + msg, stack: value.stack || "" };
    }
    return { message: String(value), stack: "" };
  }

  // env: { context() -> ctx, canSend() -> bool, send(row) -> Promise<"ok"|"off"|"retry"> }
  function createReporter(env) {
    var queue = [];
    var seen = {};
    var taken = 0;
    var off = false;
    var busy = false;

    function flush() {
      if (off || busy || !queue.length) return;
      var ready = false;
      try { ready = !!env.canSend(); } catch (_) { ready = false; }
      if (!ready) return;
      busy = true;
      var row = queue.shift();
      var done = function (result) {
        busy = false;
        if (result === "off") { off = true; queue.length = 0; return; }
        if (result === "retry") { queue.unshift(row); return; }   // next report or sign-in tries again
        flush();
      };
      try { Promise.resolve(env.send(row)).then(done, function () { done("retry"); }); }
      catch (_) { done("retry"); }
    }

    function report(kind, raw) {
      try {
        if (off || taken >= MAX_PER_LOAD) return false;
        var row = normalize(kind, raw, env.context());
        if (!row) return false;
        var fp = fingerprint(row);
        if (seen[fp]) return false;
        seen[fp] = true;
        taken++;
        queue.push(row);
        flush();
        return true;
      } catch (_) { return false; }
    }

    return {
      report: report,
      flush: flush,
      pending: function () { return queue.length; },
      isOff: function () { return off; },
    };
  }

  root.settyErrorReport = {
    normalize: normalize,
    fingerprint: fingerprint,
    scrubUrl: scrubUrl,
    scrubText: scrubText,
    pageName: pageName,
    isNoise: isNoise,
    describe: describe,
    createReporter: createReporter,
    MAX_PER_LOAD: MAX_PER_LOAD,
  };

  // ── browser wiring (skipped where there is no page, e.g. the unit tests) ────
  if (!root.document || typeof root.addEventListener !== "function") return;

  var hooked = false;
  function auth() { return root.settyAuth || null; }

  var reporter = createReporter({
    context: function () {
      return {
        pathname: root.location && root.location.pathname,
        appVersion: root.__appVersion,
        userAgent: root.navigator && root.navigator.userAgent,
      };
    },
    canSend: function () {
      var a = auth();
      if (a && !hooked && typeof a.onChange === "function") {
        hooked = true;
        a.onChange(function () { reporter.flush(); });
      }
      return !!(a && a.isSignedIn && a.isSignedIn());
    },
    send: function (row) {
      var a = auth();
      return root.fetch(a.supabaseUrl() + "/rest/v1/" + TABLE, {
        method: "POST",
        keepalive: true,
        headers: {
          apikey: a.anonKey(),
          Authorization: "Bearer " + a.token(),
          "Content-Type": "application/json",
          Prefer: "return=minimal",
        },
        body: JSON.stringify(row),
      }).then(function (res) {
        if (res.ok) return "ok";
        // No table yet, or the insert is refused: stop for this page load.
        if (res.status === 404 || res.status === 401 || res.status === 403 || res.status === 400) return "off";
        return "retry";
      }, function () { return "retry"; });
    },
  });

  // Capture phase: a <script> or stylesheet that fails to load does not bubble.
  root.addEventListener("error", function (ev) {
    try {
      var t = ev && ev.target;
      if (t && t !== root && t.tagName) {
        var tag = String(t.tagName).toUpperCase();
        var isSheet = tag === "LINK" && /stylesheet/i.test(t.rel || "");
        if (tag !== "SCRIPT" && !isSheet) return;            // images come and go; not a broken page
        reporter.report("resource", {
          message: "Failed to load " + (isSheet ? "stylesheet" : "script"),
          source: t.src || t.href || "",
        });
        return;
      }
      var d = describe(ev && ev.error != null ? ev.error : (ev && ev.message));
      reporter.report("error", {
        message: (ev && ev.message) || d.message,
        source: ev && ev.filename,
        line: ev && ev.lineno,
        col: ev && ev.colno,
        stack: d.stack,
      });
    } catch (_) {}
  }, true);

  root.addEventListener("unhandledrejection", function (ev) {
    try {
      var d = describe(ev && ev.reason);
      reporter.report("rejection", { message: d.message, stack: d.stack });
    } catch (_) {}
  });

  // Sign-in can finish long after an error was queued.
  root.addEventListener("load", function () { reporter.flush(); });

  root.settyReportError = function (err, what) {
    var d = describe(err);
    return reporter.report("manual", { message: (what ? String(what) + ": " : "") + d.message, stack: d.stack });
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
