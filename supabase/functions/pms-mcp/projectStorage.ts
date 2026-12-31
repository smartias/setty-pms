// Where the connector looks for ONE project's files (2026-12-01).
//
// A region (pms_regions) says where its projects' files live: a SharePoint
// site, or a network-drive share synced to Azure Files. A SharePoint region
// can also carry a drive share as an annex (NY: the N: drive). That is a rule
// per region, and the firm is mid-move: 60 active NY projects have no
// SharePoint folder at all and keep everything on N:, so find_document and the
// document index, which walked SharePoint only for a NY project, saw nothing.
//
// `project.fileStorage` is the per-project answer. The PMS Overview tab had a
// selector for it until 2026-12-22 (removed: the region's rule already reads
// both places for NY, and 1 project of 678 had set it). A stored value is still
// honoured; set one by SQL if a project ever needs it:
//
//   ""  / "auto"   the region's rule: SharePoint, plus the drive when the
//                  region has one registered (NY); a drive region, its drive
//   "sharepoint"   the SharePoint folder only
//   "drive"        the network-drive folder only
//   "both"         both, SharePoint first
//
// It changes which folders projectTree walks, and so what find_document and
// the nightly document index (pms_documents) hold. It does not move a file
// and does not change where the PMS pages save.
//
// Pure; see projectStorage.test.mjs.

export type FileStorageMode = "auto" | "sharepoint" | "drive" | "both";

export function normaliseFileStorage(v: unknown): FileStorageMode {
  const s = String(v ?? "").toLowerCase().trim();
  return s === "sharepoint" || s === "drive" || s === "both" ? s : "auto";
}

// Which project a number means: exact first, then the first whose number
// starts with it. The same rule pickTeam and pickRecordedFolderName use, so
// the region, the folder and this setting are read off the same project.
export function pickFileStorage(
  rows: Array<{ projectNumber?: string | null; fileStorage?: string | null }>, num: string,
): FileStorageMode {
  const n = String(num || "").toLowerCase().trim();
  if (!n || !Array.isArray(rows)) return "auto";
  const p = rows.find((x) => String(x?.projectNumber || "").toLowerCase() === n) ??
    rows.find((x) => String(x?.projectNumber || "").toLowerCase().startsWith(n));
  return normaliseFileStorage(p?.fileStorage);
}

export type StorageWalkPlan = { sharepoint: boolean; drive: boolean; note?: string };

// What to walk. `regionKind` is the region's own storage; `hasShares` is
// whether the region has any drive share registered (Admin, Regions).
export function storageWalkPlan(mode: FileStorageMode, regionKind: "sharepoint" | "azure_files", hasShares: boolean): StorageWalkPlan {
  // A SharePoint region that also has a drive registered (NY and its N: drive)
  // is read from BOTH unless the project says otherwise (1.38.0): most NY
  // projects keep files in both places, and 60 only on the drive. A SharePoint
  // region with no drive, and a drive region, keep their single source.
  const regionDefault: StorageWalkPlan = regionKind === "sharepoint"
    ? { sharepoint: true, drive: hasShares }
    : { sharepoint: false, drive: true };
  if (mode === "auto") return regionDefault;
  if (mode === "sharepoint") return { sharepoint: true, drive: false };
  // A drive can only be walked when the region has one registered. Asking for
  // it without one must not turn "SharePoint" into "nothing".
  if (!hasShares) {
    return { sharepoint: true, drive: false,
      note: "This project is set to the network drive, but its region has no drive share registered (Admin, Regions), so SharePoint was searched." };
  }
  return mode === "drive" ? { sharepoint: false, drive: true } : { sharepoint: true, drive: true };
}

// Whether the drive is read after SharePoint, for a project that has one.
// Finding the folder is not the same as finding drawings in it: a project can
// have a shortcut to another site with no PDF behind it while its sets sit on
// the drive (SAPX208037.00 and 16 more, 2026-12-31). An explicit subfolder
// that exists and is empty stays the answer: the caller named it.
export function driveFallbackWanted(found: { resolved: boolean; files: number; explicitSubfolder: boolean }): boolean {
  return !found.resolved || (!found.explicitSubfolder && !found.files);
}

// The drive's answer replaces SharePoint's when it has something to read, or
// when SharePoint had no folder at all.
export function preferDriveScope(sharepointResolved: boolean, drive: { resolved: boolean; files: number }): boolean {
  return drive.resolved && (drive.files > 0 || !sharepointResolved);
}

// Said in place of "complete" when there was no PDF to read.
export const NOTHING_TO_READ =
  "No drawing PDF was found to read, in SharePoint or on a drive, so this covers only pages read earlier and a miss says nothing. " +
  "Do not call again to index. Tell the person; list_project_documents shows where the drawings are.";
