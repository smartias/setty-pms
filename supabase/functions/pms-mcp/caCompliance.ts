// The requirement-by-requirement check of a submittal against its governing
// spec section: aiReview.compliance, saved by save_ca_review (since 2026-12-31).
//
// A review that is driven by mismatches can miss a requirement nobody
// submitted anything for. This is the other pass: every requirement of the
// section, what was submitted against it, and one of four results. It is saved
// on the submittal record, like the rest of the review, so the NEXT round reads
// it: the rows that were not "complies" are handed to the resubmittal's review
// (openComplianceRows, in the packet's resubmittal rounds), which marks each
// one resolved or still open. Nothing here rates risk or picks a stamp.
//
// The pages show it through caReviewEmail.js, which repeats the four statuses;
// complianceMatrix.test.mjs fails if the two lists differ.

export const CA_COMPLIANCE_STATUSES = ["complies", "does-not-comply", "cannot-verify", "not-submitted"] as const;
export type CaComplianceStatus = typeof CA_COMPLIANCE_STATUSES[number];
// What a resubmittal says about a row the earlier round left open.
export const CA_COMPLIANCE_EARLIER = ["resolved", "still-open"] as const;
export const CA_COMPLIANCE_MAX = 60;
// How many open rows of one earlier round the packet hands to the next review.
export const CA_COMPLIANCE_CARRY_MAX = 30;

export type CaComplianceRow = {
  requirement: string;
  specRef?: string;
  submitted?: string;
  status: CaComplianceStatus;
  note?: string;
  earlier?: typeof CA_COMPLIANCE_EARLIER[number];
};

const line = (v: unknown, max: number): string => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

// Rows as they are stored: one line each, trimmed and cut, in the order given
// (the order of the spec section). A row with no requirement or a status that
// is not one of the four is dropped, never guessed.
export function cleanComplianceRows(list: unknown): CaComplianceRow[] {
  const out: CaComplianceRow[] = [];
  for (const r of Array.isArray(list) ? list : []) {
    if (!r || typeof r !== "object") continue;
    const x = r as Record<string, unknown>;
    const requirement = line(x.requirement, 240);
    const status = String(x.status ?? "").trim() as CaComplianceStatus;
    if (!requirement || !CA_COMPLIANCE_STATUSES.includes(status)) continue;
    const specRef = line(x.specRef, 60), submitted = line(x.submitted, 240), note = line(x.note, 240);
    const earlier = String(x.earlier ?? "").trim();
    out.push({
      requirement,
      ...(specRef ? { specRef } : {}),
      ...(submitted ? { submitted } : {}),
      status,
      ...(note ? { note } : {}),
      ...((CA_COMPLIANCE_EARLIER as readonly string[]).includes(earlier) ? { earlier: earlier as CaComplianceRow["earlier"] } : {}),
    });
    if (out.length >= CA_COMPLIANCE_MAX) break;
  }
  return out;
}

export function complianceCounts(rows: CaComplianceRow[]) {
  const n = (s: CaComplianceStatus) => rows.filter((r) => r.status === s).length;
  return {
    total: rows.length,
    complies: n("complies"),
    doesNotComply: n("does-not-comply"),
    cannotVerify: n("cannot-verify"),
    notSubmitted: n("not-submitted"),
  };
}

// The rows a later round has to answer: everything that was not "complies".
export function openComplianceRows(list: unknown, limit = CA_COMPLIANCE_CARRY_MAX): CaComplianceRow[] {
  return cleanComplianceRows(list)
    .filter((r) => r.status !== "complies")
    .slice(0, limit)
    .map(({ earlier: _e, ...r }) => r);
}

// The matrix and the stamp are two statements about the same submittal. This
// only says when they disagree; the reviewer decides, and nothing is changed.
export function complianceStampWarning(rows: CaComplianceRow[], stamp: unknown): string | null {
  const c = complianceCounts(rows);
  const s = String(stamp ?? "").trim().toLowerCase();
  if (!c.total || !s) return null;
  if (s === "approved" && (c.doesNotComply || c.notSubmitted || c.cannotVerify)) {
    const parts = [
      c.doesNotComply ? `${c.doesNotComply} do not comply` : "",
      c.cannotVerify ? `${c.cannotVerify} could not be verified` : "",
      c.notSubmitted ? `${c.notSubmitted} were not submitted` : "",
    ].filter(Boolean).join(", ");
    return `The suggested stamp is Approved, but of the ${c.total} requirements checked ${parts}. Say in internalNotes why Approved still holds, or change the stamp.`;
  }
  if (s === "approved as noted" && c.doesNotComply && !c.complies) {
    return `The suggested stamp is Approved as Noted, but none of the ${c.total} requirements checked complies. Check the stamp.`;
  }
  return null;
}

// What the tool and the packet tell the review to do.
export const CA_COMPLIANCE_ASK =
  "Submittals: after the mismatch review, go through the governing spec section requirement by requirement and pass the " +
  "result as save_ca_review's `compliance`: one row per requirement {requirement, specRef (the paragraph, e.g. 2.3.A.1), " +
  "submitted (the value or page you found), status}. status is one of complies, does-not-comply, cannot-verify (the " +
  "evidence is not in the package or could not be read: never pass an item you could not check) or not-submitted (the " +
  "spec requires it and the package does not include it). Cover Part 1 submittal requirements and Part 2 product " +
  "requirements; leave out Part 3 execution paragraphs unless the submittal must show them. At most " + CA_COMPLIANCE_MAX +
  " rows. If the spec section could not be read, pass no rows and say so in the coverage note: a matrix built from the " +
  "drawings alone would look like a spec check it is not. The matrix is INTERNAL (the reviewer reads it in the PMS); " +
  "every row that is not complies must also appear in the suggested response or the internal notes.";

export const CA_COMPLIANCE_CARRY_NOTE =
  "openRequirements on an earlier round are the rows that round's review did not mark complies. Check each one against " +
  "this resubmittal and include it in `compliance` with earlier: 'resolved' (status complies now) or 'still-open'. " +
  "They were found by the earlier Claude review, not by the reviewer: the comments the office actually returned still " +
  "govern, and a row the reviewer chose not to send back is not the contractor's to answer.";
