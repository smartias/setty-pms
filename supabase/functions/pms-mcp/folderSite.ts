// Which region's SharePoint site a project's EXISTING folder is on (2026-12-03).
//
// The connector routes a project to its region's site by the project's team.
// Each region now has its own site (DC, Baltimore), but a project whose folder
// was made before that stays where the folder is: today every DC and Baltimore
// project that has a folder has it on the NY site. The PMS pages, Field Photos,
// Site Report, Transmittal and the Outlook and Word panes already follow the
// folder (spRegionDrive.js at the repo root). This is the connector's half of
// the same rule:
//
//   the folder is inside a region's library  → that region's site
//   no folder, or a library no region names  → the project's own region (as before)
//
// Only the SITE changes. The project's drive shares, its storage kind and the
// ids it hands out keep following its team. Pure; see folderSite.test.mjs. The
// address comparison mirrors spUrlKey in spRegionDrive.js (a test holds the two
// together).

// A SharePoint address reduced to a comparable key: host + path, lower case,
// each segment percent-decoded, no query, no trailing slash. "" when it is not
// an https SharePoint address.
export function libraryKey(url: string | null | undefined): string {
  const raw = String(url ?? "").trim();
  if (!/^https:\/\//i.test(raw)) return "";
  let u: URL;
  try { u = new URL(raw); } catch { return ""; }
  if (!/\.sharepoint\.com$/i.test(u.hostname)) return "";
  const segs = u.pathname.split("/").filter(Boolean).map((s) => {
    try { return decodeURIComponent(s); } catch { return s; }
  });
  return (u.hostname + "/" + segs.join("/")).toLowerCase();
}

export type RegionLibrary = { team: string; libraryUrl: string | null | undefined };

// The team whose library the folder is inside (longest match wins), or null.
// A folder must be INSIDE the library: ".../Library/x", not ".../Library2/x".
export function teamOfFolderUrl(folderUrl: string | null | undefined, regions: RegionLibrary[]): string | null {
  const folder = libraryKey(folderUrl);
  if (!folder) return null;
  let best: string | null = null, bestLen = -1;
  for (const r of regions || []) {
    const key = libraryKey(r?.libraryUrl);
    if (key && folder.indexOf(key + "/") === 0 && key.length > bestLen) {
      best = String(r.team || "").toUpperCase().trim() || null; bestLen = key.length;
    }
  }
  return best;
}

// A project's recorded folder address, by number: exact first, then the first
// whose number starts with it (the rule pickTeam and pickRecordedFolderName use).
export function pickRecordedFolderUrl(
  rows: Array<{ projectNumber?: string | null; projectFolderUrl?: string | null }>, num: string,
): string | null {
  const n = String(num || "").toLowerCase().trim();
  if (!n || !Array.isArray(rows)) return null;
  const p = rows.find((x) => String(x?.projectNumber || "").toLowerCase() === n) ??
    rows.find((x) => String(x?.projectNumber || "").toLowerCase().startsWith(n));
  const url = String(p?.projectFolderUrl ?? "").trim();
  return url || null;
}
