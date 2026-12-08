// Who is waiting on whom, from a project's filed email log.
//
// Why this exists: asked "has counsel replied?", a session read the emails
// FROM counsel, saw a steady run of replies, and answered that counsel
// "responds, then waits on Setty". The log said the opposite: after his last
// filed reply Setty had sent him four emails (five in the mailbox) and none
// had been answered. Nothing in the tool answers pointed at the gap, and
// reading only one side of a correspondence hides it. So the connector works
// it out and says it:
//
//   waitingOnThem  people outside Setty who were sent an email (To, not cc)
//                  and have sent nothing filed since
//   waitingOnUs    people outside Setty who emailed Setty (Setty in To) and
//                  have had no filed email from Setty since
//
// The log only holds what was filed with the Outlook add-in, so a reply left
// in a mailbox makes someone look silent when they are not. Every answer
// carries REPLIES_NOTE so the caller checks the mailbox before saying so.
//
// Pure (rows and the clock are passed in), so the tests run the shipped code.

export type EmailHeader = {
  record_id?: string | null;
  email_date?: string | null;
  direction?: string | null;
  from_name?: string | null;
  from_address?: string | null;
  to_addresses?: string | null;
  cc_addresses?: string | null;
  subject?: string | null;
};

export const REPLIES_NOTE =
  "Worked out from FILED emails only (the Outlook add-in). A reply that was never filed makes someone look " +
  "unresponsive when they are not: before telling the user someone has not answered, check the mailbox for a " +
  "reply after lastHeardFrom, and say which source you checked. Only To recipients count as asked; people " +
  "on cc are not expected to answer. Automatic replies and calendar responses are ignored.";

const ADDRESS_RE = /[a-z0-9._%+'-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/gi;
const AUTOMATED_SENDER_RE = /^(no-?reply|do-?not-?reply|notifications?|mailer-daemon|postmaster)@/i;
const AUTOMATED_SUBJECT_RE = /^\s*(automatic reply|auto(matic)?[- ]?reply|out of (the )?office|undeliverable|delivery (status )?notification|accepted:|declined:|tentative:|read:)/i;

/** Every email address in a header field, lowercased, in order, no repeats. */
export function addressesIn(field: unknown): string[] {
  const found = String(field ?? "").match(ADDRESS_RE) ?? [];
  return [...new Set(found.map((a) => a.toLowerCase()))];
}

/** setty.com and its subdomains (pms.setty.com). */
export function isInternalAddress(addr: string, domains: string[] = ["setty.com"]): boolean {
  const d = String(addr).toLowerCase().split("@")[1] ?? "";
  return domains.some((x) => d === x || d.endsWith("." + x));
}

function isAutomated(r: EmailHeader): boolean {
  return AUTOMATED_SENDER_RE.test(String(r.from_address ?? "")) || AUTOMATED_SUBJECT_RE.test(String(r.subject ?? ""));
}

function time(r: EmailHeader): number {
  const t = Date.parse(String(r.email_date ?? ""));
  return Number.isFinite(t) ? t : NaN;
}

const normApostrophes = (s: string) => s.replace(/[\u2018\u2019\u02bc`´]/g, "'");

/**
 * The words of a person's name worth matching: lowercased, curly apostrophes
 * made straight, initials ("J.") and one-letter words dropped. "Kevin O'Neill"
 * then matches "Kevin J. O'Neill" and "O’Neill, Kevin".
 */
export function nameTokens(name: string): string[] {
  return normApostrophes(String(name ?? "").toLowerCase())
    .split(/[\s,;<>()"]+/)
    .map((t) => t.replace(/^[.'-]+|[.'-]+$/g, ""))
    .filter((t) => t.length > 1);
}

export function nameMatches(fromName: unknown, tokens: string[]): boolean {
  if (!tokens.length) return false;
  const have = new Set(nameTokens(String(fromName ?? "")));
  return tokens.every((t) => have.has(t));
}

/**
 * The addresses a person writes from, found by name in the rows given. An
 * email sent TO someone usually carries only the bare address, so a name
 * search alone misses everything the person was sent; resolve the name to
 * addresses first and match those.
 */
export function addressesForName(rows: EmailHeader[], name: string): string[] {
  const tokens = nameTokens(name);
  const out = new Set<string>();
  for (const r of rows) {
    if (!nameMatches(r.from_name, tokens)) continue;
    for (const a of addressesIn(r.from_address)) out.add(a);
  }
  return [...out];
}

/** Does the email come from, or go To/cc, any of these addresses? */
export function involves(r: EmailHeader, addrs: string[]): boolean {
  if (!addrs.length) return false;
  const all = new Set([...addressesIn(r.from_address), ...addressesIn(r.to_addresses), ...addressesIn(r.cc_addresses)]);
  return addrs.some((a) => all.has(a.toLowerCase()));
}

type Brief = { recordId: string | null; date: string | null; from: string | null; subject: string | null };
const brief = (r: EmailHeader): Brief => ({
  recordId: r.record_id ?? null, date: r.email_date ?? null,
  from: r.from_name || r.from_address || null, subject: r.subject ?? null,
});
const DAY = 86_400_000;
const days = (from: number, now: number) => Math.max(0, Math.floor((now - from) / DAY));

export type WaitingOnThem = {
  name: string; address: string; lastHeardFrom: string | null;
  unansweredSince: string | null; daysWaiting: number; emailsSent: number; emails: Brief[];
};
export type WaitingOnUs = {
  name: string; address: string; receivedAt: string | null; daysWaiting: number; emailsReceived: number; emails: Brief[];
};
export type ReplyStatus = { waitingOnThem: WaitingOnThem[]; waitingOnUs: WaitingOnUs[] };

export type ReplyOptions = {
  now?: number;
  /** Asked less than this many days ago is not "waiting" yet (default 3). */
  minDaysWaiting?: number;
  /** A gap whose newest email is older than this is a dead thread (default 180). */
  staleAfterDays?: number;
  /** Only these people (addresses); default everyone outside Setty. */
  only?: string[];
  internalDomains?: string[];
  /** At most this many people per list (default 10). */
  max?: number;
};

export function replyStatus(rows: EmailHeader[], opts: ReplyOptions = {}): ReplyStatus {
  const now = opts.now ?? Date.now();
  const minDays = opts.minDaysWaiting ?? 3;
  const staleMs = (opts.staleAfterDays ?? 180) * DAY;
  const max = opts.max ?? 10;
  const domains = opts.internalDomains ?? ["setty.com"];
  const only = opts.only?.length ? new Set(opts.only.map((a) => a.toLowerCase())) : null;
  const internal = (a: string) => isInternalAddress(a, domains);
  const wanted = (a: string) => !internal(a) && !AUTOMATED_SENDER_RE.test(a) && (!only || only.has(a));

  const dated = rows.filter((r) => Number.isFinite(time(r)) && !isAutomated(r)).sort((a, b) => time(a) - time(b));

  // Last email FROM each address (to anyone: a reply that cc's Setty counts),
  // last email from Setty To-or-cc each address, and each person's name.
  const lastFrom = new Map<string, number>();
  const lastSettyTo = new Map<string, number>();
  const nameOf = new Map<string, string>();
  for (const r of dated) {
    const t = time(r);
    const from = addressesIn(r.from_address)[0];
    if (!from) continue;
    lastFrom.set(from, t);
    if (r.from_name && String(r.from_name).trim()) nameOf.set(from, String(r.from_name).trim());
    if (internal(from)) for (const a of [...addressesIn(r.to_addresses), ...addressesIn(r.cc_addresses)]) lastSettyTo.set(a, t);
  }

  // Waiting on them: Setty emails with the person in To, after their last email.
  const sentTo = new Map<string, EmailHeader[]>();
  for (const r of dated) {
    const from = addressesIn(r.from_address)[0];
    if (!from || !internal(from)) continue;
    for (const a of addressesIn(r.to_addresses)) {
      if (!wanted(a)) continue;
      if (time(r) <= (lastFrom.get(a) ?? -Infinity)) continue;
      (sentTo.get(a) ?? sentTo.set(a, []).get(a)!).push(r);
    }
  }
  const waitingOnThem: WaitingOnThem[] = [];
  for (const [a, list] of sentTo) {
    const first = time(list[0]), newest = time(list[list.length - 1]);
    if (days(first, now) < minDays || now - newest > staleMs) continue;
    const heard = lastFrom.get(a);
    waitingOnThem.push({
      name: nameOf.get(a) ?? a, address: a,
      lastHeardFrom: heard !== undefined ? new Date(heard).toISOString() : null,
      unansweredSince: list[0].email_date ?? null, daysWaiting: days(first, now),
      emailsSent: list.length, emails: list.slice(-6).reverse().map(brief),
    });
  }

  // Waiting on us: emails from the person with Setty in To, after Setty's
  // last email to them.
  const received = new Map<string, EmailHeader[]>();
  for (const r of dated) {
    const from = addressesIn(r.from_address)[0];
    if (!from || !wanted(from)) continue;
    if (!addressesIn(r.to_addresses).some(internal)) continue;
    if (time(r) <= (lastSettyTo.get(from) ?? -Infinity)) continue;
    (received.get(from) ?? received.set(from, []).get(from)!).push(r);
  }
  const waitingOnUs: WaitingOnUs[] = [];
  for (const [a, list] of received) {
    const first = time(list[0]), newest = time(list[list.length - 1]);
    if (now - newest > staleMs) continue;
    waitingOnUs.push({
      name: nameOf.get(a) ?? a, address: a, receivedAt: list[0].email_date ?? null,
      daysWaiting: days(first, now), emailsReceived: list.length, emails: list.slice(-6).reverse().map(brief),
    });
  }

  waitingOnThem.sort((x, y) => y.daysWaiting - x.daysWaiting || y.emailsSent - x.emailsSent);
  waitingOnUs.sort((x, y) => y.daysWaiting - x.daysWaiting);
  return { waitingOnThem: waitingOnThem.slice(0, max), waitingOnUs: waitingOnUs.slice(0, max) };
}

/** The block a tool answer carries, or null when nobody is waiting. */
export function unansweredBlock(status: ReplyStatus): Record<string, unknown> | null {
  if (!status.waitingOnThem.length && !status.waitingOnUs.length) return null;
  return {
    ...(status.waitingOnThem.length ? { waitingOnThem: status.waitingOnThem } : {}),
    ...(status.waitingOnUs.length ? { waitingOnUs: status.waitingOnUs } : {}),
    note: REPLIES_NOTE,
  };
}

/** The PostgREST or=() filter for emails from, to or cc'ing these addresses. */
export function participantOrFilter(addrs: string[]): string | null {
  const clean = addrs.map((a) => a.toLowerCase().replace(/[^a-z0-9._+'@-]/g, "")).filter((a) => a.includes("@"));
  if (!clean.length) return null;
  return "(" + clean.flatMap((a) => [
    `from_address.ilike.*${a}*`, `to_addresses.ilike.*${a}*`, `cc_addresses.ilike.*${a}*`,
  ]).join(",") + ")";
}

/** ilike patterns that find a name in from_name: one per word, apostrophes wild. */
export function nameIlikePatterns(name: string): string[] {
  return nameTokens(name).map((t) => "*" + t.replace(/'/g, "*").replace(/[(),"\\]/g, "") + "*");
}
