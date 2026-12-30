// "Placeholder date" tag on a milestone in the Monday email (Sara, 2026-12-30).
// In the NY office a milestone date is real only once it is on the NYC Shared
// Calendar; any other date is a placeholder until the schedule comes in. Same
// rule as onCalendar in pms-mcp/scheduleDates.ts. Other offices: never tagged.
//
// Pure: placeholderDate.test.mjs (repo root) checks it.

export function isPlaceholderDate(m: any, team: string): boolean {
  if (team !== "NY" || !m) return false;
  const due = String(m.dueDate ?? "").slice(0, 10);
  return !(m.calendarEventId || (m.calendarMatch?.date && m.calendarMatch.date === due));
}

export const PLACEHOLDER_TAG =
  ` <span style="color:#92400e;background:#fff8e1;font-size:8pt;font-style:italic;padding:0 4px;border-radius:3px;white-space:nowrap">placeholder date</span>`;
