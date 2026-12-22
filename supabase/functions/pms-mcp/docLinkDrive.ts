// docLinkDrive.ts: the rule for the reference links a review saves
// (save_ca_review, save_comment_responses: `docLinks`).
//
// A link used to be a SharePoint web address or nothing, so a spec book that
// is only on a region's network drive could not be linked at all and every
// review told a person to copy it to SharePoint first. A link may now name a
// drive file instead, by the az: id the listing tools already return. It is
// stored as { drive, path } with NO url: the PMS page opens it through
// POST /pms-mcp/drive-browse as the signed-in person, the same way a ghost
// row's "Show files" does, and that route checks the project again.
//
// Pure: nothing here touches the network. The caller still has to confirm
// each drive link is inside the project (azurePathProject). Tests:
// docLinkDrive.test.mjs.

import { decodeAzId } from "./azureFiles.ts";

export const DOC_LINK_KINDS = ["set", "sheet", "spec"] as const;
export type DocLinkKind = typeof DOC_LINK_KINDS[number];
export type DocLinkInput = { label?: string; url?: string; driveId?: string; kind?: DocLinkKind };
export type WebDocLink = { label: string; url: string; kind?: DocLinkKind };
export type DriveDocLink = { label: string; drive: string; path: string; kind?: DocLinkKind };
export type DocLinkDrop = { label: string; reason: string };
export const DOC_LINK_PATH_MAX = 600;

// Splits what the caller passed into web links (https only, as before), drive
// links (still to be project-checked) and the ones refused, each with the
// reason, so the tool can say what it did not keep instead of dropping it
// silently.
export function splitDocLinks(input: DocLinkInput[] | null | undefined, team: string | null | undefined): {
  web: WebDocLink[]; drive: DriveDocLink[]; dropped: DocLinkDrop[];
} {
  const web: WebDocLink[] = [];
  const drive: DriveDocLink[] = [];
  const dropped: DocLinkDrop[] = [];
  const t = String(team || "").toUpperCase().trim();
  for (const l of Array.isArray(input) ? input : []) {
    if (!l || typeof l !== "object") continue;
    const label = String(l.label ?? "").trim();
    const kind = DOC_LINK_KINDS.includes(l.kind as DocLinkKind) ? { kind: l.kind as DocLinkKind } : {};
    const url = String(l.url ?? "").trim();
    const driveId = String(l.driveId ?? "").trim();
    const drop = (reason: string) => dropped.push({ label: label || url || driveId || "(no label)", reason });
    if (/^https:\/\//i.test(url)) { web.push({ label: label || url, url, ...kind }); continue; }
    if (!driveId) { drop(url ? "url is not an https address" : "no url and no driveId"); continue; }
    const az = decodeAzId(driveId);
    if (!az) { drop("driveId is not an az: id from a drive listing"); continue; }
    if (!az.label) { drop("driveId names no drive (expected az:<region>.<drive>:<path>)"); continue; }
    if (!t || az.team !== t) { drop("driveId is on another region's drive"); continue; }
    if (!az.relPath.includes("/")) { drop("driveId is not a file or folder inside a project folder"); continue; }
    // The page opens a link by listing its PARENT folder through drive-browse,
    // which refuses a folder with no "/" in it (a project's top folder on a
    // share with no grouping folders). A link the page could not open is not
    // kept: refuse it here, with the reason, rather than save a dead link.
    if (az.relPath.split("/").length < 3) { drop("it sits directly in the project's top folder on the drive, which the PMS cannot open from a link; give its path in the internal notes instead"); continue; }
    if (az.relPath.length > DOC_LINK_PATH_MAX) { drop("the drive path is too long"); continue; }
    drive.push({ label: label || az.relPath.split("/").pop() || az.relPath, drive: az.label, path: az.relPath, ...kind });
  }
  return { web, drive, dropped };
}

// What the tool tells the caller about links it did not keep.
export function docLinksDroppedNote(dropped: DocLinkDrop[]): string | null {
  if (!dropped.length) return null;
  return "Not saved as links: " + dropped.map((d) => `${d.label} (${d.reason})`).join("; ") + ".";
}
