// Makes a NY project's milestones match the NYC Shared Calendar
// (sync_milestones_to_calendar). The calendar is the source of the date (Sara,
// 2026-12-30: all milestones, billable too). Pure rules; tested in
// calendarSync.test.mjs.
//
// The connector cannot read that calendar: the caller read it and passes each
// event's title and date. So nothing is taken on trust. The title must name the
// project AND end with the milestone's name, the way PMS-made events are titled
// ("SAPX266031.00 Vestacy Design - Permit"). Anything looser needs a person's
// yes (`confirmed`).
//
// `calendarMatch {date, title, via, by, at}` marks the date as confirmed. It
// counts only while it equals the due date, so a later hand edit undoes it. The
// event's id is not stored: a search returns ids of another kind, and the page
// would report the event as removed from Outlook.

import { isRealDate } from "./nonBillableLog.ts";
import { addDays } from "./scheduleDates.ts";

export const SYNC_EVENTS_MAX = 25;
// A bigger move is more likely the wrong event or year than a new schedule.
export const MAX_MOVE_DAYS = 180;

export type CalendarEvent = { eventTitle: string; date: string; milestone?: string; add?: boolean; confirmed?: boolean };
type Line = { milestone: string; type: string; date: string; from?: string | null; event: string };
export type SyncPlan =
  | { ok: false; errors: string[] }
  | {
    ok: true; changed: boolean; project: any;
    moved: Line[]; confirmed: Line[]; added: Line[]; alreadyMatching: Line[];
    alsoMoved: Array<{ milestone: string; from: string | null; to: string }>;
    needsConfirmation: Array<{ event: string; date: string; reason: string; milestones?: string[] }>;
  };

const clean = (s: unknown) => String(s ?? "").replace(/\s+/g, " ").trim();
const key = (s: unknown) => clean(s).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const day = (s: unknown) => String(s ?? "").slice(0, 10);
const isDone = (m: any) => (Number(m?.pctComplete) || 0) >= 100 || m?.status === "Completed";

export function titleNamesProject(title: string, project: any): boolean {
  const t = ` ${key(title)} `, num = key(project?.projectNumber), name = key(project?.name);
  return (!!num && t.includes(` ${num} `)) || (name.length >= 6 && t.includes(` ${name} `));
}

// The milestone a title ends with, after a dash or colon. The longest name
// wins: "... - Long Lead Specs" is not the milestone "Specs".
function namedByTitle(title: string, milestones: any[]): any[] {
  const t = clean(title).toLowerCase();
  const hits = milestones.filter((m) => {
    const n = clean(m.name).toLowerCase();
    return n && t.endsWith(n) && /[-–—:]\s*$/.test(t.slice(0, t.length - n.length));
  });
  const longest = Math.max(0, ...hits.map((m) => clean(m.name).length));
  return hits.filter((m) => clean(m.name).length === longest);
}

export function planCalendarSync(project: any, events: CalendarEvent[], ctx: { today: string; at: string; by: string; newId: () => string }): SyncPlan {
  const list = Array.isArray(events) ? events : [];
  const errors: string[] = [];
  if (!list.length) errors.push("No events were given.");
  if (list.length > SYNC_EVENTS_MAX) errors.push(`At most ${SYNC_EVENTS_MAX} events per call.`);
  for (const e of list) {
    if (!key(e?.eventTitle)) errors.push("An event has no title.");
    else if (!isRealDate(e.date)) errors.push(`"${clean(e.eventTitle)}": the date must be a real date as YYYY-MM-DD.`);
  }
  if (errors.length) return { ok: false, errors };

  let milestones: any[] = [...(project?.milestones ?? [])];
  let phases: any[] = project?.phases ?? [];
  const moved: Line[] = [], confirmed: Line[] = [], added: Line[] = [], alreadyMatching: Line[] = [];
  const alsoMoved: any[] = [], needsConfirmation: any[] = [];
  const settled = new Map<string, string>(); // milestone or phase already set by this call -> date

  for (const e of list) {
    const title = clean(e.eventTitle), date = e.date;
    const ask = (reason: string, ms?: any[]) =>
      needsConfirmation.push({ event: title, date, reason, ...(ms?.length ? { milestones: ms.map((m) => `${m.name} (${day(m.dueDate) || "no date"})`) } : {}) });
    const live = milestones.filter((m) => m && !m.cancelled);
    if (!e.confirmed && !titleNamesProject(title, project)) { ask("the event title does not name this project"); continue; }
    let hits = namedByTitle(title, live);
    if (e.milestone !== undefined) {
      const named = live.filter((m) => key(m.name) === key(e.milestone));
      if (!e.confirmed && !named.some((m) => hits.includes(m))) { ask(`the event title does not end with "${clean(e.milestone)}"`, named); continue; }
      hits = named;
    }
    const all = hits;
    hits = hits.filter((m) => !isDone(m));
    if (!hits.length && all.length) { alreadyMatching.push({ milestone: all[0].name, type: all[0].type, date: day(all[0].dueDate), event: title }); continue; }

    if (!hits.length) {
      const name = clean(e.milestone) || clean(title.split(/\s[-–—]\s|:\s/).pop());
      if (!e.add) { ask("no open milestone has this name"); continue; }
      if (date < ctx.today) { ask("the date has passed: log finished work with log_completed_milestones"); continue; }
      if (!/\s[-–—]\s|:\s/.test(title) && !e.milestone) { ask("the title has no separate milestone name"); continue; }
      const sameDay = live.filter((m) => day(m.dueDate) === date);
      if (sameDay.length && !e.confirmed) { ask("another milestone is already on that date; it may be the same one", sameDay); continue; }
      milestones = [...milestones, {
        id: ctx.newId(), type: "non-billable", phase: "NB", name, fee: 0, startDate: date, dueDate: date, pctComplete: 0, status: "Not Started", notes: "",
        loggedBy: { via: "connector", by: ctx.by, at: ctx.at },
        calendarMatch: { date, title, via: "connector", by: ctx.by, at: ctx.at },
      }];
      added.push({ milestone: name, type: "non-billable", date, event: title });
      continue;
    }
    if (hits.length > 1) { ask("more than one open milestone has this name", hits); continue; }

    const m = hits[0], from = day(m.dueDate) || null, line: Line = { milestone: m.name, type: m.type, date, event: title };
    const phase = m.type === "billable" ? phases.find((p: any) => p.code === m.phase) : null;
    const slot = phase ? "phase:" + phase.code : "ms:" + m.id;
    if (settled.has(slot) && settled.get(slot) !== date) { ask("another event in this call gave this milestone or its phase a different date", [m]); continue; }
    const match = { date, title, via: "connector", by: ctx.by, at: ctx.at };
    if (from === date) {
      settled.set(slot, date);
      if (m.calendarEventId || m.calendarMatch?.date === date) { alreadyMatching.push(line); continue; }
      milestones = milestones.map((x) => x === m ? { ...m, calendarMatch: match } : x);
      confirmed.push(line);
      continue;
    }
    if (!e.confirmed) {
      // A person answered "Keep PMS Date" to this very Outlook date.
      if (m.outlookDateAck === date) { ask("someone chose to keep the PMS date over this calendar date", [m]); continue; }
      if (from && (date > addDays(from, MAX_MOVE_DAYS) || date < addDays(from, -MAX_MOVE_DAYS))) { ask(`that would move it more than ${MAX_MOVE_DAYS} days`, [m]); continue; }
    }
    settled.set(slot, date);
    // As projectWithSyncedDueDate in SettyPMS.html: a billable milestone, its
    // phase end and the phase's other billables are one date, and are pinned.
    // Unlike the page, finished ones stay where they are.
    milestones = milestones.map((x) => {
      if (x === m) {
        return { ...m, dueDate: date, outlookDateAck: null, ...(m.type === "billable" ? { dueDateManual: true } : {}),
          calendarMatch: match, dateSyncedBy: { via: "connector", by: ctx.by, at: ctx.at, from } };
      }
      if (phase && x.type === "billable" && x.phase === m.phase && !x.cancelled && !isDone(x) && day(x.dueDate) !== date) {
        alsoMoved.push({ milestone: x.name, from: day(x.dueDate) || null, to: date });
        return { ...x, dueDate: date, dueDateManual: true, outlookDateAck: null, dateSyncedBy: { via: "connector", by: ctx.by, at: ctx.at, from: day(x.dueDate) || null } };
      }
      return x;
    });
    if (phase) phases = phases.map((p: any) => p.code === m.phase ? { ...p, endDate: date, endDateManual: true } : p);
    moved.push({ ...line, from });
  }
  const changed = moved.length + confirmed.length + added.length > 0;
  return { ok: true, changed, project: changed ? { ...project, milestones, phases } : project, moved, confirmed, added, alreadyMatching, alsoMoved, needsConfirmation };
}
