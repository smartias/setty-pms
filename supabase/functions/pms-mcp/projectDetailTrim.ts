// What get_project leaves out of a project record, and why (2026-12-31).
//
// A chat re-reads every earlier answer on each later step, so the size of this
// one answer is paid many times over. Measured that day on the live records:
//   - the scope is kept as web-page markup (stamped clause tags, styles): 43,000
//     characters on average on the 114 projects that have one, 8,400 as words;
//   - scopeContent is the six scope boxes joined, so on a project that has the
//     boxes the same scope went out twice;
//   - four fields are the pages' own bookkeeping and say nothing a chat uses.
// So the scope goes out once, as its words, and the bookkeeping stays behind.
// Nothing here changes the record: it shapes the answer only.
//
// projectDetailTrim.test.mjs.

// The six boxes the Scope tab edits. scopeContent is these joined.
export const SCOPE_BOXES = [
  "scopeDescription", "scopeIncluded", "scopeAdditional", "scopeExcluded", "scopeAssumptions", "scopeProvisions",
];
// Kept by the pages for themselves: who locked a fee or a scope and when, which
// cost documents the watcher has seen, and a hash of the shortcut links.
export const DETAIL_BOOKKEEPING = ["feeAuditLog", "scopeAuditLog", "costDocFlags", "shortcutsFingerprint"];

const ENTITIES: Record<string, string> = {
  nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", ndash: "-", mdash: "-", rsquo: "'", lsquo: "'",
  ldquo: '"', rdquo: '"', bull: "-", deg: "°", times: "x", frac12: "1/2", frac14: "1/4", frac34: "3/4",
};

// The words of a scope, in reading order: one line per paragraph or table
// row, "- " before a list item, a blank line before a heading. Every word is
// kept; only markup goes.
export function scopeAsText(html: unknown): string {
  const s = typeof html === "string" ? html : "";
  if (!s) return "";
  return s
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br[^>]*>/gi, "\n")
    .replace(/<li[^>]*>/gi, "\n- ")
    .replace(/<h[1-6][^>]*>/gi, "\n\u0001")
    .replace(/<\/t[dh]>/gi, " | ")
    .replace(/<\/(p|div|tr|li|h[1-6]|ul|ol|table)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&#(\d+);/g, (_m, n) => { const c = Number(n); return c > 31 && c < 0x10ffff ? String.fromCodePoint(c) : " "; })
    .replace(/&([a-z0-9]+);/gi, (m, name) => ENTITIES[String(name).toLowerCase()] ?? m)
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\| *\n/g, "\n")
    .replace(/\n /g, "\n").replace(/ \n/g, "\n")
    .replace(/\n-\s*\n/g, "\n")
    .replace(/\n+/g, "\n")
    .replace(/\u0001/g, "\n")
    .trim();
}

// Shapes one record for get_project, in place, and returns it.
export function trimProjectDetail(out: any): any {
  if (!out || typeof out !== "object") return out;
  const left: string[] = [];
  const whole = scopeAsText(out.scopeContent);
  if (typeof out.scopeContent === "string") out.scopeContent = whole;
  for (const k of SCOPE_BOXES) {
    if (typeof out[k] !== "string") continue;
    // With the joined scope present a box is a repeat of part of it.
    if (whole) { if (out[k]) left.push(k); delete out[k]; }
    else out[k] = scopeAsText(out[k]);
  }
  if (typeof out.scopeInternalNotes === "string") out.scopeInternalNotes = scopeAsText(out.scopeInternalNotes);
  for (const k of DETAIL_BOOKKEEPING) {
    if (!(k in out)) continue;
    const v = out[k];
    if (Array.isArray(v) ? v.length : v) left.push(k);
    delete out[k];
  }
  if (whole || left.length) {
    out._shaped = (whole ? "scopeContent is the scope's words with the page markup removed; every word is kept. " : "") +
      (left.length ? `Left out of this answer (still on the record): ${left.join(", ")}.` : "");
    out._shaped = out._shaped.trim();
  }
  return out;
}
