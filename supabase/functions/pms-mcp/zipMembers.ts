// zipMembers.ts — files INSIDE a .zip, addressed like any other file.
//
// Portals hand a submittal over as one archive: Newforma's "Download all"
// puts the shop drawings and the transmittal in "<title>.zip", and that zip is
// what gets filed in the item's IN folder. read_document answered "No text
// extractor for .zip", so a review stopped with the contractor's drawings one
// step out of reach (2026-12-18, an auditorium dimming system submittal).
//
// A file in a zip gets its own id: "<the zip's itemId>#zip:<path in the zip>".
// read_document, view_drawing and the review packet accept that id, so nothing
// has to be unzipped into SharePoint first. Visibility is always decided on
// the zip itself (index.ts), never on the member id.
//
// No library: the central directory is read here, and one entry is inflated
// with the platform's DecompressionStream, so only the file asked for is ever
// decompressed and its size is capped while it streams (the sizes a zip
// declares are not trusted).
//
//   node --test supabase/functions/pms-mcp/zipMembers.test.mjs

import { MSG_ATTACHMENT_SEP } from "./msgFile.ts";

export const ZIP_MEMBER_SEP = "#zip:";
export const ZIP_MAX_BYTES = 40 * 1024 * 1024;         // the archive itself
export const ZIP_MEMBER_MAX_BYTES = 64 * 1024 * 1024;  // one file out of it (READ_PDF_MAX_BYTES)
export const ZIP_MAX_ENTRIES = 2000;

export interface ZipEntry {
  path: string;        // as stored, forward slashes: "Shop Drawings/K128.pdf"
  name: string;        // last segment
  ext: string;
  size: number;        // uncompressed, as declared
  packedSize: number;
  method: number;      // 0 stored, 8 deflate
  encrypted: boolean;
  offset: number;      // of the local header
}

export const zipMemberId = (zipItemId: string, entryPath: string): string => `${zipItemId}${ZIP_MEMBER_SEP}${entryPath}`;

// An attachment of an Outlook .msg email is addressed the same way
// ("<the email's itemId>#msg:<file name>", msgFile.ts) and comes back with
// kind "msg"; `zipId` is then the email's id. The LAST marker in the id is the
// one that counts, so a zip attached to an email opens too
// ("<email>#msg:Shop drawings.zip#zip:K128.pdf").
export function parseZipMemberId(itemId: unknown): { zipId: string; entry: string; kind?: "msg" } | null {
  const s = String(itemId ?? "");
  const z = s.lastIndexOf(ZIP_MEMBER_SEP), m = s.lastIndexOf(MSG_ATTACHMENT_SEP);
  const i = Math.max(z, m);
  if (i <= 0) return null;
  const entry = s.slice(i + (m > z ? MSG_ATTACHMENT_SEP : ZIP_MEMBER_SEP).length);
  if (!entry) return null;
  return m > z ? { zipId: s.slice(0, i), entry, kind: "msg" } : { zipId: s.slice(0, i), entry };
}

// The filed file a member id is inside of, however deep: what visibility is decided on.
export function memberRootId(itemId: unknown): string {
  const s = String(itemId ?? "");
  const cuts = [s.indexOf(ZIP_MEMBER_SEP), s.indexOf(MSG_ATTACHMENT_SEP)].filter((i) => i > 0);
  return cuts.length ? s.slice(0, Math.min(...cuts)) : s;
}

const extOfPath = (p: string): string => { const m = /\.([A-Za-z0-9]{1,8})$/.exec(p); return m ? m[1].toLowerCase() : ""; };

// What a person would not call a file in the archive: folders, and the
// bookkeeping macOS and Windows add when they zip.
function isJunk(path: string): boolean {
  return path.endsWith("/") || /(^|\/)__MACOSX\//.test(path) || /(^|\/)(\.DS_Store|Thumbs\.db|desktop\.ini)$/i.test(path);
}

const u16 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const u32 = (b: Uint8Array, o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

// Every file in the archive, from its central directory. Nothing is inflated.
export function listZipEntries(bytes: Uint8Array): ZipEntry[] {
  // End-of-central-directory record: in the last 22 bytes plus a comment.
  let eocd = -1;
  for (let i = bytes.length - 22, stop = Math.max(0, bytes.length - 22 - 65535); i >= stop; i--) {
    if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 0x05 && bytes[i + 3] === 0x06) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("not a zip archive (no directory found at the end of the file)");
  const count = u16(bytes, eocd + 10);
  let p = u32(bytes, eocd + 16);
  if (count === 0xffff || p === 0xffffffff) throw new Error("a ZIP64 archive (over 4GB or 65,535 files), which cannot be read here");
  const out: ZipEntry[] = [];
  const dec = new TextDecoder();
  for (let n = 0; n < count && n < ZIP_MAX_ENTRIES; n++) {
    if (p + 46 > bytes.length || u32(bytes, p) !== 0x02014b50) throw new Error("the zip's directory is damaged");
    const flags = u16(bytes, p + 8), nameLen = u16(bytes, p + 28), extraLen = u16(bytes, p + 30), commentLen = u16(bytes, p + 32);
    const path = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen)).replace(/\\/g, "/");
    if (!isJunk(path)) {
      out.push({
        path, name: path.split("/").pop() || path, ext: extOfPath(path),
        size: u32(bytes, p + 24), packedSize: u32(bytes, p + 20), method: u16(bytes, p + 10),
        encrypted: (flags & 1) === 1, offset: u32(bytes, p + 42),
      });
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

// The entry a caller means: its exact path, else the same ignoring case, else
// a bare file name when only one file in the archive has it.
export function pickZipEntry(entries: ZipEntry[], wanted: string): ZipEntry | null {
  const w = String(wanted || "").replace(/\\/g, "/").replace(/^\/+/, "");
  if (!w) return null;
  const exact = entries.find((e) => e.path === w);
  if (exact) return exact;
  const lower = w.toLowerCase();
  const ci = entries.filter((e) => e.path.toLowerCase() === lower);
  if (ci.length === 1) return ci[0];
  const byName = entries.filter((e) => e.name.toLowerCase() === lower);
  return byName.length === 1 ? byName[0] : null;
}

// The bytes of one entry. Throws a message a person can act on.
export async function readZipEntry(bytes: Uint8Array, e: ZipEntry, maxBytes = ZIP_MEMBER_MAX_BYTES): Promise<Uint8Array> {
  if (e.encrypted) throw new Error(`"${e.name}" is password-protected inside the zip`);
  if (e.method !== 0 && e.method !== 8) throw new Error(`"${e.name}" is packed with a method (${e.method}) that cannot be read here`);
  if (e.size > maxBytes) throw new Error(`"${e.name}" is ${Math.round(e.size / 1048576)}MB unzipped, over the ${Math.round(maxBytes / 1048576)}MB limit`);
  const h = e.offset;
  if (h + 30 > bytes.length || u32(bytes, h) !== 0x04034b50) throw new Error("the zip is damaged (a file's header is missing)");
  const start = h + 30 + u16(bytes, h + 26) + u16(bytes, h + 28);
  const packed = bytes.subarray(start, start + e.packedSize);
  if (packed.length !== e.packedSize) throw new Error("the zip is cut short (incomplete upload or download)");
  if (e.method === 0) return packed.slice();
  const stream = new Blob([packed as unknown as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const reader = stream.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) { try { await reader.cancel(); } catch { /* already closing */ } throw new Error(`"${e.name}" unzips to more than ${Math.round(maxBytes / 1048576)}MB`); }
    parts.push(value);
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const part of parts) { out.set(part, o); o += part.byteLength; }
  return out;
}

// What read_document says about a zip: its files, each with the id that opens it.
export function zipListing(zipItemId: string, entries: ZipEntry[], max = 200): { fileCount: number; files: Array<Record<string, unknown>>; note: string } {
  const files = entries.slice(0, max).map((e) => ({
    name: e.name, ...(e.path !== e.name ? { path: e.path } : {}), ext: e.ext, size: e.size,
    itemId: zipMemberId(zipItemId, e.path),
    ...(e.encrypted ? { note: "Password-protected: it cannot be read here." } : {}),
  }));
  const pdfs = entries.filter((e) => e.ext === "pdf").length;
  return {
    fileCount: entries.length, files,
    note: (entries.length
      ? `A zip archive holding ${entries.length} file(s). Each one opens by its own itemId, exactly like a filed document: read_document {itemId} for the text`
        + (pdfs ? ", view_drawing {itemId, page} to look at a PDF page" : "") + ". Nothing needs to be unzipped or downloaded first."
      : "The zip archive is empty.")
      + (entries.length > max ? ` Only the first ${max} are listed.` : ""),
  };
}

// The files of one zip as rows for the review packet (caReviewPacket.ts
// PacketFile): listed under the zip's own folder path, so what came IN still
// ranks as what the contractor sent.
export function zipPacketFiles(
  zip: { itemId: string; name: string; path: string; modified?: string | null; webUrl?: string | null },
  entries: ZipEntry[], max = 40,
): Array<{ itemId: string; name: string; path: string; size: number; modified: string | null; webUrl: string | null; ext: string }> {
  return entries.filter((e) => !e.encrypted).slice(0, max).map((e) => {
    const dir = e.path.includes("/") ? e.path.slice(0, e.path.lastIndexOf("/")) : "";
    return {
      itemId: zipMemberId(zip.itemId, e.path), name: e.name,
      path: [zip.path, zip.name, dir].filter(Boolean).join("/"),
      size: e.size, modified: zip.modified ?? null, webUrl: zip.webUrl ?? null, ext: e.ext,
    };
  });
}
