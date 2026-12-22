// caDriveGhost.js: "ghost" rows for RFI and submittal files that are on a
// regional network drive (NY N:, DC I: / W:, Baltimore SAOP) and not in
// SharePoint. The rows come from the pms_ca_drive_files(project number)
// database function, one per item; these helpers match them to the PMS log
// and word them. A plain <script src> (not a module), like greetingName.js.
// Tests: caDriveGhost.test.mjs.
(function (root) {
  "use strict";

  // Browsers keep this file for a while after a page update. SettyPMS.html
  // loads it as caDriveGhost.js?v=<this number>; BUMP BOTH whenever this file
  // changes (the test fails if they differ). On 2026-12-21 a page that was two
  // versions newer than its cached copy of this file reported "caDriveGhost.js
  // did not load" when the new button called a function the old copy lacked.
  var CA_DRIVE_GHOST_VERSION = "11";
  root.CA_DRIVE_GHOST_VERSION = CA_DRIVE_GHOST_VERSION;

  // How an item number is compared with the number on a drive folder. Letters
  // and digits only, lower case. RFIs also drop a leading "rfi" and leading
  // zeros, because the log says "004" where the folder says "RFI-004".
  // Submittals are compared whole: "260533-021-0" and "260533-021-1" are two
  // different items. Only the padding of the last part (the revision) is
  // ignored: a Newforma report writes "262726-108-001" where the drive folder
  // is "262726-108-1", and on 2026-12-22 that left imported items unmatched.
  // The spec section and the sequence number keep their zeros.
  function caDriveKey(kind, number) {
    var raw = String(number == null ? "" : number).toLowerCase();
    if (String(kind).toLowerCase() !== "rfi") {
      var parts = raw.split("-").map(function (p) { return p.replace(/[^a-z0-9]/g, ""); }).filter(Boolean);
      if (parts.length >= 3 && /^[0-9]+$/.test(parts[parts.length - 1])) {
        parts[parts.length - 1] = parts[parts.length - 1].replace(/^0+(?=[0-9])/, "");
      }
      return parts.join("");
    }
    // An RFI keeps its dot: "RFI-001.1" is a follow-up to RFI-001, not RFI-11.
    return raw.replace(/[^a-z0-9.]/g, "").replace(/^rfi/, "").replace(/^[.]+|[.]+$/g, "").replace(/^0+(?=[a-z0-9])/, "");
  }

  function kindOf(v) { return /^rfi$/i.test(String(v || "").trim()) ? "rfi" : "submittal"; }

  // rows -> { "rfi|327": [row, ...], ... }. An item can have a folder on more
  // than one drive (DC has I: and W:), so each key holds a list.
  function caDriveIndex(rows) {
    var out = {};
    (Array.isArray(rows) ? rows : []).forEach(function (r) {
      if (!r || !r.drive || !r.folder || !(Number(r.files) > 0)) return;
      var kind = kindOf(r.kind);
      var key = caDriveKey(kind, r.number);
      if (!key) return;
      var id = kind + "|" + key;
      (out[id] = out[id] || []).push(r);
    });
    return out;
  }

  // The drive rows for one logged item, [] when there are none.
  function caDriveFor(index, kind, number) {
    var key = caDriveKey(kindOf(kind), number);
    if (!index || !key) return [];
    return index[kindOf(kind) + "|" + key] || [];
  }

  // What a person types into File Explorer. A one-letter label is a mapped
  // drive letter ("N" -> N:\SAP\2019\...); a longer one ("SAOP") is the name
  // the region gave the share, so it is shown as a name, not a letter.
  function caDrivePath(row) {
    if (!row || !row.folder) return "";
    var path = String(row.folder).replace(/^\/+|\/+$/g, "").replace(/\//g, "\\");
    var label = String(row.drive || "").trim();
    if (/^[A-Za-z]$/.test(label)) return label.toUpperCase() + ":\\" + path;
    return (label ? label + " drive: " : "") + path;
  }

  function caDriveName(row) {
    var label = String((row && row.drive) || "").trim();
    return /^[A-Za-z]$/.test(label) ? label.toUpperCase() + ": drive" : (label ? label + " drive" : "network drive");
  }

  function totalFiles(rows) {
    return (rows || []).reduce(function (n, r) { return n + (Number(r.files) || 0); }, 0);
  }

  // Short text for the badge in a list row: "N: 4".
  function caDriveBadgeText(rows) {
    if (!rows || !rows.length) return "";
    var labels = [];
    rows.forEach(function (r) {
      var l = String(r.drive || "").trim();
      l = /^[A-Za-z]$/.test(l) ? l.toUpperCase() + ":" : l;
      if (l && labels.indexOf(l) === -1) labels.push(l);
    });
    return labels.join(" ") + " " + totalFiles(rows);
  }

  // One sentence for a tooltip: "4 files on the N: drive, not shown in SharePoint".
  function caDriveSummary(rows) {
    if (!rows || !rows.length) return "";
    var n = totalFiles(rows);
    var names = [];
    rows.forEach(function (r) { var d = caDriveName(r); if (names.indexOf(d) === -1) names.push(d); });
    return n + " file" + (n === 1 ? "" : "s") + " on the " + names.join(" and the ");
  }

  // ── Part 2: Outgoing / Incoming / Emails folders (pms_project_drive_folders) ──
  // rows -> the rows of the asked areas, newest first, plus the true totals
  // (the database sends at most 150 folders per area).
  function caDriveFolders(rows, areas) {
    var want = (Array.isArray(areas) ? areas : [areas]).map(function (a) { return String(a || "").toLowerCase(); });
    var list = (Array.isArray(rows) ? rows : []).filter(function (r) {
      return r && r.drive && r.folder && Number(r.files) > 0 && want.indexOf(String(r.area || "").toLowerCase()) !== -1;
    });
    // Outgoing packages carry their date in the folder name, so they go by
    // NAME: dated names first, newest date on top, then the rest A to Z. (By
    // file date, an old package copied last month jumped to the top.) Incoming
    // and Emails go by newest file. The PM folder's subfolders are numbered
    // ("01-SOW-Contracts-COs", "03-Correspondences"), so they go A to Z.
    var isOut = function (r) { return String(r.area || "").toLowerCase() === "outgoing"; };
    var isPm = function (r) { return String(r.area || "").toLowerCase() === "project management"; };
    var cmp = function (x, y) { return x < y ? -1 : x > y ? 1 : 0; };
    list.sort(function (a, b) {
      if (isOut(a) && isOut(b)) {
        var la = caDriveFolderLabel(a).toLowerCase(), lb = caDriveFolderLabel(b).toLowerCase();
        var da = /^[0-9]/.test(la), db = /^[0-9]/.test(lb);
        if (da !== db) return da ? -1 : 1;
        var n = da ? cmp(lb, la) : cmp(la, lb);
        if (n) return n;
      }
      if (isPm(a) && isPm(b)) {
        var pa = String(a.path || "").toLowerCase(), pb = String(b.path || "").toLowerCase();
        if (pa !== pb) return cmp(pa, pb);
      }
      return cmp(String(b.modified || ""), String(a.modified || "")) || cmp(String(b.path || ""), String(a.path || ""));
    });
    var totals = {};
    list.forEach(function (r) { totals[r.area] = Math.max(totals[r.area] || 0, Number(r.total) || 0); });
    var total = Object.keys(totals).reduce(function (n, a) { return n + totals[a]; }, 0);
    return { rows: list, total: Math.max(total, list.length), files: totalFiles(list) };
  }

  // What to call a folder row: its last path segment ("2026-08-11-Bulletin#2R2",
  // "2026-12"), or the whole relative path when that is all there is.
  function caDriveFolderLabel(row) {
    var path = String((row && (row.path || row.folder)) || "").replace(/\/+$/, "");
    var last = path.split("/").pop();
    return last || path;
  }

  // ── Part 3: opening a drive file from the browser ──
  // The connector hands the page a download link per file (drive-browse). A
  // type the browser can show (PDF, picture, plain text) opens in a new tab;
  // anything else is saved to the Downloads folder. Returns the MIME type to
  // show it with, or "" when it should be downloaded.
  var VIEWABLE = { pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg",
    gif: "image/gif", webp: "image/webp", txt: "text/plain", csv: "text/plain", log: "text/plain" };
  // Above this a file is downloaded even when viewable: the tab would hold it all in memory.
  var CA_DRIVE_VIEW_MAX_BYTES = 150 * 1024 * 1024;
  function caDriveViewType(name, size) {
    var m = /\.([A-Za-z0-9]+)$/.exec(String(name || ""));
    var type = m ? VIEWABLE[m[1].toLowerCase()] : "";
    if (!type) return "";
    if (Number(size) > CA_DRIVE_VIEW_MAX_BYTES) return "";
    return type;
  }

  // "812 KB", "9.7 MB"; "" when the size is not known.
  function caDriveFileSize(bytes) {
    var n = Number(bytes);
    if (bytes == null || bytes === "" || !isFinite(n) || n < 0) return "";
    if (n < 1024) return n + " B";
    if (n < 1024 * 1024) return Math.round(n / 1024) + " KB";
    if (n < 1024 * 1024 * 1024) return (n / (1024 * 1024)).toFixed(n < 10 * 1024 * 1024 ? 1 : 0) + " MB";
    return (n / (1024 * 1024 * 1024)).toFixed(1) + " GB";
  }

  // ── Part 4: drive folders with no entry in the PMS log ──
  // The name a folder gives its item, without the number in front:
  // "RFI-294 MEPS Seismic Joint" -> "MEPS Seismic Joint",
  // "220523-001-2 R2 WATTS Valves" -> "WATTS Valves", "RFI-129" -> "".
  function caDriveTitle(row) {
    var last = caDriveFolderLabel(row);
    var num = String((row && row.number) || "");
    var rest = last;
    if (num && last.toLowerCase().indexOf(num.toLowerCase()) === 0) rest = last.slice(num.length);
    else rest = last.replace(/^(rfi[\s#._-]*)?[0-9][0-9A-Za-z.]*(-[0-9A-Za-z.]+)*/i, "");
    rest = rest.replace(/^[\s._\-–:]+/, "").replace(/^R[0-9]\s+(?=\S)/, "");
    return rest.trim();
  }

  // "230529-004-0" -> "23 05 29", "284621.11-008-3" -> "28 46 21.11",
  // "15836-007-1" -> "15836" (the old five-digit format). "" when the number
  // does not start with a spec section.
  function caDriveSpecSection(number) {
    var m = /^([0-9]{6})(\.[0-9]{1,2})?(?=-|$)/.exec(String(number || "").trim());
    if (m) return m[1].slice(0, 2) + " " + m[1].slice(2, 4) + " " + m[1].slice(4, 6) + (m[2] || "");
    m = /^([0-9]{5})(?=-|$)/.exec(String(number || "").trim());
    return m ? m[1] : "";
  }

  // The drive items of one kind that the log does not have, newest first.
  // index: caDriveIndex(rows); items: the project's rfis or submittals.
  // Each entry: { kind, number, title, rows, files, modified }.
  function caDriveUnlogged(index, kind, items) {
    var k = kindOf(kind);
    var logged = {};
    (Array.isArray(items) ? items : []).forEach(function (it) {
      var key = caDriveKey(k, it && it.number);
      if (key) logged[key] = true;
    });
    var out = [];
    Object.keys(index || {}).forEach(function (id) {
      if (id.indexOf(k + "|") !== 0) return;
      if (logged[id.slice(k.length + 1)]) return;
      var rows = index[id] || [];
      if (!rows.length) return;
      var title = "";
      var modified = "";
      rows.forEach(function (r) {
        var t = caDriveTitle(r);
        if (t.length > title.length) title = t;
        if (String(r.modified || "") > modified) modified = String(r.modified || "");
      });
      out.push({ kind: k, number: String(rows[0].number || ""), title: title, rows: rows, files: totalFiles(rows), modified: modified });
    });
    out.sort(function (a, b) {
      if (a.modified !== b.modified) return a.modified < b.modified ? 1 : -1;
      return a.number < b.number ? 1 : a.number > b.number ? -1 : 0;
    });
    return out;
  }

  // Logging several at once ("Log selected" on the not-logged list). The most
  // one press adds: each goes in Unreviewed with no dates, and a person still
  // has to open every one, so a batch stays small enough to look over first.
  var CA_DRIVE_BULK_MAX = 100;
  // The entries of `all` (from caDriveUnlogged) whose number is ticked in
  // `picked` ({ number: true }), in list order, at most `max`.
  // { list, over }: over = how many ticked entries were left for another press.
  function caDriveBulkPick(all, picked, max) {
    var cap = max > 0 ? max : CA_DRIVE_BULK_MAX;
    var hits = (Array.isArray(all) ? all : []).filter(function (u) { return !!(u && picked && picked[u.number] === true); });
    return { list: hits.slice(0, cap), over: Math.max(0, hits.length - cap) };
  }

  // ── File-name search ───────────────────────────────────────────────────────
  // The words a search will use, the same rule as the database function
  // pms_project_drive_search: up to 5 words of 2 or more characters, and at
  // least one of 3 or more (a shorter search would match nearly every file).
  // Returns [] when the text is not enough to search with.
  function caDriveSearchWords(text) {
    var words = String(text == null ? "" : text).trim().split(/\s+/).filter(function (w) { return w.length >= 2; }).slice(0, 5);
    return words.some(function (w) { return w.length >= 3; }) ? words : [];
  }

  root.caDriveSearchWords = caDriveSearchWords;
  root.caDriveTitle = caDriveTitle;
  root.caDriveSpecSection = caDriveSpecSection;
  root.caDriveUnlogged = caDriveUnlogged;
  root.CA_DRIVE_BULK_MAX = CA_DRIVE_BULK_MAX;
  root.caDriveBulkPick = caDriveBulkPick;
  root.caDriveViewType = caDriveViewType;
  root.caDriveFileSize = caDriveFileSize;
  root.caDriveFolders = caDriveFolders;
  root.caDriveFolderLabel = caDriveFolderLabel;
  root.caDriveKey = caDriveKey;
  root.caDriveIndex = caDriveIndex;
  root.caDriveFor = caDriveFor;
  root.caDrivePath = caDrivePath;
  root.caDriveName = caDriveName;
  root.caDriveBadgeText = caDriveBadgeText;
  root.caDriveSummary = caDriveSummary;
})(typeof globalThis !== "undefined" ? globalThis : this);
