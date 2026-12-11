// A filed email body split into the messages it is made of, each with its own
// author.
//
// Why: a filed reply carries the whole chain under it as plain text. read_email
// used to return that as one string cut at 5,000 characters, under the filed
// row's sender. On the SUNY Upstate North Wing Fan job (SAPX216001.01) 120 of
// 328 filed emails ran past the cut, carrying about ten quoted messages each,
// so a session saw the first three or four and never learned the rest existed.
// It also credited words to the wrong person: in one internal forward from
// Sara, the client's "We accept this fee" sat four messages down and read as
// hers.
//
// splitThread gives each message its own from / sent / text, newest first, caps
// each message rather than the whole body, and still lists the headers of the
// messages whose text does not fit, so the caller knows they are there.
//
// Only Outlook's "From: / Sent:" quoting is recognised (quotedHeaders in
// inlineReplies.ts). Gmail-style "On <date>, <name> wrote:" chains stay inside
// the message that quotes them.
//
// Pure (no fetch, no Deno), so the tests run the shipped code under node.

import { quotedHeaders } from "./inlineReplies.ts";

export type ThreadMessage = {
  /** 0 = what the filed email itself says; 1 = the message it replied to; and so on. */
  position: number;
  from: string;
  fromAddress: string;
  /** As written in the quoted header (time zone unknown); the row's date for position 0. */
  sent: string;
  subject: string;
  /** Absent when the message did not fit (textOmitted). */
  text?: string;
  /** The text was cut at the per-message limit. */
  truncated?: boolean;
  /** The text was left out because the total budget ran out; the header is still listed. */
  textOmitted?: boolean;
};

export type SplitOptions = {
  /** Characters kept per message. */
  perMessage?: number;
  /** Characters of text across all messages; later messages keep only their header. */
  total?: number;
  /** Messages listed at all (headers included). */
  maxMessages?: number;
};

export type SplitThread = {
  messages: ThreadMessage[];
  /** Messages past maxMessages, not listed at all. */
  notListed: number;
};

export const THREAD_NOTE =
  "thread splits this email into the messages it quotes, newest first. Each message's words belong to ITS " +
  "`from`; the filed email's sender wrote only position 0. Attribute every statement, decision or approval to " +
  "the message it appears in, not to the email's sender. A message marked textOmitted did not fit: it is often " +
  "filed on its own, so find it with search_emails (its sender and date) and read_email it.";

// The Proofpoint/"[EXTERNAL]" preview: a whole message flattened onto one line,
// headers included ("... From: Adam Storm <x@ y. edu> Sent: Wednesday ..."),
// printed above the real text. It repeats what follows and carries a stray
// From/Sent pair, so it is dropped.
const FLATTENED_PREVIEW_RE = /\bFrom:\s.{0,120}\bSent:\s/i;

/** Tidy one message's text: drop flattened previews, trim lines, collapse blank runs. */
export function cleanMessageText(text: string): string {
  return String(text || "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .filter((line) => !(line.length > 120 && FLATTENED_PREVIEW_RE.test(line)))
    .map((line) => line.replace(/[ \t ]+$/g, ""))
    .join("\n")
    .replace(/\n[ \t ]*(?:\n[ \t ]*){2,}/g, "\n\n")
    .trim();
}

export function splitThread(
  body: string,
  top: { from?: string | null; fromAddress?: string | null; date?: string | null; subject?: string | null },
  opts: SplitOptions = {},
): SplitThread {
  const perMessage = opts.perMessage ?? 3000;
  const total = opts.total ?? 20000;
  const maxMessages = opts.maxMessages ?? 40;
  const text = String(body || "");
  const headers = quotedHeaders(text);

  type Raw = Omit<ThreadMessage, "text"> & { body: string };
  const raw: Raw[] = [];
  raw.push({
    position: 0,
    from: String(top.from || top.fromAddress || ""),
    fromAddress: String(top.fromAddress || "").toLowerCase(),
    sent: String(top.date || ""),
    subject: String(top.subject || ""),
    body: headers.length ? text.slice(0, headers[0].start) : text,
  });
  headers.forEach((h, i) => {
    raw.push({
      position: i + 1,
      from: h.fromName || h.fromAddress,
      fromAddress: h.fromAddress,
      sent: h.sentText,
      subject: h.subject,
      body: text.slice(h.end, i + 1 < headers.length ? headers[i + 1].start : undefined),
    });
  });

  let budget = total;
  const messages: ThreadMessage[] = [];
  for (const m of raw.slice(0, maxMessages)) {
    const { body: own, ...head } = m;
    const clean = cleanMessageText(own);
    const out: ThreadMessage = { ...head };
    if (budget <= 0) {
      out.textOmitted = true;
    } else {
      const limit = Math.min(perMessage, budget);
      if (clean.length > limit) {
        out.text = clean.slice(0, limit) + " …";
        out.truncated = true;
      } else {
        out.text = clean;
      }
      budget -= Math.min(clean.length, limit);
    }
    messages.push(out);
  }
  return { messages, notListed: Math.max(0, raw.length - maxMessages) };
}

/**
 * For lists of many emails (summarize_project_emails): what the email itself
 * says, and who it quotes, without repeating the quoted chain in every row.
 */
export function ownTextAndQuotes(body: string, maxChars = 3000): {
  text: string;
  truncated: boolean;
  quotes: { from: string; sent: string }[];
} {
  const text = String(body || "");
  const headers = quotedHeaders(text);
  const own = cleanMessageText(headers.length ? text.slice(0, headers[0].start) : text);
  return {
    text: own.length > maxChars ? own.slice(0, maxChars) + " …" : own,
    truncated: own.length > maxChars,
    quotes: headers.map((h) => ({ from: h.fromName || h.fromAddress, sent: h.sentText })),
  };
}
