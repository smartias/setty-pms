// A project's file walk that can stop and pick up where it left off
// (documents-sync, 2026-12-14).
//
// Why this exists: one sync run reads at most DOCS_WALK_SEGMENT_REQUESTS folders
// of a project, so one project cannot run a call long enough to take the worker
// down (README, "Rotation"). Until now the next run started that project again
// from the top and stopped at the same place, so 69 big projects never finished:
// their office-drive files past the cap were never indexed and nothing was ever
// tombstoned. Now the folders still to read are saved (pms_documents_sync.
// walk_cursor) and the next run continues from them. A "pass" is one full read
// of a project, made of one or more "segments" (one per run).
//
// Pure: no Graph, no Azure, no database. index.ts supplies `list`.

export type WalkRoot =
  | { k: "sp"; d: string; dn: string } // SharePoint: drive id, library name
  | { k: "az"; l: string; pf: string }; // office drive: share label, project folder

// [root index, folder id (SharePoint item id, or the drive path), path shown on
// rows (SharePoint only; "" for the drive), failed attempts so far].
export type WalkNode = [number, string, string, number?];

export type WalkCursor = {
  v: 1;
  passStartedAt: string; // files not seen since this are gone, once the pass ends
  segments: number; // segments finished so far in this pass
  files: number; // indexable files upserted so far in this pass
  skippedImages: number;
  errors: number; // folders that could not be read, after retries
  listingTruncated: boolean; // a folder had more entries than one listing returns
  fails: number; // consecutive runs that threw before finishing a segment
  roots: WalkRoot[];
  queue: WalkNode[]; // folders still to read; taken from the END
};

export type WalkListing<F> = {
  files: F[];
  folders: Array<{ id: string; path: string }>;
  requests: number; // round trips this folder took (1 + extra pages)
  truncated?: boolean;
};

export type WalkSegment<F> = {
  files: F[];
  queue: WalkNode[];
  requests: number;
  errors: number; // new this segment
  listingTruncated: boolean; // new this segment
  done: boolean; // nothing left to read
  stoppedBy: "done" | "requests" | "files" | "time";
};

// A folder that fails is tried this many times in a pass before it counts as
// an error. A retry goes to the far end of the queue, so it happens later.
export const WALK_NODE_TRIES = 2;
// A pass that needs more segments than this is ended as incomplete, so a walk
// that somehow never ends cannot hold its place in the rotation for ever.
export const WALK_MAX_SEGMENTS = 60;
// A pass whose run threw this many times in a row is abandoned the same way.
export const WALK_MAX_FAILS = 3;

export function newWalkCursor(passStartedAt: string, roots: WalkRoot[], start: WalkNode[]): WalkCursor {
  return {
    v: 1, passStartedAt, segments: 0, files: 0, skippedImages: 0, errors: 0,
    listingTruncated: false, fails: 0, roots, queue: start,
  };
}

// What the database gave back, or null when it is not a cursor this code wrote
// (then the pass starts over, which is always safe).
export function parseWalkCursor(raw: unknown): WalkCursor | null {
  const c = raw as any;
  if (!c || typeof c !== "object" || c.v !== 1) return null;
  if (typeof c.passStartedAt !== "string" || !Number.isFinite(Date.parse(c.passStartedAt))) return null;
  if (!Array.isArray(c.roots) || !Array.isArray(c.queue)) return null;
  for (const r of c.roots) {
    if (!r || (r.k !== "sp" && r.k !== "az")) return null;
    if (r.k === "sp" && (typeof r.d !== "string" || typeof r.dn !== "string")) return null;
    if (r.k === "az" && (typeof r.l !== "string" || typeof r.pf !== "string")) return null;
  }
  for (const n of c.queue) {
    if (!Array.isArray(n) || !Number.isInteger(n[0]) || n[0] < 0 || n[0] >= c.roots.length) return null;
    if (typeof n[1] !== "string" || typeof n[2] !== "string") return null;
  }
  return {
    v: 1, passStartedAt: c.passStartedAt,
    segments: Number(c.segments) || 0, files: Number(c.files) || 0,
    skippedImages: Number(c.skippedImages) || 0, errors: Number(c.errors) || 0,
    listingTruncated: c.listingTruncated === true, fails: Number(c.fails) || 0,
    roots: c.roots, queue: c.queue,
  };
}

// Read folders from the end of the queue until the queue is empty or a limit is
// reached. Depth-first on purpose: the folders still to read are what gets
// saved, and depth-first keeps that list short (a level-by-level walk of a big
// project holds thousands). A limit is checked BETWEEN batches, so a folder is
// either fully read or still in the queue; nothing is half done. Never changes
// `cursor`: when the caller's upsert fails, the same segment runs again.
export async function runWalkSegment<F>(
  cursor: WalkCursor,
  opts: {
    list: (root: WalkRoot, node: WalkNode) => Promise<WalkListing<F>>;
    isGone: (err: unknown) => boolean; // the folder was deleted: not an error
    concurrency: (root: WalkRoot) => number;
    maxRequests: number;
    maxFiles: number;
    budgetMs: number;
    now: () => number;
  },
): Promise<WalkSegment<F>> {
  const queue: WalkNode[] = cursor.queue.slice();
  const retry: WalkNode[] = [];
  const files: F[] = [];
  const started = opts.now();
  let requests = 0, errors = 0, listingTruncated = false;
  let stoppedBy: WalkSegment<F>["stoppedBy"] = "done";

  while (queue.length) {
    if (requests >= opts.maxRequests) { stoppedBy = "requests"; break; }
    if (files.length >= opts.maxFiles) { stoppedBy = "files"; break; }
    if (opts.now() - started >= opts.budgetMs) { stoppedBy = "time"; break; }

    // One batch: folders of the same root, as many as that root reads at once,
    // and never more than the request budget has left.
    const rootIdx = queue[queue.length - 1][0];
    const root = cursor.roots[rootIdx];
    const width = Math.max(1, Math.min(opts.concurrency(root), opts.maxRequests - requests));
    const batch: WalkNode[] = [];
    while (batch.length < width && queue.length && queue[queue.length - 1][0] === rootIdx) batch.push(queue.pop()!);

    const results = await Promise.all(batch.map(async (node) => {
      try { return { node, listing: await opts.list(root, node), err: null as unknown }; }
      catch (err) { return { node, listing: null, err }; }
    }));
    for (const { node, listing, err } of results) {
      if (!listing) {
        requests += 1;
        if (opts.isGone(err)) continue;
        const tries = (node[3] || 0) + 1;
        if (tries < WALK_NODE_TRIES) retry.push([node[0], node[1], node[2], tries]);
        else errors += 1;
        continue;
      }
      requests += Math.max(1, listing.requests || 1);
      if (listing.truncated) listingTruncated = true;
      for (const f of listing.files) files.push(f);
      // Reversed, so the first subfolder is the next one read.
      for (let i = listing.folders.length - 1; i >= 0; i--) {
        queue.push([node[0], listing.folders[i].id, listing.folders[i].path]);
      }
    }
  }
  // Retries go to the front: they are read last, well after the first try.
  const rest = retry.concat(queue);
  return {
    files, queue: rest, requests, errors, listingTruncated,
    done: rest.length === 0, stoppedBy: rest.length === 0 ? "done" : stoppedBy,
  };
}

// The cursor after a segment whose rows were stored.
export function advanceWalkCursor(
  cursor: WalkCursor, seg: { queue: WalkNode[]; errors: number; listingTruncated: boolean },
  stored: { files: number; skippedImages: number },
): WalkCursor {
  return {
    ...cursor,
    segments: cursor.segments + 1,
    files: cursor.files + stored.files,
    skippedImages: cursor.skippedImages + stored.skippedImages,
    errors: cursor.errors + seg.errors,
    listingTruncated: cursor.listingTruncated || seg.listingTruncated,
    fails: 0,
    queue: seg.queue,
  };
}

// What to do with a pass after a segment.
//   "continue": folders remain; save the cursor, the next run goes on.
//   "finish":   everything was read. `complete` says whether every folder
//               listing was whole; `tombstone` whether files not seen in this
//               pass may be marked deleted (only when nothing failed to read).
//   "abandon":  too many segments; end the pass as incomplete.
export type WalkVerdict =
  | { action: "continue" }
  | { action: "finish"; complete: boolean; tombstone: boolean }
  | { action: "abandon" };

export function walkVerdict(next: WalkCursor, opts?: { maxSegments?: number; resumable?: boolean }): WalkVerdict {
  if (next.queue.length === 0) {
    const complete = !next.listingTruncated;
    return { action: "finish", complete, tombstone: complete && next.errors === 0 };
  }
  // Without the cursor columns (the function deployed before its migration)
  // nothing can be saved: behave as before, one walk that hit its cap.
  if (opts?.resumable === false) return { action: "abandon" };
  if (next.segments >= (opts?.maxSegments ?? WALK_MAX_SEGMENTS)) return { action: "abandon" };
  return { action: "continue" };
}

// After a run threw mid-pass: keep the pass (the same segment runs again) or
// give it up so one broken project cannot block the rotation.
export function walkAfterFailure(cursor: WalkCursor, maxFails = WALK_MAX_FAILS): { abandon: boolean; cursor: WalkCursor } {
  const fails = (cursor.fails || 0) + 1;
  return { abandon: fails >= maxFails, cursor: { ...cursor, fails } };
}
