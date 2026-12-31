// What the drawing indexer does with a PDF that keeps cutting off its worker.
//
// The platform allows 2 s of CPU per request, and a heavy page passes that: the
// worker dies, and nothing after the last saved page is recorded. So a file
// that has died once is read "carefully": the page about to be read is written
// to the row first, and every page is saved as soon as it is read. Two runs
// that die on the same page skip that page and read on.
//
// All of it lives in pms_drawing_index_files.error as a readable sentence,
// because search_drawings shows that column to the person (lastError).

export const RANGED_RETRY_NOTE = "reading in ranges after a whole-file read died";
const CAREFUL = "one page at a time after a crash";
export const MAX_SKIPPED_PAGES = 10; // past this the file itself is the problem

export type CrashPlan = {
  careful: boolean;
  /** Read in byte ranges (pdfRanged.ts) rather than downloading the whole file. */
  ranged: boolean;
  skipped: number[];
  /** A page was added to `skipped` by this call. */
  newSkip: boolean;
};

type Row = { status?: string | null; attempts?: number | string | null; error?: string | null } | null | undefined;

export function skippedPagesOf(note: string | null | undefined): number[] {
  const m = /skipped pages? ([\d, ]+)/.exec(String(note || ""));
  if (!m) return [];
  return m[1].split(",").map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0);
}

const readingPageOf = (note: string): number | null => {
  const m = /reading page (\d+)/.exec(note);
  return m ? Number(m[1]) : null;
};

export function crashPlan(prev: Row): CrashPlan {
  const note = String(prev?.error || "");
  const attempts = Number(prev?.attempts || 0);
  // Pending with an attempt still counted: the last run ended without progress
  // and without recording an error, which is what a killed worker leaves.
  const died = prev?.status === "pending" && attempts >= 1;
  const careful = died || note.includes(CAREFUL);
  const skipped = skippedPagesOf(note);
  const at = readingPageOf(note);
  const newSkip = died && attempts >= 2 && at !== null && !skipped.includes(at) && skipped.length < MAX_SKIPPED_PAGES;
  if (newSkip) skipped.push(at!);
  skipped.sort((a, b) => a - b);
  return { careful, ranged: died || careful || note.includes("in ranges"), skipped, newSkip };
}

const skippedText = (skipped: number[]) =>
  skipped.length ? `skipped page${skipped.length > 1 ? "s" : ""} ${skipped.join(", ")} (too heavy to read here)` : "";

/** The note for a file that still has pages to read. `page`: the one about to be read. */
export function progressNoteFor(o: { careful: boolean; ranged: boolean; bySize: boolean; skipped: number[]; page?: number }): string | null {
  const parts: string[] = [];
  if (o.ranged && !o.bySize) parts.push(RANGED_RETRY_NOTE);
  if (o.careful) parts.push(o.page ? `${CAREFUL}, reading page ${o.page}` : CAREFUL);
  const s = skippedText(o.skipped);
  if (s) parts.push(s);
  return parts.join("; ") || null;
}

/** The note for a file read to its end. */
export function doneNoteFor(o: { ranged: boolean; bySize: boolean; skipped: number[] }): string | null {
  return skippedText(o.skipped) || (o.ranged && !o.bySize ? RANGED_RETRY_NOTE : null);
}
