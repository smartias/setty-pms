// search_rfis_submittals' read side of pms_ca_items (PROPOSAL-ca-items-table.md,
// step 2): classifying the query, building the search_ca_items RPC arguments,
// shaping a row back into the tool's output, and summarising a reconcile run.
// Pure (no fetch, no Deno), so caItems.test.mjs covers it directly; the I/O
// and the in-memory fallback stay in index.ts.
//
// Visibility is NOT decided here: the row ids passed in are the projects the
// caller may see, resolved by index.ts through the same getProjects() path as
// every other tool. The RPC fails closed on an empty list.

export type CaItemType = "rfi" | "submittal";

// How a query is sent to the RPC. Exactly one of text / number / spec is set
// when the query is non-empty; typeHint narrows the type only when the caller
// gave none ("RFI-012" means an RFI, "12" means either).
export type CaQuery = {
  text?: string;
  number?: string;
  spec?: string;
  typeHint?: CaItemType;
};

// An item-number token: an optional RFI/SUB/S/R prefix, a separator, digits,
// an optional letter or ".1" resubmittal suffix. Two-letter prefixes other
// than these ("M-401", "AHU-3") are sheet or equipment tags and go to text.
const NUMBER_RE = /^(rfi|submittal|sub|r|s)?[\s#:._-]*(\d{1,5}[a-z]?(?:\.\d{1,2})?)$/i;
// A spec section: three (or four) pairs of digits with any separator, or the
// digits run together: "23 09 23", "23-09-23", "230923", "23 09 23.13".
const SPEC_RE = /^\d{2}[\s.-]?\d{2}[\s.-]?\d{2}(?:[\s.-]?\d{2})?$/;

export function classifyCaQuery(raw: string | null | undefined): CaQuery {
  const q = String(raw ?? "").trim().replace(/\s+/g, " ");
  if (!q) return {};
  if (SPEC_RE.test(q)) return { spec: q.replace(/\D/g, "") };
  const m = NUMBER_RE.exec(q);
  if (m) {
    const prefix = (m[1] ?? "").toLowerCase();
    const typeHint: CaItemType | undefined =
      prefix === "rfi" || prefix === "r" ? "rfi"
      : prefix === "sub" || prefix === "submittal" || prefix === "s" ? "submittal"
      : undefined;
    return { number: q, ...(typeHint ? { typeHint } : {}) };
  }
  return { text: q };
}

export const CA_SEARCH_DEFAULT_LIMIT = 30;
export const CA_SEARCH_MAX_LIMIT = 100;

export function clampCaLimit(limit: number | null | undefined): number {
  const n = Number(limit);
  if (!Number.isFinite(n)) return CA_SEARCH_DEFAULT_LIMIT;
  return Math.min(Math.max(Math.trunc(n), 1), CA_SEARCH_MAX_LIMIT);
}

// ── Embeddings (PROPOSAL-ca-items-embeddings.md) ─────────────────────────────
// The edge runtime's built-in model. The column is vector(384) and the model
// name is pinned here and in the migration comment; change both together.
export const CA_EMBED_MODEL = "gte-small";
export const CA_EMBED_DIMS = 384;
// Measured 2026-11-24, once search_ca_items returned similarities. Four
// questions with nothing to do with construction (banana bread, a football
// score, a puppy, a marketing budget) scored 0.774 to 0.807 for their best
// rows; five real questions scored 0.861 to 0.900 for their best and 0.848 to
// 0.856 for their sixth. The database default of 0.75 let all of the first
// group through. 0.82 sits in the gap (the email search uses the same value).
export const CA_MIN_SIMILARITY = 0.82;

// A pgvector literal as PostgREST wants it on an RPC call: "[0.1,0.2,...]".
export function vectorLiteral(v: ArrayLike<number>): string {
  const out: string[] = [];
  for (let i = 0; i < v.length; i++) out.push(Number(v[i]).toString());
  return "[" + out.join(",") + "]";
}

// The model's output is trusted only when it has the column's shape; anything
// else is a configuration or runtime fault and must not reach the RPC.
export function isEmbedding(v: unknown): v is ArrayLike<number> {
  if (!v || typeof (v as any).length !== "number") return false;
  const a = v as ArrayLike<number>;
  if (a.length !== CA_EMBED_DIMS) return false;
  for (let i = 0; i < a.length; i++) if (!Number.isFinite(Number(a[i]))) return false;
  return true;
}

export type CaSearchInput = {
  query?: string | null;
  rowIds: string[];
  type?: CaItemType | null;
  status?: string | null;
  discipline?: string | null;
  openOnly?: boolean | null;
  limit?: number | null;
  // the query's embedding; used only when the query is prose (mode "text")
  embedding?: ArrayLike<number> | null;
  minSimilarity?: number | null;
};

export type CaSearchArgs = {
  p_row_ids: string[];
  p_text: string | null;
  p_number: string | null;
  p_spec: string | null;
  p_type: CaItemType | null;
  p_status: string | null;
  p_discipline: string | null;
  p_open_only: boolean;
  p_limit: number;
  p_embedding?: string;
  p_min_similarity?: number;
};

export type CaSearchMode = "list" | "number" | "spec" | "text" | "hybrid";

// The RPC body. `mode` says which shape the query took, for the tool's answer.
// An embedding is attached only to a prose query: the number and spec shapes
// are exact by nature, and the RPC ignores it for them anyway.
export function buildCaSearchArgs(input: CaSearchInput): { args: CaSearchArgs; mode: CaSearchMode } {
  const q = classifyCaQuery(input.query);
  const type = input.type ?? q.typeHint ?? null;
  const args: CaSearchArgs = {
    p_row_ids: [...new Set((input.rowIds ?? []).map((x) => String(x ?? "")).filter(Boolean))],
    p_text: q.text ?? null,
    p_number: q.number ?? null,
    p_spec: q.spec ?? null,
    p_type: type,
    p_status: nonEmpty(input.status),
    p_discipline: nonEmpty(input.discipline),
    p_open_only: input.openOnly === true,
    p_limit: clampCaLimit(input.limit),
  };
  let mode: CaSearchMode = q.number ? "number" : q.spec ? "spec" : q.text ? "text" : "list";
  if (mode === "text" && isEmbedding(input.embedding)) {
    args.p_embedding = vectorLiteral(input.embedding);
    const f = Number(input.minSimilarity);
    args.p_min_similarity = Number.isFinite(f) && f >= 0 && f <= 1 ? f : CA_MIN_SIMILARITY;
    mode = "hybrid";
  }
  return { args, mode };
}

// What the documents-sync response reports about the embed pass.
export type EmbedRunCounts = { queued: number; embedded: number; failed: number; batches: number; ms: number; stoppedEarly?: boolean };
export function summarizeEmbedRun(c: EmbedRunCounts): Record<string, unknown> {
  return {
    queued: c.queued, embedded: c.embedded, failed: c.failed, batches: c.batches, ms: Math.round(c.ms),
    ...(c.stoppedEarly ? { stoppedEarly: true, note: "Time budget reached; the next call continues." } : {}),
  };
}

// The embed pass, with its I/O injected so the loop can be tested. Sized for
// the edge runtime's CPU cap (2 s of active compute per request): the model
// runs on the CPU, so a long loop in one invocation is killed before it stores
// anything (the drawings sweep hit the same wall, see DRAWINGS_SWEEP_BUDGET_MS).
// Rows are stored in small groups so a kill loses at most `storeEvery` rows,
// and the deadline is checked before every row. Many short calls, one a
// minute from pg_cron, beat one long one.
// A queue row carries the text and its hash plus whatever identifies it: the
// CA queue uses (project_row_id, item_type, item_id), the email queue a
// record_id. `storeRow` shapes what the store RPC receives and `label` names a
// row in the log; both default to the CA shape so the CA route is unchanged.
export type EmbedRow = Record<string, unknown> & { embed_text?: string | null; embed_hash: string };
export type EmbedPassOpts = {
  maxRows: number;            // rows this call may take off the queue
  fetchSize: number;          // rows per queue read
  storeEvery: number;         // rows per store write
  budgetMs: number;           // wall-clock deadline, checked before each row
  now: () => number;
  fetchRows: (limit: number) => Promise<EmbedRow[]>;
  embed: (text: string) => Promise<ArrayLike<number>>;
  store: (rows: Record<string, unknown>[]) => Promise<number>;   // rows actually written
  storeRow?: (row: EmbedRow, embedding: string) => Record<string, unknown>;
  label?: (row: EmbedRow) => string;
  log?: (msg: string) => void;
};
export const caEmbedStoreRow = (r: EmbedRow, embedding: string): Record<string, unknown> =>
  ({ project_row_id: r.project_row_id, item_type: r.item_type, item_id: r.item_id, embed_hash: r.embed_hash, embedding });
export const caEmbedLabel = (r: EmbedRow): string => `${r.project_row_id} ${r.item_type} ${r.item_id}`;
export const emailEmbedStoreRow = (r: EmbedRow, embedding: string): Record<string, unknown> =>
  ({ record_id: r.record_id, embed_hash: r.embed_hash, embedding });
export const emailEmbedLabel = (r: EmbedRow): string => `email ${r.record_id}`;
export async function runEmbedPass(o: EmbedPassOpts): Promise<Record<string, unknown>> {
  const storeRow = o.storeRow ?? caEmbedStoreRow;
  const label = o.label ?? caEmbedLabel;
  const started = o.now();
  const over = () => o.now() - started > o.budgetMs;
  let queued = 0, embedded = 0, failed = 0, batches = 0, stoppedEarly = false;
  let pending: Record<string, unknown>[] = [];
  const flush = async () => {
    if (!pending.length) return;
    const n = Number(await o.store(pending)) || 0;
    embedded += n;
    batches++;
    // rows whose text moved between read and write are skipped by the store
    // (hash mismatch) and come back on the next pass; count them as failed
    // here so the number is visible, not as embedded.
    failed += Math.max(0, pending.length - n);
    pending = [];
  };
  outer: while (queued < o.maxRows) {
    if (over()) { stoppedEarly = true; break; }
    const want = Math.max(1, Math.min(o.fetchSize, o.maxRows - queued));
    const rows = await o.fetchRows(want);
    if (!Array.isArray(rows) || !rows.length) break;
    queued += rows.length;
    let okInBatch = 0;
    for (const r of rows) {
      if (over()) { stoppedEarly = true; break outer; }
      try {
        const v = await o.embed(String(r.embed_text ?? ""));
        if (!isEmbedding(v)) throw new Error("Embedding model returned an unexpected shape.");
        pending.push(storeRow(r, vectorLiteral(v)));
        okInBatch++;
        if (pending.length >= o.storeEvery) await flush();
      } catch (e) {
        failed++;
        o.log?.(`embed failed for ${label(r)}: ${String((e as any)?.message ?? e)}`);
      }
    }
    // A batch with no successes means the model is down, not the rows: stop
    // here rather than pull every remaining row through the same failure.
    if (!okInBatch) break;
    if (rows.length < want) break;   // a short batch means the queue is drained
  }
  await flush();
  return summarizeEmbedRun({ queued, embedded, failed, batches, ms: o.now() - started, stoppedEarly });
}

function nonEmpty(s: string | null | undefined): string | null {
  const t = String(s ?? "").trim();
  return t ? t : null;
}

export type CaSearchRow = {
  project_row_id: string; project_number: string | null; item_type: CaItemType; item_id: string;
  number: string | null; subject: string | null; discipline: string | null; spec_section: string | null;
  status: string | null; is_open: boolean; date_received: string | null; due_date: string | null;
  date_closed: string | null; link_count: number | null; has_ai_review: boolean | null;
  rank: number | null; snippet: string | null;
  total?: number | string | null;   // matches before the limit; absent on the pre-total function
  // 20261124190000: how close the row is to the question (null unless it was among
  // the nearest by meaning) and whether its words matched. Absent on the older function.
  similarity?: number | null;
  keyword_hit?: boolean | null;
};

// The same keys the in-memory path has always returned, so a caller cannot
// tell which path answered except by the `source` the tool adds; `rank` is new
// and only present when a query ranked the rows.
export function caRowToItem(r: CaSearchRow, ranked: boolean): Record<string, unknown> {
  const links = Number(r.link_count) || 0;
  return {
    project: r.project_number || r.project_row_id,
    type: r.item_type,
    number: r.number ?? null,
    subject: (r.subject && r.subject.trim()) || "—",
    discipline: r.discipline || null,
    specSection: r.spec_section || undefined,
    status: r.status || null,
    dueDate: r.due_date || null,
    received: r.date_received || null,
    closed: r.date_closed || null,
    snippet: String(r.snippet ?? "").slice(0, 300),
    ...(ranked && typeof r.rank === "number" ? { rank: Math.round(r.rank * 1000) / 1000 } : {}),
    ...(ranked && typeof r.similarity === "number" ? { similarity: Math.round(r.similarity * 1000) / 1000 } : {}),
    // Said only when false: the row is here by meaning alone, none of its words matched.
    ...(ranked && r.keyword_hit === false ? { keywordHit: false } : {}),
    ...(links ? { linkCount: links, linkNote: "Has linked items — read_rfi_submittal shows them." } : {}),
    ...(r.has_ai_review ? { aiReviewed: true } : {}),
  };
}

// The rows as search_rfis_submittals sends them. A chat re-reads the answer on
// every later step, and one answer of 86 rows ran to 44,800 characters
// (2026-12-31), so the answer says each thing once:
// - a field with no value is left out (most rows have no closed date);
// - the note about linked items is said once for the answer, not per row
//   (the row keeps its linkCount);
// - a plain LIST (no question asked) carries the first CA_LIST_SNIPPET
//   characters of each item, since no words were matched to show. A row found
//   by a question keeps its whole snippet.
// Nothing else changes: caRowToItem's rows go to other callers untouched.
export const CA_LIST_SNIPPET = 120;
export const CA_LINK_NOTE = "A row with linkCount has linked items: read_rfi_submittal shows them.";
export function trimCaSearchRows(rows: Array<Record<string, unknown>>, listed: boolean): { items: Array<Record<string, unknown>>; linkNote?: string } {
  let linked = false;
  const items = (Array.isArray(rows) ? rows : []).map((row) => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(row ?? {})) {
      if (v === null || v === undefined || v === "") continue;
      if (k === "linkNote") { linked = true; continue; }
      if (k === "snippet" && listed && typeof v === "string" && v.length > CA_LIST_SNIPPET) {
        out[k] = v.slice(0, CA_LIST_SNIPPET).trimEnd() + "…"; continue;
      }
      out[k] = v;
    }
    return out;
  });
  return { items, ...(linked ? { linkNote: CA_LINK_NOTE } : {}) };
}

// A hybrid answer in which no row matched the words is only "the nearest by
// meaning", which for an off-topic question is noise. Say so once. Null when
// the rows do not carry keyword_hit (the older function) or any row matched.
export const CA_MEANING_ONLY_NOTE =
  "No RFI or submittal contains these words; the rows are the closest by meaning. Check the subject and project before relying on one.";
export function caMeaningOnlyNote(rows: Array<{ keyword_hit?: boolean | null }> | null | undefined, mode: CaSearchMode): string | null {
  if (mode !== "hybrid" || !Array.isArray(rows) || !rows.length) return null;
  if (!rows.every((r) => typeof r?.keyword_hit === "boolean")) return null;
  return rows.some((r) => r.keyword_hit) ? null : CA_MEANING_ONLY_NOTE;
}

// Matches before the limit, carried on every row by the RPC's window count.
// Null when the rows carry none (an older search_ca_items), so the caller can
// fall back to the row count rather than claim a total it does not have.
export function caTotalOf(rows: Array<{ total?: number | string | null }> | null | undefined): number | null {
  const first = Array.isArray(rows) ? rows[0] : undefined;
  if (!first || first.total === null || first.total === undefined) return null;
  const n = Number(first.total);
  return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : null;
}

export type ReconcileRow = { project_row_id: string; written: number | null; error: string | null };

// What the documents-sync response reports about the CA projection pass. A
// `written` above zero on a project means the trigger had missed something
// (or a save landed between), so it is worth seeing; errors are listed so the
// log line names the project.
export function summarizeReconcile(rows: ReconcileRow[] | null | undefined): {
  projects: number; written: number; repaired: string[]; failed: Array<{ project: string; error: string }>;
} {
  const list = Array.isArray(rows) ? rows : [];
  const repaired: string[] = [];
  const failed: Array<{ project: string; error: string }> = [];
  let written = 0;
  for (const r of list) {
    if (r.error) { failed.push({ project: r.project_row_id, error: String(r.error) }); continue; }
    const w = Number(r.written) || 0;
    written += w;
    if (w > 0) repaired.push(r.project_row_id);
  }
  return { projects: list.length, written, repaired: repaired.slice(0, 20), failed: failed.slice(0, 20) };
}
