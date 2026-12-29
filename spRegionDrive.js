/* spRegionDrive.js — which SharePoint library a project's folder lives in.

   Until 2026-12 every PMS page and the Outlook add-in used one hardcoded
   library (NYCProjects / Project Document Library) for every project, so a DC
   or Baltimore project's folder could only ever be created on the NY site.
   Each region can now have its own site: pms_regions carries the library's
   drive id (sp_drive_id) and address (sp_library_url), which the Admin
   console fills in when an admin saves the region (Regions tab).

   The rule, in order:
     1. The project already has a folder (project.projectFolderUrl): use the
        library that folder is in. Folders made before a region got its own
        site stay where they are and keep working. A folder on a library no
        region names falls back to the default (NY), which is what every page
        did before this file existed.
     2. No folder yet: the library of the project's region (project.team),
        when that region has sp_drive_id and sp_library_url set.
     3. Otherwise the default (NY) library.

   So a region switches to its own site only once an admin saves it with the
   new site, and nothing changes for anyone before that.

   A plain script, not an ES module (like greetingName.js), so pages can load
   it with <script src="spRegionDrive.js"></script> before their own code.
   Tests: spRegionDrive.test.mjs. */
(function (root) {
  "use strict";

  // A SharePoint address reduced to a comparable key: host + path, lower case,
  // each segment percent-decoded, no query, no trailing slash. "" when it is
  // not an https SharePoint address.
  function spUrlKey(url) {
    var raw = String(url || "").trim();
    if (!/^https:\/\//i.test(raw)) return "";
    var u;
    try { u = new URL(raw); } catch (e) { return ""; }
    if (!/\.sharepoint\.com$/i.test(u.hostname)) return "";
    var segs = u.pathname.split("/").filter(Boolean).map(function (s) {
      try { return decodeURIComponent(s); } catch (e) { return s; }
    });
    return (u.hostname + "/" + segs.join("/")).toLowerCase();
  }

  // The regions that can be routed to: enabled, with both library fields.
  function usableRegions(regions) {
    return (Array.isArray(regions) ? regions : []).filter(function (r) {
      return r && r.enabled !== false && String(r.sp_drive_id || "").trim() && spUrlKey(r.sp_library_url);
    });
  }

  // project:  { team, projectFolderUrl }
  // regions:  pms_regions rows ({ team, enabled, sp_drive_id, sp_library_url })
  // fallback: { driveId, libraryUrl } — the NY library the pages hardcode.
  // Returns  { driveId, libraryUrl, team, reason } where reason is
  //   "folder"         the existing folder's library (team: whose it is, or null for the default)
  //   "folder-unknown" a folder on a library no region names: the default
  //   "region"         the project's region's library (no folder yet)
  //   "default"        the default library
  function projectSpDrive(project, regions, fallback) {
    var fb = fallback || {};
    var def = { driveId: fb.driveId || "", libraryUrl: fb.libraryUrl || "", team: null };
    var usable = usableRegions(regions);
    var folderKey = spUrlKey(project && project.projectFolderUrl);
    if (folderKey) {
      var candidates = [def].concat(usable.map(function (r) {
        return { driveId: String(r.sp_drive_id).trim(), libraryUrl: String(r.sp_library_url).trim(), team: String(r.team || "").toUpperCase().trim() || null };
      }));
      var best = null, bestLen = -1;
      for (var i = 0; i < candidates.length; i++) {
        var key = spUrlKey(candidates[i].libraryUrl);
        // The folder must be INSIDE the library: "…/Library/x", not "…/Library2/x".
        // The longest match wins; on a tie a region row beats the default
        // (it comes later), so the NY folder reports team "NY".
        if (key && folderKey.indexOf(key + "/") === 0 && key.length >= bestLen) { best = candidates[i]; bestLen = key.length; }
      }
      if (best) return { driveId: best.driveId, libraryUrl: best.libraryUrl, team: best.team, reason: "folder" };
      return { driveId: def.driveId, libraryUrl: def.libraryUrl, team: null, reason: "folder-unknown" };
    }
    var team = String((project && project.team) || "").toUpperCase().trim();
    for (var j = 0; team && j < usable.length; j++) {
      if (String(usable[j].team || "").toUpperCase().trim() === team) {
        return { driveId: String(usable[j].sp_drive_id).trim(), libraryUrl: String(usable[j].sp_library_url).trim(), team: team, reason: "region" };
      }
    }
    return { driveId: def.driveId, libraryUrl: def.libraryUrl, team: null, reason: "default" };
  }

  // As projectSpDrive, for a page whose region settings may have failed to
  // load: pass regions === null for "not loaded". Then only an answer that is
  // certainly NY comes back (a folder on the NY library, or a NY or untagged
  // project with no folder yet); anything else throws, so a folder is never
  // created on, or looked for in, a guessed site.
  function projectSpDriveChecked(project, regions, fallback) {
    var pick = projectSpDrive(project, regions || [], fallback);
    if (regions == null) {
      var team = String((project && project.team) || "").toUpperCase().trim();
      var sure = pick.reason === "folder" || (pick.reason === "default" && (!team || team === "NY"));
      if (!sure) {
        throw new Error("Couldn't read the region settings, so this page can't tell which SharePoint site " +
          "this project's folder is on. Check your connection and reload the page.");
      }
    }
    return pick;
  }

  // Where a NEW contract folder goes: the region's contract library, else the
  // fallback (the NY Contract Library). There is no "existing folder" rule: a
  // record with a contract folder keeps its link and creates nothing.
  // regions === null means "not loaded": only NY or no region is answered then.
  function contractSpDrive(team, regions, fallback) {
    var t = String(team || "").toUpperCase().trim();
    if (regions == null && t && t !== "NY") {
      throw new Error("Couldn't read the region settings, so the PMS can't tell which SharePoint site " +
        "this contract folder belongs on. Check your connection and try again.");
    }
    var row = (regions || []).filter(function (r) {
      return r && r.enabled !== false && t && String(r.team || "").toUpperCase().trim() === t &&
        String(r.sp_contracts_drive_id || "").trim() && spUrlKey(r.sp_contracts_library_url);
    })[0];
    return row
      ? { driveId: String(row.sp_contracts_drive_id).trim(), libraryUrl: String(row.sp_contracts_library_url).trim(), team: t }
      : { driveId: fallback.driveId, libraryUrl: fallback.libraryUrl, team: null };
  }

  root.contractSpDrive = contractSpDrive;
  root.spUrlKey = spUrlKey;
  root.projectSpDrive = projectSpDrive;
  root.projectSpDriveChecked = projectSpDriveChecked;
})(typeof globalThis !== "undefined" ? globalThis : this);
