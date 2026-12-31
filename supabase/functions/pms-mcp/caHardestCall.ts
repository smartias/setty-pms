// The one call in a review that was hardest to make, argued the other way:
// aiReview.hardestCall, saved by save_ca_review (since 2026-12-31).
//
// It is the SAME model checking itself, not a second reviewer and not a
// second model: the pages and the tool say so, and nothing here may be
// described as an independent opinion. What it buys is that the reviewer
// sees where the review was least sure and what the case against it is.
export type CaHardestCall = { call: string; counter: string; held: boolean; change?: string };

const line = (v: unknown, max: number): string => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

// Stored only when both sides are there and `held` is a real yes or no: half
// of it would read as a check that was made.
export function cleanHardestCall(v: unknown): CaHardestCall | null {
  if (!v || typeof v !== "object") return null;
  const x = v as Record<string, unknown>;
  const call = line(x.call, 400), counter = line(x.counter, 600), change = line(x.change, 400);
  if (!call || !counter || typeof x.held !== "boolean") return null;
  return { call, counter, held: x.held, ...(change ? { change } : {}) };
}

export const CA_HARDEST_CALL_ASK =
  "Before saving, pick the ONE call in this review you were least sure of (usually the stamp, or whether a deviation " +
  "is acceptable) and argue the other side as hard as the documents allow. Pass it as save_ca_review's hardestCall " +
  "{call, counter, held, change}: `call` is what you decided, `counter` the strongest case against it with its " +
  "evidence, `held` whether your call stood after that, `change` what you changed in the review if it did not. If " +
  "it did not hold, change the review first, then save. This is you checking yourself, not a second opinion: do " +
  "not describe it as independent, and still put the decision to the reviewer in reviewerQuestions.";
