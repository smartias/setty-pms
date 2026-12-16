/* meetingRecorder.js: the browser logic behind the Notes tab's "Record meeting"
   (MeetingRecorderPanel in SettyPMS.html). Tests: meetingRecorder.test.mjs.

   How a recording works:
     1. The microphone is recorded in PIECES of about four minutes. Each piece
        is a complete audio file of its own (a new MediaRecorder per piece),
        because the transcription service needs whole files and because a
        dropped connection then costs one piece, not the meeting.
     2. Each piece is sent to the meeting-notes function the moment it ends
        and comes back as text. The audio is then let go: nothing is saved in
        the browser, on Supabase or on SharePoint.
     3. On Stop the pieces' text is joined and sent once more for the draft.
     4. The person edits the draft and presses File; only then is anything
        written to the project (pms-mcp /meeting/file).

   A plain script, not an ES module, so it exists before the JSX blocks run.
   Everything hangs on window.MeetingRecorder. */
(function (root) {
  "use strict";

  var SEGMENT_MS = 4 * 60 * 1000;
  var AUDIO_BITS_PER_SECOND = 32000;   // speech; about 1 MB per four minutes
  var MIN_PIECE_BYTES = 800;           // an empty container: nothing was recorded
  // First match wins. Opus in WebM is Chrome, Edge and Firefox; MP4 is Safari.
  var MIME_TYPES = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"];
  var ITEM_TYPES = ["decision", "action_item", "open_question"];
  var ITEM_LABELS = { decision: "Decision", action_item: "Action item", open_question: "Open question" };
  var MEETING_KINDS = [["client", "With outside parties"], ["internal", "Internal (Setty only)"], ["site", "Site visit"]];
  var LIMITS = { title: 120, minutes: 40000, items: 60, itemText: 1000 };

  function pickMimeType(isSupported) {
    for (var i = 0; i < MIME_TYPES.length; i++) {
      try { if (isSupported(MIME_TYPES[i])) return MIME_TYPES[i]; } catch (e) { /* try the next */ }
    }
    return "";
  }

  // Whether this browser can record at all, and why not when it cannot.
  function support(win) {
    var w = win || root;
    if (!w.navigator || !w.navigator.mediaDevices || !w.navigator.mediaDevices.getUserMedia) {
      return { ok: false, why: "This browser cannot use the microphone from a web page. Use Edge, Chrome or Safari." };
    }
    if (typeof w.MediaRecorder !== "function") {
      return { ok: false, why: "This browser cannot record audio. Use a current Edge, Chrome or Safari." };
    }
    if (!pickMimeType(function (t) { return w.MediaRecorder.isTypeSupported(t); })) {
      return { ok: false, why: "This browser records in a format the transcription cannot read." };
    }
    return { ok: true, why: "" };
  }

  function formatElapsed(ms) {
    var s = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
    var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    var two = function (n) { return (n < 10 ? "0" : "") + n; };
    return (h ? h + ":" + two(m) : String(m)) + ":" + two(sec);
  }

  // The local calendar day, YYYY-MM-DD (toISOString would give tomorrow's
  // date for an evening meeting in US time zones).
  function localIsoDate(d) {
    var x = d || new Date();
    var two = function (n) { return (n < 10 ? "0" : "") + n; };
    return x.getFullYear() + "-" + two(x.getMonth() + 1) + "-" + two(x.getDate());
  }

  function isIsoDate(s) {
    if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    var d = new Date(s + "T00:00:00Z");
    return isFinite(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }

  // What a microphone refusal means, in words a person can act on.
  function micErrorMessage(err) {
    var name = (err && err.name) || "";
    if (name === "NotAllowedError" || name === "SecurityError") {
      return "The browser blocked the microphone. Click the padlock (or camera) icon in the address bar, allow the microphone for this site, then press Start again.";
    }
    if (name === "NotFoundError" || name === "OverconstrainedError") return "No microphone was found on this device.";
    if (name === "NotReadableError" || name === "AbortError") return "The microphone is in use by another program, or the system refused it. Close the other program and try again.";
    return "The microphone could not be started" + (err && err.message ? ": " + err.message : ".");
  }

  // The transcript sent for the draft: each piece under its own marker, in
  // order. The marker tells the note writer that speaker numbers start over.
  function joinPieces(pieces) {
    var out = [];
    var list = (pieces || []).slice().sort(function (a, b) { return a.n - b.n; });
    for (var i = 0; i < list.length; i++) {
      var text = String(list[i].text || "").trim();
      if (text) out.push("--- piece " + list[i].n + " ---\n" + text);
    }
    return out.join("\n\n");
  }

  // Names that help the transcription spell things: the project, its people.
  function hintPhrases(project, staff) {
    var out = [], seen = {};
    var add = function (v) {
      var s = String(v == null ? "" : v).replace(/\s+/g, " ").trim();
      var m = /^([^,]+),\s*(.+)$/.exec(s);           // "Last, First" -> "First Last"
      if (m && !/\b(inc|llc|llp|pc|pllc|corp)\b\.?$/i.test(s)) s = m[2] + " " + m[1];
      var k = s.toLowerCase();
      if (s.length < 2 || s.length > 80 || seen[k] || s.indexOf("@") !== -1) return;
      seen[k] = true; out.push(s);
    };
    var p = project || {};
    add(p.name); add(p.client); add(p.clientName); add(p.architect); add(p.owner); add(p.projectManager);
    (p.teamMembers || []).forEach(function (t) { add(t && (t.name || t.staffName)); });
    (p.contacts || []).forEach(function (c) { if (c) { add(c.name); add(c.company); } });
    (staff || []).forEach(function (s) { add(s && s.name); });
    return out.slice(0, 60);
  }

  // The editable form the review screen works on, from a draft.
  function formFromDraft(draft, start) {
    var d = draft || {}, s = start || {};
    return {
      title: String(s.title || d.title || "").slice(0, LIMITS.title),
      meetingDate: s.meetingDate || localIsoDate(),
      meetingType: s.meetingType || "client",
      attendees: (d.attendees || []).join("\n"),
      minutes: String(d.minutes || ""),
      items: (d.items || []).map(function (it, i) {
        return { key: "i" + i, type: ITEM_TYPES.indexOf(it.type) === -1 ? "action_item" : it.type, text: String(it.text || ""), owner: String(it.owner || ""), dueDate: isIsoDate(it.dueDate) ? it.dueDate : "" };
      }),
    };
  }

  // What stops a form from being filed. Empty list = ready.
  function filingProblems(form, project) {
    var f = form || {}, out = [];
    if (!String((project && project.projectNumber) || "").trim()) out.push("This project has no project number yet. Give it one on the Overview tab first.");
    if (String(f.title || "").trim().length < 3) out.push("Give the meeting a title.");
    if (!isIsoDate(f.meetingDate)) out.push("Pick the meeting date.");
    if (String(f.minutes || "").length > LIMITS.minutes) out.push("The summary is too long (" + String(f.minutes).length + " characters; the limit is " + LIMITS.minutes + ").");
    var items = (f.items || []).filter(function (it) { return String(it.text || "").trim(); });
    if (items.length > LIMITS.items) out.push("There are " + items.length + " items; one meeting can file " + LIMITS.items + ". Merge or remove some.");
    items.forEach(function (it, i) {
      if (String(it.text).trim().length > LIMITS.itemText) out.push("Item " + (i + 1) + " is too long; shorten it to " + LIMITS.itemText + " characters.");
      if (it.dueDate && !isIsoDate(it.dueDate)) out.push("Item " + (i + 1) + " has a due date that is not a real date.");
    });
    if (!String(f.minutes || "").trim() && !items.length) out.push("There is nothing to file: write a summary or add an item.");
    return out;
  }

  // The body for pms-mcp /meeting/file (the file_meeting_minutes fields).
  // confirmed:true because the person has just read and approved these.
  function filingBody(form, project) {
    var f = form || {};
    var one = function (v) { return String(v == null ? "" : v).replace(/\s+/g, " ").trim(); };
    return {
      projectNumber: one(project && project.projectNumber),
      meetingDate: f.meetingDate,
      title: one(f.title).slice(0, LIMITS.title),
      meetingType: f.meetingType || "client",
      attendees: String(f.attendees || "").split(/\n|;/).map(one).filter(Boolean).slice(0, 60),
      minutes: String(f.minutes || "").trim(),
      items: (f.items || []).filter(function (it) { return one(it.text); }).map(function (it) {
        var row = { type: it.type, text: one(it.text) };
        if (one(it.owner)) row.owner = one(it.owner);
        if (isIsoDate(it.dueDate)) row.dueDate = it.dueDate;
        return row;
      }),
      confirmed: true,
    };
  }

  // What the person is told after filing, from the tool's answer.
  function filingSummary(answer) {
    var a = answer || {}, c = a.counts || {}, lines = [];
    if (a.alreadyFiled) return ["Minutes with this date and title were already filed for this project, so nothing new was written. If this was a different meeting, change the title and file again."];
    var n = function (k, one, many) { var v = Number(c[k]) || 0; return v ? v + " " + (v === 1 ? one : many) : ""; };
    var parts = [n("decisions", "decision", "decisions"), n("actionItems", "action item", "action items"), n("openQuestions", "open question", "open questions")].filter(Boolean);
    lines.push("Filed to project " + (a.project || "") + (parts.length ? ": " + parts.join(", ") + "." : " with no items."));
    if (c.trackedActionItems) lines.push(c.trackedActionItems + " Setty action item" + (c.trackedActionItems === 1 ? " is" : "s are") + " now tracked on the project.");
    if (c.followupsCreated) lines.push(c.followupsCreated + " follow-up" + (c.followupsCreated === 1 ? " was" : "s were") + " added to your list for items owned outside Setty.");
    if (a.heldForReview) lines.push(a.heldForReview + (a.reviewWhere ? " Where: " + a.reviewWhere : ""));
    if (a.unowned) lines.push(String(a.unowned).replace(/ Ask the user who owns each\.$/, ""));
    (a.followupErrors || []).forEach(function (e) { lines.push("A follow-up could not be created: " + e); });
    return lines;
  }

  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  // Run fn up to `tries` times. fn resolves { ok, retry?, ... }; a thrown
  // error (the network dropped) is retried too. Returns the last answer.
  function withRetry(fn, opts) {
    var o = opts || {}, tries = o.tries || 3, delays = o.delays || [1500, 5000, 12000], pause = o.wait || wait;
    var attempt = function (i) {
      return Promise.resolve().then(fn).then(
        function (res) {
          if (res && res.ok) return res;
          if (!res || res.retry === false || i + 1 >= tries) return res || { ok: false, error: "No answer." };
          return pause(delays[Math.min(i, delays.length - 1)]).then(function () { return attempt(i + 1); });
        },
        function (err) {
          if (i + 1 >= tries) return { ok: false, error: "The connection dropped" + (err && err.message ? " (" + err.message + ")" : "") + ".", network: true };
          return pause(delays[Math.min(i, delays.length - 1)]).then(function () { return attempt(i + 1); });
        }
      );
    };
    return attempt(0);
  }

  /**
   * The piece-by-piece recorder. `stream` is the audio to record;
   * `onPiece({ n, blob, type })` is called for each finished piece, in order.
   *   start()  begin (or resume after pause)
   *   pause()  end the current piece and wait
   *   stop()   end the current piece; resolves when it has been handed over
   * A new MediaRecorder is started BEFORE the old one is stopped, so nothing
   * said at the join is lost (a word may appear in both pieces instead).
   */
  function createSegmenter(opts) {
    var o = opts || {};
    var Rec = o.MediaRecorder || root.MediaRecorder;
    var stream = o.stream, onPiece = o.onPiece || function () {}, onError = o.onError || function () {};
    var segmentMs = o.segmentMs || SEGMENT_MS;
    var setT = o.setTimeout || function (f, ms) { return setTimeout(f, ms); };
    var clearT = o.clearTimeout || function (t) { clearTimeout(t); };
    var mime = o.mimeType != null ? o.mimeType : pickMimeType(function (t) { return Rec.isTypeSupported(t); });
    var current = null, timer = null, count = 0, pending = [];

    function begin() {
      var n = ++count, chunks = [], rec;
      try { rec = new Rec(stream, mime ? { mimeType: mime, audioBitsPerSecond: AUDIO_BITS_PER_SECOND } : { audioBitsPerSecond: AUDIO_BITS_PER_SECOND }); }
      catch (e) { count--; onError(e); return null; }
      var done;
      var finished = new Promise(function (r) { done = r; });
      rec.ondataavailable = function (ev) { if (ev && ev.data && ev.data.size) chunks.push(ev.data); };
      rec.onerror = function (ev) { onError((ev && ev.error) || new Error("The recorder stopped unexpectedly.")); };
      rec.onstop = function () {
        var type = rec.mimeType || mime || "audio/webm";
        var blob = new Blob(chunks, { type: type });
        chunks = [];
        try { if (blob.size >= MIN_PIECE_BYTES) onPiece({ n: n, blob: blob, type: type }); } catch (e) { onError(e); }
        done();
      };
      pending.push(finished);
      rec.start();
      return rec;
    }
    function end(rec) { try { if (rec && rec.state !== "inactive") rec.stop(); } catch (e) { onError(e); } }
    function arm() {
      clearT(timer);
      timer = setT(function () {
        var old = current;
        current = begin();
        end(old);
        if (current) arm();
      }, segmentMs);
    }
    return {
      mimeType: mime,
      start: function () { if (current) return; current = begin(); if (current) arm(); },
      pause: function () { clearT(timer); var old = current; current = null; end(old); },
      stop: function () {
        clearT(timer); var old = current; current = null; end(old);
        var all = pending; pending = [];
        return Promise.all(all).then(function () {});
      },
      isRecording: function () { return !!current; },
      pieceCount: function () { return count; },
    };
  }

  root.MeetingRecorder = {
    SEGMENT_MS: SEGMENT_MS, ITEM_TYPES: ITEM_TYPES, ITEM_LABELS: ITEM_LABELS, MEETING_KINDS: MEETING_KINDS, LIMITS: LIMITS,
    pickMimeType: pickMimeType, support: support, formatElapsed: formatElapsed, localIsoDate: localIsoDate,
    isIsoDate: isIsoDate, micErrorMessage: micErrorMessage, joinPieces: joinPieces, hintPhrases: hintPhrases,
    formFromDraft: formFromDraft, filingProblems: filingProblems, filingBody: filingBody, filingSummary: filingSummary,
    withRetry: withRetry, createSegmenter: createSegmenter,
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
