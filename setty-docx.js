// setty-docx.js — browser-side .docx pipeline for the PMS.
//
// Loaded as a plain <script type="module"> alongside SettyPMS.html, because the
// PMS is a single Babel-compiled file and cannot import TypeScript.
//
// Contains three things:
//   1. a minimal zip reader/writer (a .docx IS a zip)
//   2. Word section mapping and dropping   — mirrors docxSections.ts
//   3. {{TOKEN}} substitution              — mirrors docxRender.ts
//
// NO DEPENDENCIES. Compression uses the platform's own DecompressionStream /
// CompressionStream("deflate-raw"), which both modern browsers and Node 18+
// provide, so this needs neither pako nor fflate and behaves identically in
// the app and in tests.
//
// DRIFT: the section and token logic is duplicated from the two .ts modules in
// supabase/functions/pms-mcp/, which the Edge Function needs and which cannot
// be imported by a browser. setty-docx.test.mjs imports BOTH and asserts they
// produce identical output on the real template, so a divergence fails the
// build rather than shipping quietly.

// ── zip ─────────────────────────────────────────────────────────────────────

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

async function inflateRaw(bytes) {
  const ds = new DecompressionStream("deflate-raw");
  const buf = await new Response(new Blob([bytes]).stream().pipeThrough(ds)).arrayBuffer();
  return new Uint8Array(buf);
}

async function deflateRaw(bytes) {
  const cs = new CompressionStream("deflate-raw");
  const buf = await new Response(new Blob([bytes]).stream().pipeThrough(cs)).arrayBuffer();
  return new Uint8Array(buf);
}

/**
 * Read a .docx into {name: Uint8Array}, preserving entry order.
 *
 * Reads the CENTRAL DIRECTORY rather than scanning local headers: a local
 * header may carry a data descriptor with zeroed sizes, so the central
 * directory is the only reliable source for compressed length.
 */
export async function unzip(arrayBuffer) {
  const b = new Uint8Array(arrayBuffer);
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);

  let eocd = -1;
  for (let i = b.length - 22; i >= 0 && i > b.length - 66000; i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("not a zip: no end-of-central-directory record");

  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const out = new Map();

  for (let n = 0; n < count; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error("bad central directory entry");
    const method = dv.getUint16(p + 10, true);
    const compSize = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const localOff = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + nameLen));

    const lNameLen = dv.getUint16(localOff + 26, true);
    const lExtraLen = dv.getUint16(localOff + 28, true);
    const dataStart = localOff + 30 + lNameLen + lExtraLen;
    const raw = b.subarray(dataStart, dataStart + compSize);

    out.set(name, method === 0 ? raw.slice() : await inflateRaw(raw));
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

/** Write {name: Uint8Array} back out as a .docx. */
export async function zip(entries) {
  const enc = new TextEncoder();
  const locals = [];
  const central = [];
  let offset = 0;

  for (const [name, data] of entries) {
    const nameBytes = enc.encode(name);
    const deflated = await deflateRaw(data);
    // Keep whichever is smaller; tiny parts often inflate under deflate.
    const useStore = deflated.length >= data.length;
    const body = useStore ? data : deflated;
    const method = useStore ? 0 : 8;
    const crc = crc32(data);

    const lh = new Uint8Array(30 + nameBytes.length);
    const ldv = new DataView(lh.buffer);
    ldv.setUint32(0, 0x04034b50, true);
    ldv.setUint16(4, 20, true);
    ldv.setUint16(6, 0, true);
    ldv.setUint16(8, method, true);
    ldv.setUint32(14, crc, true);
    ldv.setUint32(18, body.length, true);
    ldv.setUint32(22, data.length, true);
    ldv.setUint16(26, nameBytes.length, true);
    lh.set(nameBytes, 30);
    locals.push(lh, body);

    const ch = new Uint8Array(46 + nameBytes.length);
    const cdv = new DataView(ch.buffer);
    cdv.setUint32(0, 0x02014b50, true);
    cdv.setUint16(4, 20, true);
    cdv.setUint16(6, 20, true);
    cdv.setUint16(10, method, true);
    cdv.setUint32(16, crc, true);
    cdv.setUint32(20, body.length, true);
    cdv.setUint32(24, data.length, true);
    cdv.setUint16(28, nameBytes.length, true);
    cdv.setUint32(42, offset, true);
    ch.set(nameBytes, 46);
    central.push(ch);

    offset += lh.length + body.length;
  }

  const cdSize = central.reduce((n, c) => n + c.length, 0);
  const eocd = new Uint8Array(22);
  const edv = new DataView(eocd.buffer);
  edv.setUint32(0, 0x06054b50, true);
  edv.setUint16(8, central.length, true);
  edv.setUint16(10, central.length, true);
  edv.setUint32(12, cdSize, true);
  edv.setUint32(16, offset, true);

  const parts = [...locals, ...central, eocd];
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

// ── sections (mirrors docxSections.ts) ──────────────────────────────────────

function bodySpan(doc) {
  const a = doc.indexOf("<w:body>");
  if (a === -1) throw new Error("no <w:body> in document.xml");
  return [a + "<w:body>".length, doc.lastIndexOf("</w:body>")];
}

/**
 * Direct children of <w:body>.
 *
 * TRAP: `<w:p .../>` self-closes, and an attribute pattern of [^>]* eats the
 * trailing slash, so a capture group reads empty and the element looks
 * unclosed. That made an earlier walker swallow a whole 397-child proposal
 * into one 517 KB "paragraph". Detect self-closing by the "/>"" ending.
 */
export function topLevelChildren(doc) {
  const [a, b] = bodySpan(doc);
  const out = [];
  const openAny = /<(w:p|w:tbl|w:sectPr)(?:\s[^>]*)?>/g;
  let i = a;
  while (i < b) {
    openAny.lastIndex = i;
    const m = openAny.exec(doc);
    if (!m || m.index >= b) break;
    const tag = m[1];
    const kind = tag.split(":")[1];
    if (m[0].endsWith("/>")) {
      out.push({ kind, start: m.index, end: m.index + m[0].length });
      i = m.index + m[0].length;
      continue;
    }
    const openRe = new RegExp(`<${tag}(?:\\s[^>]*)?>`, "g");
    const close = `</${tag}>`;
    let depth = 1, j = m.index + m[0].length;
    while (depth > 0) {
      openRe.lastIndex = j;
      const no = openRe.exec(doc);
      const nc = doc.indexOf(close, j);
      if (nc === -1 || nc >= b) break;
      if (no && no.index < nc && no.index < b && !no[0].endsWith("/>")) {
        depth++; j = no.index + no[0].length;
      } else {
        depth--; j = nc + close.length;
      }
    }
    out.push({ kind, start: m.index, end: j });
    i = j;
  }
  return out;
}

export function sections(doc) {
  const children = topLevelChildren(doc);
  const secs = [];
  let start = 0;
  children.forEach((c, i) => {
    if (c.kind === "sectPr") return;
    if (c.kind === "p" && /<w:pPr>[\s\S]*?<w:sectPr/.test(doc.slice(c.start, c.end))) {
      secs.push({ first: start, last: i });
      start = i + 1;
    }
  });
  if (start < children.length) secs.push({ first: start, last: children.length - 1 });
  return { children, sections: secs };
}

export function dropSections(doc, indices) {
  const { children, sections: secs } = sections(doc);
  const cuts = [];
  for (const si of [...new Set(indices)].sort((x, y) => y - x)) {
    if (si < 0 || si >= secs.length) throw new Error(`no section ${si} (have 0..${secs.length - 1})`);
    cuts.push([children[secs[si].first].start, children[secs[si].last].end]);
  }
  let out = doc;
  for (const [s, e] of cuts) out = out.slice(0, s) + out.slice(e);
  return out;
}

export const PROPOSAL_PARTS = {
  cover_page: [0, 1, 2, 3],
  cover_letter: [4],
  terms: [7],
  firm_info: [8, 9, 10, 11],
};

export function dropParts(doc, names) {
  const idx = [];
  for (const n of names) {
    const part = PROPOSAL_PARTS[n];
    if (!part) throw new Error(`unknown part ${n}`);
    idx.push(...part);
  }
  return idx.length ? dropSections(doc, idx) : doc;
}

/**
 * Before dropping parts, give every surviving section the header/footer
 * references it was INHERITING from a section that is about to go.
 *
 * Word lets a section with no <w:headerReference> borrow the previous
 * section's. The proposal section has none of its own: its letterhead comes
 * from the cover letter's section. Omitting the cover letter therefore took
 * the letterhead off the proposal's first page. Writing the effective
 * references onto each later section explicitly changes nothing when the
 * earlier section stays, and keeps them when it goes.
 */
export function keepInheritedHeaders(doc, names) {
  const drop = new Set(names.flatMap((n) => PROPOSAL_PARTS[n] || []));
  if (!drop.size) return doc;
  const { children, sections: secs } = sections(doc);
  const firstDropped = Math.min(...drop);
  const refRe = /<w:(header|footer)Reference\b[^>]*\/>/g;
  const edits = [];
  let eff = new Map();
  secs.forEach((sec, si) => {
    const last = children[sec.last];
    const at = doc.lastIndexOf("<w:sectPr", last.end);
    if (at < last.start) return;                       // section with no sectPr
    const end = doc.indexOf(">", at) + 1;
    const close = doc.indexOf("</w:sectPr>", at);
    const selfClosing = doc[end - 2] === "/";
    const body = selfClosing ? "" : doc.slice(end, close);
    const own = new Map();
    for (const m of body.matchAll(refRe)) {
      const type = (m[0].match(/w:type="(\w+)"/) || [, "default"])[1];
      own.set(m[1] + ":" + type, m[0]);
    }
    eff = new Map([...eff, ...own]);
    if (si <= firstDropped || drop.has(si)) return;
    const add = [...eff].filter(([k]) => !own.has(k)).map(([, el]) => el).join("");
    if (add) edits.push({ at, end, selfClosing, add });
  });
  let out = doc;
  for (const e of edits.reverse()) {
    const open = out.slice(e.at, e.end);
    const next = e.selfClosing
      ? open.slice(0, -2) + ">" + e.add + "</w:sectPr>"
      : open + e.add;
    out = out.slice(0, e.at) + next + out.slice(e.end);
  }
  return out;
}

// ── token substitution (mirrors docxRender.ts) ──────────────────────────────

const RUN_RE = /<w:r(?:\s[^>]*)?>[\s\S]*?<\/w:r>/g;
const TEXT_RE = /(<w:t(?:\s[^>]*)?>)([\s\S]*?)(<\/w:t>)/g;
const PARA_RE = /<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>|<w:p(?:\s[^>]*)?\/>/g;
export const TOKEN_RE = /\{\{[A-Z_0-9]+\}\}/g;

export const xmlEscape = (s) =>
  String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function matchAll(re, s) {
  const out = [], r = new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g");
  let m;
  while ((m = r.exec(s)) !== null) { out.push(m); if (m[0] === "") r.lastIndex++; }
  return out;
}

const runText = (run) => matchAll(TEXT_RE, run).map((m) => m[2]).join("");

function setRunText(run, text) {
  let first = true;
  return run.replace(new RegExp(TEXT_RE.source, "g"), (_a, open, _m, close) => {
    if (first) {
      first = false;
      const o = open.includes("xml:space") ? open : open.slice(0, -1) + ' xml:space="preserve">';
      return o + text + close;
    }
    return open + close;
  });
}

/**
 * Replace inside one paragraph, tolerating values split across runs.
 * Only TEXT-BEARING runs enter the character map: runs with no <w:t> (tab
 * stops, bookmark markers) have zero width and silently swallow a replacement
 * written into them.
 */
export function replaceInParagraph(para, old, next) {
  const runs = matchAll(RUN_RE, para);
  if (!runs.length) return para;
  const entries = [], texts = new Map();
  let pos = 0;
  runs.forEach((r, i) => {
    if (!new RegExp(TEXT_RE.source).test(r[0])) return;
    const t = runText(r[0]);
    entries.push({ i, a: pos, b: pos + t.length });
    texts.set(i, t);
    pos += t.length;
  });
  const joined = entries.map((e) => texts.get(e.i)).join("");
  if (!joined.includes(old)) return para;

  const starts = [];
  for (let k = joined.indexOf(old); k !== -1; k = joined.indexOf(old, k + 1)) starts.push(k);
  const dirty = new Set();
  for (const s of starts.reverse()) {
    const e = s + old.length;
    const fi = entries.findIndex((x) => x.a <= s && s < x.b);
    const li = entries.findIndex((x) => x.a < e && e <= x.b);
    if (fi === -1 || li === -1) continue;
    const f = entries[fi], l = entries[li];
    const head = texts.get(f.i).slice(0, s - f.a);
    const tail = texts.get(l.i).slice(e - l.a);
    if (fi === li) { texts.set(f.i, head + next + tail); dirty.add(f.i); }
    else {
      texts.set(f.i, head + next); dirty.add(f.i);
      for (let k = fi + 1; k < li; k++) { texts.set(entries[k].i, ""); dirty.add(entries[k].i); }
      texts.set(l.i, tail); dirty.add(l.i);
    }
  }
  let out = "", cursor = 0;
  runs.forEach((r, i) => {
    out += para.slice(cursor, r.index);
    out += dirty.has(i) ? setRunText(r[0], texts.get(i)) : r[0];
    cursor = r.index + r[0].length;
  });
  return out + para.slice(cursor);
}

export function replaceAll(xml, mapping) {
  const paras = matchAll(PARA_RE, xml);
  let out = "", cursor = 0;
  for (const pm of paras) {
    out += xml.slice(cursor, pm.index);
    let para = pm[0];
    for (const [old, next] of Object.entries(mapping)) para = replaceInParagraph(para, old, next);
    out += para;
    cursor = pm.index + pm[0].length;
  }
  return out + xml.slice(cursor);
}

export function expandList(xml, token, items) {
  for (const pm of matchAll(PARA_RE, xml)) {
    const para = pm[0];
    if (!matchAll(RUN_RE, para).map((r) => runText(r[0])).join("").includes(token)) continue;
    const clones = items.map((it) => replaceInParagraph(para, token, xmlEscape(it))).join("");
    return { xml: xml.slice(0, pm.index) + clones + xml.slice(pm.index + para.length), found: true };
  }
  return { xml, found: false };
}

export function renderDocumentXml(xml, fields, opts = {}) {
  const listTokens = opts.listTokens || [];
  for (const tok of listTokens) {
    const v = fields[tok.replace(/[{}]/g, "")];
    if (v === undefined || v === null) continue;
    xml = expandList(xml, tok, Array.isArray(v) ? v.map(String) : [String(v)]).xml;
  }
  const mapping = {};
  for (const [k, v] of Object.entries(fields)) {
    if (!Array.isArray(v)) mapping[`{{${k}}}`] = xmlEscape(v);
  }
  xml = replaceAll(xml, mapping);
  const unfilled = [...new Set(matchAll(TOKEN_RE, xml).map((m) => m[0]))].sort();
  return { xml, unfilled };
}

export const isEditablePart = (name) =>
  name === "[Content_Types].xml" ||
  ((name.startsWith("word/document.xml") || name.startsWith("word/header") ||
    name.startsWith("word/footer")) && name.endsWith(".xml"));

const TEMPLATE_CT = "application/vnd.openxmlformats-officedocument.wordprocessingml.template.main+xml";
const DOCUMENT_CT = "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml";

// ── scope HTML -> Word blocks ───────────────────────────────────────────────

const ENTITIES = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“",
  ndash: "–", mdash: "—", hellip: "…", bull: "•",
};

function decodeEntities(s) {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
    .replace(/&([a-z]+);/gi, (m, n) => (n.toLowerCase() in ENTITIES ? ENTITIES[n.toLowerCase()] : m));
}

/**
 * Turn the PMS scope field into ordered blocks for the proposal.
 *
 * scopeContent is HTML PASTED OUT OF WORD, so it arrives wrapped in Office
 * conditional comments, <xml> settings islands and <style> blocks -- the Q226
 * scope is 75 KB of which most is that. All of it has to go before any text is
 * read, or the settings leak into the document as prose.
 *
 * Returns [{kind: "h"|"p", text}]. A paragraph whose entire content is bold is
 * treated as a heading, which is how these scopes are actually written.
 */
export function htmlToBlocks(html) {
  if (!html) return [];
  let s = String(html)
    // Downlevel-hidden blocks: "<!--[if gte mso 9]> ... <![endif]-->". The
    // condition is followed by "]>", which is what separates these from the
    // inline list markers below. Requiring "]>" matters: Word uses BOTH
    // terminator spellings, and a regex that accepts either will run from a
    // list marker all the way to the next style block, eating real scope text.
    .replace(/<!--\[if[^\]]*\]>[\s\S]*?<!\[endif\]-->/gi, "")
    .replace(/<xml[\s\S]*?<\/xml>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    // "<!--[if !supportLists]-->a.&nbsp;<!--[endif]-->" — the leading "a." is
    // the visible list letter and is kept; only the comments go.
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<br\s*\/?>/gi, " ");

  // Split on block BOUNDARIES rather than matching <tag>...</tag> pairs.
  // The Q226 scope wraps everything in a single <h2>, so pair matching would
  // return the entire 75 KB as one heading.
  const tags = [...s.matchAll(/<(\/?)(p|div|h[1-6]|li|tr)\b[^>]*>/gi)];
  const blocks = [];
  const pushChunk = (raw, name) => {
    const text = decodeEntities(raw.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
    if (!text) return;                                // wrapper with no own text
    const inner = raw.replace(/<\/?(span|font|o:p|a)\b[^>]*>/gi, "").trim();
    // A paragraph that STARTS bold is a heading -- but only when little or
    // nothing follows the bold lead. Requiring the whole thing to be bold was
    // wrong on real scopes: they bold only the list marker, so
    // "<b>A. </b>SCOPE OF ENGINEERING SERVICES" came through as body text
    // while "<b>B. </b><b>Expectations:</b>" became a heading -- inconsistent
    // within one document. Treating ANY bold start as a heading was wrong the
    // other way: run-in paragraphs ("<b>Scope Report Phase.</b> Setty will
    // attend…") are body text with a bold lead, and calling them headings
    // bolded whole Project Approach paragraphs and let included-services
    // sub-lines steal list numbers. The tail after the bold lead decides:
    // empty or short (a heading's remainder) = heading, a sentence = body.
    const startsBold = /^<(b|strong)\b[^>]*>/i.test(inner);
    let kind = (name && /^h[1-6]$/.test(name)) ? "h" : "p";
    if (kind === "p" && startsBold) {
      const afterLead = inner.replace(/^(?:\s*<(?:b|strong)\b[^>]*>[\s\S]*?<\/(?:b|strong)>)+/i, "");
      const tail = decodeEntities(afterLead.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
      // A LIST ITEM with text after its bold lead is a bullet with a run-in
      // name ("<li><strong>Bid Set:</strong> One (1) set.</li>"), however
      // short: as a heading it would start a new numbered Included item.
      if (tail.length <= 60 && !(name === "li" && tail)) kind = "h";
    }
    // Remember which blocks were list items: Excluded/Additional open with a
    // lead-in sentence ("Services excluded … include, but are not limited
    // to:") that must not be lettered like the items under it.
    const block = name === "li" ? { kind, text, li: true } : { kind, text };
    // A body paragraph with a bold run-in lead ("<strong>Bid Phase:</strong>
    // One (1) …", the Deliverables table's submission names) keeps that lead
    // bold in Word: expandBlocks writes it as its own bold run.
    if (kind === "p" && startsBold) {
      const m = inner.match(/^(?:\s*<(?:b|strong)\b[^>]*>[\s\S]*?<\/(?:b|strong)>)+/i);
      const lead = m ? decodeEntities(m[0].replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim() : "";
      if (lead && lead.length < text.length && text.startsWith(lead)) block.lead = lead;
    }
    blocks.push(block);
  };
  // Text with no block tag over it at all: hand-typed box content often has
  // no wrapper (contenteditable emits bare text and <span>/<b> for short
  // entries), and dropping it silently exported that box as EMPTY -- "the
  // Additional Services section didn't export". The lead-in before the first
  // block tag, the whole thing when there are no block tags, and text sitting
  // after a closing tag all become plain paragraphs.
  pushChunk(s.slice(0, tags.length ? tags[0].index : s.length), null);
  for (let i = 0; i < tags.length; i++) {
    const t = tags[i];
    const from = t.index + t[0].length;
    const to = i + 1 < tags.length ? tags[i + 1].index : s.length;
    pushChunk(s.slice(from, to), t[1] === "/" ? null : t[2].toLowerCase());
  }
  return blocks;
}

/**
 * A leading hand-typed enumeration ("1. ", "2) ", "a. ") doubles up when the
 * text lands in a paragraph whose numbering auto-generates the same marker.
 */
export function stripEnum(text) {
  return String(text).replace(/^(?:\d{1,2}|[a-z])[.)]\s+/, "");
}

/**
 * Duplicate items inside one section (the same exclusion arriving once via
 * clauses[] and again via exclusions.clauseKeys, or pasted twice) print
 * twice. Text-identical non-empty blocks after the first are dropped; empty
 * blocks are spacing and always kept.
 */
export function dedupeBlocks(blocks) {
  const seen = new Set();
  return blocks.filter((b) => {
    const key = b.kind + "|" + b.text.toLowerCase().replace(/\s+/g, " ").trim();
    if (!b.text.trim()) return true;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Included Services: "<h3>1. Title</h3><p>body…</p>" pairs become ONE
 * auto-numbered paragraph of the body text. The title line is dropped -- the
 * body carries the information -- and the literal "1." goes because the
 * heading prototype auto-numbers (keeping it printed "1. 1. Predesign Site
 * Visit"). Further body paragraphs of the same item stay as indented
 * continuation lines; a title with no body keeps its own text. `plain`
 * counters the heading style's bold so items read as body text.
 */
export function mergeItemBlocks(blocks) {
  // A box with no titles at all (hand-typed items, or list items flattened
  // out of an <ol>) is already one-paragraph-per-service: number each one.
  if (!blocks.some((b) => b.kind === "h")) {
    return blocks
      .filter((b) => b.text.trim())
      .map((b) => ({ kind: "h", text: stripEnum(b.text), plain: true }));
  }
  const out = [];
  let i = 0;
  while (i < blocks.length && blocks[i].kind === "p") out.push(blocks[i++]);
  while (i < blocks.length) {
    const title = stripEnum(blocks[i].text);
    i++;
    const bodies = [];
    while (i < blocks.length && blocks[i].kind === "p") bodies.push(blocks[i++]);
    out.push({ kind: "h", text: stripEnum(bodies.length ? bodies[0].text : title), plain: true });
    bodies.slice(1).forEach((b) => out.push({ ...b, bullet: true }));
  }
  return out;
}

// Insert <w:b w:val="0"/> into every text-bearing run so a bold paragraph
// style (Heading1) renders as body weight. Schema order inside <w:rPr> puts
// <w:b> after <w:rStyle>/<w:rFonts>, so slot it after those when present.
function unboldRuns(para) {
  return para.replace(new RegExp(RUN_RE.source, "g"), (run) => {
    if (!new RegExp(TEXT_RE.source).test(run)) return run;
    if (/<w:b(?:\s[^>]*)?\/>/.test(run)) return run.replace(/<w:b(?:\s[^>]*)?\/>/, '<w:b w:val="0"/>');
    if (run.includes("<w:rPr>")) {
      return run.replace(/<w:rPr>((?:<w:rStyle[^>]*\/>)?(?:<w:rFonts[^>]*\/>)?)/, '<w:rPr>$1<w:b w:val="0"/>');
    }
    return run.replace(/^(<w:r(?:\s[^>]*)?>)/, '$1<w:rPr><w:b w:val="0"/></w:rPr>');
  });
}

// Bold every text run (the Assumptions sub-heading prototype is set to
// <w:b w:val="0"/> in the template).
function boldRuns(para) {
  return para.replace(new RegExp(RUN_RE.source, "g"), (run) => {
    if (!new RegExp(TEXT_RE.source).test(run)) return run;
    if (/<w:b(?:\s[^>]*)?\/>/.test(run)) return run.replace(/<w:b(?:\s[^>]*)?\/>/, "<w:b/>");
    if (run.includes("<w:rPr>")) return run.replace(/<w:rPr>((?:<w:rStyle[^>]*\/>)?(?:<w:rFonts[^>]*\/>)?)/, "<w:rPr>$1<w:b/>");
    return run.replace(/^(<w:r(?:\s[^>]*)?>)/, "$1<w:rPr><w:b/></w:rPr>");
  });
}

// Word's "keep with next": a heading never ends a page alone. In <w:pPr>
// keepNext comes right after pStyle, before everything else.
function setKeepNext(para) {
  const ppr = para.match(/<w:pPr>[\s\S]*?<\/w:pPr>/);
  if (ppr && /<w:keepNext(?:\s[^>]*)?\/>/.test(ppr[0])) return para;
  return withPPr(para, (inner) => pPrInsert(inner, "<w:keepNext/>",
    /<w:(?!pStyle\b)[A-Za-z]+\b/));
}

// Put a bold copy of the paragraph's first text run, holding `text`, in front
// of it. The copy keeps that run's font and size; <w:b> goes after
// <w:rStyle>/<w:rFonts> (schema order), replacing any <w:b w:val="0"/>.
function prependBoldRun(para, text) {
  const first = matchAll(RUN_RE, para).find((r) => new RegExp(TEXT_RE.source).test(r[0]));
  if (!first) return para;
  let run = setRunText(first[0], text);
  if (/<w:b(?:\s[^>]*)?\/>/.test(run)) run = run.replace(/<w:b(?:\s[^>]*)?\/>/, "<w:b/>");
  else if (run.includes("<w:rPr>")) run = run.replace(/<w:rPr>((?:<w:rStyle[^>]*\/>)?(?:<w:rFonts[^>]*\/>)?)/, "<w:rPr>$1<w:b/>");
  else run = run.replace(/^(<w:r(?:\s[^>]*)?>)/, "$1<w:rPr><w:b/></w:rPr>");
  return para.slice(0, first.index) + run + para.slice(first.index);
}

// Apply fn to the paragraph's pPr CONTENT, creating the pPr when missing.
// Everything that edits paragraph properties goes through here: inserting at
// the paragraph level risks landing after the pPr's trailing <w:rPr>
// (paragraph-mark properties, schema-final), where Word silently ignores the
// element — which is exactly how the first spacing fix failed to take.
function withPPr(para, fn) {
  const m = para.match(/<w:pPr>([\s\S]*?)<\/w:pPr>/);
  if (m) return para.replace(m[0], "<w:pPr>" + fn(m[1]) + "</w:pPr>");
  return para.replace(/^(<w:p(?:\s[^>]*)?>)/, "$1<w:pPr>" + fn("") + "</w:pPr>");
}

// Insert an element into pPr content before the first later-in-schema sibling.
function pPrInsert(inner, el, laterRe) {
  const m = inner.match(laterRe);
  return m ? inner.slice(0, m.index) + el + inner.slice(m.index) : inner + el;
}

// Set spacing attributes (e.g. {after: 0}, {before: 0}) with an explicit
// <w:spacing> in pPr, which overrides the style's.
function patchSpacing(para, attrs) {
  return withPPr(para, (inner) => {
    if (/<w:spacing\b/.test(inner)) {
      return inner.replace(/<w:spacing\b[^>]*\/>/, (sp) => {
        for (const [k, v] of Object.entries(attrs)) {
          sp = new RegExp('w:' + k + '="').test(sp)
            ? sp.replace(new RegExp('(w:' + k + '=")[^"]*(")'), "$1" + v + "$2")
            : sp.replace("<w:spacing", '<w:spacing w:' + k + '="' + v + '"');
        }
        return sp;
      });
    }
    const el = "<w:spacing" + Object.entries(attrs).map(([k, v]) => ' w:' + k + '="' + v + '"').join("") + "/>";
    return pPrInsert(inner, el, /<w:ind\b|<w:jc\b|<w:rPr>/);
  });
}

// Replace (or add) the paragraph's own indent, e.g. 'w:left="360"'.
function setIndent(para, attrsStr) {
  return withPPr(para, (inner) => {
    if (/<w:ind\b/.test(inner)) return inner.replace(/<w:ind\b[^>]*\/>/, "<w:ind " + attrsStr + "/>");
    return pPrInsert(inner, "<w:ind " + attrsStr + "/>", /<w:jc\b|<w:rPr>/);
  });
}

// Point a paragraph at a numbering definition: rewrite an existing
// <w:numPr>, else insert one in schema order (after <w:pStyle> and the keep
// settings); a numId of 0 turns numbering OFF, which is Word's own convention.
function setParaNumId(para, numId) {
  if (/<w:numPr>/.test(para)) {
    return para.replace(/(<w:numPr>[\s\S]*?<w:numId w:val=")\d+("\/>)/, "$1" + numId + "$2");
  }
  const numPr = '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="' + numId + '"/></w:numPr>';
  // numPr follows pStyle, keepNext, keepLines, pageBreakBefore, framePr and
  // widowControl; Word ignores pPr elements that are out of order.
  return withPPr(para, (inner) => pPrInsert(inner, numPr,
    /<w:(?!pStyle\b|keepNext\b|keepLines\b|pageBreakBefore\b|framePr\b|widowControl\b)[A-Za-z]+\b/));
}

/**
 * Replace the {{SCOPE_HEADING}} / {{SCOPE_BODY}} prototype pair with one
 * cloned paragraph per block.
 *
 * The prototypes are real paragraphs lifted from the template, so the cloned
 * output keeps the section's numbering, indents and fonts exactly. Building
 * paragraphs from scratch would lose all of it.
 *
 * opts.headingNumId / opts.bodyNumId repoint the clones at a different
 * numbering definition (how Assumptions and Attachment A restart their
 * lists); a block with `plain: true` un-bolds its clone's runs.
 */
export function expandBlocks(xml, headingToken, bodyToken, blocks, opts = {}) {
  const paras = matchAll(PARA_RE, xml);
  const find = (tok) => paras.find((p) =>
    matchAll(RUN_RE, p[0]).map((r) => runText(r[0])).join("").includes(tok));
  const ph = find(headingToken);
  const pb = find(bodyToken);
  if (!ph || !pb) return { xml, found: false };

  const out = blocks.map((b) => {
    const isH = b.kind === "h";
    const proto = isH ? ph[0] : pb[0];
    const tok = isH ? headingToken : bodyToken;
    // A bold run-in lead (htmlToBlocks' `lead`) is written as its own run
    // after the text is in place; the rest of the text keeps the prototype's
    // formatting. stripEnum may have changed the text, so check it still
    // starts with the lead.
    const lead = !isH && b.lead && b.text.startsWith(b.lead) ? b.lead : "";
    let para = replaceInParagraph(proto, tok, xmlEscape(lead ? b.text.slice(lead.length) : b.text));
    // A prototype lifted from hidden example text keeps <w:vanish/>, and
    // every clone of it is then invisible in Word: the Additional Services
    // prototype is exactly that, so its whole section printed empty.
    // lastRenderedPageBreak is a stale layout hint from the example.
    para = para.replace(/<w:vanish(?:\s[^>]*)?\/>/g, "").replace(/<w:lastRenderedPageBreak\/>/g, "");
    if (b.plain) para = unboldRuns(para);
    if (b.bold) para = boldRuns(para);
    if (b.keepNext) para = setKeepNext(para);
    if (lead) para = prependBoldRun(para, xmlEscape(lead));
    const numId = isH ? opts.headingNumId : opts.bodyNumId;
    if (numId) para = setParaNumId(para, numId);
    if (isH && opts.tightHeadings) para = patchSpacing(para, { after: 0 });
    // Sub-lines inside an included item render as indented bullets.
    if (b.bullet && opts.bulletNumId) {
      para = setParaNumId(para, opts.bulletNumId);
      para = setIndent(para, 'w:left="1440" w:hanging="360"');
    }
    if (b.numId != null) para = setParaNumId(para, b.numId);
    if (b.ind) para = setIndent(para, b.ind);
    if (b.indLeft) para = setIndent(para, 'w:left="' + b.indLeft + '"');
    if (b.zeroBefore) para = patchSpacing(para, { before: 0 });
    // The list prototypes use HTML-style "auto" spacing, which ignores
    // before="0" until the auto flag is cleared too.
    if (b.tightTop) para = patchSpacing(para, { before: 0, beforeAutospacing: 0 });
    return para;
  }).join("");

  const start = Math.min(ph.index, pb.index);
  const end = Math.max(ph.index + ph[0].length, pb.index + pb[0].length);
  return { xml: xml.slice(0, start) + out + xml.slice(end), found: true };
}

/**
 * Expand ONE token paragraph into as many paragraphs as the HTML has blocks,
 * for a field like "Project Description: {{PROJECT_DESCRIPTION}}" whose value
 * is a few paragraphs, not a phrase. Filling it as a field flattened every
 * paragraph break into one run, which is what "the description formatting
 * didn't survive" looked like.
 *
 * The first block replaces the token in place, so the label and its bold run
 * survive. Each further block is a clone of the paragraph with every text run
 * blanked except the token's, which keeps the token run's own formatting (not
 * the bold label's) and the paragraph's spacing and justification. Heading
 * blocks get <w:b/> on that run.
 */
export function expandParagraph(xml, token, blocks) {
  if (!blocks.length) return { xml, found: false };
  const paras = matchAll(PARA_RE, xml);
  const pm = paras.find((p) =>
    matchAll(RUN_RE, p[0]).map((r) => runText(r[0])).join("").includes(token));
  if (!pm) return { xml, found: false };
  const para = pm[0];

  const first = replaceInParagraph(para, token, xmlEscape(blocks[0].text));
  const rest = blocks.slice(1).map((b) => {
    let tokenRunSeen = false;
    const runs = matchAll(RUN_RE, para);
    let out = "", cursor = 0;
    for (const r of runs) {
      out += para.slice(cursor, r.index);
      cursor = r.index + r[0].length;
      if (!new RegExp(TEXT_RE.source).test(r[0])) { out += r[0]; continue; }
      if (!tokenRunSeen && runText(r[0]).includes(token)) {
        tokenRunSeen = true;
        let run = setRunText(r[0], xmlEscape(b.text));
        if (b.kind === "h") {
          run = run.includes("<w:rPr>")
            ? run.replace("<w:rPr>", "<w:rPr><w:b/>")
            : run.replace(/^(<w:r(?:\s[^>]*)?>)/, "$1<w:rPr><w:b/></w:rPr>");
        }
        out += run;
      } else {
        out += setRunText(r[0], "");
      }
    }
    out += para.slice(cursor);
    // Token split across runs: fall back to writing the whole thing into the
    // paragraph text, formatting of the first run and all.
    return tokenRunSeen ? out : replaceInParagraph(para, token, xmlEscape(b.text));
  });
  return {
    xml: xml.slice(0, pm.index) + first + rest.join("") + xml.slice(pm.index + para.length),
    found: true,
  };
}

/**
 * The To:/Date: block on the proposal page is two columns made of tab stops,
 * and the right column (Project, Location) starts at 4.25". Three defects:
 *   - a project name longer than ~2" wrapped back to the LEFT margin, so its
 *     last word sat under the contact's title ("Building" under "Project
 *     Manager"). A hanging indent at the right column's tab keeps the wrap in
 *     its column.
 *   - an empty paragraph between Location and the city line printed as a
 *     blank line.
 *   - with no street address, Location fell back to the city and the next
 *     line repeated it ("Brooklyn" / "Brooklyn, NY"). Then Location carries
 *     "City, ST" and the separate city line goes.
 * Returns { xml, location }: the PROJECT_LOCATION value to fill.
 */
export function tidyAddressBlock(xml, fields = {}) {
  const textOf = (para) => matchAll(RUN_RE, para).map((r) => runText(r[0])).join("");
  const paras = matchAll(PARA_RE, xml);
  const idx = (...toks) => paras.findIndex((p) => { const t = textOf(p[0]); return toks.every((k) => t.includes(k)); });
  const iDate = idx("To:", "{{DATE}}");
  const iPos = idx("{{CONTACT_POSITION}}", "{{PROJECT_NAME}}");
  const iLoc = idx("{{CLIENT_FIRM}}", "{{PROJECT_LOCATION}}");
  let location = fields.PROJECT_LOCATION || "";
  if (iLoc === -1) return { xml, location };
  const COL = 6120;                                   // right column's text tab
  const hang = (para, firstLineAt) =>
    setIndent(para, 'w:left="' + COL + '" w:hanging="' + (COL - firstLineAt) + '"');
  const repl = new Map();                             // paragraph index -> new xml
  if (iDate !== -1) repl.set(iDate, hang(paras[iDate][0], 0));
  if (iPos !== -1) repl.set(iPos, hang(paras[iPos][0], 540));
  repl.set(iLoc, hang(paras[iLoc][0], 540));

  const removedStarts = [];
  const drop = (k) => {
    for (const m of paras[k][0].matchAll(/<w:bookmarkStart w:id="(\d+)"/g)) removedStarts.push(m[1]);
    repl.set(k, "");
  };
  let j = iLoc + 1;
  while (j < paras.length && !textOf(paras[j][0]).trim()) j++;
  if (j < paras.length && textOf(paras[j][0]).includes("{{PROJECT_CITY}}")) {
    // Blank spacer paragraph(s) between Location and the city line.
    for (let k = iLoc + 1; k < j; k++) drop(k);
    const city = String(fields.PROJECT_CITY || "").trim();
    const state = String(fields.PROJECT_STATE || "").trim();
    const cityLine = [city, state].filter(Boolean).join(", ");
    const norm = (v) => String(v).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    const loc = norm(location);
    if (!cityLine) {
      drop(j);                                        // would print a bare ", "
    } else if (!loc || loc === norm(city) || loc === norm(cityLine)) {
      drop(j);
      location = cityLine;
    }
  }
  let out = "", cursor = 0;
  paras.forEach((p, k) => {
    if (!repl.has(k)) return;
    out += xml.slice(cursor, p.index) + repl.get(k);
    cursor = p.index + p[0].length;
  });
  out += xml.slice(cursor);
  // A bookmark whose start went with a dropped paragraph must not keep a
  // dangling end (Word reports the file as damaged).
  for (const id of removedStarts) {
    out = out.replace(new RegExp('<w:bookmarkEnd w:id="' + id + '"/>'), "");
  }
  return { xml: out, location };
}

// ── page header ─────────────────────────────────────────────────────────────
//
// The template's header is a leftover from an older job: a centered grey
// "FPID: ANY10233R00". Replace it with the small Setty logo and the project
// name, keeping the header's own (small, grey) run styling for the name.

const SETTY_LOGO_REL_ID = "rIdSettyLogo";
// setty-logo.png is 2716x463; 1.0" wide keeps it small. EMU: 1" = 914400.
const LOGO_CX = 914400;
const LOGO_CY = Math.round(914400 * 463 / 2716);

function logoRunXml(cx, cy) {
  return '<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">' +
    '<wp:extent cx="' + cx + '" cy="' + cy + '"/><wp:effectExtent l="0" t="0" r="0" b="0"/>' +
    '<wp:docPr id="9901" name="Setty logo"/>' +
    '<wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr>' +
    '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">' +
    '<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
    '<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
    '<pic:nvPicPr><pic:cNvPr id="9901" name="Setty logo"/><pic:cNvPicPr/></pic:nvPicPr>' +
    '<pic:blipFill><a:blip r:embed="' + SETTY_LOGO_REL_ID + '"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>' +
    '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="' + cx + '" cy="' + cy + '"/></a:xfrm>' +
    '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>' +
    '</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>';
}

/**
 * Rewrite the FPID header paragraph: logo at the LEFT margin, project name
 * CENTERED via the Header style's center tab stop (4320 in this template).
 * The name reuses the FPID run's rPr so it keeps the header's established
 * look; with no logo the paragraph stays centered as the template had it.
 * Returns null when this part has no FPID paragraph.
 */
export function renderHeaderXml(xml, projectName, withLogo) {
  const pm = matchAll(PARA_RE, xml).find((p) => p[0].includes("FPID"));
  if (!pm) return null;
  const para = pm[0];
  let pPr = (para.match(/<w:pPr>[\s\S]*?<\/w:pPr>/) || [""])[0];
  const fpidRun = matchAll(RUN_RE, para).find((r) => runText(r[0]).includes("FPID"));
  const rPr = fpidRun ? (fpidRun[0].match(/<w:rPr>[\s\S]*?<\/w:rPr>/) || [""])[0] : "";
  let runs;
  if (withLogo) {
    pPr = pPr.replace('<w:jc w:val="center"/>', "");
    runs = logoRunXml(LOGO_CX, LOGO_CY) +
      (projectName ? "<w:r>" + rPr + "<w:tab/></w:r>" +
        "<w:r>" + rPr + '<w:t xml:space="preserve">' + xmlEscape(projectName) + "</w:t></w:r>" : "");
  } else {
    runs = projectName
      ? "<w:r>" + rPr + '<w:t xml:space="preserve">' + xmlEscape(projectName) + "</w:t></w:r>"
      : "";
  }
  const next = "<w:p>" + pPr + runs + "</w:p>";
  return xml.slice(0, pm.index) + next + xml.slice(pm.index + para.length);
}

// ── stale template chrome ───────────────────────────────────────────────────
//
// Text the template carries that no proposal should: the OLD New York office
// in the footers (two spellings — the sent-proposal footer even truncates its
// own line at "21s"), the cover page's 139-for-149 street typo, the old NY
// zip, and the leftover per-project FPID in the footer's fax line. The
// current NY office is 149 W 36th Street, 8th Floor / New York, NY 10018
// (confirmed by Sara 2026-08-16 — see tools/docx-templates/fix_ny_address.py).
// LONGEST KEYS FIRST: "535 8th Avenue, 21s" is a prefix of the full line, and
// matching it first would strand "t Floor".
export const CHROME_FIX = {
  "535 8th Avenue, 21st Floor": "149 W 36th Street, 8th Floor",
  "535 8th Avenue, 21s": "149 W 36th Street, 8th Floor",
  "121 West 27th Street, Suite 1100": "149 W 36th Street, 8th Floor",
  "139 West 36th Street": "149 W 36th Street",
  "New York, NY 10001": "New York, NY 10018",
  " FPID: ANY10233R00": "",
  "FPID: ANY10233R00": "",
};

const RELS_NS = "http://schemas.openxmlformats.org/package/2006/relationships";
function addLogoRel(relsXml) {
  const rel = '<Relationship Id="' + SETTY_LOGO_REL_ID + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/settylogo.png"/>';
  if (relsXml) {
    return relsXml.includes(SETTY_LOGO_REL_ID) ? relsXml : relsXml.replace("</Relationships>", rel + "</Relationships>");
  }
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="' + RELS_NS + '">' + rel + "</Relationships>";
}

// ── the one call the PMS makes ──────────────────────────────────────────────

/**
 * template bytes + choices -> finished .docx bytes.
 *
 * `omit` names parts to leave out (cover_page, cover_letter, terms,
 * firm_info); `fields` fills {{TOKENS}}; `paragraphs` maps a token to HTML
 * that expands into one paragraph per block (see expandParagraph); `blank`
 * lists tokens to REMOVE together with one following space, for an optional
 * word like the honorific where a leftover token or a double space would both
 * be wrong. Every part not touched is copied through byte-for-byte, which is
 * what preserves the letterhead.
 */
/**
 * Attachment A from the PMS terms HTML (library assembly or the project's own
 * edited copy): "<h1>STANDARD TERMS AND CONDITIONS</h1><h2>1. Title</h2><p>…"
 * -> blocks for the {{TERMS_HEADING}} / {{TERMS_BODY}} prototypes.
 *
 * The template keeps its own "TERMS AND CONDITIONS" title, so the h1 is
 * dropped. Heading1 in this template AUTO-NUMBERS through its style, so the
 * "12. " the PMS generated for print is stripped or Word would show "1. 12.".
 * The template separates body paragraphs with an empty paragraph, so an
 * empty body clone follows each body block; headings get none, which is the
 * pattern the original section used.
 */
/**
 * PROPOSAL PROVISIONS. Library provisions are run-in paragraphs,
 * "<p><strong>Fee Structure.</strong> This proposal is based…</p>", while the
 * template lays each provision out as a bold title LINE (Heading2) over an
 * indented body. Split the run-in: the leading bold phrase becomes the
 * heading block (trailing period dropped), the rest the body block. A
 * paragraph without a bold lead (the preamble) is body only. One empty body
 * clone closes the section so the hard-coded rate list that follows in the
 * template does not butt against the last provision.
 */
export function provisionsHtmlToBlocks(html) {
  if (!html) return [];
  const split = String(html).replace(
    /<p\b[^>]*>\s*<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>\s*/gi,
    (_m, _t, title) => "<h3>" + title.replace(/[.:]\s*$/, "") + "</h3><p>",
  );
  const blocks = htmlToBlocks(split);
  return blocks.length ? blocks.concat([{ kind: "p", text: "" }]) : blocks;
}

/**
 * The hourly-rate list in the proposal body: one paragraph per PAIR of
 * roles, laid out with tab stops (role, rate, role, rate). The template keeps
 * a single prototype paragraph carrying {{RATE_ROLE_A}} {{RATE_A}}
 * {{RATE_ROLE_B}} {{RATE_B}}; it is cloned once per two rates from
 * project.hourlyRates, and an odd last row leaves the right column blank
 * (the tab runs stay, invisibly). Rates format as "$295.00/hr." to match the
 * template. An empty list blanks the prototype so no token prints.
 */
export function expandRatePairs(xml, rates) {
  const T = ["{{RATE_ROLE_A}}", "{{RATE_A}}", "{{RATE_ROLE_B}}", "{{RATE_B}}"];
  const paras = matchAll(PARA_RE, xml);
  const pm = paras.find((p) =>
    matchAll(RUN_RE, p[0]).map((r) => runText(r[0])).join("").includes(T[0]));
  if (!pm) return { xml, found: false };
  const para = pm[0];
  const fmt = (r) => "$" + Number(r || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + "/hr.";
  const list = (rates || []).filter((r) => r && String(r.role || "").trim());
  const rows = [];
  for (let i = 0; i < list.length; i += 2) rows.push([list[i], list[i + 1] || null]);
  const fill = (a, b) => {
    let p = para;
    p = replaceInParagraph(p, T[0], a ? xmlEscape(String(a.role).trim() + ":") : "");
    p = replaceInParagraph(p, T[1], a ? fmt(a.rate) : "");
    p = replaceInParagraph(p, T[2], b ? xmlEscape(String(b.role).trim() + ":") : "");
    p = replaceInParagraph(p, T[3], b ? fmt(b.rate) : "");
    return p;
  };
  // The rate list gets its OWN lettered section instead of dangling off the
  // end of Proposal Provisions; the Heading1 style letters it in sequence.
  const heading = '<w:p><w:pPr><w:pStyle w:val="Heading1"/><w:spacing w:after="0"/></w:pPr>' +
    '<w:r><w:t>SCHEDULE OF HOURLY RATES</w:t></w:r></w:p>';
  const out = heading + (rows.length ? rows.map(([a, b]) => fill(a, b)).join("") : fill(null, null));
  return { xml: xml.slice(0, pm.index) + out + xml.slice(pm.index + para.length), found: true };
}

export function termsHtmlToBlocks(html) {
  const s = String(html || "").replace(/^\s*<h1>[\s\S]*?<\/h1>/i, "");
  // Each section's short sentences JOIN into one paragraph: one paragraph per
  // heading, a single blank line between sections, nothing between a heading
  // and its paragraph. Sentence-per-paragraph with a spacer after each was
  // twice the length and read as "too many spaces".
  const out = [];
  let body = [];
  const flush = () => {
    if (body.length) { out.push({ kind: "p", text: body.join(" ") }); body = []; }
  };
  for (const b of htmlToBlocks(s)) {
    if (b.kind === "h") {
      flush();
      if (out.length) out.push({ kind: "p", text: "" });
      // keepNext: a heading never sits alone at a page bottom with its
      // paragraph on the next page ("E. Standard of Care" did).
      out.push({ kind: "h", text: b.text.replace(/^\d+\.\s+/, ""), keepNext: true });
    } else if (b.text.trim()) {
      body.push(b.text);
    }
  }
  flush();
  return out;
}

// ── numbering repairs ───────────────────────────────────────────────────────
//
// Four defects live in the template's numbering.xml, visible on every
// generated proposal, all repaired here so the SharePoint template does not
// have to be re-tokenized first:
//   1. The Excluded/Assumptions list indents a full inch (lvl0 left 1440)
//      while every other section sits at half that.
//   2. The A./B./C. section letters render 11pt (sz 22) against 10pt headings.
//   3. Assumptions clones the Excluded prototype, so its a./b./c. CONTINUES
//      Excluded's counter instead of restarting.
//   4. Attachment A's headings letter through the Heading1 style, whose
//      counter is shared with the body sections, so the attachment starts at
//      E-or-worse instead of A.
// 3 and 4 need fresh <w:num> definitions carrying a startOverride; the ids
// are allocated past the template's maximum and handed back for the clones.

const numIdOfParagraphWith = (docXml, needle) => {
  const pm = matchAll(PARA_RE, docXml).find((p) =>
    matchAll(RUN_RE, p[0]).map((r) => runText(r[0])).join("").includes(needle));
  const m = pm && pm[0].match(/<w:numPr>[\s\S]*?<w:numId w:val="(\d+)"\/>/);
  return m ? +m[1] : 0;
};

export function prepareProposalNumbering(numXml, docXml) {
  if (!numXml || !docXml) return null;
  const abstractOf = (numId) => {
    const m = numXml.match(new RegExp('<w:num w:numId="' + numId + '"[^>]*>\\s*<w:abstractNumId w:val="(\\d+)"/>'));
    return m ? +m[1] : -1;
  };
  const patchLvl0 = (aid, fn) => {
    if (aid < 0) return;
    numXml = numXml.replace(
      new RegExp('(<w:abstractNum w:abstractNumId="' + aid + '"[^>]*>[\\s\\S]*?<w:lvl w:ilvl="0"[^>]*>)([\\s\\S]*?)(</w:lvl>)'),
      (_m, open, lvl, close) => open + fn(lvl) + close);
  };

  const listNumId = numIdOfParagraphWith(docXml, "{{EXCLUDED_BODY}}");     // Excluded + Assumptions items
  const itemNumId = numIdOfParagraphWith(docXml, "{{SCOPE_HEADING}}");     // Included Services items
  const letterNumId = numIdOfParagraphWith(docXml, "INCLUDED SERVICES");   // A./B./C. section letters
  const aList = abstractOf(listNumId), aItem = abstractOf(itemNumId), aLetter = abstractOf(letterNumId);

  patchLvl0(aList, (lvl) => lvl.replace(/(<w:ind [^>]*w:left=")1440(")/, "$1720$2"));
  patchLvl0(aLetter, (lvl) => lvl.replace(/<w:sz w:val="22"\/>/, '<w:sz w:val="20"/>'));
  // Included items are now body text (mergeItemBlocks), so the number should
  // not stay bold against a plain paragraph.
  patchLvl0(aItem, (lvl) => lvl.replace(/<w:b\/>/, '<w:b w:val="0"/>'));

  let nextId = 1 + Math.max(0, ...[...numXml.matchAll(/<w:num w:numId="(\d+)"/g)].map((m) => +m[1]));
  const restart = (aid) => {
    if (aid < 0) return 0;
    const id = nextId++;
    numXml = numXml.replace("</w:numbering>",
      '<w:num w:numId="' + id + '"><w:abstractNumId w:val="' + aid + '"/>' +
      '<w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num></w:numbering>');
    return id;
  };
  const assumptionsNumId = restart(aList);
  const termsNumId = restart(aLetter);
  // Bullets for the sub-lines inside an included item (deliverables lists).
  // The abstractNum must precede every <w:num>, so it goes in front of the
  // first one; the <w:num> itself appends like the restarts above.
  let bulletNumId = 0;
  {
    const nextAbstract = 1 + Math.max(0, ...[...numXml.matchAll(/<w:abstractNum w:abstractNumId="(\d+)"/g)].map((m) => +m[1]));
    const abs = '<w:abstractNum w:abstractNumId="' + nextAbstract + '"><w:multiLevelType w:val="singleLevel"/>' +
      '<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="\uF0B7"/><w:lvlJc w:val="left"/>' +
      '<w:pPr><w:ind w:left="1440" w:hanging="360"/></w:pPr>' +
      '<w:rPr><w:rFonts w:ascii="Symbol" w:hAnsi="Symbol" w:hint="default"/></w:rPr></w:lvl></w:abstractNum>';
    const firstNum = numXml.search(/<w:num /);
    numXml = firstNum === -1
      ? numXml.replace("</w:numbering>", abs + "</w:numbering>")
      : numXml.slice(0, firstNum) + abs + numXml.slice(firstNum);
    bulletNumId = nextId++;
    numXml = numXml.replace("</w:numbering>",
      '<w:num w:numId="' + bulletNumId + '"><w:abstractNumId w:val="' + nextAbstract + '"/></w:num></w:numbering>');
  }
  // Additional Services items letter a./b./c. like Excluded, from their own
  // counter (the template's Additional prototype is an unnumbered paragraph).
  // Word counts every list on one abstract definition together, so once
  // Additional letters from that definition, Excluded needs a restart too or
  // it carries on at d./e./f.
  const additionalNumId = restart(aList);
  const excludedNumId = restart(aList);
  // A sub-heading inside Assumptions ("Open items requiring owner
  // direction") starts its own list at a.; one restart per group, up to four
  // (a fifth group carries on the fourth's letters).
  const assumptionsGroupNumIds = [restart(aList), restart(aList), restart(aList), restart(aList)];
  return { xml: numXml, assumptionsNumId, termsNumId, bulletNumId, additionalNumId, excludedNumId, assumptionsGroupNumIds };
}

// Attachment A's own title ("TERMS AND CONDITIONS") reads as a title, not as
// lettered item one, once the items restart at A. numId 0 = numbering off.
function unnumberHeading(xml, title) {
  for (const pm of matchAll(PARA_RE, xml)) {
    const para = pm[0];
    if (!/<w:pStyle w:val="Heading1"\/>/.test(para) || /<w:numPr>/.test(para)) continue;
    if (matchAll(RUN_RE, para).map((r) => runText(r[0])).join("").trim() !== title) continue;
    return xml.slice(0, pm.index) + setParaNumId(para, 0) + xml.slice(pm.index + para.length);
  }
  return xml;
}

// After "END OF ATTACHMENT A" the template trails empty paragraphs, an
// explicit page break, and a section break into a FINAL EMPTY SECTION —
// two to three blank pages on the end of every proposal. Trim the blanks
// (a paragraph with no text and no drawing, page-break-only included) from
// the tail, keep the section-break paragraph itself (it carries the previous
// section's headers/footers), and when the final section is left with no
// content make it `continuous` so it stops forcing a fresh page.
export function trimTrailingBlanks(xml) {
  const kids = topLevelChildren(xml);
  if (kids.length < 2 || kids[kids.length - 1].kind !== "sectPr") return xml;
  const slice = (k) => xml.slice(k.start, k.end);
  const isBlank = (s) =>
    !/<w:sectPr\b/.test(s) && !/<w:drawing\b|<w:pict\b/.test(s) &&
    !matchAll(TEXT_RE, s).map((m) => m[2]).join("").trim();
  const isSectionBreak = (k) => k.kind === "p" && /<w:pPr>[\s\S]*?<w:sectPr\b/.test(slice(k));

  const cuts = [];
  let i = kids.length - 2;
  while (i >= 0 && kids[i].kind === "p" && isBlank(slice(kids[i]))) { cuts.push(kids[i]); i--; }
  const finalSectionEmptied = i >= 0 && isSectionBreak(kids[i]);
  if (finalSectionEmptied) {
    let j = i - 1;
    while (j >= 0 && kids[j].kind === "p" && isBlank(slice(kids[j]))) { cuts.push(kids[j]); j--; }
  }
  let out = xml;
  for (const k of cuts.sort((a, b) => b.start - a.start)) out = out.slice(0, k.start) + out.slice(k.end);
  if (finalSectionEmptied) {
    // The (now content-free) final section joins the previous page instead
    // of opening a blank one. Type sits after the header/footer references.
    const fin = out.lastIndexOf("<w:sectPr");
    const seg = out.slice(fin);
    let next;
    if (/^<w:sectPr[^>]*\/>/.test(seg)) {
      next = seg.replace(/^<w:sectPr([^>]*)\/>/, '<w:sectPr$1><w:type w:val="continuous"/></w:sectPr>');
    } else if (/<w:type w:val="[^"]*"\/>/.test(seg.slice(0, seg.indexOf("</w:sectPr>")))) {
      next = seg.replace(/<w:type w:val="[^"]*"\/>/, '<w:type w:val="continuous"/>');
    } else {
      const insertAt = seg.search(/<w:pgSz\b|<w:pgMar\b|<\/w:sectPr>/);
      next = insertAt === -1 ? seg : seg.slice(0, insertAt) + '<w:type w:val="continuous"/>' + seg.slice(insertAt);
    }
    out = out.slice(0, fin) + next;
  }
  return out;
}

/**
 * The template's Presented By block names the CEO in plain text
 * ("Boggarm S. Setty, P.E., ASHRAE Fellow, AEE Fellow" / "CEO & Founder").
 * Replace those two text nodes, after "Presented By" only, with the
 * proposal's signer. Missing name = untouched.
 */
const TEMPLATE_SIGNER_RE = />Boggarm S\. Setty[^<]*</;
const TEMPLATE_SIGNER_TITLE_RE = />CEO &amp; Founder</;
export function replacePresentedBySigner(xml, name, title) {
  if (!name) return xml;
  const at = xml.indexOf("Presented By");
  if (at === -1) return xml;
  let tail = xml.slice(at);
  const m = tail.match(TEMPLATE_SIGNER_RE);
  if (!m) return xml;
  tail = tail.replace(TEMPLATE_SIGNER_RE, ">" + xmlEscape(name) + "<");
  const after = tail.indexOf(">" + xmlEscape(name) + "<");
  if (title) {
    const rest = tail.slice(after).replace(TEMPLATE_SIGNER_TITLE_RE, ">" + xmlEscape(title) + "<");
    tail = tail.slice(0, after) + rest;
  }
  return xml.slice(0, at) + tail;
}

/**
 * The cover letter's body. The template carries four boilerplate paragraphs
 * between the salutation ("Dear …:") and "Sincerely,", each followed by an
 * empty paragraph. `paragraphs` (plain text, one entry per paragraph)
 * replaces them: the first body paragraph's properties are kept for every new
 * paragraph, and one empty paragraph separates each, as in the template.
 * An empty list leaves the template's text alone.
 */
export function replaceLetterBody(xml, paragraphs) {
  const list = (paragraphs || []).map((t) => String(t || "").trim()).filter(Boolean);
  if (!list.length) return xml;
  const paras = matchAll(PARA_RE, xml);
  const textOf = (p) => matchAll(RUN_RE, p).map((r) => runText(r[0])).join("").trim();
  const dear = paras.findIndex((pm) => /^Dear\b/.test(textOf(pm[0])));
  if (dear === -1) return xml;
  const close = paras.findIndex((pm, i) => i > dear && /^Sincerely,?$/.test(textOf(pm[0])));
  if (close === -1) return xml;
  let first = dear + 1, last = close - 1;
  while (first < close && !textOf(paras[first][0])) first++;
  while (last > first && !textOf(paras[last][0])) last--;
  if (first > last) return xml;
  const proto = paras[first][0];
  const pPr = (proto.match(/<w:pPr>[\s\S]*?<\/w:pPr>/) || [""])[0];
  const para = (t) => "<w:p>" + pPr + '<w:r><w:t xml:space="preserve">' + xmlEscape(t) + "</w:t></w:r></w:p>";
  const blankP = "<w:p>" + pPr + "</w:p>";
  const out = list.map(para).join(blankP);
  const start = paras[first].index;
  const end = paras[last].index + paras[last][0].length;
  return xml.slice(0, start) + out + xml.slice(end);
}

/**
 * Under "Sincerely," the template holds a picture content control for a
 * signature image, still showing its placeholder: a pale blue square that
 * printed in every letter. Drop the control (only while it shows its
 * placeholder) and keep the paragraph, set to half an inch, as room for a
 * wet signature.
 */
export function dropSignaturePlaceholder(xml) {
  const paras = matchAll(PARA_RE, xml);
  for (const pm of paras) {
    const p = pm[0];
    if (!/<w:sdt>[\s\S]*?<w:showingPlcHdr\/>[\s\S]*?<w:picture\/>/.test(p)) continue;
    let fixed = p.replace(/<w:sdt>(?:(?!<\/w:sdt>)[\s\S])*?<w:showingPlcHdr\/>[\s\S]*?<\/w:sdt>/, "");
    if (fixed === p) continue;
    fixed = patchSpacing(fixed, { before: 0, after: 0, line: 720, lineRule: "exact" });
    return xml.slice(0, pm.index) + fixed + xml.slice(pm.index + p.length);
  }
  return xml;
}

/**
 * The signature block's blank line above "(Title)" holds four plain tabs and
 * then one underlined tab, where the "(Printed Name)" line above it holds one
 * of each. The extra tabs push the underlined tab past the right margin: no
 * line printed above "(Title)", and a short stray underline wrapped onto the
 * next line beside it. Keep one plain tab (to the 3.5" column) and the
 * underlined tab, like the Printed Name line.
 */
export function fixSignatureTitleLine(xml) {
  const paras = matchAll(PARA_RE, xml);
  const textOf = (p) => matchAll(RUN_RE, p).map((r) => runText(r[0])).join("").trim();
  const t = paras.findIndex((pm) => textOf(pm[0]) === "(Title)");
  if (t < 1) return xml;
  const line = paras[t - 1];
  const p = line[0];
  if (textOf(p)) return xml;
  const runs = matchAll(RUN_RE, p).map((r) => r[0]);
  const isTab = (r) => /^<w:r\b[^>]*>(?:<w:rPr>[\s\S]*?<\/w:rPr>)?<w:tab\/><\/w:r>$/.test(r);
  if (runs.length < 3 || !runs.every(isTab)) return xml;
  const under = runs.filter((r) => /<w:u w:val="(?!none)/.test(r));
  const plain = runs.filter((r) => !/<w:u w:val="(?!none)/.test(r));
  if (under.length !== 1 || !plain.length) return xml;
  const first = p.indexOf(runs[0]);
  const lastRun = runs[runs.length - 1];
  const end = p.lastIndexOf(lastRun) + lastRun.length;
  const fixed = p.slice(0, first) + plain[0] + under[0] + p.slice(end);
  return xml.slice(0, line.index) + fixed + xml.slice(line.index + p.length);
}

/**
 * A manual page break followed (through blank paragraphs only) by a section
 * break that itself starts a new page turns the page in between into an
 * empty one: the template has this after "END OF ATTACHMENT A", which left a
 * page holding only the header and footer. Drop the manual break and the
 * blanks after it; the section break alone starts the next page. A section
 * that starts "continuous" keeps the manual break, which is then needed.
 */
export function dropPageBreakBeforeSectionBreak(xml) {
  const kids = topLevelChildren(xml);
  const slice = (k) => xml.slice(k.start, k.end);
  const textOf = (s) => matchAll(TEXT_RE, s).map((m) => m[2]).join("").trim();
  const isBlank = (s) => !/<w:sectPr\b|<w:drawing\b|<w:pict\b|<w:br\b/.test(s) && !textOf(s);
  const isBreakOnly = (s) => /<w:br w:type="page"\/>/.test(s) && !/<w:sectPr\b|<w:drawing\b|<w:pict\b/.test(s) && !textOf(s);
  const cuts = [];
  kids.forEach((k, i) => {
    if (k.kind !== "p" || !/<w:pPr>[\s\S]*?<w:sectPr\b/.test(slice(k))) return;
    // The NEXT section's own w:type says how it starts (default: new page).
    const after = xml.slice(k.end);
    const nx = after.match(/<w:sectPr\b[\s\S]*?(?:<\/w:sectPr>|\/>)/);
    if (nx && /<w:type w:val="continuous"\/>/.test(nx[0])) return;
    let j = i - 1;
    const blanks = [];
    while (j >= 0 && kids[j].kind === "p" && isBlank(slice(kids[j]))) blanks.push(kids[j--]);
    if (j >= 0 && kids[j].kind === "p" && isBreakOnly(slice(kids[j]))) cuts.push(kids[j], ...blanks);
  });
  let out = xml;
  for (const k of cuts.sort((a, b) => b.start - a.start)) out = out.slice(0, k.start) + out.slice(k.end);
  return out;
}

// Remove a template heading outright — the body's "TERMS AND CONDITIONS AS
// OUTLINED IN ATTACHMENT A." line lives in the proposal body section, so
// omitting the attachment leaves it pointing at nothing.
function removeHeading(xml, title) {
  for (const pm of matchAll(PARA_RE, xml)) {
    const para = pm[0];
    if (!/<w:pStyle w:val="Heading1"\/>/.test(para)) continue;
    if (matchAll(RUN_RE, para).map((r) => runText(r[0])).join("").trim() !== title) continue;
    return xml.slice(0, pm.index) + xml.slice(pm.index + para.length);
  }
  return xml;
}

// Kill the 12pt gap under a section heading whose list hugs it (Excluded,
// Assumptions, Proposal Provisions). Matches the template's own heading by
// its exact text.
/**
 * One spacing rule for the proposal page, from "Project Description:" to the
 * fee page's section titles. The template's sections each spaced themselves
 * their own way (blank paragraphs in the description, 12pt Heading1 spacing
 * on included items, HTML auto-spacing collapsed by contextualSpacing in the
 * lettered lists, 12pt between each provision title and its own text), so
 * the page read as uneven. Every paragraph now gets explicit spacing:
 *   body paragraphs and numbered items  0 before, 8pt after
 *   list lines (bullets, a./b./c.)      0 before, 3pt after; the last line
 *                                       of a list 8pt, like a paragraph
 *   sub-headings (bold-only lines,      0 before, 2pt after, kept with the
 *     provision titles)                 text under them
 *   section titles (A. … H.)            6pt before, 6pt after
 * Blank paragraphs in the range go. The rate list, the fee table and
 * Attachment A keep their own layout.
 */
const SP = { para: 160, list: 60, sub: 40, headBefore: 120, headAfter: 120 };
const SECTION_TITLES = ["INCLUDED SERVICES:", "ADDITIONAL SERVICES:", "EXCLUDED SERVICES:", "ASSUMPTIONS",
  "PROPOSAL PROVISIONS", "SCHEDULE OF HOURLY RATES", "TERMS AND CONDITIONS AS OUTLINED IN ATTACHMENT A.", "FEES"];

function setParaSpacing(para, before, after) {
  para = patchSpacing(para, { before, after, line: 240, lineRule: "auto", beforeAutospacing: 0, afterAutospacing: 0 });
  // contextualSpacing drops the gap between lines of the same style. The
  // style sheet's copy goes in buildDocx (ListParagraph); a paragraph's own
  // copy goes here. Not overridden with w:val="0": LibreOffice reads that
  // as on, so the element is removed outright.
  return withPPr(para, (inner) => inner.replace(/<w:contextualSpacing\b[^>]*\/>/g, ""));
}

// The cover page's title and date styles (Cover1, Cover2 and their Char
// twins) colour their text white ONLY through w14:textFill, a Word 2010
// extension. Word shows white text with a shadow over the cover photo; a
// viewer that ignores w14 (LibreOffice, some previewers and converters)
// shows black text on the photo. Give each such style the same colour as a
// plain <w:color>, which Word's textFill still overrides.
export function addTextFillColorFallback(styles) {
  return styles.replace(/<w:style\b[^>]*>[\s\S]*?<\/w:style>/g, (st) =>
    st.replace(/<w:rPr>([\s\S]*?)<\/w:rPr>/, (rpr, inner) => {
      if (/<w:color\b/.test(inner)) return rpr;
      const m = inner.match(/<w14:textFill>\s*<w14:solidFill>\s*<w14:srgbClr w14:val="([0-9A-Fa-f]{6})"/);
      if (!m) return rpr;
      const el = '<w:color w:val="' + m[1].toUpperCase() + '"/>';
      const later = inner.search(/<w:(?:spacing|w|kern|position|sz|szCs|highlight|u|effect|bdr|shd|fitText|vertAlign|rtl|cs|em|lang|eastAsianLayout|specVanish|oMath)\b|<w14:/);
      return "<w:rPr>" + (later === -1 ? inner + el : inner.slice(0, later) + el + inner.slice(later)) + "</w:rPr>";
    }));
}

// ListParagraph switches contextualSpacing on at the style level, so every
// list line (and the numbered Heading1 items based on it) lost its after
// spacing. Remove it from that one style; spacing is set per paragraph.
export function dropListContextualSpacing(styles) {
  return styles.replace(/<w:style\b[^>]*w:styleId="ListParagraph"[^>]*>[\s\S]*?<\/w:style>/,
    (st) => st.replace(/<w:contextualSpacing\b[^>]*\/>/g, ""));
}

export function normalizeProposalSpacing(xml, bulletNumId) {
  const paras = matchAll(PARA_RE, xml);
  // A paragraph inside a table cell (a cell needs at least one) is never dropped.
  const inTable = (pm) => { const pre = xml.slice(0, pm.index); return (pre.match(/<w:tbl>/g) || []).length > (pre.match(/<\/w:tbl>/g) || []).length; };
  const textOf = (p) => matchAll(RUN_RE, p).map((r) => runText(r[0])).join("").trim();
  let from = paras.findIndex((p) => textOf(p[0]).startsWith("Project Description:"));
  if (from === -1) from = paras.findIndex((p) => textOf(p[0]) === "INCLUDED SERVICES:");
  if (from === -1) return xml;
  const to = paras.findIndex((p, i) => i > from && textOf(p[0]) === "SCHEDULE OF HOURLY RATES");
  const kinds = paras.map((pm, i) => {
    const p = pm[0], t = textOf(p);
    if (/<w:sectPr|<w:drawing|<w:pict|<w:br w:type="page"/.test(p)) return "keep";
    if (SECTION_TITLES.includes(t) && /<w:pStyle w:val="Heading1"\/>/.test(p)) return "head";
    if (i < from || (to !== -1 && i > to)) return "keep";
    if (!t) return "blank";
    const style = (p.match(/<w:pStyle w:val="([^"]+)"\/>/) || [])[1] || "";
    const num = +((p.match(/<w:numId w:val="(\d+)"\/>/) || [])[1] || 0);
    if (style === "Heading2" && num) return "sub";
    const textRuns = matchAll(RUN_RE, p).map((r) => r[0]).filter((r) => runText(r).trim());
    if (t.length <= 90 && textRuns.length && textRuns.every((r) => /<w:b\/>|<w:b w:val="(?:1|true)"\/>/.test(r))) return "sub";
    if (num && (style !== "Heading1" || num === bulletNumId)) return "list:" + num;
    return "para";
  });
  // Blank paragraphs right above a section title (after the rate list, the
  // template has two above G.) go too, so every title sits 6pt below the
  // text before it.
  kinds.forEach((k, h) => {
    if (k !== "head" || h <= from) return;
    for (let j = h - 1; j > from && kinds[j] === "keep" && !textOf(paras[j][0]) &&
      !/<w:sectPr|<w:drawing|<w:pict|<w:br\b/.test(paras[j][0]) && !inTable(paras[j]); j--) kinds[j] = "blank";
  });
  let out = "", cursor = 0;
  paras.forEach((pm, i) => {
    out += xml.slice(cursor, pm.index);
    cursor = pm.index + pm[0].length;
    const k = kinds[i];
    let p = pm[0];
    if (k === "blank") return;
    if (k === "head") p = setKeepNext(setParaSpacing(p, SP.headBefore, SP.headAfter));
    else if (k === "sub") p = setKeepNext(setParaSpacing(p, 0, SP.sub));
    else if (k === "para") p = setParaSpacing(p, 0, SP.para);
    else if (k.startsWith("list:")) {
      let j = i + 1;
      while (j < kinds.length && kinds[j] === "blank") j++;
      p = setParaSpacing(p, 0, kinds[j] && kinds[j].startsWith("list:") ? SP.list : SP.para);
    }
    out += p;
  });
  return out + xml.slice(cursor);
}

function keepHeadingWithNext(xml, title) {
  for (const pm of matchAll(PARA_RE, xml)) {
    const para = pm[0];
    if (!/<w:pStyle w:val="Heading1"\/>/.test(para)) continue;
    if (matchAll(RUN_RE, para).map((r) => runText(r[0])).join("").trim() !== title) continue;
    return xml.slice(0, pm.index) + setKeepNext(para) + xml.slice(pm.index + para.length);
  }
  return xml;
}

function tightenHeading(xml, title) {
  for (const pm of matchAll(PARA_RE, xml)) {
    const para = pm[0];
    if (!/<w:pStyle w:val="Heading1"\/>/.test(para)) continue;
    if (matchAll(RUN_RE, para).map((r) => runText(r[0])).join("").trim() !== title) continue;
    return xml.slice(0, pm.index) + patchSpacing(para, { after: 0 }) + xml.slice(pm.index + para.length);
  }
  return xml;
}

/**
 * The fee block carries the tokenizer example's HARD-CODED figures (the
 * config's "fees are not tokenized" gap): "FORTY THOUSAND EIGHT HUNDRED …
 * $40,800.00" and four phase rows, all from the 212 Architects sample. Fill
 * them from the project's fee data, and set the chart to 10pt, the body size
 * (the template had it at 11).
 *
 * fees = { totalWords, totalAmount, feeType, rows: [{label, amount}],
 * alternates? }; amounts are pre-formatted WITHOUT the dollar sign — the "$"
 * lives in its own bookmarked run in the template and stays put.
 *
 * fees.alternates renders after the Total line: named, separately priced
 * alternates ({name, scope, amount, pricingNote}), one run-in paragraph
 * each. A priced alternate says "Add $X to the Basic Fee."; an unpriced one
 * falls back to its pricingNote (or "Priced upon request.") so a number the
 * PM has not set can never print as $0.
 */
export function expandFees(xml, fees) {
  if (!fees || !Array.isArray(fees.rows)) return { xml, found: false };
  const paras = matchAll(PARA_RE, xml);
  const textOf = (p) => matchAll(RUN_RE, p).map((r) => runText(r[0])).join("");
  const body10 = (p) => p.replace(/(<w:szC?s? w:val=")22("\/>)/g, "$120$2");

  // The template splits these lines across MANY runs ("Design " + "Manual",
  // the sentence in pieces), so writing into runs by POSITION interleaved
  // new text with old remnants. Instead, parse the paragraph's JOINED text
  // for the example values and swap them through replaceInParagraph, which
  // maps the character stream across run boundaries.
  const bfIdx = paras.findIndex((p) => textOf(p[0]).trim().startsWith("Basic Fee:"));
  if (bfIdx === -1) return { xml, found: false };
  const bfText = textOf(paras[bfIdx][0]);
  const mWords = bfText.match(/will be (.+?) \(/);
  const mAmt = bfText.match(/\(\$?\s*([\d,]+\.\d{2})\)/);
  const mType = bfText.match(/invoiced (.+?),/);
  if (!mWords || !mAmt) return { xml, found: false };
  let bf = paras[bfIdx][0];
  bf = replaceInParagraph(bf, mWords[1], xmlEscape(fees.totalWords));
  bf = replaceInParagraph(bf, mAmt[1], xmlEscape(fees.totalAmount));
  if (mType && fees.feeType && mType[1] !== fees.feeType) {
    bf = replaceInParagraph(bf, "invoiced " + mType[1], xmlEscape("invoiced " + fees.feeType));
  }

  // Phase rows: Default-styled money lines after Basic Fee, ending at the
  // bold "Total" line. Non-money paragraphs in the range (the rule above
  // Total) stay where they are.
  const isMoney = (p) => /<w:pStyle w:val="Default"\/>/.test(p) && /\$/.test(textOf(p));
  const rowIdx = [];
  let totalIdx = -1;
  for (let i = bfIdx + 1; i < paras.length; i++) {
    if (!isMoney(paras[i][0])) {
      // At most the spacer and the rule line sit inside the block; anything
      // further past the last row means the Total line is not where the
      // template put it, so leave the block alone.
      if (rowIdx.length && i - rowIdx[rowIdx.length - 1] > 3) break;
      continue;
    }
    if (textOf(paras[i][0]).trim().startsWith("Total")) { totalIdx = i; break; }
    rowIdx.push(i);
  }
  if (!rowIdx.length || totalIdx === -1) return { xml, found: false };

  const proto = paras[rowIdx[0]][0];
  const pm = textOf(proto).match(/^\s*(.*\S)\s*\$\s*([\d,]+\.\d{2})\s*$/);
  const tm = textOf(paras[totalIdx][0]).match(/([\d,]+\.\d{2})/);
  if (!pm || !tm) return { xml, found: false };
  const fillRow = (row) => body10(
    replaceInParagraph(replaceInParagraph(proto, pm[1], xmlEscape(row.label)), pm[2], xmlEscape(row.amount)));
  const total = body10(replaceInParagraph(paras[totalIdx][0], tm[1], xmlEscape(fees.totalAmount)));

  // Alternates follow the Total line as their own run-in paragraphs.
  let altXml = "";
  const alts = Array.isArray(fees.alternates) ? fees.alternates.filter((a) => a && (a.name || a.scope)) : [];
  if (alts.length) {
    const AP = (runs) => '<w:p><w:pPr><w:ind w:left="360"/></w:pPr>' + runs + "</w:p>";
    const bold = (t) => '<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">' + xmlEscape(t) + "</w:t></w:r>";
    const plain = (t) => '<w:r><w:t xml:space="preserve">' + xmlEscape(t) + "</w:t></w:r>";
    const sentence = (s) => {
      const t = String(s || "").trim();
      return t && !/[.!?]$/.test(t) ? t + "." : t;
    };
    altXml = AP("") + AP(
      bold("Alternates: ") +
      plain("The following alternates are offered as separately priced additions to the Basic Fee and may be accepted individually."));
    alts.forEach((a, i) => {
      const pricing = a.amount
        ? " Add $" + a.amount + " to the Basic Fee."
        : " " + (sentence(a.pricingNote) || "Priced upon request.");
      altXml += AP(
        bold("Alternate No. " + (i + 1) + (a.name ? " — " + a.name : "") + ": ") +
        plain((sentence(a.scope) + pricing).trim()));
    });
  }

  // Rebuild back-to-front so earlier indices stay valid.
  let out = xml;
  const splice = (p, repl) => { out = out.slice(0, p.index) + repl + out.slice(p.index + p[0].length); };
  splice(paras[totalIdx], total + altXml);
  for (let k = rowIdx.length - 1; k >= 1; k--) splice(paras[rowIdx[k]], "");
  splice(paras[rowIdx[0]], fees.rows.map(fillRow).join(""));
  splice(paras[bfIdx], bf);
  return { xml: out, found: true };
}

export async function buildDocx(
  arrayBuffer,
  { omit = [], fields = {}, listTokens = [], scopeHtml = "", scopeSections = {},
    paragraphs = {}, blank = [], termsHtml = "", rates = null, fees = null,
    headerLogo = null, letterParagraphs = [] } = {},
) {
  const parts = await unzip(arrayBuffer);
  const dec = new TextDecoder(), enc = new TextEncoder();
  let unfilled = [];
  let scopeBlocks = 0;
  let scopeNote = "";

  // Numbering repairs first: the document pass needs the freshly allocated
  // restart numIds while it clones the Assumptions and Attachment A blocks.
  let numFix = null;
  if (parts.has("word/numbering.xml") && parts.has("word/document.xml")) {
    numFix = prepareProposalNumbering(
      dec.decode(parts.get("word/numbering.xml")),
      dec.decode(parts.get("word/document.xml")));
    if (numFix) parts.set("word/numbering.xml", enc.encode(numFix.xml));
  }
  // Left-aligned body text is set per-paragraph below, but Heading2 (the
  // provisions layout) justifies at the STYLE level, so the style sheet
  // needs the same correction.
  if (parts.has("word/styles.xml")) {
    const st0 = dec.decode(parts.get("word/styles.xml"));
    const st = addTextFillColorFallback(dropListContextualSpacing(st0.split('<w:jc w:val="both"/>').join('<w:jc w:val="left"/>')));
    if (st !== st0) parts.set("word/styles.xml", enc.encode(st));
  }

  const logoHeaders = []; // header parts that got the logo, for their .rels
  for (const [name, bytes] of parts) {
    if (!isEditablePart(name)) continue;
    let xml = dec.decode(bytes);
    if (name === "[Content_Types].xml") {
      parts.set(name, enc.encode(xml.split(TEMPLATE_CT).join(DOCUMENT_CT)));
      continue;
    }
    // Page header: the stale "FPID:" line becomes [logo] [project name].
    if (/^word\/header\d*\.xml$/.test(name)) {
      const h = renderHeaderXml(xml, fields.PROJECT_NAME || "", !!headerLogo);
      if (h !== null) {
        xml = h;
        if (headerLogo) logoHeaders.push(name);
      }
    }
    // Old-office address and other stale chrome, wherever the template put it
    // (the footers carry the pre-move New York street).
    xml = replaceAll(xml, CHROME_FIX);
    if (name === "word/document.xml") {
      // keepInheritedHeaders first: the proposal page borrows the cover
      // letter's letterhead, and dropping the letter must not take it along.
      if (omit.length) xml = dropParts(keepInheritedHeaders(xml, omit), omit);
      // To:/Date: block: wrapped project names, blank line and a repeated
      // city under Location.
      {
        const t = tidyAddressBlock(xml, fields);
        xml = t.xml;
        if (t.location !== (fields.PROJECT_LOCATION || "")) fields = { ...fields, PROJECT_LOCATION: t.location };
      }
      // Dropping the attachment also drops the body's reference to it.
      if (omit.includes("terms")) {
        xml = removeHeading(xml, "TERMS AND CONDITIONS AS OUTLINED IN ATTACHMENT A.");
      }
      // Scope BEFORE token substitution: the prototypes carry the tokens, and
      // filling them first would leave nothing to clone.
      // Three independent sections, each with its own prototype pair. Keeping
      // them apart is what removes the heading guesswork: an Included box IS
      // the included list, so nothing has to be inferred from bold prefixes.
      // scopeHtml (single blob) still maps to Included, so a client that has
      // not been updated keeps working.
      const sections = {
        included: scopeSections.included || scopeHtml || "",
        additional: scopeSections.additional || "",
        excluded: scopeSections.excluded || "",
        assumptions: scopeSections.assumptions || "",
        provisions: scopeSections.provisions || "",
      };
      const anchors = {
        included: ["{{SCOPE_HEADING}}", "{{SCOPE_BODY}}"],
        additional: ["{{ADDITIONAL_HEADING}}", "{{ADDITIONAL_BODY}}"],
        excluded: ["{{EXCLUDED_HEADING}}", "{{EXCLUDED_BODY}}"],
        assumptions: ["{{ASSUMPTIONS_HEADING}}", "{{ASSUMPTIONS_BODY}}"],
        provisions: ["{{PROVISIONS_HEADING}}", "{{PROVISIONS_BODY}}"],
      };
      const notes = [];
      for (const [key, html] of Object.entries(sections)) {
        const [h, b] = anchors[key];
        let blocks = key === "provisions" ? provisionsHtmlToBlocks(html) : htmlToBlocks(html);
        // Same item arriving twice (clause picked in two draft lists, or
        // pasted twice) prints twice; drop text-identical repeats.
        if (key !== "provisions") blocks = dedupeBlocks(blocks);
        // Included: one numbered paragraph per service, body text only. The
        // trailing empty paragraph is the breathing room before ADDITIONAL
        // SERVICES — Heading1's own spacing is suppressed between paragraphs
        // of the same style (contextualSpacing via ListParagraph).
        if (key === "included" && blocks.length) {
          blocks = mergeItemBlocks(blocks);
        }
        // Excluded/Assumptions items auto-letter; a typed "1. " would double.
        if (key === "excluded" || key === "assumptions" || key === "additional") {
          blocks = blocks.map((x) => x.kind === "p" ? { ...x, text: stripEnum(x.text) } : x);
        }
        // Excluded and Additional open with a lead-in sentence (the library's
        // exc-preamble / add-preamble) above a bulleted list. The lead-in is
        // not an item: print it unnumbered at the section's text margin
        // instead of as item "a.". Additional's items letter on their own
        // counter, laid out like Excluded's. A box with no list items keeps
        // its paragraphs as they are (Excluded) or as plain text at the
        // section margin (Additional).
        if (key === "excluded" || key === "additional") {
          const firstItem = blocks.findIndex((x) => x.li);
          const intro = { numId: 0, ind: 'w:left="360"', tightTop: true };
          const item = key === "additional" && numFix && numFix.additionalNumId
            ? { numId: numFix.additionalNumId, ind: 'w:left="720" w:hanging="360"' } : null;
          blocks = blocks.map((x, i) => {
            if (x.kind !== "p" || !x.text.trim()) return x;
            if (firstItem === -1) return key === "additional" ? { ...x, ...intro } : x;
            if (i < firstItem) return { ...x, ...intro };
            return item ? { ...x, ...item } : x;
          });
        }
        // Assumptions: a sub-heading ("Open items requiring owner direction")
        // prints bold, stays with its first item, and the items under it
        // letter from a. again.
        if (key === "assumptions") {
          let group = -1;
          const ids = (numFix && numFix.assumptionsGroupNumIds) || [];
          blocks = blocks.map((x) => {
            if (x.kind === "h") { group++; return { ...x, bold: true, keepNext: true }; }
            if (group >= 0 && ids.length && x.text.trim()) return { ...x, numId: ids[Math.min(group, ids.length - 1)] };
            return x;
          });
        }
        const opts = {};
        if (key === "assumptions" && numFix) opts.bodyNumId = numFix.assumptionsNumId;
        if (key === "excluded" && numFix && numFix.excludedNumId) opts.bodyNumId = numFix.excludedNumId;
        if (key === "included" && numFix) opts.bulletNumId = numFix.bulletNumId;
        // The provisions preamble reads as intro text: pull it back to the
        // section margin and close the gap the first Heading2's
        // spacing-before opens under the E heading.
        if (key === "provisions" && blocks.length) {
          for (const bl of blocks) { if (bl.kind === "h") break; bl.indLeft = 360; }
          blocks[0].zeroBefore = true;
        }
        if (!html) {
          // An untouched section leaves its prototypes behind, which would
          // print as {{TOKENS}}. Blank them instead.
          xml = expandBlocks(xml, h, b, []).xml;
          continue;
        }
        if (!blocks.length) {
          notes.push(key + " is " + html.length + " chars but had no readable paragraphs");
          xml = expandBlocks(xml, h, b, []).xml;
          continue;
        }
        const r = expandBlocks(xml, h, b, blocks, opts);
        if (r.found) { xml = r.xml; scopeBlocks += blocks.length; }
        else notes.push(key + ": template is missing " + h + " (old copy cached?)");
      }
      // The section headings sit directly over their content; the style's
      // 12pt spacing-after read as a stray blank line under each.
      for (const t of ["ADDITIONAL SERVICES:", "EXCLUDED SERVICES:", "ASSUMPTIONS",
                       "PROPOSAL PROVISIONS", "FEES",
                       "TERMS AND CONDITIONS AS OUTLINED IN ATTACHMENT A."]) {
        xml = tightenHeading(xml, t);
      }
      // A section title must not end a page with its content on the next one
      // ("A. INCLUDED SERVICES:" stranded at the foot of the cover page).
      for (const t of ["INCLUDED SERVICES:", "ADDITIONAL SERVICES:", "EXCLUDED SERVICES:", "ASSUMPTIONS",
                       "PROPOSAL PROVISIONS", "FEES"]) {
        xml = keepHeadingWithNext(xml, t);
      }
      // House preference: body text left-aligned, not justified.
      xml = xml.split('<w:jc w:val="both"/>').join('<w:jc w:val="left"/>');
      // Attachment A. If the terms part was omitted the prototypes left with
      // it and there is nothing to do; if no terms were supplied, blank the
      // prototypes so no {{TERMS_*}} prints.
      if (!omit.includes("terms")) {
        const tb = termsHtml ? termsHtmlToBlocks(termsHtml) : [];
        const tOpts = { tightHeadings: true };
        if (numFix && numFix.termsNumId) tOpts.headingNumId = numFix.termsNumId;
        const tr = expandBlocks(xml, "{{TERMS_HEADING}}", "{{TERMS_BODY}}", tb, tOpts);
        if (tr.found) {
          xml = tr.xml;
          if (tb.length) scopeBlocks += tb.length;
          // With the items restarted at A, the attachment's own title should
          // not carry a letter of its own.
          if (tOpts.headingNumId) xml = unnumberHeading(xml, "TERMS AND CONDITIONS");
        } else if (termsHtml) {
          notes.push("terms: template is missing {{TERMS_HEADING}} (old copy cached?)");
        }
      }
      scopeNote = notes.join("; ");
      // Hourly-rate list: one two-column paragraph per pair, from project rates.
      if (rates) xml = expandRatePairs(xml, rates).xml;
      // Fee page: real figures over the template's hard-coded example.
      if (fees) {
        const fr = expandFees(xml, fees);
        if (fr.found) xml = fr.xml;
        else notes.push("fees: the template's Basic Fee/Total block was not found, example figures left in place");
        scopeNote = notes.join("; ");
      }
      // Multi-paragraph fields, also before token substitution.
      for (const [tok, html] of Object.entries(paragraphs)) {
        let blocks = htmlToBlocks(html);
        // The first block lands inline after the field's label, so a leading
        // heading ("Project Understanding") read as stray words there — drop
        // it. And a blank line between paragraphs, which the boxes' HTML
        // margins provided on screen but nothing provided in Word.
        while (blocks.length && blocks[0].kind === "h") blocks.shift();
        // The gap between paragraphs is spacing (normalizeProposalSpacing),
        // not blank paragraphs.
        if (blocks.length) xml = expandParagraph(xml, "{{" + tok + "}}", blocks).xml;
      }
      // The template's example client survives UNTOKENIZED in one spot: the
      // Accepted By line says "212 ARCHITECTS" in caps, which the tokenizer
      // config only matched in mixed case. Repair it here so proposals off
      // the currently-published template name the real client. Swapped at
      // the text-node level, NOT via replaceAll: that line is one run whose
      // two <w:t> sit either side of the column tab, and a run-level rewrite
      // would pull both firms onto the left of it.
      if (fields.CLIENT_FIRM) {
        const firm = xmlEscape(fields.CLIENT_FIRM);
        xml = xml.replace(/>(?:212 ARCHITECTS|212 Architects)</g, ">" + firm + "<");
      }
      // The Presented By block's signer is typed into the template, not a
      // token: every proposal was signed by the CEO whoever sent it. Swap the
      // two text nodes (name, title) for SETTY_SIGNER / SETTY_SIGNER_TITLE,
      // only after "Presented By", at the text-node level like the line above.
      xml = replacePresentedBySigner(xml, fields.SETTY_SIGNER, fields.SETTY_SIGNER_TITLE);
      // One spacing rule for the proposal page (see normalizeProposalSpacing).
      xml = normalizeProposalSpacing(xml, numFix ? numFix.bulletNumId : 0);
      // Last: strip the template's trailing blank paragraphs, page break and
      // empty final section — otherwise every proposal ends on blank pages.
      xml = replaceLetterBody(xml, letterParagraphs);
      xml = dropSignaturePlaceholder(xml);
      xml = fixSignatureTitleLine(xml);
      xml = dropPageBreakBeforeSectionBreak(xml);
      xml = trimTrailingBlanks(xml);
    }
    if (blank.length) {
      const gone = {};
      for (const tok of blank) { gone["{{" + tok + "}} "] = ""; gone["{{" + tok + "}}"] = ""; }
      xml = replaceAll(xml, gone);
    }
    const r = renderDocumentXml(xml, fields, { listTokens });
    if (name === "word/document.xml") unfilled = r.unfilled;
    parts.set(name, enc.encode(r.xml));
  }
  // Header logo: the image part, each logo-bearing header's relationships,
  // and a png content-type default (the tokenized template ships no media,
  // so none of the three can be assumed present).
  if (headerLogo && logoHeaders.length) {
    parts.set("word/media/settylogo.png", headerLogo instanceof Uint8Array ? headerLogo : new Uint8Array(headerLogo));
    for (const h of logoHeaders) {
      const relsName = h.replace(/^word\//, "word/_rels/") + ".rels";
      const prev = parts.has(relsName) ? dec.decode(parts.get(relsName)) : "";
      parts.set(relsName, enc.encode(addLogoRel(prev)));
    }
    const ctName = "[Content_Types].xml";
    const ct = dec.decode(parts.get(ctName));
    if (!/Extension="png"/.test(ct)) {
      parts.set(ctName, enc.encode(ct.replace("</Types>", '<Default Extension="png" ContentType="image/png"/></Types>')));
    }
  }
  return { bytes: await zip(parts), unfilled, scopeBlocks, scopeNote };
}
