// Inline replies: sentences a person typed INTO the quoted copy of an earlier
// email ("responses in red below"), found by comparing the quoted copy with
// the filed original of that message.
//
// Why: filed bodies are plain text, so an answer typed inline reads as if the
// quoted sender wrote it. The colour does not help: on 2026-12-08 a reply
// announced as "responses in red below" (Vestacy, SAPX266031.00) carried no
// colour at all in the stored HTML. Comparing with the original works whatever
// the formatting, provided the original is filed too.
//
// Pure functions only (no fetch, no Deno), so the tests run under plain node.
// read_email in index.ts does the database lookups and calls these.

export type QuotedHeader = {
  /** Offset of the "From:" line in the body. */
  start: number;
  /** Offset just past the header block (after Subject:, or the last header line). */
  end: number;
  fromName: string;
  fromAddress: string;
  sentText: string;
  /** Parsed Sent: time, or null when it cannot be read. Time zone unknown. */
  sent: Date | null;
  subject: string;
};

export type QuotedSection = QuotedHeader & {
  /** The quoted message's own text: from the end of its header to the next header. */
  text: string;
  /** 1 = the message being replied to, 2 = the one it quoted, and so on. */
  level: number;
};

export type InlineReply = {
  /** Who most likely typed the sentences: the sender of the message that quoted this one. */
  by: string;
  byAddress: string;
  /** The quoted message the sentences were typed into. */
  insertedInto: { from: string; sent: string; level: number };
  sentences: string[];
};

// "From: Name <addr>" (address optional, Outlook pads "< addr >") then "Sent:"
// on the next line. Outlook desktop, OWA and new Outlook all quote this way.
const HEADER_RE =
  /(^|\n)[ \t]*From:[ \t]*([^\n<]*?)[ \t]*(?:<[ \t]*([^\s<>]+@[^\s<>]+)[ \t]*>)?[ \t]*\n[ \t]*(?:Sent|Date):[ \t]*([^\n]+)\n((?:[ \t]*(?:To|Cc|Bcc|Subject|Importance):[^\n]*\n?)*)/gi;

export function parseSentDate(s: string): Date | null {
  const t = String(s || "")
    .replace(/^[A-Za-z]+,\s*/, "")      // weekday
    .replace(/\s+at\s+/i, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!t) return null;
  const d = new Date(t);
  return isNaN(d.getTime()) ? null : d;
}

export function quotedHeaders(body: string): QuotedHeader[] {
  const out: QuotedHeader[] = [];
  const text = String(body || "");
  HEADER_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = HEADER_RE.exec(text))) {
    const start = m.index + m[1].length;
    const rest = m[5] || "";
    const subj = /Subject:[ \t]*([^\n]*)/i.exec(rest);
    out.push({
      start,
      end: m.index + m[0].length,
      fromName: (m[2] || "").replace(/^['"]|['"]$/g, "").trim(),
      fromAddress: (m[3] || "").trim().toLowerCase(),
      sentText: (m[4] || "").trim(),
      sent: parseSentDate(m[4] || ""),
      subject: subj ? subj[1].trim() : "",
    });
  }
  return out;
}

/** The text a message itself says, before the first quoted header. */
export function ownText(body: string): string {
  const h = quotedHeaders(body);
  return h.length ? String(body).slice(0, h[0].start) : String(body || "");
}

export function quotedSections(body: string, maxLevels = 6): QuotedSection[] {
  const h = quotedHeaders(body);
  return h.slice(0, maxLevels).map((x, i) => ({
    ...x,
    level: i + 1,
    text: String(body).slice(x.end, i + 1 < h.length ? h[i + 1].start : undefined),
  }));
}

// Lines mail systems add on their own: external-sender banners, "you don't
// often get email from" notices. Never a person's reply.
const BANNER_RE = [
  /^external\b/i,
  /originated from outside/i,
  /do not click links or open attachments/i,
  /don'?t often get email from/i,
  /learn why this is important/i,
  /^this (e-?mail|message) was sent from/i,
  /^caution\b/i,
  /^\[?external\]?/i,
  /safelinks\.protection/i,
];

function norm(s: string): string {
  return String(s || "")
    .toLowerCase()
    .replace(/[‘’‚′]/g, "'")
    .replace(/[“”„″]/g, '"')
    .replace(/[^a-z0-9']+/g, " ")
    .trim();
}

function words(s: string): string[] {
  return norm(s).split(" ").filter(Boolean);
}

export function sentencesOf(text: string): string[] {
  return String(text || "")
    .split(/\n+/)
    .flatMap((line) => line.split(/(?<=[.?!])\s+(?=[A-Z0-9"'(“])/))
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

function looksLikeNoise(s: string): boolean {
  if (BANNER_RE.some((re) => re.test(s))) return true;
  if (/\S+@\S+\.\S+/.test(s)) return true;                 // signature / address line
  if ((s.match(/\d/g) || []).length >= 7 && words(s).length < 12) return true; // phone line
  if (/^(thanks|thank you|regards|best|sincerely)\b/i.test(s) && words(s).length <= 4) return true;
  return false;
}

/**
 * Sentences present in the quoted copy but not in the original message's own
 * text. A sentence counts as present when its normalised text is in the
 * original, or when nearly all of its 3-word runs are (rewrapped lines).
 */
export function insertedSentences(quotedText: string, originalText: string, minWords = 4): string[] {
  const orig = " " + norm(originalText) + " ";
  const origW = orig.trim().split(" ");
  const grams = new Set<string>();
  for (let i = 0; i + 2 < origW.length; i++) grams.add(origW[i] + " " + origW[i + 1] + " " + origW[i + 2]);
  const out: string[] = [];
  for (const s of sentencesOf(quotedText)) {
    const w = words(s);
    if (w.length < minWords || looksLikeNoise(s)) continue;
    if (orig.includes(" " + w.join(" ") + " ")) continue;
    let hit = 0, total = 0;
    for (let i = 0; i + 2 < w.length; i++) { total++; if (grams.has(w[i] + " " + w[i + 1] + " " + w[i + 2])) hit++; }
    if (total > 0 && hit / total >= 0.85) continue;
    out.push(s);
  }
  return out;
}

export type FiledCandidate = {
  record_id: string;
  from_name?: string | null;
  from_address?: string | null;
  email_date?: string | null;
  subject?: string | null;
  body?: string;
};

const WINDOW_MS = 36 * 3600 * 1000; // Sent: has no time zone; allow for it

function sameSubject(a: string, b: string): boolean {
  const strip = (s: string) => norm(String(s || "").replace(/^\s*((re|fw|fwd)\s*:\s*|\[external\]\s*)+/gi, ""));
  const x = strip(a), y = strip(b);
  return !x || !y || x === y || x.includes(y) || y.includes(x);
}

/** The filed email that is the original of a quoted header, or null. */
export function pickOriginal(h: QuotedHeader, candidates: FiledCandidate[]): FiledCandidate | null {
  const name = norm(h.fromName);
  let best: FiledCandidate | null = null, bestGap = Infinity;
  for (const c of candidates) {
    const addr = String(c.from_address || "").toLowerCase();
    const byAddr = h.fromAddress && addr === h.fromAddress;
    const byName = !h.fromAddress && name && norm(c.from_name || "") === name;
    if (!byAddr && !byName) continue;
    if (!sameSubject(h.subject, c.subject || "")) continue;
    const t = c.email_date ? new Date(c.email_date).getTime() : NaN;
    if (!h.sent || isNaN(t)) continue;
    const gap = Math.abs(t - h.sent.getTime());
    if (gap <= WINDOW_MS && gap < bestGap) { best = c; bestGap = gap; }
  }
  return best;
}

/**
 * Compare every quoted section that has a filed original. `self` is the email
 * being read (its sender typed into section 1); each deeper section is
 * attributed to the sender of the section above it.
 */
export function findInlineReplies(
  self: { from_name?: string | null; from_address?: string | null; body: string },
  originals: Map<number, FiledCandidate | null>,
): { replies: InlineReply[]; notChecked: string[] } {
  const sections = quotedSections(self.body);
  const replies: InlineReply[] = [];
  const notChecked: string[] = [];
  sections.forEach((sec, i) => {
    const label = `${sec.fromName || sec.fromAddress || "unknown sender"}, ${sec.sentText}`;
    const orig = originals.get(sec.level);
    if (!orig || !orig.body) { notChecked.push(label); return; }
    const added = insertedSentences(sec.text, ownText(orig.body));
    if (!added.length) return;
    const above = i === 0
      ? { name: String(self.from_name || ""), addr: String(self.from_address || "") }
      : { name: sections[i - 1].fromName, addr: sections[i - 1].fromAddress };
    replies.push({
      by: above.name || above.addr,
      byAddress: above.addr,
      insertedInto: { from: sec.fromName || sec.fromAddress, sent: sec.sentText, level: sec.level },
      sentences: added,
    });
  });
  return { replies, notChecked };
}

export const INLINE_REPLIES_NOTE =
  "inlineReplies lists sentences found in the quoted copy of an earlier message that are NOT in that message's filed " +
  "original: someone typed them into the quote (\"responses in red below\"). In `body` or `thread` they read as if the quoted " +
  "sender wrote them; attribute them to `by` instead, with the date of the message `by` sent. `by` is the sender of " +
  "the message that quoted it, which is almost always right; for a deeply nested quote, confirm before relying on it. " +
  "quotedNotChecked names quoted messages whose original is not filed, so inline replies in them cannot be detected.";
