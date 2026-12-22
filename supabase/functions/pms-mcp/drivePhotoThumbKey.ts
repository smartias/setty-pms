// drivePhotoThumbKey.ts: where the PMS pages keep the small preview of one
// network-drive picture, so view_photos can read a preview a browser already
// made instead of downloading the whole picture (and can show a HEIC picture,
// which the connector cannot decode itself).
//
// This is a PORT of drivePhotoHash / drivePhotoThumbPath in the repo root's
// drivePhotoImport.js. The two must give the same path for the same picture:
// drivePhotoThumbKey.test.mjs runs both on the same inputs.
//
// The browser keys a preview on what POST /pms-mcp/drive-browse told it: the
// drive label, the share-relative folder, and the file's name, size and
// modified stamp. Pass the same values (a directory listing's entry, never
// Get File Properties, whose stamp is formatted differently).

export const DRIVE_PHOTO_THUMBS_BUCKET = "drive-photo-thumbs";

export function drivePhotoHash(input: unknown): string {
  const str = String(input == null ? "" : input);
  const one = (seed: number): string => {
    let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
    for (let i = 0; i < str.length; i++) {
      const ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    const n = 4294967296 * (2097151 & h2) + (h1 >>> 0);
    return ("00000000000000" + n.toString(16)).slice(-14);
  };
  return one(0) + one(0x9e3779b1);
}

// "" = no preview can exist (no usable project id or file name).
export function drivePhotoThumbPath(
  projectId: unknown, drive: unknown, folder: unknown,
  file: { name?: string | null; size?: number | null; modified?: string | null } | null | undefined,
): string {
  const pid = String(projectId == null ? "" : projectId).trim();
  const name = String((file && file.name) || "").trim();
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(pid) || !name) return "";
  const where = String(drive || "").trim().toLowerCase() + "|" + String(folder || "").replace(/^\/+|\/+$/g, "").toLowerCase();
  const what = name.toLowerCase() + "|" + (Number(file!.size) || 0) + "|" + String(file!.modified || "");
  return pid + "/" + drivePhotoHash(where) + "/" + drivePhotoHash(what) + ".jpg";
}

// How many pictures one view_photos call may return, and how many of those
// may be made from the full picture when no preview is kept yet.
export const PREVIEW_PAGE_MAX = 24;
export const PREVIEW_PAGE_FULL_FALLBACKS = 6;
