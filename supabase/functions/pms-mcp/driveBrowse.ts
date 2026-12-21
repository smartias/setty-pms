// driveBrowse.ts: the pure half of POST /pms-mcp/drive-browse, the route the
// PMS page calls to list one folder on a region's network drive and get a
// short-lived download link for each file in it, so a person can open a drive
// file from the browser without the VPN.
//
// The page knows a folder only as the drive summary gives it: the project
// number, the drive label ("N", "I", "SAOP") and the share-relative folder
// path. The route turns that into the same az: id every other drive tool
// uses and runs the same project gate (azurePathProject) as the signed-in
// person. Nothing here touches the network. Tests: driveBrowse.test.mjs.

import { cleanRelPath, shareLabelClean } from "./azureFiles.ts";

export const DRIVE_BROWSE_MAX_ENTRIES = 300;
export const DRIVE_BROWSE_LINK_MINUTES = 15;

export type DriveBrowseRequest = { projectNumber: string; drive: string; folder: string };

// Files nobody wants listed: the PMS marker, Windows and macOS litter, Office
// lock files ("~$report.docx").
const NOISE_RE = /^(_pms-metadata\.json|thumbs\.db|desktop\.ini|\.ds_store)$|^~\$/i;
export function isDriveNoiseFile(name: string): boolean {
  return NOISE_RE.test(String(name || "").trim());
}

// {projectNumber, drive, folder} from the request body, or a sentence saying
// what is wrong with it. The folder must name something INSIDE a project
// folder: at least two segments, no traversal (cleanRelPath).
export function parseDriveBrowseBody(body: unknown): { ok: true; req: DriveBrowseRequest } | { ok: false; error: string } {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const projectNumber = String(b.projectNumber ?? "").trim();
  if (!projectNumber || projectNumber.length > 60) return { ok: false, error: "Send the project number." };
  const drive = shareLabelClean(String(b.drive ?? ""));
  if (!drive) return { ok: false, error: "Send the drive label the folder is on (for example N)." };
  const folder = cleanRelPath(String(b.folder ?? ""));
  if (folder === null || !folder.includes("/")) return { ok: false, error: "Send the folder path as the drive summary gives it." };
  if (folder.length > 600) return { ok: false, error: "That folder path is too long." };
  return { ok: true, req: { projectNumber, drive, folder } };
}

export type DriveBrowseEntry = { name: string; type: "file" | "folder"; size?: number; modified?: string | null };
export type DriveBrowseListing = {
  folders: { name: string; folder: string }[];
  files: { name: string; path: string; size: number | null; modified: string | null }[];
  truncated: boolean;
};

// One directory listing, ready for the page: subfolders first (A to Z), then
// files (A to Z), noise files dropped, capped. `truncated` is true when the
// share cut the listing short or the cap did.
export function driveBrowseListing(
  entries: DriveBrowseEntry[], folder: string, listingTruncated = false, max = DRIVE_BROWSE_MAX_ENTRIES,
): DriveBrowseListing {
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, "en", { numeric: true, sensitivity: "base" });
  const list = Array.isArray(entries) ? entries.filter((e) => e && e.name) : [];
  const folders = list.filter((e) => e.type === "folder").sort(byName);
  const files = list.filter((e) => e.type === "file" && !isDriveNoiseFile(e.name)).sort(byName);
  const total = folders.length + files.length;
  const keptFolders = folders.slice(0, max);
  const keptFiles = files.slice(0, Math.max(0, max - keptFolders.length));
  return {
    folders: keptFolders.map((e) => ({ name: e.name, folder: folder + "/" + e.name })),
    files: keptFiles.map((e) => ({
      name: e.name, path: folder + "/" + e.name,
      size: typeof e.size === "number" ? e.size : null, modified: e.modified ?? null,
    })),
    truncated: listingTruncated || total > max,
  };
}

// True when two project numbers are the same project, compared the way the
// database's unique index compares them: trimmed, without case.
export function sameProjectNumber(a: unknown, b: unknown): boolean {
  const x = String(a ?? "").trim().toLowerCase();
  return !!x && x === String(b ?? "").trim().toLowerCase();
}
