// Site visit photos filed on the office drive, against the schedule (NY).
// People save a visit's pictures under the project's photos folder in a
// subfolder named by the date and who went: "2026-11-23_JT",
// "2026-08-26 Shari and Arjun site visit" (Sara, 2026-12-30). Pure rules for
// the drive walk (which folders to remember) and list_unlogged_site_photos;
// tested in sitePhotoFolders.test.mjs.
import { ACTIVE_STATUSES, CALENDAR_TEAM, LATE_FILING_DAYS, NEAR_DAYS, addDays, daysBetween, driveFolderId, parsePackageName } from "./scheduleDates.ts";

const PHOTO_EXT = new Set(["jpg", "jpeg", "png", "gif", "heic", "heif", "webp", "tif", "tiff", "bmp"]);

// The dated folder a picture sits in or under, when it is inside a photos
// folder: "05-<n>_PHOTOS/01-Pictures/2026-11-23_JT/iCloud Photos" gives the
// path up to "2026-11-23_JT". Null for anything else.
export function photoFolderOf(folderPath: string): { path: string; folder: string; date: string; label: string } | null {
  const parts = String(folderPath ?? "").split("/").map((s) => s.trim()).filter(Boolean);
  const i = parts.findIndex((s) => /photo|picture/i.test(s));
  if (i < 0) return null;
  for (let j = i; j < parts.length; j++) {
    const d = parsePackageName(parts[j]);
    if (d) return { path: parts.slice(0, j + 1).join("/"), folder: parts[j], date: d.date, label: d.title };
  }
  return null;
}

// What the walk keeps from the pictures it otherwise drops: drive files only.
export function pictureFolderCounts(files: Array<{ itemId?: string; ext?: string; folderPath?: string }>): Array<{ folder_path: string; pictures: number; folder_id: string | null }> {
  const n = new Map<string, number>(), ids = new Map<string, string | null>();
  for (const f of files ?? []) {
    if (!String(f?.itemId ?? "").startsWith("az:") || !PHOTO_EXT.has(String(f?.ext ?? "").toLowerCase())) continue;
    const at = photoFolderOf(String(f.folderPath ?? ""));
    if (!at) continue;
    n.set(at.path, (n.get(at.path) ?? 0) + 1);
    if (!ids.get(at.path)) ids.set(at.path, driveFolderId(f.itemId, at.path));
  }
  return [...n].map(([folder_path, pictures]) => ({ folder_path, pictures, folder_id: ids.get(folder_path) ?? null }));
}

const NOT_A_NAME = new Set(["site", "visit", "visits", "walk", "walkthrough", "survey", "photos", "photo", "pics", "pictures", "from", "field", "and", "the", "of", "svr", "notes", "progress", "mech", "elec", "plumbing"]);
const initialsOf = (name: string) => name.split(/[^A-Za-z]+/).filter(Boolean).map((w) => w[0].toUpperCase());

// Who a folder label names, from the staff directory. Initials match a person's
// full initials or first and last ("JT", "AKV"); a word matches a first name.
// Anything that fits two people, or nobody, is `unsure` and never guessed.
export function peopleInLabel(label: string, staff: Array<{ name?: string }>): { people: string[]; unsure: string[] } {
  const names = [...new Set((staff ?? []).map((s) => String(s?.name ?? "").trim()).filter(Boolean))];
  const people: string[] = [], unsure: string[] = [];
  for (const tok of String(label ?? "").split(/[^A-Za-z]+/).filter(Boolean)) {
    if (NOT_A_NAME.has(tok.toLowerCase())) continue;
    let hits: string[];
    if (/^[A-Z]{2,3}$/.test(tok)) {
      hits = names.filter((n) => { const i = initialsOf(n); return i.join("") === tok || (i.length >= 2 && i[0] + i[i.length - 1] === tok); });
    } else if (tok.length >= 3) {
      hits = names.filter((n) => n.split(/\s+/)[0].toLowerCase() === tok.toLowerCase());
    } else continue;
    if (hits.length === 1) { if (!people.includes(hits[0])) people.push(hits[0]); }
    else unsure.push(hits.length ? `${tok} (${hits.join(" or ")})` : tok);
  }
  return { people, unsure };
}

const day = (s: unknown) => String(s ?? "").slice(0, 10);
const isVisit = (m: any) => m && m.type === "non-billable" && !m.cancelled && /site\s*(visit|walk)|survey|field\s*(visit|report)/i.test(String(m.name ?? ""));
const firstNames = (people: string[]) => {
  const f = people.map((p) => p.split(/\s+/)[0]);
  const use = new Set(f).size === f.length ? f : people;
  return use.length > 1 ? use.slice(0, -1).join(", ") + " and " + use[use.length - 1] : use[0];
};

// Dated photo folders first seen since `since`, against each project's site
// visit entries. Read-only: a folder shows pictures were filed under a date and
// a name, which a person confirms before a visit is logged.
export function unloggedSitePhotos(rows: any[], projects: any[], staff: any[], opts: { today: string; since: string }) {
  const ny = new Map((projects ?? []).filter((p) => p?.team === CALENDAR_TEAM && !p.archived && p.projectNumber)
    .map((p) => [String(p.projectNumber).toUpperCase(), p]));
  const oldest = addDays(opts.since, -LATE_FILING_DAYS);
  const notLogged: any[] = [], namesMissing: any[] = [];
  let folders = 0, alreadyLogged = 0;
  const seen = new Set<string>();
  for (const r of rows ?? []) {
    const at = photoFolderOf(r?.folder_path);
    const p = ny.get(String(r?.project_prefix ?? "").toUpperCase());
    if (!at || !p || at.date > opts.today || at.date < oldest) continue;
    const k = p.projectNumber + "|" + at.path.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    folders++;
    const who = peopleInLabel(at.label, staff);
    const visits = (p.milestones ?? []).filter(isVisit).map((m: any) => ({ name: String(m.name ?? ""), date: day(m.dueDate) }))
      .filter((m: any) => m.date && Math.abs(daysBetween(m.date, at.date)) <= NEAR_DAYS);
    const sameDay = visits.find((m: any) => m.date === at.date);
    const clear = who.people.length > 0 && !who.unsure.length;
    const row = {
      project: p.projectNumber, projectName: p.name || null, projectStatus: p.status || null, projectManager: p.projectManager || null,
      folder: at.folder, date: at.date, pictures: Number(r.pictures) || 0,
      people: who.people, ...(who.unsure.length ? { unsure: who.unsure } : {}),
    };
    if (sameDay) {
      // On record. Worth a line only when the entry names nobody and the folder does.
      if (clear && /^site\s*visit\s*$/i.test(sameDay.name.trim())) {
        namesMissing.push({ ...row, logged: sameDay, entry: { name: "Site Visit- " + firstNames(who.people), date: at.date, renameFrom: sameDay.name, ...(r.folder_id ? { folderId: r.folder_id } : {}) } });
      } else alreadyLogged++;
      continue;
    }
    const reasons = [
      ...(!who.people.length ? ["the folder names nobody on the staff list: ask who went"] : []),
      ...(who.unsure.length ? ["part of the name is unclear: " + who.unsure.join(", ")] : []),
      ...(visits.length ? ["a site visit is logged within a few days: check whether it is this one"] : []),
      ...(!ACTIVE_STATUSES.has(String(p.status ?? "")) ? [`the project is ${p.status || "without a status"}`] : []),
    ];
    notLogged.push({
      ...row,
      ...(clear ? { entry: { name: "Site Visit- " + firstNames(who.people), date: at.date, notes: `From drive photos folder: ${at.folder}`, ...(r.folder_id ? { folderId: r.folder_id } : {}) } } : {}),
      ...(!clear && r.folder_id ? { folderId: r.folder_id } : {}),
      ...(reasons.length ? { reasons } : {}),
      ...(visits.length ? { loggedNearby: visits } : {}),
    });
  }
  const byDate = (a: any, b: any) => b.date.localeCompare(a.date) || String(a.project).localeCompare(String(b.project));
  return { folders, alreadyLogged, notLogged: notLogged.sort(byDate), namesMissing: namesMissing.sort(byDate) };
}
