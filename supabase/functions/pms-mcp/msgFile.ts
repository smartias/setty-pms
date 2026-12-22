// msgFile.ts — an Outlook .msg email, read from the file's bytes.
//
// People drag an email out of Outlook into a project folder, and an RFI's IN
// folder often holds nothing else: the question is the email, and the sketch
// is attached to it. read_document answered "No text extractor for .msg", so
// a review stopped at the one file that said what was being asked
// (2026-12-22, an RFI email).
//
// A .msg is a "compound file" (the old Office container: a small file system
// of named streams) holding the message's properties one per stream. This
// reads the container and the handful of properties an email needs: who, to
// whom, when, the subject, the body, and the attachments. An email attached
// to the email is read the same way and shown under it.
//
// An attachment gets its own id: "<the email's itemId>#msg:<file name>", the
// same idea as a file inside a zip (zipMembers.ts). read_document, view_drawing
// and the review packet accept it. Visibility is decided on the .msg itself
// (index.ts), never on the attachment id.
//
// No library. The tests build their own bytes; never commit a real .msg
// (project correspondence).
//
//   node --test supabase/functions/pms-mcp/msgFile.test.mjs

export const MSG_ATTACHMENT_SEP = "#msg:";
export const MSG_MAX_BYTES = 40 * 1024 * 1024;   // the email file itself, attachments included
const MSG_MAX_DEPTH = 3;                         // an email attached to an email attached to an email
const MSG_MAX_ATTACHMENTS = 200;

// ── The compound file (MS-CFB) ───────────────────────────────────────────────

interface CfbEntry {
  name: string;
  type: number;      // 1 storage (a folder), 2 stream (a file), 5 the root
  left: number; right: number; child: number;
  start: number; size: number;
}
interface Cfb {
  root: CfbEntry;
  children(e: CfbEntry): CfbEntry[];
  stream(e: CfbEntry): Uint8Array;
}

const CFB_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const SPECIAL = 0xfffffffa;   // sector numbers from here up mean "end", "free", "none"

export function isCompoundFile(bytes: Uint8Array): boolean {
  return bytes.length >= 512 && CFB_MAGIC.every((v, i) => bytes[i] === v);
}

function openCfb(bytes: Uint8Array): Cfb {
  if (!isCompoundFile(bytes)) throw new Error("not an Outlook .msg file (it does not start the way one does; it may be an .eml saved under the wrong name, or an incomplete upload)");
  const u16 = (o: number) => bytes[o] | (bytes[o + 1] << 8);
  const u32 = (o: number) => o + 4 <= bytes.length ? (bytes[o] | (bytes[o + 1] << 8) | (bytes[o + 2] << 16) | (bytes[o + 3] << 24)) >>> 0 : 0xfffffffe;
  const major = u16(26);
  const sectorSize = 1 << u16(30), miniSize = 1 << u16(32);
  if ((sectorSize !== 512 && sectorSize !== 4096) || miniSize !== 64) throw new Error("the .msg file's header is damaged");
  const cutoff = u32(56) || 4096;
  const per = sectorSize / 4;
  const off = (n: number) => (n + 1) * sectorSize;
  const maxSectors = Math.ceil(bytes.length / sectorSize) + 1;

  // Where the allocation table lives: 109 slots in the header, more in a chain.
  const fatSectors: number[] = [];
  for (let i = 0; i < 109; i++) { const v = u32(76 + i * 4); if (v < SPECIAL) fatSectors.push(v); }
  for (let dif = u32(68), guard = 0; dif < SPECIAL && guard++ < maxSectors; dif = u32(off(dif) + sectorSize - 4)) {
    for (let i = 0; i < per - 1; i++) { const v = u32(off(dif) + i * 4); if (v < SPECIAL) fatSectors.push(v); }
  }
  const next = (n: number) => { const s = Math.floor(n / per); return s < fatSectors.length ? u32(off(fatSectors[s]) + (n % per) * 4) : 0xfffffffe; };

  // A stream is a chain of sectors; `size` trims the last one.
  const readChain = (start: number, size: number | null): Uint8Array => {
    const sectors: number[] = [];
    const seen = new Set<number>();
    for (let s = start; s < SPECIAL; s = next(s)) {
      if (seen.has(s) || sectors.length > maxSectors) throw new Error("the .msg file is damaged (a loop in its allocation table)");
      if (off(s) >= bytes.length) throw new Error("the .msg file is cut short (incomplete upload or download)");
      seen.add(s); sectors.push(s);
      if (size !== null && sectors.length * sectorSize >= size) break;
    }
    const out = new Uint8Array(size ?? sectors.length * sectorSize);
    let o = 0;
    for (const s of sectors) {
      if (o >= out.length) break;
      const part = bytes.subarray(off(s), Math.min(off(s) + sectorSize, off(s) + out.length - o));
      out.set(part, o);
      o += sectorSize;
    }
    return out;
  };

  const dir = readChain(u32(48), null);
  const dec16 = new TextDecoder("utf-16le");
  const entries: CfbEntry[] = [];
  for (let p = 0; p + 128 <= dir.length; p += 128) {
    const d32 = (o: number) => (dir[p + o] | (dir[p + o + 1] << 8) | (dir[p + o + 2] << 16) | (dir[p + o + 3] << 24)) >>> 0;
    const nameLen = Math.min(64, dir[p + 64] | (dir[p + 65] << 8));
    entries.push({
      name: nameLen >= 2 ? dec16.decode(dir.subarray(p, p + nameLen - 2)) : "",
      type: dir[p + 66], left: d32(68), right: d32(72), child: d32(76), start: d32(116),
      // Version 3 files may leave rubbish in the high half of the size.
      size: d32(120) + (major >= 4 ? d32(124) * 4294967296 : 0),
    });
  }
  const root = entries[0];
  if (!root || root.type !== 5) throw new Error("the .msg file is damaged (no root entry)");

  // Small streams live packed together inside one "mini stream".
  let mini: Uint8Array | null = null, miniFat: Uint8Array | null = null;
  const miniNext = (n: number) => {
    miniFat ??= readChain(u32(60), null);
    const o = n * 4;
    return o + 4 <= miniFat.length ? (miniFat[o] | (miniFat[o + 1] << 8) | (miniFat[o + 2] << 16) | (miniFat[o + 3] << 24)) >>> 0 : 0xfffffffe;
  };

  return {
    root,
    // A storage's children hang off it as a binary tree of siblings.
    children(e) {
      const out: CfbEntry[] = [];
      const seen = new Set<number>();
      const stack = [e.child];
      while (stack.length) {
        const id = stack.pop() as number;
        if (id >= entries.length || seen.has(id)) continue;
        seen.add(id);
        const c = entries[id];
        out.push(c);
        stack.push(c.left, c.right);
      }
      return out;
    },
    stream(e) {
      if (e.size > bytes.length) throw new Error("the .msg file is cut short (incomplete upload or download)");
      if (e.size >= cutoff) return readChain(e.start, e.size);
      mini ??= readChain(root.start, root.size);
      const out = new Uint8Array(e.size);
      const seen = new Set<number>();
      let o = 0;
      for (let s = e.start; s < SPECIAL && o < e.size; s = miniNext(s)) {
        if (seen.has(s)) throw new Error("the .msg file is damaged (a loop in its allocation table)");
        seen.add(s);
        out.set(mini.subarray(s * miniSize, Math.min(s * miniSize + miniSize, s * miniSize + e.size - o)), o);
        o += miniSize;
      }
      return out;
    },
  };
}

// ── Properties of one object (the message, a recipient, an attachment) ──────
// A text or binary property is a stream named "__substg1.0_<id><type>"; a
// number, flag or date is a 16-byte row in "__properties_version1.0".

interface Node {
  str(id: number): string;
  bin(id: number): Uint8Array | null;
  int(id: number): number | null;
  time(id: number): string | null;
  kids(prefix: string): CfbEntry[];
  kid(name: string): CfbEntry | null;
}

const hex4 = (n: number) => n.toString(16).toUpperCase().padStart(4, "0");

function decoderFor(codepage: number | null): TextDecoder {
  const label = !codepage || codepage === 20127 ? "windows-1252"
    : codepage === 65001 ? "utf-8"
    : codepage >= 1250 && codepage <= 1258 ? "windows-" + codepage
    : codepage === 28591 ? "iso-8859-1" : codepage === 932 ? "shift_jis" : codepage === 936 ? "gbk"
    : codepage === 949 ? "euc-kr" : codepage === 950 ? "big5" : "windows-1252";
  try { return new TextDecoder(label); } catch { return new TextDecoder("utf-8"); }
}

function nodeOf(cfb: Cfb, storage: CfbEntry, headerLen: number, inheritedCodepage: number | null = null): Node & { codepage: number | null } {
  const byName = new Map<string, CfbEntry>();
  const all = cfb.children(storage);
  for (const c of all) byName.set(c.name.toUpperCase(), c);
  const fixed = new Map<number, { lo: number; hi: number }>();
  const props = byName.get("__PROPERTIES_VERSION1.0");
  if (props) {
    const b = cfb.stream(props);
    const u32 = (o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
    for (let p = headerLen; p + 16 <= b.length; p += 16) fixed.set(u32(p) >>> 16, { lo: u32(p + 8), hi: u32(p + 12) });
  }
  const int = (id: number) => fixed.has(id) ? (fixed.get(id) as { lo: number }).lo : null;
  // The message's own code page says how its non-Unicode text is stored.
  const codepage = int(0x3ffd) ?? int(0x3fde) ?? inheritedCodepage;
  const sub = (id: number, type: string) => byName.get("__SUBSTG1.0_" + hex4(id) + type) ?? null;
  return {
    codepage,
    str(id) {
      const w = sub(id, "001F");
      const a = w ? null : sub(id, "001E");
      const text = w ? new TextDecoder("utf-16le").decode(cfb.stream(w)) : a ? decoderFor(codepage).decode(cfb.stream(a)) : "";
      return text.replace(/\0+$/, "");
    },
    bin(id) { const e = sub(id, "0102"); return e ? cfb.stream(e) : null; },
    int,
    // Windows time: 100-nanosecond steps since 1601.
    time(id) {
      const v = fixed.get(id);
      if (!v || (!v.lo && !v.hi)) return null;
      const ms = (v.hi * 4294967296 + v.lo) / 10000 - 11644473600000;
      const d = new Date(ms);
      return Number.isFinite(ms) && d.getUTCFullYear() > 1980 && d.getUTCFullYear() < 2200 ? d.toISOString() : null;
    },
    kids(prefix) {
      const p = prefix.toUpperCase();
      return all.filter((c) => c.type === 1 && c.name.toUpperCase().startsWith(p)).sort((x, y) => x.name < y.name ? -1 : x.name > y.name ? 1 : 0);
    },
    kid(name) { return byName.get(name.toUpperCase()) ?? null; },
  };
}

// ── The body when only rich text was stored ─────────────────────────────────
// Outlook keeps a compressed RTF copy of every body; a few messages have
// nothing else. When the RTF wraps an HTML original, the HTML is taken back
// out of it; otherwise the RTF is reduced to its text.

const RTF_DICT = "{\\rtf1\\ansi\\mac\\deff0\\deftab720{\\fonttbl;}{\\f0\\fnil \\froman \\fswiss \\fmodern \\fscript \\fdecor MS Sans SerifSymbolArialTimes New RomanCourier{\\colortbl\\red0\\green0\\blue0\r\n\\par \\pard\\plain\\f0\\fs20\\b\\i\\u\\tab\\tx";

export function decompressRtf(src: Uint8Array): Uint8Array {
  if (src.length < 16) return new Uint8Array(0);
  const u32 = (o: number) => (src[o] | (src[o + 1] << 8) | (src[o + 2] << 16) | (src[o + 3] << 24)) >>> 0;
  const rawSize = u32(4), magic = u32(8);
  if (magic === 0x414c454d) return src.subarray(16, 16 + rawSize);     // "MELA": stored as is
  if (magic !== 0x75465a4c) throw new Error("unknown rich-text packing");  // "LZFu"
  const dict = new Uint8Array(4096);
  for (let i = 0; i < RTF_DICT.length; i++) dict[i] = RTF_DICT.charCodeAt(i);
  let w = RTF_DICT.length;
  const out = new Uint8Array(Math.min(rawSize, 32 * 1024 * 1024));
  let o = 0, p = 16;
  const end = Math.min(src.length, u32(0) + 4);
  while (p < end && o < out.length) {
    const flags = src[p++];
    for (let bit = 0; bit < 8 && p < end && o < out.length; bit++) {
      if (flags & (1 << bit)) {
        if (p + 1 >= end) return out.subarray(0, o);
        const ref = (src[p] << 8) | src[p + 1];
        p += 2;
        let from = ref >> 4;
        const len = (ref & 15) + 2;
        if (from === w) return out.subarray(0, o);
        for (let i = 0; i < len && o < out.length; i++) {
          const c = dict[from];
          from = (from + 1) & 4095;
          out[o++] = c; dict[w] = c; w = (w + 1) & 4095;
        }
      } else {
        const c = src[p++];
        out[o++] = c; dict[w] = c; w = (w + 1) & 4095;
      }
    }
  }
  return out.subarray(0, o);
}

const RTF_SKIP_GROUPS = new Set(["fonttbl", "colortbl", "stylesheet", "info", "pict", "object", "header", "footer", "generator", "themedata", "colorschememapping", "datastore", "latentstyles", "xmlnstbl", "listtable", "listoverridetable", "rsidtbl", "mmathPr", "filetbl", "revtbl"]);

// RTF as { text } or, when it wraps an HTML original, { html }.
export function rtfBody(rtfBytes: Uint8Array): { text: string; html: string } {
  // Bytes 0-255 as characters; \'hh escapes are decoded through the code page.
  let rtf = "";
  for (let i = 0; i < rtfBytes.length; i += 8192) rtf += String.fromCharCode(...rtfBytes.subarray(i, i + 8192));
  const fromHtml = /\\fromhtml1\b/.test(rtf.slice(0, 2000));
  const cp = /\\ansicpg(\d+)/.exec(rtf.slice(0, 2000));
  const dec = decoderFor(cp ? parseInt(cp[1], 10) : 1252);
  const out: string[] = [];
  let pending: number[] = [];   // \'hh bytes waiting to be decoded together
  const flush = () => { if (pending.length) { out.push(dec.decode(new Uint8Array(pending))); pending = []; } };
  const emit = (s: string) => { flush(); out.push(s); };
  // Per group: is its text dropped, and (HTML only) is it a tag group whose text is the HTML itself.
  const stack: Array<{ skip: boolean; tag: boolean }> = [];
  let cur = { skip: false, tag: false };
  let htmlRtf = false;   // \htmlrtf … \htmlrtf0: RTF-only filler around an HTML original
  let ucSkip = 0;
  const n = rtf.length;
  for (let i = 0; i < n;) {
    const ch = rtf[i];
    if (ch === "{") { stack.push(cur); cur = { ...cur }; i++; continue; }
    if (ch === "}") { flush(); cur = stack.pop() ?? { skip: false, tag: false }; i++; continue; }
    if (ch === "\\") {
      const nx = rtf[i + 1];
      if (nx === "'") {
        const v = parseInt(rtf.substr(i + 2, 2), 16);
        i += 4;
        if (ucSkip > 0) { ucSkip--; continue; }
        if (!cur.skip && !(htmlRtf && !cur.tag) && !Number.isNaN(v)) pending.push(v);
        continue;
      }
      if (nx === "\\" || nx === "{" || nx === "}") { if (!cur.skip && !(htmlRtf && !cur.tag)) emit(nx); i += 2; continue; }
      if (nx === "*") { i += 2; const m = /^\\([a-zA-Z]+)/.exec(rtf.substr(i, 40)); if (m && m[1] === "htmltag" && fromHtml) cur.tag = true; else cur.skip = true; continue; }
      if (nx === "~") { if (!cur.skip && !htmlRtf) emit(" "); i += 2; continue; }
      if (nx === "\r" || nx === "\n") { if (!cur.skip && !htmlRtf && !fromHtml) emit("\n"); i += 2; continue; }
      const m = /^\\([a-zA-Z]+)(-?\d+)? ?/.exec(rtf.substr(i, 48));
      if (!m) { i += 2; continue; }
      i += m[0].length;
      const word = m[1], arg = m[2] !== undefined ? parseInt(m[2], 10) : null;
      if (word === "htmlrtf") { flush(); htmlRtf = arg !== 0; continue; }
      if (word === "u" && arg !== null) {
        if (!cur.skip && !(htmlRtf && !cur.tag)) emit(String.fromCharCode(arg < 0 ? arg + 65536 : arg));
        ucSkip = 1;
        // The plain character that follows \uN is its fallback; drop it.
        if (rtf[i] && rtf[i] !== "\\" && rtf[i] !== "{" && rtf[i] !== "}") { i++; ucSkip = 0; }
        continue;
      }
      if (RTF_SKIP_GROUPS.has(word)) { cur.skip = true; continue; }
      if (cur.skip || htmlRtf) continue;
      if (fromHtml) { if (word === "par" || word === "line") emit("\n"); else if (word === "tab") emit("\t"); continue; }
      if (word === "par" || word === "line" || word === "row" || word === "sect") emit("\n");
      else if (word === "tab" || word === "cell") emit("\t");
      else if (word === "emdash") emit("\u2014"); else if (word === "endash") emit("\u2013");
      else if (word === "lquote") emit("\u2018"); else if (word === "rquote") emit("\u2019");
      else if (word === "ldblquote") emit("\u201c"); else if (word === "rdblquote") emit("\u201d");
      else if (word === "bullet") emit("\u2022");
      continue;
    }
    if (ch === "\r" || ch === "\n") { i++; continue; }
    if (ucSkip > 0) { ucSkip--; i++; continue; }
    if (!cur.skip && !(htmlRtf && !cur.tag)) emit(ch);
    i++;
  }
  flush();
  const s = out.join("");
  return fromHtml ? { text: "", html: s } : { text: s.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim(), html: "" };
}

// ── The message ──────────────────────────────────────────────────────────────

export interface MsgAttachment {
  name: string;              // unique within the email: the id's last part
  size: number;
  ext: string;
  inline: boolean;           // a picture shown in the body (most often a signature logo)
  data: Uint8Array | null;   // null for an attached email (its text is in `embedded`)
}
export interface MsgEmail {
  subject: string;
  from: string;              // "Name <address>"
  to: string[]; cc: string[]; bcc: string[];
  date: string | null;       // ISO
  kind: string;              // "" for an email, else what the file is ("meeting request", …)
  text: string;              // the body as plain text ("" when only HTML was stored)
  html: string;              // the body as HTML, when that is all there is
  attachments: MsgAttachment[];
  embedded: Array<{ name: string; email: MsgEmail }>;
  unread: number;            // attachments the file names but whose bytes could not be read
}

const SIGNATURE_PICTURE_RE = /^(image\d*\.(png|jpe?g|gif|bmp|emz|wmz)|outlook-[a-z0-9]{6,}\.(png|jpe?g|gif))$/i;
const extOfName = (name: string): string => { const m = /\.([A-Za-z0-9]{1,8})$/.exec(name); return m ? m[1].toLowerCase() : ""; };
const person = (name: string, addr: string): string => {
  const n = name.trim().replace(/^'(.*)'$/, "$1"), a = addr.trim();
  if (!a || !a.includes("@")) return n;
  return n && n.toLowerCase() !== a.toLowerCase() ? `${n} <${a}>` : a;
};
const cleanName = (s: string): string => s.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_").replace(/\s+/g, " ").trim().slice(0, 150);

function uniqueName(name: string, used: Set<string>): string {
  let out = name;
  for (let k = 2; used.has(out.toLowerCase()); k++) {
    const dot = name.lastIndexOf(".");
    out = dot > 0 ? `${name.slice(0, dot)} (${k})${name.slice(dot)}` : `${name} (${k})`;
  }
  used.add(out.toLowerCase());
  return out;
}

function messageKind(cls: string): string {
  const c = cls.toUpperCase();
  if (!c || c === "IPM.NOTE" || c.startsWith("IPM.NOTE.SMIME") || c.startsWith("IPM.NOTE.")) return "";
  if (c.startsWith("IPM.SCHEDULE.MEETING")) return "meeting request";
  if (c.startsWith("IPM.APPOINTMENT")) return "calendar item";
  if (c.startsWith("IPM.CONTACT")) return "contact";
  if (c.startsWith("IPM.TASK")) return "task";
  if (c.startsWith("IPM.STICKYNOTE")) return "note";
  if (c.startsWith("REPORT.")) return "delivery or read report";
  return "";
}

function readMessage(cfb: Cfb, storage: CfbEntry, top: boolean, depth: number, parentCodepage: number | null): MsgEmail {
  const m = nodeOf(cfb, storage, top ? 32 : 24, parentCodepage);
  const headers = m.str(0x007d);
  const header = (name: string) => { const h = new RegExp("^" + name + ":[ \\t]*(.*(?:\\r?\\n[ \\t]+.*)*)", "im").exec(headers); return h ? h[1].replace(/\r?\n[ \t]+/g, " ").trim() : ""; };

  // Sender: the SMTP address is in one of several places; an internal Exchange
  // sender's plain "address" is a directory path with no @ in it.
  const fromName = m.str(0x0c1a) || m.str(0x0042);
  const fromAddr = [m.str(0x5d01), m.str(0x0c1f), m.str(0x5d02), m.str(0x0065)].find((a) => a.includes("@"))
    || (/<([^<>\s]+@[^<>\s]+)>/.exec(header("From")) || /([^<>\s"]+@[^<>\s"]+)/.exec(header("From")) || [])[1] || "";

  const lists: Record<number, string[]> = { 1: [], 2: [], 3: [] };
  for (const r of m.kids("__recip_version1.0_#")) {
    const rn = nodeOf(cfb, r, 8, m.codepage);
    const addr = [rn.str(0x39fe), rn.str(0x3003), rn.str(0x5d07)].find((a) => a.includes("@")) || "";
    const who = person(rn.str(0x3001) || rn.str(0x5ff6), addr);
    if (who) (lists[rn.int(0x0c15) ?? 1] ?? lists[1]).push(who);
  }
  const shown = (id: number) => m.str(id).split(";").map((s) => s.trim()).filter(Boolean);
  const to = lists[1].length ? lists[1] : shown(0x0e04);
  const cc = lists[2].length ? lists[2] : shown(0x0e03);
  const bcc = lists[3].length ? lists[3] : shown(0x0e02);

  let date = m.time(0x0039) || m.time(0x0e06);
  if (!date) { const d = Date.parse(header("Date")); if (Number.isFinite(d)) date = new Date(d).toISOString(); }

  // Body: the plain text Outlook stored; else the HTML; else the rich text.
  let text = m.str(0x1000).replace(/\r\n?/g, "\n").trim();
  let html = "";
  if (!text) {
    const hb = m.bin(0x1013);
    if (hb) {
      const head = new TextDecoder("windows-1252").decode(hb.subarray(0, 2048));
      const cs = /charset\s*=\s*["']?([\w-]+)/i.exec(head);
      let dec: TextDecoder | null = null;
      if (cs) { try { dec = new TextDecoder(cs[1]); } catch { dec = null; } }
      html = (dec ?? decoderFor(m.int(0x3fde) ?? m.codepage)).decode(hb);
    } else html = m.str(0x1013);
    if (!html.trim()) {
      const rtf = m.bin(0x1009);
      if (rtf) { try { const b = rtfBody(decompressRtf(rtf)); text = b.text; html = b.html; } catch { /* no body to show */ } }
    }
  }

  const attachments: MsgAttachment[] = [];
  const embedded: Array<{ name: string; email: MsgEmail }> = [];
  const used = new Set<string>();
  let unread = 0;
  for (const a of m.kids("__attach_version1.0_#").slice(0, MSG_MAX_ATTACHMENTS)) {
    const an = nodeOf(cfb, a, 8, m.codepage);
    const inner = an.kid("__substg1.0_3701000D");
    const n = attachments.length + 1;
    if (inner && inner.type === 1 && an.int(0x3705) !== 6) {
      // An email attached to this one.
      if (depth >= MSG_MAX_DEPTH) { unread++; continue; }
      let email: MsgEmail;
      try { email = readMessage(cfb, inner, false, depth + 1, m.codepage); } catch { unread++; continue; }
      const name = uniqueName(cleanName((an.str(0x3001) || email.subject || "Attached message " + n).replace(/\.msg$/i, "")) + ".msg", used);
      attachments.push({ name, size: an.int(0x0e20) ?? 0, ext: "msg", inline: false, data: null });
      embedded.push({ name, email });
      continue;
    }
    const dataEntry = an.kid("__substg1.0_37010102");
    if (!dataEntry) continue;   // a link to a file, or an embedded OLE object: no bytes to hand over
    const raw = cleanName(an.str(0x3707) || an.str(0x3704) || an.str(0x3001)) || "attachment " + n;
    const name = uniqueName(raw, used);
    const ext = extOfName(name);
    // Hidden attachments are pictures the body shows; so, by name, are signature logos.
    const inline = (an.int(0x7ffe) ?? 0) !== 0 || SIGNATURE_PICTURE_RE.test(raw);
    let cache: Uint8Array | null = null;
    attachments.push({
      name, size: dataEntry.size, ext, inline,
      // Read when asked for: listing an email must not copy 30MB of drawings.
      get data() { return (cache ??= cfb.stream(dataEntry)); },
    });
  }

  return {
    subject: m.str(0x0037).trim(), from: person(fromName, fromAddr) || fromName.trim() || fromAddr,
    to, cc, bcc, date, kind: messageKind(m.str(0x001a)), text, html, attachments, embedded,
    unread: unread + embedded.reduce((n, x) => n + x.email.unread, 0),
  };
}

export function parseMsg(bytes: Uint8Array): MsgEmail {
  const cfb = openCfb(bytes);
  const email = readMessage(cfb, cfb.root, true, 0, null);
  if (!email.subject && !email.from && !email.text && !email.html && !email.attachments.length) {
    throw new Error("not an Outlook .msg file (it is the same kind of container, an old Office file for instance, but holds no email)");
  }
  return email;
}

// ── Attachment ids ───────────────────────────────────────────────────────────

export const msgAttachmentId = (msgItemId: string, path: string): string => `${msgItemId}${MSG_ATTACHMENT_SEP}${path}`;

// Every attachment that has bytes, the attached emails' own included, with
// the path that names it: "sketch.pdf", or "FW RFI 12.msg/sketch.pdf".
export function msgAttachmentPaths(email: MsgEmail, prefix = ""): Array<{ path: string; att: MsgAttachment }> {
  const out: Array<{ path: string; att: MsgAttachment }> = [];
  for (const a of email.attachments) {
    if (a.ext === "msg" && a.data === null) {
      const inner = email.embedded.find((e) => e.name === a.name);
      if (inner) out.push(...msgAttachmentPaths(inner.email, prefix + a.name + "/"));
    } else out.push({ path: prefix + a.name, att: a });
  }
  return out;
}

// The attachment a caller means: its exact path, else the same ignoring case,
// else a bare file name when only one attachment has it.
export function pickMsgAttachment(email: MsgEmail, wanted: string): MsgAttachment | null {
  const w = String(wanted || "").replace(/\\/g, "/").replace(/^\/+/, "");
  if (!w) return null;
  const all = msgAttachmentPaths(email);
  const exact = all.find((x) => x.path === w);
  if (exact) return exact.att;
  const lower = w.toLowerCase();
  const ci = all.filter((x) => x.path.toLowerCase() === lower);
  if (ci.length === 1) return ci[0].att;
  const byName = all.filter((x) => x.att.name.toLowerCase() === lower);
  return byName.length === 1 ? byName[0].att : null;
}

// ── What read_document returns ───────────────────────────────────────────────

function headerLines(e: MsgEmail): string[] {
  return [
    e.from ? "From: " + e.from : "", e.to.length ? "To: " + e.to.join("; ") : "", e.cc.length ? "Cc: " + e.cc.join("; ") : "",
    e.bcc.length ? "Bcc: " + e.bcc.join("; ") : "", e.date ? "Date: " + e.date : "", "Subject: " + (e.subject || "(none)"),
  ].filter(Boolean);
}

// Outlook's HTML carries Word's settings in comments and <xml> blocks ahead of
// the message; left in, they come out as a column of "false 0 2 EN-US".
function tidyHtml(html: string): string {
  return html
    .replace(/<!--[^]*?-->/g, " ")
    .replace(/<head[\s>][^]*?<\/head>/gi, " ")
    .replace(/<xml[\s>][^]*?<\/xml>/gi, " ")
    .replace(/<o:p>\s*<\/o:p>/gi, "")
    // Where a picture sits in the message, by the name its attachment carries.
    .replace(/<img\b[^>]*\bsrc\s*=\s*["']?cid:([^"'@>\s]+)[^>]*>/gi, " [picture: $1] ");
}

function bodyOf(e: MsgEmail, htmlToText: (html: string) => string): string {
  return (e.text || (e.html ? htmlToText(tidyHtml(e.html)) : "")).replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

// The whole file as text: the email, then each email attached to it.
export function msgText(e: MsgEmail, htmlToText: (html: string) => string, title = ""): string {
  const parts = [(title ? `----- Attached email: ${title} -----\n` : "") + headerLines(e).join("\n") + "\n\n" + (bodyOf(e, htmlToText) || "(no message text)")];
  for (const inner of e.embedded) parts.push(msgText(inner.email, htmlToText, inner.name));
  return parts.join("\n\n");
}

// ── Pictures shown inside the message body ──────────────────────────────────
// A photo or sketch pasted into an email is stored as a hidden attachment,
// exactly like a signature logo. The answer carries all of them as images
// except the tiny ones (icons, spacers), up to a count and a total size one
// answer can hold; past that the largest go first, and each of the others
// still opens by its own id.
export const MSG_PICTURE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "bmp", "tif", "tiff", "webp"]);
export const MSG_PICTURES_SHOWN = 20;
export const MSG_PICTURES_BUDGET_BYTES = 12 * 1024 * 1024;   // of source pictures decoded for one answer
export const MSG_PICTURE_MIN_BYTES = 3 * 1024;          // smaller is an icon or a spacer
export const MSG_PICTURE_MAX_BYTES = 15 * 1024 * 1024;

// The body's pictures to attach to the answer, in the order the email holds
// them: every one that fits `max` and `budget`, the largest chosen first.
export function msgPicturesToShow(email: MsgEmail, max = MSG_PICTURES_SHOWN, budget = MSG_PICTURES_BUDGET_BYTES): Array<{ path: string; att: MsgAttachment }> {
  const all = msgAttachmentPaths(email)
    .map((x, i) => ({ ...x, i }))
    .filter((x) => x.att.inline && MSG_PICTURE_EXTS.has(x.att.ext) && x.att.size >= MSG_PICTURE_MIN_BYTES && x.att.size <= MSG_PICTURE_MAX_BYTES);
  const picked: typeof all = [];
  let left = budget;
  for (const x of all.sort((a, b) => b.att.size - a.att.size || a.i - b.i)) {
    if (picked.length >= max) break;
    if (x.att.size > left) continue;
    left -= x.att.size;
    picked.push(x);
  }
  return picked.sort((a, b) => a.i - b.i).map(({ path, att }) => ({ path, att }));
}

const mb = (n: number) => n >= 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB";

export function msgReadResult(
  msgItemId: string, e: MsgEmail,
  // shown / failed: paths of the body pictures the caller attached as images, or could not draw.
  o: { htmlToText: (html: string) => string; maxChars: number; shown?: string[]; failed?: string[] },
): Record<string, unknown> {
  const shown = new Set(o.shown ?? []), failed = new Set(o.failed ?? []);
  const text = msgText(e, o.htmlToText);
  const all = msgAttachmentPaths(e);
  const files = all.filter((x) => !x.att.inline);
  const pictures = all.filter((x) => x.att.inline);
  const row = (x: { path: string; att: MsgAttachment }) => ({
    name: x.att.name, ...(x.path !== x.att.name ? { path: x.path } : {}), ext: x.att.ext, size: x.att.size,
    itemId: msgAttachmentId(msgItemId, x.path),
  });
  const pdfs = files.filter((x) => x.att.ext === "pdf").length;
  const notes: string[] = [];
  if (e.kind) notes.push(`This file is a ${e.kind} saved from Outlook, not an ordinary email; what it says is shown below.`);
  if (e.embedded.length) notes.push(`${e.embedded.length} email(s) attached to this one are shown after it in the text.`);
  if (files.length) {
    notes.push(`${files.length} attachment(s): each opens by its own itemId, exactly like a filed document: read_document {itemId} for the text`
      + (pdfs ? ", view_drawing {itemId, page} to look at a PDF page" : "") + ". Nothing needs to be saved out of the email first.");
  }
  if (pictures.length) {
    const names = (paths: Set<string>) => pictures.filter((x) => paths.has(x.path)).map((x) => x.att.name).join(", ");
    const rest = pictures.length - shown.size - failed.size;
    notes.push(`${pictures.length} picture(s) shown inside the message body are listed as inlinePictures.`
      + (shown.size ? ` ${shown.size} of them ${shown.size === 1 ? "is" : "are"} attached after this text as image(s), in this order: ${names(shown)}. LOOK at them: a photo or sketch pasted into the message is part of what it says.` : "")
      + (failed.size ? ` ${names(failed)} could not be drawn here (a format the connector cannot decode): say so if the text refers to it.` : "")
      + (rest > 0 ? ` The other ${rest} ${rest === 1 ? "is" : "are"} not attached (a tiny icon or logo, or more than one answer can carry): read_document {itemId} shows any one of them.` : ""));
  }
  if (!files.length && !pictures.length && !e.unread) notes.push("No attachments.");
  if (e.unread) notes.push(`${e.unread} attachment(s) named in the file could not be read out of it (the file may be cut short by an incomplete upload, or the email is nested too deep): open the email in Outlook through its link for those.`);
  const truncated = text.length > o.maxChars;
  return {
    ext: "msg",
    email: { subject: e.subject, from: e.from, to: e.to, ...(e.cc.length ? { cc: e.cc } : {}), ...(e.bcc.length ? { bcc: e.bcc } : {}), date: e.date },
    ...(files.length ? { attachments: files.map(row) } : {}),
    ...(pictures.length ? { inlinePictures: pictures.map((x) => ({ ...row(x), ...(shown.has(x.path) ? { shown: true } : {}) })) } : {}),
    note: notes.join(" "),
    chars: text.length, truncated,
    text: truncated ? text.slice(0, o.maxChars) + "\n…[truncated]" : text,
  };
}

// An email's attachments as rows for the review packet (caReviewPacket.ts
// PacketFile): listed under the email's own folder path, so what came IN
// still ranks as what the contractor sent. Signature pictures are left out.
export function msgPacketFiles(
  msg: { itemId: string; name: string; path: string; modified?: string | null; webUrl?: string | null },
  email: MsgEmail, max = 20,
): Array<{ itemId: string; name: string; path: string; size: number; modified: string | null; webUrl: string | null; ext: string }> {
  return msgAttachmentPaths(email).filter((x) => !x.att.inline).slice(0, max).map((x) => {
    const dir = x.path.includes("/") ? x.path.slice(0, x.path.lastIndexOf("/")) : "";
    return {
      itemId: msgAttachmentId(msg.itemId, x.path), name: x.att.name,
      path: [msg.path, msg.name, dir].filter(Boolean).join("/"),
      size: x.att.size, modified: msg.modified ?? null, webUrl: msg.webUrl ?? null, ext: x.att.ext,
    };
  });
}
