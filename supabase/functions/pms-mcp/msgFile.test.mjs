// msgFile.ts — an Outlook .msg email read without a library — plus drift
// anchors for the wiring in index.ts. The files are built here, byte by byte
// (a compound file with a mini stream, the way Outlook writes one). Never add
// a real .msg to the repo: project correspondence.
//
//   node --test supabase/functions/pms-mcp/msgFile.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  MSG_ATTACHMENT_SEP, isCompoundFile, parseMsg, msgAttachmentId, msgAttachmentPaths, pickMsgAttachment,
  msgText, msgReadResult, msgPacketFiles, msgPicturesToShow, decompressRtf, rtfBody,
} from "./msgFile.ts";
import { parseZipMemberId, memberRootId } from "./zipMembers.ts";
import { fileRank, pickFilesToRead } from "./caReviewPacket.ts";

const here = dirname(fileURLToPath(import.meta.url));
const latin = (s) => Uint8Array.from(Buffer.from(s, "latin1"));
const utf16 = (s) => new Uint8Array(Buffer.from(s, "utf16le"));
const htmlToText = (h) => h.replace(/<br[^>]*>/gi, "\n").replace(/<\/(p|div)>/gi, "\n").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/ +/g, " ").replace(/\n +/g, "\n").trim();

// ── A compound file from a tree: { name, data } is a stream, { name, kids } a storage ──
const NONE = 0xffffffff, END = 0xfffffffe, FATSECT = 0xfffffffd;
function makeCfb(rootKids) {
  const SEC = 512, MINI = 64, CUTOFF = 4096;
  const entries = [{ name: "Root Entry", type: 5, kids: rootKids }];
  const walk = (e) => {
    const ids = (e.kids || []).map((k) => { entries.push({ ...k, type: k.kids ? 1 : 2 }); return entries.length - 1; });
    e.child = ids.length ? ids[0] : NONE;
    ids.forEach((id, i) => { entries[id].right = i + 1 < ids.length ? ids[i + 1] : NONE; });   // siblings as a chain
    ids.forEach((id) => walk(entries[id]));
  };
  walk(entries[0]);

  const sectors = [];   // 512-byte blocks after the header
  const fat = [];
  const put = (bytes) => {  // a chain of sectors holding `bytes`; returns the first
    const n = Math.max(1, Math.ceil(bytes.length / SEC));
    const first = sectors.length;
    for (let i = 0; i < n; i++) {
      const s = new Uint8Array(SEC);
      s.set(bytes.subarray(i * SEC, (i + 1) * SEC));
      sectors.push(s);
      fat.push(i + 1 < n ? first + i + 1 : END);
    }
    return first;
  };
  const u32s = (arr) => { const b = new Uint8Array(arr.length * 4); const dv = new DataView(b.buffer); arr.forEach((v, i) => dv.setUint32(i * 4, v >>> 0, true)); return b; };

  // Small streams are packed into the mini stream, 64 bytes at a time.
  const miniParts = [], miniFat = [];
  for (const e of entries) {
    if (e.type !== 2) continue;
    e.size = e.data.length;
    if (e.size >= CUTOFF) { e.start = put(e.data); continue; }
    const n = Math.ceil(e.size / MINI);
    e.start = n ? miniFat.length : END;
    for (let i = 0; i < n; i++) {
      const s = new Uint8Array(MINI);
      s.set(e.data.subarray(i * MINI, (i + 1) * MINI));
      miniParts.push(s);
      miniFat.push(i + 1 < n ? miniFat.length + 1 : END);
    }
  }
  const mini = Buffer.concat(miniParts);
  entries[0].start = mini.length ? put(mini) : END;
  entries[0].size = mini.length;
  const miniFatStart = miniFat.length ? put(u32s(miniFat)) : END;
  const miniFatSectors = miniFat.length ? Math.ceil(miniFat.length * 4 / SEC) : 0;

  const dir = new Uint8Array(Math.ceil(entries.length / 4) * SEC);
  const ddv = new DataView(dir.buffer);
  entries.forEach((e, i) => {
    const p = i * 128;
    const name = utf16(e.name);
    dir.set(name, p);
    ddv.setUint16(p + 64, name.length + 2, true);
    dir[p + 66] = e.type; dir[p + 67] = 1;
    ddv.setUint32(p + 68, NONE, true);
    ddv.setUint32(p + 72, e.right ?? NONE, true);
    ddv.setUint32(p + 76, e.child ?? NONE, true);
    ddv.setUint32(p + 116, e.start ?? 0, true);
    ddv.setUint32(p + 120, e.size ?? 0, true);
  });
  for (let i = entries.length; i < dir.length / 128; i++) { ddv.setUint32(i * 128 + 68, NONE, true); ddv.setUint32(i * 128 + 72, NONE, true); ddv.setUint32(i * 128 + 76, NONE, true); }
  const dirStart = put(dir);

  // The allocation table describes itself too.
  let nFat = 1;
  while (nFat * 128 < fat.length + nFat) nFat++;
  assert.ok(nFat <= 109, "test file too large for this writer");
  const fatStart = sectors.length;
  for (let i = 0; i < nFat; i++) fat.push(FATSECT);
  while (fat.length < nFat * 128) fat.push(NONE);
  const fatBytes = u32s(fat);
  for (let i = 0; i < nFat; i++) sectors.push(fatBytes.subarray(i * SEC, (i + 1) * SEC));

  const head = new Uint8Array(SEC);
  head.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  const h = new DataView(head.buffer);
  h.setUint16(24, 0x3e, true); h.setUint16(26, 3, true); h.setUint16(28, 0xfffe, true); h.setUint16(30, 9, true); h.setUint16(32, 6, true);
  h.setUint32(44, nFat, true); h.setUint32(48, dirStart, true); h.setUint32(56, CUTOFF, true);
  h.setUint32(60, miniFatStart, true); h.setUint32(64, miniFatSectors, true); h.setUint32(68, END, true);
  for (let i = 0; i < 109; i++) h.setUint32(76 + i * 4, i < nFat ? fatStart + i : NONE, true);
  return new Uint8Array(Buffer.concat([head, ...sectors]));
}

// ── A message as Outlook stores one ─────────────────────────────────────────
const hex4 = (n) => n.toString(16).toUpperCase().padStart(4, "0");
// Windows-1252 as an old Outlook wrote it: an en dash is the single byte 0x96.
const cp1252 = (s) => latin(s.replace(/\u2013/g, "\x96"));
const strProp = (id, s, ansi) => ({ name: `__substg1.0_${hex4(id)}${ansi ? "001E" : "001F"}`, data: ansi ? cp1252(s) : utf16(s) });
const binProp = (id, data) => ({ name: `__substg1.0_${hex4(id)}0102`, data });
function propsStream(headerLen, rows) {   // rows: [id, type, lo, hi]
  const b = new Uint8Array(headerLen + rows.length * 16);
  const dv = new DataView(b.buffer);
  rows.forEach(([id, type, lo, hi = 0], i) => {
    const p = headerLen + i * 16;
    dv.setUint32(p, ((id << 16) | type) >>> 0, true); dv.setUint32(p + 4, 6, true);
    dv.setUint32(p + 8, lo >>> 0, true); dv.setUint32(p + 12, hi >>> 0, true);
  });
  return { name: "__properties_version1.0", data: b };
}
const fileTime = (iso) => { const t = BigInt(Date.parse(iso) + 11644473600000) * 10000n; return [Number(t & 0xffffffffn), Number(t >> 32n)]; };
const num8 = (n) => String(n).padStart(8, "0");

function messageKids(m, top) {
  const ansi = !!m.ansi;
  const kids = [];
  const rows = [];
  if (m.subject != null) kids.push(strProp(0x0037, m.subject, ansi));
  if (m.fromName) kids.push(strProp(0x0c1a, m.fromName, ansi));
  if (m.fromAddr) kids.push(strProp(0x0c1f, m.fromAddr, ansi));
  if (m.fromSmtp) kids.push(strProp(0x5d01, m.fromSmtp, ansi));
  if (m.headers) kids.push(strProp(0x007d, m.headers, ansi));
  if (m.cls) kids.push(strProp(0x001a, m.cls, ansi));
  if (m.body != null) kids.push(strProp(0x1000, m.body, ansi));
  if (m.html) kids.push(binProp(0x1013, new Uint8Array(Buffer.from(m.html, "utf8"))));
  if (m.rtf) kids.push(binProp(0x1009, m.rtf));
  if (m.displayTo) kids.push(strProp(0x0e04, m.displayTo, ansi));
  if (m.date) { const [lo, hi] = fileTime(m.date); rows.push([0x0039, 0x0040, lo, hi]); }
  if (m.codepage) rows.push([0x3ffd, 0x0003, m.codepage]);
  (m.recipients || []).forEach((r, i) => kids.push({
    name: `__recip_version1.0_#${num8(i)}`,
    kids: [strProp(0x3001, r.name, ansi), ...(r.smtp ? [strProp(0x39fe, r.smtp, ansi)] : []), ...(r.addr ? [strProp(0x3003, r.addr, ansi)] : []), propsStream(8, [[0x0c15, 0x0003, r.type ?? 1]])],
  }));
  (m.attachments || []).forEach((a, i) => {
    const k = [];
    const r = [];
    if (a.name) k.push(strProp(0x3707, a.name, ansi));
    if (a.shortName) k.push(strProp(0x3704, a.shortName, ansi));
    if (a.display) k.push(strProp(0x3001, a.display, ansi));
    if (a.hidden) r.push([0x7ffe, 0x000b, 1]);
    if (a.message) { r.push([0x3705, 0x0003, 5]); k.push({ name: "__substg1.0_3701000D", kids: messageKids(a.message, false) }); }
    else if (a.data) { r.push([0x3705, 0x0003, 1]); k.push(binProp(0x3701, typeof a.data === "string" ? latin(a.data) : a.data)); }
    k.push(propsStream(8, r));
    kids.push({ name: `__attach_version1.0_#${num8(i)}`, kids: k });
  });
  kids.push(propsStream(top ? 32 : 24, rows));
  return kids;
}
const makeMsg = (m) => makeCfb(messageKids(m, true));

const BIG_PDF = (() => { const b = new Uint8Array(9000); b.set(latin("%PDF-1.7 sketch")); for (let i = 20; i < b.length; i++) b[i] = i % 251; return b; })();
const RFI = {
  subject: "RFI 012 – Duct size at grid C/4",
  fromName: "Dana Ortiz", fromAddr: "/O=EXCHANGELABS/OU=EXCHANGE ADMINISTRATIVE GROUP/CN=RECIPIENTS/CN=DORTIZ", fromSmtp: "dortiz@builder.example",
  date: "2026-12-18T15:42:10.000Z",
  body: "Sam,\r\n\r\nPlease confirm the supply duct size at grid C/4. Drawing M-201 shows 24x12, the schedule says 20x12.\r\n\r\nSketch attached.\r\n\r\nDana",
  recipients: [
    { name: "Sam Reyes", smtp: "sreyes@setty.example", type: 1 },
    { name: "pm@architect.example", addr: "pm@architect.example", type: 2 },
  ],
  attachments: [
    { name: "RFI 012 Sketch SK-4.pdf", shortName: "RFI012~1.PDF", data: BIG_PDF },
    { name: "image001.png", data: "\x89PNG logo" },
    { name: "site photo.jpg", data: "JFIF pasted photo", hidden: true },
    { name: "notes.txt", data: "small file, kept in the mini stream" },
  ],
};

test("reads an email: who, to whom, when, subject, text", () => {
  const bytes = makeMsg(RFI);
  assert.ok(isCompoundFile(bytes));
  const e = parseMsg(bytes);
  assert.equal(e.subject, "RFI 012 – Duct size at grid C/4");
  assert.equal(e.from, "Dana Ortiz <dortiz@builder.example>", "the SMTP address, not the Exchange directory path");
  assert.deepEqual(e.to, ["Sam Reyes <sreyes@setty.example>"]);
  assert.deepEqual(e.cc, ["pm@architect.example"], "a name that is only the address is not repeated");
  assert.equal(e.date, "2026-12-18T15:42:10.000Z");
  assert.equal(e.kind, "");
  assert.match(e.text, /^Sam,\n\nPlease confirm the supply duct size/);
  assert.ok(!e.text.includes("\r"));
});

test("attachments keep their bytes, in a big stream or the mini stream", () => {
  const e = parseMsg(makeMsg(RFI));
  assert.deepEqual(e.attachments.map((a) => [a.name, a.size, a.ext, a.inline]), [
    ["RFI 012 Sketch SK-4.pdf", 9000, "pdf", false],
    ["image001.png", 9, "png", true],          // a signature logo by its name
    ["site photo.jpg", 17, "jpg", true],        // hidden: a picture shown in the body
    ["notes.txt", 35, "txt", false],
  ]);
  assert.deepEqual(e.attachments[0].data, BIG_PDF, "9000 bytes: stored in ordinary sectors");
  assert.equal(Buffer.from(e.attachments[3].data).toString("latin1"), "small file, kept in the mini stream");
});

test("read_document's answer: the message, and an id for each attachment", () => {
  const id = "b!drive|01ABC";
  const r = msgReadResult(id, parseMsg(makeMsg(RFI)), { htmlToText, maxChars: 50000 });
  assert.equal(r.ext, "msg");
  assert.deepEqual(r.email, { subject: RFI.subject, from: "Dana Ortiz <dortiz@builder.example>", to: ["Sam Reyes <sreyes@setty.example>"], cc: ["pm@architect.example"], date: "2026-12-18T15:42:10.000Z" });
  assert.deepEqual(r.attachments, [
    { name: "RFI 012 Sketch SK-4.pdf", ext: "pdf", size: 9000, itemId: id + "#msg:RFI 012 Sketch SK-4.pdf" },
    { name: "notes.txt", ext: "txt", size: 35, itemId: id + "#msg:notes.txt" },
  ]);
  assert.deepEqual(r.inlinePictures, [
    { name: "image001.png", ext: "png", size: 9, itemId: id + "#msg:image001.png" },
    { name: "site photo.jpg", ext: "jpg", size: 17, itemId: id + "#msg:site photo.jpg" },
  ], "each body picture can be opened by its own id");
  assert.match(r.text, /^From: Dana Ortiz <dortiz@builder\.example>\nTo: Sam Reyes <sreyes@setty\.example>\nCc: pm@architect\.example\nDate: 2026-12-18T15:42:10\.000Z\nSubject: RFI 012 – Duct size at grid C\/4\n\nSam,/);
  assert.match(r.note, /2 attachment\(s\)/);
  assert.match(r.note, /view_drawing/);
  assert.match(r.note, /2 picture\(s\) shown inside the message body/, "a pasted photo is not passed off as read");
  assert.equal(r.truncated, false);
  const short = msgReadResult(id, parseMsg(makeMsg(RFI)), { htmlToText, maxChars: 60 });
  assert.equal(short.truncated, true);
  assert.ok(short.text.endsWith("…[truncated]"));
});

test("an attachment id names one attachment, and the member-id parser knows it", () => {
  const e = parseMsg(makeMsg(RFI));
  assert.equal(MSG_ATTACHMENT_SEP, "#msg:");
  const id = msgAttachmentId("b!drive|01ABC", "RFI 012 Sketch SK-4.pdf");
  assert.deepEqual(parseZipMemberId(id), { zipId: "b!drive|01ABC", entry: "RFI 012 Sketch SK-4.pdf", kind: "msg" });
  assert.equal(pickMsgAttachment(e, "RFI 012 Sketch SK-4.pdf").size, 9000);
  assert.equal(pickMsgAttachment(e, "rfi 012 sketch sk-4.PDF").size, 9000, "case does not matter");
  assert.equal(pickMsgAttachment(e, "nothing.pdf"), null);
  assert.equal(pickMsgAttachment(e, ""), null);
  // A zip attached to an email, and an email inside a zip: the last marker decides.
  assert.deepEqual(parseZipMemberId("D|1#msg:Shop drawings.zip#zip:K/128.pdf"), { zipId: "D|1#msg:Shop drawings.zip", entry: "K/128.pdf" });
  assert.deepEqual(parseZipMemberId("D|1#zip:RFI 12.msg#msg:SK-4.pdf"), { zipId: "D|1#zip:RFI 12.msg", entry: "SK-4.pdf", kind: "msg" });
  assert.equal(memberRootId("az:NY.N:26001 - Job/CA/RFI 12.msg#msg:a.zip#zip:b.pdf"), "az:NY.N:26001 - Job/CA/RFI 12.msg");
  assert.equal(memberRootId("D|1"), "D|1");
  assert.equal(parseZipMemberId("D|1#msg:"), null);
});

test("an email attached to the email is shown under it, and its attachments open", () => {
  const fwd = {
    subject: "FW: RFI 012", fromName: "Sam Reyes", fromAddr: "sreyes@setty.example", date: "2026-12-19T09:00:00.000Z",
    body: "See the contractor's question below.",
    displayTo: "Lee Park; Kim Wu",
    attachments: [
      { display: "RFI 012 – Duct size at grid C/4", message: RFI },
      { name: "cover.pdf", data: "%PDF cover" },
    ],
  };
  const e = parseMsg(makeMsg(fwd));
  assert.deepEqual(e.to, ["Lee Park", "Kim Wu"], "no recipient rows: the To line as Outlook showed it");
  assert.equal(e.embedded.length, 1);
  assert.equal(e.embedded[0].name, "RFI 012 – Duct size at grid C_4.msg", "a name that is safe as a path");
  assert.equal(e.embedded[0].email.from, "Dana Ortiz <dortiz@builder.example>");
  const paths = msgAttachmentPaths(e).map((x) => x.path);
  assert.deepEqual(paths, [
    "RFI 012 – Duct size at grid C_4.msg/RFI 012 Sketch SK-4.pdf", "RFI 012 – Duct size at grid C_4.msg/image001.png",
    "RFI 012 – Duct size at grid C_4.msg/site photo.jpg", "RFI 012 – Duct size at grid C_4.msg/notes.txt", "cover.pdf",
  ]);
  assert.deepEqual(pickMsgAttachment(e, paths[0]).data, BIG_PDF);
  assert.deepEqual(pickMsgAttachment(e, "RFI 012 Sketch SK-4.pdf").data, BIG_PDF, "a bare name, when only one attachment has it");
  const text = msgText(e, htmlToText);
  assert.match(text, /See the contractor's question below\.\n\n----- Attached email: RFI 012 – Duct size at grid C_4\.msg -----\nFrom: Dana Ortiz/);
  assert.match(text, /Please confirm the supply duct size/);
  const r = msgReadResult("D|1", e, { htmlToText, maxChars: 50000 });
  assert.equal(r.attachments[0].itemId, "D|1#msg:" + paths[0]);
  assert.equal(r.attachments[0].path, paths[0]);
  assert.match(r.note, /1 email\(s\) attached to this one are shown after it/);
});

test("two attachments with one name stay two; a missing name gets one", () => {
  const e = parseMsg(makeMsg({ subject: "dup", body: "x", attachments: [
    { name: "Detail.pdf", data: "first" }, { name: "detail.pdf", data: "second" }, { data: "nameless" }, { name: "a/b\\c:d.pdf", data: "odd" },
  ] }));
  assert.deepEqual(e.attachments.map((a) => a.name), ["Detail.pdf", "detail (2).pdf", "attachment 3", "a_b_c_d.pdf"]);
  assert.equal(Buffer.from(pickMsgAttachment(e, "detail (2).pdf").data).toString(), "second");
});

test("an HTML-only body is read as text, without Word's settings", () => {
  const html = '<html><head><meta charset="utf-8"><style>p{margin:0}</style><!--[if gte mso 9]><xml><w:WordDocument><w:View>Normal</w:View></w:WordDocument></xml><![endif]--></head>'
    + '<body><p>Caf\u00e9 schedule \u2013 see below.</p><p><img width=10 src="cid:image002.jpg@01DB5.ABC"></p><p>Thanks</p></body></html>';
  const e = parseMsg(makeMsg({ subject: "html only", html }));
  assert.equal(e.text, "");
  const text = msgText(e, htmlToText);
  assert.match(text, /Caf\u00e9 schedule \u2013 see below\.\n\[picture: image002\.jpg\]\s*\nThanks$/);
  assert.ok(!/Normal|margin/.test(text), text);
});

test("old non-Unicode files are read through their code page", () => {
  const e = parseMsg(makeMsg({ ansi: true, codepage: 1252, subject: "Caf\u00e9 \u2013 r\u00e9sum\u00e9", body: "D\u00e9j\u00e0 vu", fromName: "Ren\u00e9e", fromAddr: "renee@example.com",
    attachments: [{ name: "r\u00e9sum\u00e9.txt", data: "x" }] }));
  assert.equal(e.subject, "Caf\u00e9 \u2013 r\u00e9sum\u00e9");
  assert.equal(e.text, "D\u00e9j\u00e0 vu");
  assert.equal(e.from, "Ren\u00e9e <renee@example.com>");
  assert.equal(e.attachments[0].name, "r\u00e9sum\u00e9.txt");
});

test("the sender and date fall back to the internet headers", () => {
  const e = parseMsg(makeMsg({ subject: "hdr", body: "x", fromName: "Pat Lee", fromAddr: "/O=EXCH/CN=PLEE",
    headers: "Received: by mx\r\nFrom: Pat Lee\r\n <pat.lee@gc.example>\r\nDate: Fri, 18 Dec 2026 10:15:00 -0500\r\nSubject: hdr\r\n" }));
  assert.equal(e.from, "Pat Lee <pat.lee@gc.example>");
  assert.equal(e.date, "2026-12-18T15:15:00.000Z");
  const bare = parseMsg(makeMsg({ subject: "internal", body: "x", fromName: "Pat Lee", fromAddr: "/O=EXCH/CN=PLEE" }));
  assert.equal(bare.from, "Pat Lee", "no address is better than a directory path");
  assert.equal(bare.date, null);
});

test("a meeting request says what it is", () => {
  const r = msgReadResult("D|1", parseMsg(makeMsg({ subject: "OAC meeting", body: "Agenda", cls: "IPM.Schedule.Meeting.Request" })), { htmlToText, maxChars: 5000 });
  assert.match(r.note, /^This file is a meeting request saved from Outlook/);
  assert.match(r.note, /No attachments\./);
});

test("rich text: the packing Outlook uses, plain RTF, and RTF wrapping HTML", () => {
  const unhex = (h) => Uint8Array.from(h.match(/../g).map((x) => parseInt(x, 16)));
  // The two worked examples in Microsoft's description of the format (MS-OXRTFCP).
  const one = decompressRtf(unhex("2d0000002b0000004c5a4675f1c5c7a703000a007263706731323542320af32068656c090020627705b06c647d0a800fa0"));
  assert.equal(Buffer.from(one).toString("latin1"), "{\\rtf1\\ansi\\ansicpg1252\\pard hello world}\r\n");
  const two = decompressRtf(unhex("1a0000001c0000004c5a4675e2d44b51410004205758595a0d6e7d010eb0"));
  assert.equal(Buffer.from(two).toString("latin1"), "{\\rtf1 WXYZWXYZWXYZWXYZWXYZ}");
  assert.equal(rtfBody(one).text, "hello world");
  assert.equal(
    rtfBody(latin("{\\rtf1\\ansi\\ansicpg1252\\deff0{\\fonttbl{\\f0\\fswiss Arial;}}{\\colortbl;\\red0\\green0\\blue0;}{\\*\\generator Riched20;}\\pard\\f0\\fs20 Duct at C\\'974.\\par Caf\\'e9 \\u8364?5 \\{ok\\}\\tab end\\par}")).text,
    "Duct at C\u20144.\nCaf\u00e9 \u20ac5 {ok}\tend");
  const wrapped = rtfBody(latin("{\\rtf1\\ansi\\ansicpg1252\\fromhtml1 \\deff0{\\fonttbl{\\f0\\fswiss Arial;}}{\\*\\htmltag19 <html>}{\\*\\htmltag64 <p>}\\htmlrtf {\\htmlrtf0 Please confirm.{\\*\\htmltag72 </p>}\\htmlrtf\\par}\\htmlrtf0 {\\*\\htmltag64 <p>}Thanks{\\*\\htmltag72 </p>}{\\*\\htmltag27 </html>}}"));
  assert.equal(wrapped.html, "<html><p>Please confirm.</p><p>Thanks</p></html>");

  // A message that kept only the rich text ("MELA": stored without packing).
  const raw = latin("{\\rtf1\\ansi\\pard Only rich text here.\\par}");
  const head = new Uint8Array(16);
  const dv = new DataView(head.buffer);
  dv.setUint32(0, raw.length + 12, true); dv.setUint32(4, raw.length, true); dv.setUint32(8, 0x414c454d, true);
  const e = parseMsg(makeMsg({ subject: "rtf only", rtf: new Uint8Array(Buffer.concat([head, raw])) }));
  assert.equal(e.text, "Only rich text here.");
});

test("what is not an email, or not a whole one, says so in words a person can act on", () => {
  assert.throws(() => parseMsg(latin("From: a@b.c\r\nSubject: an .eml renamed\r\n\r\nbody".padEnd(600, " "))), /not an Outlook \.msg file.*\.eml/);
  assert.throws(() => parseMsg(new Uint8Array(10)), /not an Outlook \.msg file/);
  assert.throws(() => parseMsg(makeCfb([{ name: "WordDocument", data: latin("an old .doc") }])), /holds no email/);
  const whole = makeMsg(RFI);
  assert.throws(() => parseMsg(whole.subarray(0, 4096)), /cut short/);
  // A loop in the allocation table must end, not hang.
  const loop = makeMsg(RFI).slice();
  const dv = new DataView(loop.buffer);
  const dirStart = dv.getUint32(48, true), fat0 = dv.getUint32(76, true);
  dv.setUint32((fat0 + 1) * 512 + dirStart * 4, dirStart, true);
  assert.throws(() => parseMsg(loop), /damaged/);
});

test("pictures pasted into the body: all are shown but the tiny ones, within what one answer holds", () => {
  const pic = (n) => { const b = new Uint8Array(n); b.set(latin("\x89PNG")); return b; };
  const email = parseMsg(makeMsg({ subject: "photos", body: "See the photos below.", attachments: [
    { name: "image001.png", data: pic(2000) },                 // a logo: under 3 KB
    { name: "image002.jpg", data: pic(60000) },
    { name: "image003.png", data: pic(5000) },
    { name: "image004.jpg", data: pic(90000) },
    { name: "image005.jpg", data: pic(40000) },
    { name: "image006.jpg", data: pic(70000) },
    { name: "pasted.emz", data: pic(50000), hidden: true },    // not a picture format that can be drawn
    { name: "Site photo.jpg", data: pic(80000) },              // a real attachment, not in the body
  ] }));
  assert.deepEqual(msgPicturesToShow(email).map((x) => x.path), ["image002.jpg", "image003.png", "image004.jpg", "image005.jpg", "image006.jpg"], "every body picture over 3 KB, in the email's own order");
  const picks = msgPicturesToShow(email, 4);
  assert.deepEqual(picks.map((x) => x.path), ["image002.jpg", "image004.jpg", "image005.jpg", "image006.jpg"], "over the count: the largest, still in the email's order");
  assert.deepEqual(msgPicturesToShow(email, 20, 140000).map((x) => x.path), ["image003.png", "image004.jpg", "image005.jpg"], "over the size one answer can decode: what fits, largest first");
  assert.equal(picks[1].att.data.length, 90000);
  assert.deepEqual(msgPicturesToShow(email, 1).map((x) => x.path), ["image004.jpg"]);

  const r = msgReadResult("D|1", email, { htmlToText, maxChars: 5000, shown: ["image002.jpg", "image004.jpg", "image006.jpg"], failed: ["image005.jpg"] });
  assert.match(r.note, /7 picture\(s\) shown inside the message body are listed as inlinePictures\. 3 of them are attached after this text as image\(s\), in this order: image002\.jpg, image004\.jpg, image006\.jpg\./);
  assert.match(r.note, /image005\.jpg could not be drawn here/);
  assert.match(r.note, /The other 3 are not attached \(a tiny icon or logo, or more than one answer can carry\): read_document \{itemId\} shows any one of them\./);
  assert.deepEqual(r.inlinePictures.filter((p) => p.shown).map((p) => p.name), ["image002.jpg", "image004.jpg", "image006.jpg"]);
  assert.deepEqual(r.attachments.map((a) => a.name), ["Site photo.jpg"]);
  // Nothing attached (logos only): the note does not claim otherwise.
  const logos = msgReadResult("D|1", parseMsg(makeMsg(RFI)), { htmlToText, maxChars: 5000 });
  assert.deepEqual(msgPicturesToShow(parseMsg(makeMsg(RFI))), []);
  assert.match(logos.note, /The other 2 are not attached \(a tiny icon or logo, or more than one answer can carry\): read_document \{itemId\} shows any one of them\./);
});

test("the review packet: the email is read, its attachments are listed as files", () => {
  const msg = { itemId: "D|9", name: "RFI 012.msg", path: "IN", modified: "2026-12-18T16:00:00Z", webUrl: "https://sp/x" };
  const rows = msgPacketFiles(msg, parseMsg(makeMsg(RFI)));
  assert.deepEqual(rows, [
    { itemId: "D|9#msg:RFI 012 Sketch SK-4.pdf", name: "RFI 012 Sketch SK-4.pdf", path: "IN/RFI 012.msg", size: 9000, modified: "2026-12-18T16:00:00Z", webUrl: "https://sp/x", ext: "pdf" },
    { itemId: "D|9#msg:notes.txt", name: "notes.txt", path: "IN/RFI 012.msg", size: 35, modified: "2026-12-18T16:00:00Z", webUrl: "https://sp/x", ext: "txt" },
  ], "signature and inline pictures are not listed as files");
  const files = [{ ...msg }, ...rows, { itemId: "D|10", name: "logo.png", path: "IN" }];
  assert.deepEqual(pickFilesToRead(files).map((f) => f.name), ["RFI 012 Sketch SK-4.pdf", "RFI 012.msg", "notes.txt"], "the email is text worth reading, after the PDF it carries");
  assert.equal(fileRank({ ...msg }), fileRank({ itemId: "x", name: "email.html", path: "IN" }), "ranked like the add-in's filed copy of an email");
});

test("index.ts: an Outlook email is read, and its attachments open by id", () => {
  const src = readFileSync(join(here, "index.ts"), "utf8");
  const fn = (name, len = 2200) => { const i = src.indexOf(`async function ${name}(`); assert.ok(i > 0, name); return src.slice(i, i + len); };
  const rd = src.slice(src.indexOf('mcp.tool("read_document"'), src.indexOf("// ─── KNOWLEDGEBASE"));
  assert.match(rd, /ext === "msg"[\s\S]*msgReadResult\(pdfCacheKey, email/, "read_document reads a .msg instead of refusing it");
  assert.match(rd, /AN OUTLOOK EMAIL \(\.msg/, "and its description says so");
  assert.match(src, /\\\.msg\$\/i\.test\(String\(name \|\| ""\)\) \? MSG_MAX_BYTES/, "an email with attachments is allowed its size");
  const zmb = fn("zipMemberBytes");
  assert.match(zmb, /memberRootId\(memberId\)[\s\S]*azurePathProject[\s\S]*pdfCacheGet\(memberId\)/, "visibility is decided on the filed file, before the cache");
  assert.match(zmb, /zm\.kind === "msg"[\s\S]*pickMsgAttachment\(parseMsg\(zip\), zm\.entry\)/, "an attachment comes out of the email");
  assert.match(zmb, /parseZipMemberId\(zm\.zipId\) \? await zipMemberBytes\(zm\.zipId\)/, "a zip attached to an email is opened through it");
  assert.match(rd, /msgPicturesToShow\(email\)[\s\S]*downscaleForView\(pic\.att\.data\)[\s\S]*type: "image"/, "pictures pasted into the body ride after the text");
  assert.match(rd, /zm\.kind === "msg" && MSG_PICTURE_EXTS\.has\(ext\)[\s\S]{0,400}downscaleForView\(bytes\)/, "a picture out of an email opens as an image");
  assert.match(fn("packetBytesToText"), /ext === "msg"[\s\S]*msgText\(email, htmlToText\)/, "the review packet reads a filed .msg");
  assert.match(src, /extOf\(f\.name\) === "msg"[\s\S]{0,900}msgPacketFiles\(f, parseMsg\(got\.bytes\)\)/, "and lists what is attached to it");
});
