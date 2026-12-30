// Completed non-billable milestones logged from a chat
// (log_completed_milestones): site visits, with the names of the people who
// went, and other non-billable deliverables already done. Pure rules, tested in
// nonBillableLog.test.mjs. The row has the shape the PMS "+ Non-Billable
// Milestone" dialog makes (AddNonBillableModal in SettyPMS.html), at 100%.
//
// It only ever adds a non-billable row, renames one, or completes an open one
// on the day it was really done: a billable milestone
// (fees, invoices, percent) is never read as a match and never changed.

export const LOG_ENTRIES_MAX = 25;
export const LOG_NAME_MAX = 200;

// `folder` is a link the caller already checked is inside the project:
// { label, drive, path } on the office drive, or { label, url }.
export type LogEntry = { name: string; date: string; notes?: string; renameFrom?: string; completes?: string; allowSameDay?: boolean; folder?: Record<string, unknown> };
export type LogContext = { today: string; at: string; by: string; newId: () => string };
export type LogPlan =
  | { ok: false; errors: string[] }
  | {
    ok: true; changed: boolean; project: any;
    added: Array<{ name: string; date: string }>;
    renamed: Array<{ from: string; to: string; date: string }>;
    completed: Array<{ name: string; date: string; wasDue: string | null }>;
    alreadyLogged: Array<{ name: string; date: string }>;
    needsConfirmation: Array<{ name: string; date: string; onThatDay: string[] }>;
  };

const clean = (s: unknown) => String(s ?? "").replace(/\s+/g, " ").trim();
// "Site Visit- Kevin" and "site visit - kevin" are one name.
const key = (s: unknown) => clean(s).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export function isRealDate(s: unknown): boolean {
  const t = String(s ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return false;
  const d = new Date(t + "T00:00:00Z");
  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === t;
}

const isOpenNonBillable = (m: any) => !!m && m.type === "non-billable" && !m.cancelled;
const isDone = (m: any) => (Number(m.pctComplete) || 0) >= 100 || m.status === "Completed";
const dayOf = (m: any) => String(m?.dueDate ?? "").slice(0, 10);

// One problem anywhere writes nothing. A row already on record is left alone
// and reported, so running the same list twice adds nothing.
export function planCompletedMilestones(project: any, entries: LogEntry[], ctx: LogContext): LogPlan {
  const errors: string[] = [];
  const list = Array.isArray(entries) ? entries : [];
  if (!list.length) errors.push("No entries were given.");
  if (list.length > LOG_ENTRIES_MAX) errors.push(`At most ${LOG_ENTRIES_MAX} entries per call.`);
  let milestones: any[] = Array.isArray(project?.milestones) ? [...project.milestones] : [];
  const added: any[] = [], renamed: any[] = [], completed: any[] = [], alreadyLogged: any[] = [], needsConfirmation: any[] = [];

  for (const e of list) {
    const name = clean(e?.name), date = String(e?.date ?? ""), notes = clean(e?.notes);
    const label = `"${name || "(no name)"}" ${date}`;
    if (!key(name)) { errors.push(`${label}: a name is needed.`); continue; }
    if (name.length > LOG_NAME_MAX) { errors.push(`${label}: the name is over ${LOG_NAME_MAX} characters.`); continue; }
    if (!isRealDate(date)) { errors.push(`${label}: the date must be a real date as YYYY-MM-DD.`); continue; }
    if (date > ctx.today) { errors.push(`${label}: the date is in the future, so it cannot be logged as completed.`); continue; }

    if (e.completes !== undefined) {
      const named = milestones.filter((m) => isOpenNonBillable(m) && [key(e.completes), key(name)].includes(key(m.name)));
      const open = named.filter((m) => !isDone(m));
      if (!open.length && named.some((m) => dayOf(m) === date)) { alreadyLogged.push({ name, date }); continue; }
      if (open.length !== 1) {
        errors.push(`${label}: ${open.length ? "more than one" : "no"} open non-billable milestone named "${clean(e.completes)}".`);
        continue;
      }
      const m = open[0], from = dayOf(m) || null;
      milestones = milestones.map((x) => x === m ? {
        ...m, name, dueDate: date, pctComplete: 100, status: "Completed",
        ...(notes ? { notes: [clean(m.notes), notes].filter(Boolean).join(" | ") } : {}),
        // The calendar keeps the planned day: do not ask to move this back to it.
        ...(from && from !== date && m.calendarEventId ? { outlookDateAck: from } : {}),
        ...(e.folder && !m.sourceFolder ? { sourceFolder: e.folder } : {}),
        completedBy: { via: "connector", by: ctx.by, at: ctx.at, from },
      } : x);
      completed.push({ name, date, wasDue: from });
      continue;
    }

    const sameDay = milestones.filter((m) => isOpenNonBillable(m) && dayOf(m) === date);
    const same = sameDay.find((m) => key(m.name) === key(name));

    if (e.renameFrom !== undefined) {
      const hits = sameDay.filter((m) => key(m.name) === key(e.renameFrom));
      if (!hits.length && same) { alreadyLogged.push({ name: same.name, date }); continue; }
      if (hits.length !== 1) {
        errors.push(`${label}: ${hits.length ? "more than one" : "no"} non-billable milestone named "${clean(e.renameFrom)}" on that date.` +
          (sameDay.length ? ` On that date: ${sameDay.map((m) => m.name).join("; ")}.` : ""));
        continue;
      }
      if (!isDone(hits[0])) { errors.push(`${label}: "${hits[0].name}" is not completed; a person changes it in the PMS.`); continue; }
      if (clean(hits[0].name) === name) { alreadyLogged.push({ name, date }); continue; }
      milestones = milestones.map((m) => m === hits[0]
        ? { ...m, name, ...(e.folder && !m.sourceFolder ? { sourceFolder: e.folder } : {}), renamedBy: { via: "connector", by: ctx.by, at: ctx.at, from: clean(hits[0].name) } } : m);
      renamed.push({ from: hits[0].name, to: name, date });
      continue;
    }

    if (same) {
      if (isDone(same)) alreadyLogged.push({ name: same.name, date });
      else errors.push(`${label}: already on the schedule but not completed. To mark it complete on that date, send its name in completes.`);
      continue;
    }
    // Another entry on that day is often the same visit under another name.
    if (sameDay.length && !e.allowSameDay) {
      needsConfirmation.push({ name, date, onThatDay: sameDay.map((m) => m.name) });
      continue;
    }
    milestones.push({
      id: ctx.newId(), type: "non-billable", phase: "NB", name, fee: 0,
      startDate: date, dueDate: date, pctComplete: 100, status: "Completed", notes,
      ...(e.folder ? { sourceFolder: e.folder } : {}),
      loggedBy: { via: "connector", by: ctx.by, at: ctx.at },
    });
    added.push({ name, date });
  }

  if (errors.length) return { ok: false, errors };
  const changed = added.length + renamed.length + completed.length > 0;
  return { ok: true, changed, project: changed ? { ...project, milestones } : project, added, renamed, completed, alreadyLogged, needsConfirmation };
}
