// timesheetFeed.js — reads the body SETTYfy posts to
// POST /pms-billing-feed/v1/pms/timesheet-hours and turns it into the rows
// pms_timesheet_load() takes. Pure: no network, no database, so it is tested
// from the repo root (timesheetFeed.test.mjs).
//
// Body:
//   {
//     "from": "2026-12-01", "to": "2026-12-21",      // optional, both or neither
//     "entries": [
//       { "projectNumber": "SAPX216001.00", "date": "2026-12-18", "hours": 7.5,
//         "employee": "Jane Doe", "employeeEmail": "jane.doe@setty.com",
//         "sovLine": "30% Design", "note": "" }
//     ]
//   }
//
// With from/to the post is the WHOLE truth for that period: hours already
// stored inside it that the post does not repeat are removed. Without them the
// entries are only added or replaced, never removed.
//
// The whole post is refused when any entry is wrong, the same way the database
// function refuses a whole file: a feed that half-loads is worse than one that
// says no.

export const MAX_ENTRIES = 20000;
export const MAX_PERIOD_DAYS = 366;
const MAX_ERRORS = 50;

const isObj = (v) => v != null && typeof v === "object" && !Array.isArray(v);
const text = (v) => (v == null ? "" : String(v)).trim();

// First of the given names the entry carries (camelCase or snake_case).
function pick(e, names) {
  for (const n of names) if (e[n] != null && e[n] !== "") return e[n];
  return "";
}

// "2026-12-18" for a real calendar day in that exact form, else "".
export function isoDay(v) {
  const s = text(v);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return "";
  const y = +m[1], mo = +m[2], d = +m[3];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d ? s : "";
}

// A number of hours, rounded to 2 places; null when it is not a plain number.
export function feedHours(v) {
  if (typeof v === "number") return Number.isFinite(v) ? Math.round(v * 100) / 100 : null;
  const s = text(v);
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  return Math.round(Number(s) * 100) / 100;
}

const daysBetween = (a, b) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86400000);

// → { ok: true, from, to, rows, zeroHours }
//   { ok: false, error, errors?: [{ index, field, message }], errorCount? }
export function readTimesheetFeed(body) {
  if (!isObj(body)) return { ok: false, error: "The body must be a JSON object with an \"entries\" list." };
  const entries = body.entries;
  if (!Array.isArray(entries)) return { ok: false, error: "\"entries\" is missing or is not a list." };
  if (entries.length > MAX_ENTRIES) {
    return { ok: false, error: `${entries.length} entries in one post; send at most ${MAX_ENTRIES} (split it by month).` };
  }

  const hasFrom = text(body.from) !== "", hasTo = text(body.to) !== "";
  let from = "", to = "";
  if (hasFrom || hasTo) {
    if (!hasFrom || !hasTo) return { ok: false, error: "Send \"from\" and \"to\" together, or neither." };
    from = isoDay(body.from); to = isoDay(body.to);
    if (!from || !to) return { ok: false, error: "\"from\" and \"to\" must be dates written YYYY-MM-DD." };
    if (from > to) return { ok: false, error: "\"from\" is after \"to\"." };
    if (daysBetween(from, to) + 1 > MAX_PERIOD_DAYS) {
      return { ok: false, error: `The period is longer than ${MAX_PERIOD_DAYS} days; send it in smaller pieces.` };
    }
  }
  if (!entries.length && !from) {
    return { ok: false, error: "\"entries\" is empty. To clear a period, send \"from\" and \"to\" with it." };
  }

  const rows = [], errors = [];
  let errorCount = 0, zeroHours = 0;
  const bad = (index, field, message) => { errorCount++; if (errors.length < MAX_ERRORS) errors.push({ index, field, message }); };

  entries.forEach((e, index) => {
    if (!isObj(e)) { bad(index, "", "not an object"); return; }
    const project_number = text(pick(e, ["projectNumber", "project_number"])).toUpperCase();
    const rawDate = pick(e, ["date", "workDate", "work_date"]);
    const work_date = isoDay(rawDate);
    const rawHours = pick(e, ["hours"]);
    const hours = feedHours(e.hours === 0 ? 0 : rawHours);
    const employee = text(pick(e, ["employee", "employeeName", "employee_name"]));
    const employee_email = text(pick(e, ["employeeEmail", "employee_email"])).toLowerCase();
    const sov_line = text(pick(e, ["sovLine", "sov_line"]));
    const note = text(pick(e, ["note", "notes"])).slice(0, 2000);

    let ok = true;
    if (!project_number) { bad(index, "projectNumber", "missing"); ok = false; }
    else if (project_number.length > 60) { bad(index, "projectNumber", "longer than 60 characters"); ok = false; }
    if (!work_date) { bad(index, "date", text(rawDate) ? `"${text(rawDate).slice(0, 30)}" is not a date written YYYY-MM-DD` : "missing"); ok = false; }
    else if (from && (work_date < from || work_date > to)) { bad(index, "date", `${work_date} is outside ${from} to ${to}`); ok = false; }
    if (hours == null) { bad(index, "hours", e.hours == null || e.hours === "" ? "missing" : "not a number"); ok = false; }
    else if (Math.abs(hours) > 1000) { bad(index, "hours", "more than 1000 hours in one entry"); ok = false; }
    if (employee.length > 200) { bad(index, "employee", "longer than 200 characters"); ok = false; }
    if (employee_email.length > 200) { bad(index, "employeeEmail", "longer than 200 characters"); ok = false; }
    if (sov_line.length > 300) { bad(index, "sovLine", "longer than 300 characters"); ok = false; }
    if (!ok) return;
    if (hours === 0) { zeroHours++; return; }       // nothing to store; not an error
    rows.push({ project_number, work_date, hours, employee, employee_email, sov_line, note });
  });

  if (errorCount) {
    return {
      ok: false,
      error: `${errorCount} of ${entries.length} entries cannot be read. Nothing was loaded.`,
      errorCount, errors,
    };
  }
  if (!rows.length && !from) {
    return { ok: false, error: "Every entry has 0 hours, so there is nothing to load." };
  }
  return { ok: true, from, to, rows, zeroHours };
}
