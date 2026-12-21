/* timesheetImport.js — read a timesheet-hours export into rows for
   pms_timesheet_hours.

   SETTYfy (the intranet) owns timesheets. Until it serves them over an API,
   hours reach the PMS as a file an admin uploads on the Admin console's
   Integration tab: a CSV or an Excel sheet with ONE ROW PER ENTRY (a project,
   a date, a person, hours). The file's layout was not agreed when this was
   written, so nothing here depends on column order or exact header text:
   columns are found by header name from the lists in FIELDS, and a file that
   lacks a project, a date or an hours column is refused with a message that
   names what is missing.

   Not handled: a "wide" sheet with one column per day or week. Ask for the
   long form, or add the unpivot here.

   Dates. An Excel date cell arrives as a Date or a serial number and is
   unambiguous. A text date like 03/04/2026 is not: the US reads March 4, the
   team that runs SETTYfy (India) reads 3 April. tsDateOrder looks at every
   text date in the file: one with a first number over 12 settles it as
   day-first, a second number over 12 as month-first, both in one file is an
   error, and neither leaves it "ambiguous" (read month-first, and the caller
   must say so before anything is loaded).

   A plain script, not an ES module (like greetingName.js), so the Admin
   console loads it with <script src>. Tests: timesheetImport.test.mjs. */
(function (root) {
  "use strict";

  // Field → header names that mean it, compared after tsHeaderKey (lower case,
  // letters and digits only). First match in the header row wins; a header is
  // used for one field only.
  var FIELDS = {
    project_number: ["projectnumber", "projectno", "projectnum", "projectcode", "projectid", "project", "jobnumber", "jobno", "job"],
    work_date: ["workdate", "date", "entrydate", "timesheetdate", "day", "weekending", "weekend", "weekstart", "weekstarting", "week", "perioddate", "period"],
    hours: ["hours", "hrs", "totalhours", "hoursworked", "duration", "time", "qty", "quantity"],
    employee: ["employee", "employeename", "name", "staff", "staffname", "person", "teammember", "user", "username", "resource"],
    employee_email: ["email", "employeeemail", "emailaddress", "useremail", "mail"],
    sov_line: ["sovline", "sov", "sovitem", "scheduleofvalues", "feeline", "phase", "task", "taskname", "milestone", "activity", "costcode"],
    note: ["note", "notes", "comment", "comments", "description", "remarks", "memo"],
  };
  var REQUIRED = ["project_number", "work_date", "hours"];
  var LABEL = { project_number: "project number", work_date: "date", hours: "hours" };

  function tsHeaderKey(h) { return String(h == null ? "" : h).toLowerCase().replace(/[^a-z0-9]/g, ""); }

  // { field: column index } for the fields this header row carries.
  function tsHeaderMap(headers) {
    var keys = (headers || []).map(tsHeaderKey), used = {}, map = {};
    Object.keys(FIELDS).forEach(function (field) {
      for (var a = 0; a < FIELDS[field].length; a++) {
        var i = keys.indexOf(FIELDS[field][a]);
        if (i >= 0 && !used[i]) { map[field] = i; used[i] = true; return; }
      }
    });
    return map;
  }

  // CSV text → rows of cells. Quoted fields, doubled quotes, line breaks
  // inside quotes; the delimiter is whichever of , ; tab is most common on the
  // first line (Excel in some locales saves "CSV" with semicolons).
  function tsCsvToMatrix(text) {
    var s = String(text == null ? "" : text).replace(/^\uFEFF/, "");
    var first = s.split(/\r?\n/, 1)[0] || "";
    var delim = ",", best = -1;
    [",", ";", "\t"].forEach(function (d) { var n = first.split(d).length; if (n > best) { best = n; delim = d; } });
    var rows = [], row = [], cell = "", q = false;
    for (var i = 0; i < s.length; i++) {
      var c = s[i];
      if (q) {
        if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; }
        else cell += c;
      } else if (c === '"' && cell === "") q = true;
      else if (c === delim) { row.push(cell); cell = ""; }
      else if (c === "\n" || c === "\r") {
        if (c === "\r" && s[i + 1] === "\n") i++;
        row.push(cell); rows.push(row); row = []; cell = "";
      } else cell += c;
    }
    if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }

  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function ymd(y, m, d) {
    if (!(y >= 1990 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
    var t = new Date(Date.UTC(y, m - 1, d));
    if (t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null; // 31 June
    return y + "-" + pad(m) + "-" + pad(d);
  }
  var MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  var SLASHED = /^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2}|\d{4})$/;

  // "mdy" | "dmy" | "ambiguous" | "conflict" for the text dates in a column;
  // "none" when it has no slashed text dates (ISO text or real date cells).
  function tsDateOrder(values) {
    var dmy = false, mdy = false, any = false;
    (values || []).forEach(function (v) {
      if (typeof v !== "string") return;
      var m = SLASHED.exec(v.trim()); if (!m) return;
      any = true;
      if (+m[1] > 12) dmy = true;
      if (+m[2] > 12) mdy = true;
    });
    return !any ? "none" : dmy && mdy ? "conflict" : dmy ? "dmy" : mdy ? "mdy" : "ambiguous";
  }

  // One cell → "YYYY-MM-DD", or null when it is not a date. order is "dmy" or
  // anything else for month-first.
  function tsParseDate(v, order) {
    if (v == null || v === "") return null;
    if (v instanceof Date || Object.prototype.toString.call(v) === "[object Date]") {
      if (isNaN(v.getTime())) return null;
      // SheetJS builds cell dates at local midnight, and some builds land a few
      // seconds before it. Half a day forward, then the local calendar day.
      var t = new Date(v.getTime() + 12 * 3600 * 1000);
      return ymd(t.getFullYear(), t.getMonth() + 1, t.getDate());
    }
    if (typeof v === "number") { // Excel serial: days since 1899-12-30
      if (!(v > 20000 && v < 80000)) return null;
      var u = new Date(Math.round((Math.floor(v) - 25569) * 86400000));
      return ymd(u.getUTCFullYear(), u.getUTCMonth() + 1, u.getUTCDate());
    }
    var s = String(v).trim(), m;
    if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/.exec(s))) return ymd(+m[1], +m[2], +m[3]);
    if ((m = SLASHED.exec(s))) {
      var y = +m[3]; if (m[3].length === 2) y += 2000;
      return order === "dmy" ? ymd(y, +m[2], +m[1]) : ymd(y, +m[1], +m[2]);
    }
    // 4-Mar-2026, 4 March 2026, Mar 4, 2026
    if ((m = /^(\d{1,2})[\s\-]([A-Za-z]{3,9})[\s\-,]+(\d{4})$/.exec(s)) && MONTHS[m[2].slice(0, 3).toLowerCase()])
      return ymd(+m[3], MONTHS[m[2].slice(0, 3).toLowerCase()], +m[1]);
    if ((m = /^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})$/.exec(s)) && MONTHS[m[1].slice(0, 3).toLowerCase()])
      return ymd(+m[3], MONTHS[m[1].slice(0, 3).toLowerCase()], +m[2]);
    return null;
  }

  // Hours as a number rounded to 2 places, or null. Accepts 7.5, "7.5",
  // "7,5", "7:30" and "7.5 h". Negative values are kept: a correction entry.
  function tsParseHours(v) {
    if (v == null || v === "") return null;
    var n;
    if (typeof v === "number") n = v;
    else {
      var s = String(v).trim().replace(/\s*(hours?|hrs?|h)$/i, ""), m;
      if ((m = /^(-?)(\d{1,3}):([0-5]\d)$/.exec(s))) n = (m[1] ? -1 : 1) * (+m[2] + +m[3] / 60);
      else if (/^-?\d+,\d{1,2}$/.test(s)) n = Number(s.replace(",", "."));
      else if (/^-?(\d+\.?\d*|\.\d+)$/.test(s)) n = Number(s);
      else return null;
    }
    if (!isFinite(n) || Math.abs(n) > 1000) return null;
    return Math.round(n * 100) / 100;
  }

  // The firm's number as the PMS stores it: trimmed, upper case, no leading #.
  function tsNormProjectNumber(v) {
    return String(v == null ? "" : v).trim().replace(/^#\s*/, "").replace(/\s+/g, " ").toUpperCase();
  }

  function isBlankRow(r) { return !r || r.every(function (c) { return c == null || String(c).trim() === ""; }); }
  function text(v) { return v == null ? "" : String(v).trim(); }

  // matrix (rows of cells, as tsCsvToMatrix or SheetJS header:1 give them) →
  //   { ok, error, headerRow, columns, dateOrder, rows, skipped, zeroHours }
  // rows: { project_number, work_date, employee, employee_email, sov_line,
  //         hours, note }, with entries that share a project, date, person and
  // SOV line added together (the table holds one row per such key).
  // skipped: { line, reason } with the 1-based line in the file.
  function tsParseRows(matrix) {
    var out = { ok: false, error: "", headerRow: -1, columns: {}, dateOrder: "", rows: [], skipped: [], zeroHours: 0 };
    matrix = matrix || [];
    // The header is the first of the top 15 rows that names every required
    // column: exports often start with a title and a blank line.
    var map = null, h = -1, bestMissing = null;
    for (var i = 0; i < matrix.length && i < 15; i++) {
      if (isBlankRow(matrix[i])) continue;
      var m = tsHeaderMap(matrix[i]);
      var missing = REQUIRED.filter(function (f) { return m[f] == null; });
      if (!missing.length) { map = m; h = i; break; }
      if (!bestMissing || missing.length < bestMissing.length) bestMissing = missing;
    }
    if (!map) {
      out.error = matrix.length
        ? "Could not find the column headings. The file needs a column for " +
          (bestMissing || REQUIRED).map(function (f) { return LABEL[f]; }).join(" and ") +
          " (for example \"Project Number\", \"Date\", \"Hours\")."
        : "The file is empty.";
      return out;
    }
    out.headerRow = h + 1;
    Object.keys(map).forEach(function (f) { out.columns[f] = text(matrix[h][map[f]]); });

    var body = matrix.slice(h + 1);
    var order = tsDateOrder(body.map(function (r) { return r ? r[map.work_date] : null; }));
    if (order === "conflict") {
      out.error = "The dates in this file are written two ways: some rows are day-first (31/01/2026) and some " +
        "month-first (01/31/2026). Export the dates as YYYY-MM-DD and load it again.";
      return out;
    }
    out.dateOrder = order;

    var byKey = {};
    body.forEach(function (r, k) {
      var line = h + 2 + k;
      if (isBlankRow(r)) return;
      var pn = tsNormProjectNumber(r[map.project_number]);
      var rawHours = r[map.hours];
      // A totals line at the bottom: no project and no date.
      if (!pn && text(r[map.work_date]) === "") { out.skipped.push({ line: line, reason: "no project number or date (a total line?)" }); return; }
      if (!pn) { out.skipped.push({ line: line, reason: "no project number" }); return; }
      var d = tsParseDate(r[map.work_date], order);
      if (!d) { out.skipped.push({ line: line, reason: "date not understood: " + text(r[map.work_date]).slice(0, 30) }); return; }
      if (rawHours == null || text(rawHours) === "") { out.zeroHours++; return; }
      var hrs = tsParseHours(rawHours);
      if (hrs == null) { out.skipped.push({ line: line, reason: "hours not understood: " + text(rawHours).slice(0, 30) }); return; }
      if (hrs === 0) { out.zeroHours++; return; }
      var email = map.employee_email != null ? text(r[map.employee_email]).toLowerCase() : "";
      var emp = map.employee != null ? text(r[map.employee]) : "";
      if (!email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emp)) email = emp.toLowerCase(); // a name column that holds addresses
      var sov = map.sov_line != null ? text(r[map.sov_line]) : "";
      var note = map.note != null ? text(r[map.note]) : "";
      var key = [pn, d, (email || emp).toLowerCase(), sov.toLowerCase()].join("\u0001");
      var have = byKey[key];
      if (have) {
        have.hours = Math.round((have.hours + hrs) * 100) / 100;
        if (note && have.note.indexOf(note) < 0) have.note = have.note ? have.note + "; " + note : note;
      } else {
        byKey[key] = { project_number: pn, work_date: d, employee: emp, employee_email: email, sov_line: sov, hours: hrs, note: note };
        out.rows.push(byKey[key]);
      }
    });
    if (!out.rows.length) { out.error = "No rows with a project number, a date and hours were found below the headings on line " + out.headerRow + "."; return out; }
    out.ok = true;
    return out;
  }

  // What a load would put in, for the preview. known: the PMS's project
  // numbers (any case). Unmatched numbers are still loaded: SETTYfy carries
  // projects the PMS has no record for yet.
  function tsSummarize(rows, known) {
    var set = {}; (known || []).forEach(function (n) { set[tsNormProjectNumber(n)] = true; });
    var per = {}, people = {}, total = 0, from = null, to = null;
    (rows || []).forEach(function (r) {
      total += r.hours;
      if (!from || r.work_date < from) from = r.work_date;
      if (!to || r.work_date > to) to = r.work_date;
      var who = (r.employee_email || r.employee || "").toLowerCase(); if (who) people[who] = true;
      var p = per[r.project_number] || (per[r.project_number] = { project_number: r.project_number, hours: 0, rows: 0, known: !!set[r.project_number] });
      p.hours = Math.round((p.hours + r.hours) * 100) / 100; p.rows++;
    });
    var projects = Object.keys(per).map(function (k) { return per[k]; }).sort(function (a, b) { return b.hours - a.hours; });
    return {
      rows: (rows || []).length, hours: Math.round(total * 100) / 100, from: from, to: to,
      people: Object.keys(people).length, projects: projects,
      matched: projects.filter(function (p) { return p.known; }).length,
      unmatched: projects.filter(function (p) { return !p.known; }),
    };
  }

  root.tsHeaderKey = tsHeaderKey;
  root.tsHeaderMap = tsHeaderMap;
  root.tsCsvToMatrix = tsCsvToMatrix;
  root.tsDateOrder = tsDateOrder;
  root.tsParseDate = tsParseDate;
  root.tsParseHours = tsParseHours;
  root.tsNormProjectNumber = tsNormProjectNumber;
  root.tsParseRows = tsParseRows;
  root.tsSummarize = tsSummarize;
})(typeof globalThis !== "undefined" ? globalThis : this);
