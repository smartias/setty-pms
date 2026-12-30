// Which milestone due dates are real, and which Outgoing packages are not on
// the schedule yet. Pure rules for list_milestones, list_placeholder_dates and
// list_unlogged_outgoing; tested in scheduleDates.test.mjs.
//
// The NY rule (Sara, 2026-12-30): a date is real once the milestone is synced
// to the NYC Shared Calendar (`calendarEventId`). Any other open date is a
// placeholder waiting for the schedule: never "overdue", but never forgotten.
// Only NY has that calendar, so no other office's date is judged.

export const CALENDAR_TEAM = "NY";
export const NEAR_DAYS = 3;
// A package saved a little late is still reported; older folders are history.
export const LATE_FILING_DAYS = 14;
// Work under way. Proposals, on-hold, completed and cancelled jobs wait on nothing.
export const ACTIVE_STATUSES = new Set(["In Progress", "In Construction Administration", "In for Review", "Top Priority", "Not Started"]);

export type DateStatus = "on calendar" | "placeholder" | "no date";

const day = (s: unknown) => String(s ?? "").slice(0, 10);
const isDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);
const done = (m: any) => String(m?.status ?? "") === "Completed" || Number(m?.pctComplete ?? 0) >= 100;
const open = (m: any) => !!m && !m.cancelled && !done(m);

export function addDays(iso: string, n: number): string {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86400000);
export const nyToday = (now = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);

// Synced from the PMS, or matched to a calendar event by the connector
// (calendarSync.ts), which holds only while the date is still that one.
export const onCalendar = (m: any) => !!m?.calendarEventId || (!!m?.calendarMatch?.date && m.calendarMatch.date === day(m.dueDate));

// Null when there is nothing to say: finished or cancelled work, or an office
// without the shared calendar.
export function dateStatus(m: any, team: unknown): DateStatus | null {
  if (team !== CALENDAR_TEAM || !open(m)) return null;
  if (!isDay(day(m.dueDate))) return "no date";
  return onCalendar(m) ? "on calendar" : "placeholder";
}

// A construction phase, by the milestone's NAME: PMs rename phases and keep the
// code. Documents, cost work and what comes before or after construction are not it.
export const isConstructionPhase = (m: any) => {
  const n = String(m?.name ?? "");
  return m?.type === "billable" && /\bCA\b|\bconstruction\b/i.test(n) &&
    !/\b(pre|post)[\s-]*(CA|construction)\b|construction\s+(doc|drawing|cost|estimate|set)/i.test(n);
};

// Its end date comes from the contractor's schedule. Until that is confirmed on
// the calendar, the project manager has to get one (Sara, 2026-12-30).
export const needsConstructionSchedule = (m: any, team: unknown) =>
  isConstructionPhase(m) && ["placeholder", "no date"].includes(dateStatus(m, team) ?? "");

export type NeedsConstruction = {
  project: string | null; name: string | null; projectManager: string | null; status: string;
  inConstruction: boolean; milestones: Array<{ name: string; placeholderDate: string | null }>;
};

export type WaitingProject = {
  project: string | null; name: string | null; projectManager: string | null; status: string;
  waiting: Array<{ name: string; type: string; placeholderDate: string | null; daysPast: number }>;
  laterPlaceholders: number;
  nextOnCalendar: { name: string; due: string } | null;
};

// Every active NY project with a date still to come from the schedule: the
// placeholders already passed or inside `withinDays`, the rest only counted
// (a construction phase two years out needs nobody's attention today).
export function placeholderReport(projects: any[], opts: { today: string; withinDays: number; projectManager?: string }) {
  const horizon = addDays(opts.today, opts.withinDays);
  const pm = String(opts.projectManager ?? "").trim().toLowerCase();
  const waiting: WaitingProject[] = [];
  const construction: NeedsConstruction[] = [];
  const overdue: Array<{ project: string | null; name: string | null; projectManager: string | null; milestone: string; type: string; due: string; daysPast: number }> = [];
  for (const p of projects ?? []) {
    if (p?.team !== CALENDAR_TEAM || p.archived || !ACTIVE_STATUSES.has(String(p.status ?? ""))) continue;
    if (pm && !String(p.projectManager ?? "").toLowerCase().includes(pm)) continue;
    const id = { project: p.projectNumber || null, name: p.name || null, projectManager: p.projectManager || null };
    const now: WaitingProject["waiting"] = [];
    let later = 0;
    const onCal: Array<{ name: string; due: string }> = [];
    for (const m of p.milestones ?? []) {
      const st = dateStatus(m, p.team), due = day(m?.dueDate);
      if (!st) continue;
      if (st === "on calendar") {
        if (due < opts.today) overdue.push({ ...id, milestone: m.name, type: m.type, due, daysPast: daysBetween(due, opts.today) });
        else onCal.push({ name: m.name, due });
      } else if (st === "no date") now.push({ name: m.name, type: m.type, placeholderDate: null, daysPast: 0 });
      else if (due <= horizon) now.push({ name: m.name, type: m.type, placeholderDate: due, daysPast: Math.max(0, daysBetween(due, opts.today)) });
      else later++;
    }
    // At any distance: a guessed end date two years out still needs the schedule.
    const ca = (p.milestones ?? []).filter((m: any) => needsConstructionSchedule(m, p.team));
    if (ca.length) construction.push({ ...id, status: p.status, inConstruction: p.status === "In Construction Administration",
      milestones: ca.map((m: any) => ({ name: m.name, placeholderDate: day(m.dueDate) || null })) });
    if (!now.length) continue;
    now.sort((a, b) => b.daysPast - a.daysPast || String(a.placeholderDate ?? "").localeCompare(String(b.placeholderDate ?? "")));
    onCal.sort((a, b) => a.due.localeCompare(b.due));
    waiting.push({ ...id, status: p.status, waiting: now, laterPlaceholders: later, nextOnCalendar: onCal[0] ?? null });
  }
  const pmKey = (x: { projectManager: string | null }) => x.projectManager ?? "\uffff";
  waiting.sort((a, b) => pmKey(a).localeCompare(pmKey(b)) || b.waiting[0].daysPast - a.waiting[0].daysPast);
  overdue.sort((a, b) => b.daysPast - a.daysPast);
  construction.sort((a, b) => Number(b.inConstruction) - Number(a.inConstruction) || pmKey(a).localeCompare(pmKey(b)));
  return { waiting, overdue, construction };
}

// Every NY milestone that is on the calendar and dated inside a window, done or
// not, on-hold projects and pursuits included: the list a reader holds against
// the NYC Shared Calendar to find one the calendar no longer shows.
export const isOnHold = (status: unknown) => /\bhold\b/i.test(String(status ?? ""));
export function calendarMilestones(projects: any[], opts: { from: string; to: string }) {
  const out: Array<{ project: string | null; name: string | null; projectStatus: string | null; onHold: boolean;
    projectManager: string | null; milestone: string; type: string; due: string; complete: boolean }> = [];
  for (const p of projects ?? []) {
    if (p?.team !== CALENDAR_TEAM || p.archived) continue;
    for (const m of p.milestones ?? []) {
      const due = day(m?.dueDate);
      if (!m || m.cancelled || !isDay(due) || due < opts.from || due > opts.to || !onCalendar(m)) continue;
      out.push({ project: p.projectNumber || null, name: p.name || null, projectStatus: p.status || null, onHold: isOnHold(p.status),
        projectManager: p.projectManager || p.deputyProjectManager || null, milestone: String(m.name ?? ""), type: String(m.type ?? ""), due, complete: done(m) });
    }
  }
  return out.sort((a, b) => a.due.localeCompare(b.due) || String(a.project).localeCompare(String(b.project)));
}

// ── Outgoing packages against the schedule ─────────────────────────────────
// Folder names are typed by hand: "2026-12-23_Updated Filing Set",
// "2026_12_22 Draft Field Report", "2026-12-3 Updated Drawings".
export function parsePackageName(name: string): { date: string; title: string } | null {
  const m = /^\s*(\d{4})[-_.](\d{1,2})[-_.](\d{1,2})(?!\d)[\s_.\-]*(.*)$/.exec(String(name ?? ""));
  if (!m) return null;
  const date = `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  const d = new Date(date + "T00:00:00Z");
  if (isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== date) return null;
  return { date, title: m[4].replace(/_/g, " ").replace(/\s+/g, " ").trim() };
}

// The package folder and the number its Outgoing folder carries. One NY job
// names it "99-<number>_OUT", which the file index does not class as Outgoing.
export function packageOf(folderPath: string): { folder: string; number: string | null; path: string } | null {
  const parts = String(folderPath ?? "").split("/").map((s) => s.trim()).filter(Boolean);
  const i = parts.findIndex((s) => /outgoing/i.test(s) || /^99-.*_out$/i.test(s));
  if (i < 0 || !parts[i + 1]) return null;
  const num = /[A-Z]{4}\d{6}(?:\.\d{2})?/i.exec(parts[i]);
  return { folder: parts[i + 1], number: num ? num[0].toUpperCase() : null, path: parts.slice(0, i + 2).join("/") };
}

// The drive id of a folder, from the id of a file in or under it. `relFolder`
// is the folder's path inside the project folder. Null for a SharePoint file:
// its id names the file, not a path.
export function driveFolderId(itemId: unknown, relFolder: string): string | null {
  const id = String(itemId ?? "");
  const i = id.indexOf("/" + relFolder + "/");
  return id.startsWith("az:") && relFolder && i > 0 ? id.slice(0, i + 1 + relFolder.length) : null;
}

const words = (s: unknown) => String(s ?? "").toLowerCase().replace(/[^a-z0-9%]+/g, " ").trim();
const base = (n: string) => n.replace(/\.\d+$/, "");

export function unloggedOutgoing(rows: any[], projects: any[], opts: { today: string; since: string }) {
  const ny = (projects ?? []).filter((p) => p?.team === CALENDAR_TEAM && !p.archived && p.projectNumber);
  const byNumber = new Map(ny.map((p) => [String(p.projectNumber).toUpperCase(), p]));
  const oldest = addDays(opts.since, -LATE_FILING_DAYS);
  const packages = new Map<string, { number: string; folder: string; date: string; title: string; files: number; folderId: string | null }>();
  for (const r of rows ?? []) {
    const at = packageOf(r?.folder_path);
    const parsed = at && parsePackageName(at.folder);
    if (!at || !parsed || parsed.date > opts.today || parsed.date < oldest) continue;
    const number = at.number ?? String(r.project_prefix ?? "").toUpperCase();
    const k = number + "|" + at.folder.toLowerCase();
    const seen = packages.get(k);
    const folderId = driveFolderId(r.item_id, at.path);
    if (seen) { seen.files++; seen.folderId ??= folderId; }
    else packages.set(k, { number, folder: at.folder, ...parsed, files: 1, folderId });
  }
  const notLogged: any[] = [], needsLook: any[] = [];
  // Counted apart so the three lists always add up to `packages` (Monday run, 2026-12-30).
  const noNyProject: Array<{ number: string; folder: string; date: string }> = [];
  let alreadyLogged = 0;
  for (const k of [...packages.values()].sort((a, b) => b.date.localeCompare(a.date) || a.number.localeCompare(b.number))) {
    const own = byNumber.get(k.number);
    // Sub-projects can share the parent's folder, and the parent record may be archived.
    const owners = own ? [own] : ny.filter((p) => base(String(p.projectNumber).toUpperCase()) === base(k.number));
    if (!owners.length) { noNyProject.push({ number: k.number, folder: k.folder, date: k.date }); continue; }
    const near = owners.flatMap((p) => (p.milestones ?? [])
      .filter((m: any) => m && m.type === "non-billable" && !m.cancelled && isDay(day(m.dueDate)) && Math.abs(daysBetween(day(m.dueDate), k.date)) <= NEAR_DAYS)
      .map((m: any) => ({ name: String(m.name ?? ""), date: day(m.dueDate), completed: done(m), project: p.projectNumber })));
    const title = words(k.title);
    if (title && near.some((m) => m.completed && (words(m.name) === title || words(m.name).startsWith(title + " ")))) { alreadyLogged++; continue; }
    const row = {
      project: own ? own.projectNumber : null, projectName: own ? own.name || null : null, projectStatus: own ? own.status || null : null, projectManager: own ? own.projectManager || null : null,
      ...(own ? {} : { sharedFolderOf: owners.map((p) => ({ project: p.projectNumber, name: p.name || null, status: p.status || null, projectManager: p.projectManager || null })) }),
      folder: k.folder, date: k.date, files: k.files,
      entry: { name: k.title, date: k.date, notes: `From Outgoing folder: ${k.folder}`, ...(k.folderId ? { folderId: k.folderId } : {}) },
    };
    const reasons = [
      ...(!own ? ["the folder is shared by several projects: pick the one it was for"] : []),
      ...(!k.title ? ["the folder has a date but no description"] : []),
      ...(/site\s*(visit|walk)/i.test(k.title) ? ["it names a site visit: ask who went"] : []),
      ...(near.length ? ["an entry close to that date may already be this package"] : []),
      ...(own && !ACTIVE_STATUSES.has(String(own.status ?? "")) ? [`the project is ${own.status || "without a status"}`] : []),
    ];
    if (reasons.length) needsLook.push({ ...row, reasons, ...(near.length ? { loggedNearby: near.map(({ name, date, completed }) => ({ name, date, completed })) } : {}) });
    else notLogged.push(row);
  }
  return { packages: packages.size - noNyProject.length, alreadyLogged, notLogged, needsLook, noNyProjectCount: noNyProject.length, noNyProject };
}
