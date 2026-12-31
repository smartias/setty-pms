// Finding one RFI or submittal in a project's log by the number a person
// gives. People do not type the number the way the log stores it: "011" for
// "RFI-011", "19" for "019", "232216-1.0" for "23 22 16-1.0". An exact string
// compare turned each of those into "No rfi ... on project" (about half of the
// lookup errors in the 30 days to 2026-11-24; the rest were items never logged).
//
// Order: the exact number, then the item's id, then the number written another
// way. A format match is taken only when it fits ONE live item; several
// (the log holds "012" and "RFI-012" as two items) come back as candidates so
// the caller asks, and a miss lists the nearest numbers in the log.
import { rfiNumberKey } from "./primeCa.js";

export type CaType = "rfi" | "submittal";
export type CaMatch = {
  item: any | null;
  matchedBy: "number" | "id" | "format" | null;
  // Several items fit the number written another way (item is null).
  candidates: string[];
  // Nothing fit: the closest numbers in the log, for the error message.
  similar: string[];
};

const SIMILAR_MAX = 8;

// One comparable key per log number. RFIs use the PMS's own rule
// (primeCa.js rfiNumberKey: "RFI-012", "012", "#12" → "12"). Submittals are
// spec-section numbers: spaces and a SUB-/Submittal prefix are dropped and
// leading zeros inside a part are ignored ("23 05 23-001-0" → "230523-1-0").
export function caNumberKey(type: CaType, s: unknown): string {
  if (type === "rfi") return rfiNumberKey(s);
  let t = String(s == null ? "" : s).trim().toUpperCase().replace(/^#\s*/, "");
  t = t.replace(/\bSUB(?:MITTAL)?\b\s*[-#:]?\s*/g, "").replace(/\s+/g, "").replace(/^-+|-+$/g, "");
  return t.replace(/(^|[^\d.])0+(\d)/g, "$1$2");
}

const isVoid = (x: any) => x && x.status === "Void";

// The submittal key with dots and dashes treated alike: "230529-1.1" and
// "230529-1-1" are one number.
export function submittalSepKey(s: unknown): string {
  return caNumberKey("submittal", s).replace(/[.\-]+/g, "-");
}
// The submittal key without its revision: the last part, when the number has
// three or more ("78413-13-0" → "78413-13"). Two-part numbers are left alone:
// there the last part is the sequence, not a revision.
export function submittalBaseKey(s: unknown): string | null {
  const parts = submittalSepKey(s).split("-");
  return parts.length >= 3 ? parts.slice(0, -1).join("-") : null;
}

export function findCaItemLoose(arr: any[], number: unknown, type: CaType): CaMatch {
  const list = Array.isArray(arr) ? arr : [];
  const asked = String(number == null ? "" : number).trim();
  const none: CaMatch = { item: null, matchedBy: null, candidates: [], similar: [] };
  if (!asked) return none;
  const byNumber = list.find((x) => String(x?.number) === asked);
  if (byNumber) return { ...none, item: byNumber, matchedBy: "number" };
  const byId = list.find((x) => x?.id != null && String(x.id) === asked);
  if (byId) return { ...none, item: byId, matchedBy: "id" };

  const key = caNumberKey(type, asked);
  if (key && /\d/.test(key)) {
    const same = list.filter((x) => x?.number != null && caNumberKey(type, x.number) === key);
    // A voided twin is how a person clears a duplicate; it does not make the
    // live item ambiguous.
    const live = same.filter((x) => !isVoid(x));
    const pool = live.length ? live : same;
    if (pool.length === 1) return { ...none, item: pool[0], matchedBy: "format" };
    if (pool.length > 1) return { ...none, candidates: pool.map((x) => String(x.number)) };
  }
  // Two more spellings, seen in the misses of 2026-12 (caPacket telemetry):
  // "23 05 29-1.1" for "230529-001-1" (dot for dash), and "078413-013" for
  // "078413-013-0" (the revision left off). Same one-item rule as above.
  if (type === "submittal" && key && /\d/.test(key)) {
    const sep = submittalSepKey(asked);
    const pick = (pred: (x: any) => boolean): CaMatch | null => {
      const same = list.filter((x) => x?.number != null && pred(x));
      const live = same.filter((x) => !isVoid(x));
      const pool = live.length ? live : same;
      if (pool.length === 1) return { ...none, item: pool[0], matchedBy: "format" };
      if (pool.length > 1) return { ...none, candidates: pool.map((x) => String(x.number)) };
      return null;
    };
    const bySep = pick((x) => submittalSepKey(x.number) === sep);
    if (bySep) return bySep;
    const byBase = pick((x) => submittalBaseKey(x.number) === sep);
    if (byBase) return byBase;
    // The spec section typed in front of a number the log holds without it:
    // "260923-128-01" for "128-01" (SAPX236006.00, 2026-12-17). Only a logged
    // number of two parts or more, so "1" never fits "230523-1".
    const byTail = pick((x) => {
      const k = submittalSepKey(x.number);
      return k.includes("-") && sep.length > k.length && sep.endsWith("-" + k);
    });
    if (byTail) return byTail;
  }
  return { ...none, similar: similarNumbers(list, asked, type) };
}

// The nearest numbers in the log for a miss, best first: the asked digits
// inside a logged number ("345" → "BID-RFI-345"), a logged number's digits
// inside the asked one ("260923-126-01" → "126-01"), then, for a submittal,
// the other items of the same spec section ("260533-019-01" → "260533-...").
// They are only offered. A near number is often a DIFFERENT item (a bid RFI
// with the same digits as a construction RFI not logged yet), so none is
// ever taken as the answer.
export function similarNumbers(list: any[], asked: string, type: CaType): string[] {
  const dg = (s: unknown) => String(s ?? "").replace(/\D/g, "");
  const digits = dg(asked).replace(/^0+/, "");
  if (!digits) return [];
  const out: string[] = [];
  const add = (x: any) => { const n = String(x.number); if (!out.includes(n)) out.push(n); };
  const live = list.filter((x) => x?.number != null && !isVoid(x));
  live.filter((x) => dg(x.number).includes(digits)).forEach(add);
  live.filter((x) => { const d = dg(x.number).replace(/^0+/, ""); return d.length >= 4 && digits.includes(d); }).forEach(add);
  if (type === "submittal") {
    const section = submittalSepKey(asked).split("-")[0];
    if (section.length >= 5) live.filter((x) => submittalSepKey(x.number).split("-")[0] === section).forEach(add);
  }
  return out.slice(0, SIMILAR_MAX);
}

// True for the answer a tool gives when the thing asked for is not there: an
// item not in the log, a number that fits several, a project that matches
// nothing. The call log counts these as "empty", not "error": nothing broke.
// Until 2026-12-31 they were errors, and the review packet looked as if it
// failed 16% of the time (35 of its 36 errors in 30 days were these).
export function isNotFoundMessage(msg: unknown): boolean {
  const s = String(msg ?? "");
  return /^No (rfi|submittal) "/.test(s) || /^"[^"]*" fits \d+ (rfi|submittal)s /.test(s) || /^No project matching /.test(s)
    // view_drawing and read_drawing_schedule: the sheet asked for is not in
    // the drawing index (35 "errors" in the 60 days to 2026-12-31).
    || /^No indexed page carries that sheet number/.test(s);
}

// The message for a lookup that found no single item. `tail` is the tool's own
// next step ("run backload_ca_item first ...").
export function caMissMessage(m: CaMatch, type: CaType, number: unknown, where: string, total: number): string {
  if (m.candidates.length) {
    return `"${number}" fits ${m.candidates.length} ${type}s ${where}: ${m.candidates.join(", ")}. Pass the number exactly as one of these is written.`;
  }
  const near = m.similar.length ? ` Closest numbers in the log: ${m.similar.join(", ")}.` : "";
  const size = total === 0 ? ` The ${type} log ${where} is empty.` : "";
  return `No ${type} "${number}" ${where}.${size}${near}`;
}

// ── Log statuses ─────────────────────────────────────────────────────────────
// The same lists as caStatus.js in the repo root (the PMS and the Tracker).
// backload_ca_item used to store whatever status it was handed; two submittals
// went in as "In Review", a name no screen offers, and dropped out of every
// open count.
export const CA_STATUSES: Record<CaType, string[]> = {
  rfi: ["Open", "Pending Sub Response", "Responded", "Closed", "Void"],
  submittal: ["Received", "Under Review", "Pending Sub Review", "Returned", "Resubmittal Required", "Void"],
};
const CA_STATUS_ALIASES: Record<CaType, Record<string, string>> = {
  rfi: { answered: "Responded", "pending sub": "Pending Sub Response", "in review": "Open", "under review": "Open" },
  submittal: { "in review": "Under Review", reviewing: "Under Review", open: "Received", "pending sub": "Pending Sub Review", "pending sub response": "Pending Sub Review", "revise and resubmit": "Resubmittal Required", resubmit: "Resubmittal Required" },
};
// The log's own spelling for a status, or null when it is not one of the
// log's statuses (the caller refuses it and lists the allowed ones).
export function canonicalCaStatus(type: CaType, status: unknown): string | null {
  const want = String(status ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  if (!want) return null;
  const hit = CA_STATUSES[type].find((s) => s.toLowerCase() === want);
  return hit || CA_STATUS_ALIASES[type][want] || null;
}
