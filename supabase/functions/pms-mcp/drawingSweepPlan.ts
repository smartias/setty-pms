// Which projects the background drawing sweep visits, in what order (2026-12-01).
//
// The sweep (POST /admin/drawings-index, pg_cron) indexes drawing PDFs ahead of
// search_drawings so the first search on a project is fast and complete. It
// used to visit only projects someone had asked the connector about in the
// last 30 days: 168 of 524 active projects. Projects nobody had queried yet
// were indexed only when the first search arrived, which then read PDFs
// inside the person's request.
//
// Now every active project is a candidate, in three tiers:
//   1. projects with files already part-read (finish what was started);
//   2. projects queried in the last 30 days;
//   3. other projects in an active phase, most recently saved first.
// A run only reaches the first few candidates before its time budget is spent,
// so tiers 2 and 3 are interleaved (two queried, then one other) instead of
// appended: appended, tier 3 would never be reached. Each tier's start point
// rotates with the quarter-hour so successive runs begin on different projects.
//
// Pure; see drawingSweepPlan.test.mjs.

// Phases whose drawings people are likely to search. On Hold, Completed,
// Cancelled and Not Started are left to the lazy path (first search indexes).
export const SWEEP_ACTIVE_STATUSES = new Set([
  "in progress", "in construction administration", "top priority", "in for review",
]);

export function rotate<T>(list: T[], slot: number): T[] {
  if (!list.length) return list;
  const off = ((slot % list.length) + list.length) % list.length;
  return list.slice(off).concat(list.slice(0, off));
}

// Two from `a`, then one from `b`, until both are used up.
export function interleave2to1<T>(a: T[], b: T[]): T[] {
  const out: T[] = [];
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    for (let k = 0; k < 2 && i < a.length; k++) out.push(a[i++]);
    if (j < b.length) out.push(b[j++]);
  }
  return out;
}

export function planSweepCandidates(args: {
  pendingFirst: string[];        // project numbers with part-read files, oldest first
  queried: string[];             // queried in the last 30 days, most recent first
  active: Array<{ number: string; status?: string | null }>; // most recently saved first
  noDrawings: Set<string>;       // found to have no drawings within the last day
  slot: number;                  // quarter-hour counter, for rotation
}): string[] {
  const seen = new Set<string>();
  const take = (n: string) => { if (!n || seen.has(n)) return false; seen.add(n); return true; };
  const first = args.pendingFirst.filter(take);
  const queried = args.queried.filter((n) => !args.noDrawings.has(n)).filter(take);
  const others = args.active
    .filter((p) => SWEEP_ACTIVE_STATUSES.has(String(p.status || "").toLowerCase().trim()))
    .map((p) => p.number)
    .filter((n) => !args.noDrawings.has(n))
    .filter(take);
  return [...first, ...interleave2to1(rotate(queried, args.slot), rotate(others, args.slot))];
}

// How long "this project has no drawings" is remembered, so the sweep does
// not crawl the same empty folders every run. A set uploaded since is found
// on the next day's pass, or at once by search_drawings, which never reads
// this marker.
export const SWEEP_NO_DRAWINGS_TTL_MS = 24 * 3600_000;
export const NO_DRAWINGS_KEY_SUFFIX = "#drawings-none";
