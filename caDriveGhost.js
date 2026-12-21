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
  var CA_DRIVE_GHOST_VERSION = "4";
  root.CA_DRIVE_GHOST_VERSION = CA_DRIVE_GHOST_VERSION;

  // How an item number is compared with the number on a drive folder. Letters
  // and digits only, lower case. RFIs also drop a leading "rfi" and leading
  // zeros, because the log says "004" where the folder says "RFI-004".
  // Submittals are compared whole: "260533-021-0" and "260533-021-1" are two
  // different items.
  function caDriveKey(kind, number) {
    var raw = String(number == null ? "" : number).toLowerCase();
    if (String(kind).toLowerCase() !== "rfi") return raw.replace(/[^a-z0-9]/g, "");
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
    // and Emails go by newest file.
    var isOut = function (r) { return String(r.area || "").toLowerCase() === "outgoing"; };
    var cmp = function (x, y) { return x < y ? -1 : x > y ? 1 : 0; };
    list.sort(function (a, b) {
      if (isOut(a) && isOut(b)) {
        var la = caDriveFolderLabel(a).toLowerCase(), lb = caDriveFolderLabel(b).toLowerCase();
        var da = /^[0-9]/.test(la), db = /^[0-9]/.test(lb);
        if (da !== db) return da ? -1 : 1;
        var n = da ? cmp(lb, la) : cmp(la, lb);
        if (n) return n;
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

  // ── Part 3: the note file written INTO SharePoint ─────────────────────────
  // One text file per area folder ("RFIs", "Submittals", "Outgoing", "Emails")
  // that says which drive folders hold files for it, so someone browsing
  // SharePoint sees where to look. SharePoint shows a .txt in the browser.
  var CA_DRIVE_NOTE_NAME = "\uD83D\uDCCD Files on the network drive.txt";

  // Natural order, so RFI-9 comes before RFI-10.
  function natural(a, b) {
    return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
  }
  function lastSegment(path) {
    return String(path || "").replace(/\/+$/, "").split("/").pop() || "";
  }

  // caRows: pms_ca_drive_files. folderRows: pms_project_drive_folders.
  // -> { RFIs: [...], Submittals: [...], Outgoing: [...], Emails: [...] }, each
  // entry { label, files, path }. "Emails" also carries the Incoming folders,
  // because SharePoint keeps received files with the emails.
  function caDriveNoteEntries(caRows, folderRows) {
    var out = { RFIs: [], Submittals: [], Outgoing: [], Emails: [] };
    (Array.isArray(caRows) ? caRows : []).forEach(function (r) {
      if (!r || !r.drive || !r.folder || !(Number(r.files) > 0)) return;
      var key = kindOf(r.kind) === "rfi" ? "RFIs" : "Submittals";
      out[key].push({ label: lastSegment(r.folder) || String(r.number || ""), files: Number(r.files), path: caDrivePath(r) });
    });
    out.RFIs.sort(function (a, b) { return natural(a.label, b.label); });
    out.Submittals.sort(function (a, b) { return natural(a.label, b.label); });
    var entry = function (r, withArea) {
      return { label: (withArea ? r.area + ": " : "") + caDriveFolderLabel(r), files: Number(r.files), path: caDrivePath(r) };
    };
    out.Outgoing = caDriveFolders(folderRows, ["Outgoing"]).rows.map(function (r) { return entry(r, false); });
    out.Emails = caDriveFolders(folderRows, ["Emails", "Incoming"]).rows.map(function (r) { return entry(r, true); });
    return out;
  }

  // The text of one note. CRLF so Notepad shows it properly.
  function caDriveNoteText(opts) {
    var o = opts || {};
    var entries = Array.isArray(o.entries) ? o.entries : [];
    var lines = [
      String(o.heading || "Files on the network drive"),
      o.projectLabel ? String(o.projectLabel) : "",
      "",
      "These files are on the office network drive, NOT in this SharePoint folder.",
      "To open one: copy its path below into File Explorer (office network or VPN).",
      "",
      "Written by the PMS on " + String(o.when || "") + ". It is a snapshot: press",
      "\"Update drive notes\" on the project's Overview tab in the PMS to refresh it.",
      "",
      entries.length + " folder" + (entries.length === 1 ? "" : "s") + ":",
      "",
    ].filter(function (l, i) { return i !== 1 || l; });
    entries.forEach(function (e) {
      lines.push(e.label + "  (" + e.files + " file" + (e.files === 1 ? "" : "s") + ")");
      lines.push("    " + e.path);
      lines.push("");
    });
    return lines.join("\r\n");
  }

  root.CA_DRIVE_NOTE_NAME = CA_DRIVE_NOTE_NAME;
  root.caDriveNoteEntries = caDriveNoteEntries;
  root.caDriveNoteText = caDriveNoteText;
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
