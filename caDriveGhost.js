// caDriveGhost.js: "ghost" rows for RFI and submittal files that are on a
// regional network drive (NY N:, DC I: / W:, Baltimore SAOP) and not in
// SharePoint. The rows come from the pms_ca_drive_files(project number)
// database function, one per item; these helpers match them to the PMS log
// and word them. A plain <script src> (not a module), like greetingName.js.
// Tests: caDriveGhost.test.mjs.
(function (root) {
  "use strict";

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

  root.caDriveKey = caDriveKey;
  root.caDriveIndex = caDriveIndex;
  root.caDriveFor = caDriveFor;
  root.caDrivePath = caDrivePath;
  root.caDriveName = caDriveName;
  root.caDriveBadgeText = caDriveBadgeText;
  root.caDriveSummary = caDriveSummary;
})(typeof globalThis !== "undefined" ? globalThis : this);
