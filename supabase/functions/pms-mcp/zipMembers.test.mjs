// zipMembers.ts — files inside a .zip, read without a library — plus drift
// anchors for the wiring in index.ts. The archives are built here, byte by
// byte, the way Windows and a portal's "download all" build them.
//
//   node --test supabase/functions/pms-mcp/zipMembers.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  ZIP_MEMBER_SEP, zipMemberId, parseZipMemberId, listZipEntries, pickZipEntry, readZipEntry, zipListing, zipPacketFiles,
} from "./zipMembers.ts";
import { buildCaReviewPacket } from "./caReviewPacket.ts";

const here = dirname(fileURLToPath(import.meta.url));
const enc = new TextEncoder();

// A zip from [{ path, data, store?, encrypted? }].
function makeZip(files, comment = "") {
  const locals = [], central = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.path);
    const raw = typeof f.data === "string" ? enc.encode(f.data) : f.data;
    const method = f.store ? 0 : 8;
    const packed = f.store ? raw : new Uint8Array(deflateRawSync(raw));
    const flags = 0x0800 | (f.encrypted ? 1 : 0);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, flags, true); lh.setUint16(8, method, true);
    lh.setUint32(18, packed.length, true); lh.setUint32(22, raw.length, true); lh.setUint16(26, name.length, true);
    locals.push(new Uint8Array(lh.buffer), name, packed);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, flags, true); ch.setUint16(10, method, true);
    ch.setUint32(20, packed.length, true); ch.setUint32(24, f.declaredSize ?? raw.length, true); ch.setUint16(28, name.length, true);
    ch.setUint32(42, offset, true);
    central.push(new Uint8Array(ch.buffer), name);
    offset += 30 + name.length + packed.length;
  }
  const cdSize = central.reduce((n, b) => n + b.length, 0);
  const c = enc.encode(comment);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true); end.setUint32(16, offset, true); end.setUint16(20, c.length, true);
  const all = [...locals, ...central, new Uint8Array(end.buffer), c];
  const out = new Uint8Array(all.reduce((n, b) => n + b.length, 0));
  let o = 0;
  for (const b of all) { out.set(b, o); o += b.length; }
  return out;
}

const PDF = "%PDF-1.7\n" + "ETC Sensor3 dimmer rack, 48 modules. ".repeat(400);
const SUBMITTAL = makeZip([
  { path: "K128-16471-002-001-Auditorium_Dimming_System_Shop_Drawings.pdf", data: PDF },
  { path: "Transmittal/Forwarded Transmittal.pdf", data: "%PDF-1.4 transmittal", store: true },
  { path: "Transmittal/", data: "", store: true },
  { path: "__MACOSX/._K128.pdf", data: "junk" },
  { path: "Thumbs.db", data: "junk" },
]);
const ZIP_ID = "b!drive|01ZIPITEM";

test("member ids: a zip's id plus the path inside it, and back", () => {
  const id = zipMemberId(ZIP_ID, "Transmittal/Forwarded Transmittal.pdf");
  assert.equal(id, ZIP_ID + ZIP_MEMBER_SEP + "Transmittal/Forwarded Transmittal.pdf");
  assert.deepEqual(parseZipMemberId(id), { zipId: ZIP_ID, entry: "Transmittal/Forwarded Transmittal.pdf" });
  assert.deepEqual(parseZipMemberId("az:NY.N:26001 - Job/CA/Sub.zip#zip:a.pdf"), { zipId: "az:NY.N:26001 - Job/CA/Sub.zip", entry: "a.pdf" });
  for (const plain of [ZIP_ID, "az:NY.N:26001 - Job/a.pdf", "", null, ZIP_ID + ZIP_MEMBER_SEP, ZIP_MEMBER_SEP + "a.pdf"]) {
    assert.equal(parseZipMemberId(plain), null, `"${plain}" is not a member id`);
  }
});

test("listing: the real files, without folders or the bookkeeping zippers add", () => {
  const entries = listZipEntries(SUBMITTAL);
  assert.deepEqual(entries.map((e) => e.path), [
    "K128-16471-002-001-Auditorium_Dimming_System_Shop_Drawings.pdf", "Transmittal/Forwarded Transmittal.pdf",
  ]);
  assert.equal(entries[0].size, PDF.length);
  assert.equal(entries[0].ext, "pdf");
  assert.equal(entries[1].name, "Forwarded Transmittal.pdf");
  assert.deepEqual(listZipEntries(makeZip([{ path: "a.txt", data: "x" }], "a trailing archive comment")).map((e) => e.path), ["a.txt"]);
});

test("reading: a deflated file and a stored one come out byte for byte", async () => {
  const [shop, transmittal] = listZipEntries(SUBMITTAL);
  assert.equal(new TextDecoder().decode(await readZipEntry(SUBMITTAL, shop)), PDF);
  assert.equal(new TextDecoder().decode(await readZipEntry(SUBMITTAL, transmittal)), "%PDF-1.4 transmittal");
});

test("picking: exact path, then ignoring case, then a bare name only one file has", () => {
  const entries = listZipEntries(makeZip([{ path: "A/Cut Sheet.pdf", data: "1" }, { path: "B/Cut Sheet.pdf", data: "2" }, { path: "B/Wiring.pdf", data: "3" }]));
  assert.equal(pickZipEntry(entries, "B/Cut Sheet.pdf").path, "B/Cut Sheet.pdf");
  assert.equal(pickZipEntry(entries, "b/cut sheet.PDF").path, "B/Cut Sheet.pdf");
  assert.equal(pickZipEntry(entries, "wiring.pdf").path, "B/Wiring.pdf");
  assert.equal(pickZipEntry(entries, "Cut Sheet.pdf"), null, "two files share the name: no guess");
  assert.equal(pickZipEntry(entries, "missing.pdf"), null);
});

test("refusals say what is wrong: not a zip, cut short, protected, too big, a lying size", async () => {
  assert.throws(() => listZipEntries(enc.encode("%PDF-1.7 this is a pdf renamed .zip, long enough to scan")), /not a zip archive/);
  const [shop] = listZipEntries(SUBMITTAL);
  await assert.rejects(readZipEntry(SUBMITTAL, { ...shop, packedSize: SUBMITTAL.length }), /cut short/);
  const [locked] = listZipEntries(makeZip([{ path: "locked.pdf", data: "x", encrypted: true }]));
  await assert.rejects(readZipEntry(SUBMITTAL, locked), /password-protected/);
  await assert.rejects(readZipEntry(SUBMITTAL, shop, 1000), /over the 0MB limit|MB unzipped/);
  // Declares 10 bytes, inflates to 14,800: stopped while streaming, not after.
  const bomb = makeZip([{ path: "small.pdf", data: PDF, declaredSize: 10 }]);
  await assert.rejects(readZipEntry(bomb, listZipEntries(bomb)[0], 4096), /unzips to more than/);
});

test("read_document's answer for a zip: every file with the id that opens it", () => {
  const out = zipListing(ZIP_ID, listZipEntries(SUBMITTAL));
  assert.equal(out.fileCount, 2);
  assert.equal(out.files[0].itemId, ZIP_ID + "#zip:K128-16471-002-001-Auditorium_Dimming_System_Shop_Drawings.pdf");
  assert.equal(out.files[1].path, "Transmittal/Forwarded Transmittal.pdf");
  assert.match(out.note, /read_document \{itemId\}/);
  assert.match(out.note, /view_drawing/);
  assert.match(zipListing(ZIP_ID, []).note, /empty/);
});

test("review packet: a zip in IN is followed by its files, which are read as what the contractor sent", async () => {
  const zip = { itemId: ZIP_ID, name: "Dimming System SD.zip", path: "IN", size: SUBMITTAL.length, ext: "zip" };
  const inside = zipPacketFiles(zip, listZipEntries(SUBMITTAL));
  assert.deepEqual(inside.map((f) => f.path), ["IN/Dimming System SD.zip", "IN/Dimming System SD.zip/Transmittal"]);
  const read = [];
  const packet = await buildCaReviewPacket({
    listFiles: async () => ({ files: [{ ...zip, note: "Zip archive: the 2 file(s) inside it are listed next." }, ...inside] }),
    fileText: async (f) => { read.push(f.itemId); return { text: "text of " + f.name, totalPages: 1 }; },
    sourceEmail: async () => null, currentSet: async () => ({}), sheetTokens: () => [], sheetInfo: async () => [],
    specifications: async () => [], specText: async () => ({}), related: () => [], ledger: async () => [],
    defaultResponses: async () => ({ found: false, files: [] }),
  }, { type: "submittal", item: { number: "16471-002" }, itemTexts: [], markStarted: false });
  assert.deepEqual(read, inside.map((f) => f.itemId), "the two PDFs inside are read; the zip itself is not");
  const rows = packet.files?.items ?? packet.files;
  const text = JSON.stringify(packet);
  assert.ok(text.includes("text of K128-16471-002-001-Auditorium_Dimming_System_Shop_Drawings.pdf"), JSON.stringify(rows).slice(0, 300));
  assert.ok(text.includes("Zip archive: the 2 file(s) inside it are listed next."));
});

test("index.ts: every way of opening a file by id knows a member id", () => {
  const src = readFileSync(join(here, "index.ts"), "utf8");
  const fn = (name) => { const i = src.indexOf(`async function ${name}(`); assert.ok(i > 0, name); return src.slice(i, i + 1400); };
  for (const name of ["loadPdfBytes", "drawingPagePdf", "drawingItemMeta", "fileMetaById"]) {
    assert.match(fn(name), /parseZipMemberId\(itemId\)/, `${name} handles a file inside a zip`);
  }
  assert.match(fn("zipMemberBytes"), /packetFileBytes\(zm\.zipId/, "the zip is fetched through the gated loader");
  assert.match(fn("zipMemberBytes"), /azurePathProject[\s\S]*pdfCacheGet\(memberId\)/, "a drive zip is gated before the cache is consulted");
  const rd = src.slice(src.indexOf('mcp.tool("read_document"'), src.indexOf("// ─── KNOWLEDGEBASE"));
  assert.match(rd, /ext === "zip"[\s\S]*zipListing\(/, "read_document lists a zip instead of refusing it");
  assert.match(rd, /zipMemberBytes\(itemId\)/, "read_document reads a file inside a zip");
});
