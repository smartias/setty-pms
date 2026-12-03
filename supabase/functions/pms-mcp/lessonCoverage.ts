// Does a lesson still stand for the records it links (reviewer comments,
// RFIs)? list_comment_lesson_candidates and list_lesson_candidates use this to
// leave out records a lesson already covers.
//
// Approved and suggested lessons cover their records. Rejected ones do not:
// their records come back as candidates. Archived ones normally do not either
// (an archived lesson was superseded or withdrawn), EXCEPT a lesson the
// reviewer promoted to Agency Preferences: the Intelligence console's
// "Promote to Agency Preferences" (SettyIntelligence.html, reallyPromoteLesson)
// copies the text into pms_agency_preferences and archives the lesson with
// review_note "Promoted to Agency Preferences (<agency>)". The finding lives
// on there, so its records must not return to the candidate lists and be
// drafted a second time.
//
// Pure; see lessonCoverage.test.mjs.

export const PROMOTED_NOTE_PREFIX = "Promoted to Agency Preferences";

export type CoverageLessonRow = { status?: string | null; review_note?: string | null };

export function isPromotedToAgencyPreference(l: CoverageLessonRow | null | undefined): boolean {
  return !!l && l.status === "archived" &&
    String(l.review_note ?? "").trim().toLowerCase().startsWith(PROMOTED_NOTE_PREFIX.toLowerCase());
}

export function lessonCoversItsRecords(l: CoverageLessonRow | null | undefined): boolean {
  if (!l) return false;
  if (l.status === "approved" || l.status === "suggested") return true;
  return isPromotedToAgencyPreference(l);
}

// PostgREST filter for the lessons the candidate lists must read: live and
// queued lessons, plus archived ones (filtered by lessonCoversItsRecords).
export const COVERING_LESSON_STATUSES = "status=in.(approved,suggested,archived)";
