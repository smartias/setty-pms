/* driveMapping.js — rules for the Admin console's "Drive folders" tab.

   The tab lists every active project with a number and says whether the
   network drive index has a folder for it (pms_admin_drive_mapping, migration
   20261222160000). A project is found on the drive by its own number unless
   project.driveNumber names another one; project.driveFolderFilter then
   narrows which of that folder's subfolders the PMS pages show, and
   project.driveHideUnlogged hides the RFI and submittal folders that are not
   in the project's log (migration 20261222160100).

   This file only decides how a report row is labelled, sorted and filtered,
   and reads the filter text the same way the database does
   (pms_drive_filter_patterns). The database does the matching.

   A plain script, not an ES module (like timesheetImport.js), so the Admin
   console loads it with <script src>. Tests: driveMapping.test.mjs. */
(function (root) {
  "use strict";

  var DRIVE_MAPPING_VERSION = "1";

  // The texts in a "show only folders containing" value: split on commas,
  // semicolons and new lines, trimmed, one-character pieces dropped.
  function driveFilterTerms(text) {
    return String(text == null ? "" : text).split(/[,;\n\r]+/)
      .map(function (s) { return s.trim(); })
      .filter(function (s) { return s.length >= 2; });
  }

  // What one report row needs, most urgent first:
  //   broken   a drive number is set but nothing is indexed under it
  //   suggest  no folder, and another number with the same base has one
  //   missing  no folder and nothing to suggest
  //   hidden   mapped and found, but the folder text hides every folder
  //   mapped   found under another number
  //   ok       found under its own number
  var ORDER = { broken: 0, suggest: 1, missing: 2, hidden: 3, mapped: 4, ok: 5 };
  function driveMapState(row) {
    var r = row || {};
    var mapped = !!String(r.drive_number || "").trim();
    var filtered = driveFilterTerms(r.folder_filter).length > 0;
    if (!r.used_files) {
      if (mapped) return "broken";
      return (r.same_base || []).length ? "suggest" : "missing";
    }
    if (filtered && (r.used_folders || r.used_ca) && !r.shown_folders && !r.shown_ca) return "hidden";
    return mapped ? "mapped" : "ok";
  }
  function driveMapNeedsAttention(row) {
    var s = driveMapState(row);
    return s === "broken" || s === "suggest" || s === "missing" || s === "hidden";
  }

  // The number to offer for a project with no folder: the same-base number
  // with the most folders, preferring one that is itself a PMS project (its
  // files open through that project's permission check).
  function driveMapSuggestion(row) {
    var list = ((row || {}).same_base || []).slice();
    list.sort(function (a, b) {
      return (b.is_project ? 1 : 0) - (a.is_project ? 1 : 0)
        || ((b.folders || 0) + (b.ca || 0)) - ((a.folders || 0) + (a.ca || 0))
        || String(a.number).localeCompare(String(b.number));
    });
    return list[0] || null;
  }

  // show: "attention" | "mapped" (a drive number, a folder text or the
  // hide-unlogged switch is set) | "all".
  // q: every word must appear in the number, name, team, status, drive number
  // or folder text.
  function driveMapFilterRows(rows, opts) {
    var o = opts || {};
    var words = String(o.q || "").toLowerCase().split(/\s+/).filter(Boolean);
    var team = String(o.team || "").toUpperCase();
    var out = (rows || []).filter(function (r) {
      if (team && String(r.team || "").toUpperCase() !== team) return false;
      if (o.show === "attention" && !driveMapNeedsAttention(r)) return false;
      if (o.show === "mapped" && !(String(r.drive_number || "").trim() || driveFilterTerms(r.folder_filter).length || r.hide_unlogged === true)) return false;
      if (!words.length) return true;
      var text = [r.number, r.name, r.team, r.status, r.drive_number, r.folder_filter].join(" ").toLowerCase();
      return words.every(function (w) { return text.indexOf(w) >= 0; });
    });
    out.sort(function (a, b) {
      return ORDER[driveMapState(a)] - ORDER[driveMapState(b)]
        || (b.log_items || 0) - (a.log_items || 0)
        || String(a.number).localeCompare(String(b.number));
    });
    return out;
  }

  function driveMapCounts(rows) {
    var c = { broken: 0, suggest: 0, missing: 0, hidden: 0, mapped: 0, ok: 0, attention: 0, total: 0 };
    (rows || []).forEach(function (r) {
      var s = driveMapState(r);
      c[s]++; c.total++;
      if (driveMapNeedsAttention(r)) c.attention++;
    });
    return c;
  }

  root.DRIVE_MAPPING_VERSION = DRIVE_MAPPING_VERSION;
  root.driveFilterTerms = driveFilterTerms;
  root.driveMapState = driveMapState;
  root.driveMapNeedsAttention = driveMapNeedsAttention;
  root.driveMapSuggestion = driveMapSuggestion;
  root.driveMapFilterRows = driveMapFilterRows;
  root.driveMapCounts = driveMapCounts;
})(typeof globalThis !== "undefined" ? globalThis : this);
