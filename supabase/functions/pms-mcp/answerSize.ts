// How big one tool answer is, for pms_mcp_telemetry (result_chars,
// result_images; migration 20261231110000). Numbers only: no text of the
// answer is kept. A chat re-reads every earlier answer on each later step, so
// the size and number of answers is what a review costs; the tool descriptions
// are read once. Characters, not tokens: about four characters to a token for
// text. A picture's cost depends on its pixels, so pictures are counted, and
// their encoded size is left out of result_chars.
export type AnswerSize = { chars: number | null; images: number | null };

export function answerSize(res: any): AnswerSize {
  const blocks = res?.content;
  if (!Array.isArray(blocks)) return { chars: null, images: null };
  let chars = 0, images = 0;
  for (const b of blocks) {
    if (b?.type === "text" && typeof b.text === "string") chars += b.text.length;
    else if (b?.type === "image") images += 1;
  }
  return { chars, images };
}

// The columns a database that has not had the migration yet does not know.
// PostgREST refuses an insert naming an unknown column, and that refusal is
// swallowed, so without this every call would go unlogged until the column
// exists. The row is sent again without them.
export const ANSWER_SIZE_COLUMNS = ["result_chars", "result_images"] as const;

export function withoutAnswerSize(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...row };
  for (const k of ANSWER_SIZE_COLUMNS) delete out[k];
  return out;
}

// True when PostgREST's refusal is about one of those columns (PGRST204,
// "Could not find the 'result_chars' column ... in the schema cache").
export function isUnknownSizeColumn(status: number, body: string): boolean {
  return status === 400 && ANSWER_SIZE_COLUMNS.some((k) => String(body || "").includes(k));
}
