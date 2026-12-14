// One pass of the scheduled portal-email intake (admin/ca-items-intake).
// Step 2 of PROPOSAL-portal-email-intake.md. I/O is injected so the loop can
// be tested without Supabase (caIntakeRun.test.mjs); the route in index.ts
// wires it to PostgREST and updateProjectRecord.
//
// Per run:
//   1. find the projects with a portal email on or after `since`;
//   2. for each, read ALL its portal emails (an item's full history builds its
//      status, question and received date) and, inside the version-guarded
//      write, plan the append against the project as it is NOW (planIntake);
//   3. append only NEW items, marked intakeReviewed:false. Nothing existing is
//      edited, so a PM with the project open merges the additions silently
//      (the PMS 3-way merge takes cloud-added array items without a prompt).
// A version race fails that project for this run; the next run retries it
// (the plan is idempotent by record id).
import { planIntake as planIntakeJs, applyStatusUpdates as applyStatusUpdatesJs } from "./caIntake.js";

// caIntake.js is plain JS shared with the browser; give its result a shape here.
type IntakeRecord = { id: string; number: string; title?: string; description?: string; status: string; [k: string]: unknown };
type IntakeUpdate = { kind: "rfi" | "submittal"; id: string; number: string; from: string; to: string; patch: Record<string, unknown>; intakeStatus: Record<string, unknown> };
type IntakePlan = { rfis: IntakeRecord[]; submittals: IntakeRecord[]; updates: IntakeUpdate[]; skipped: { matched: number; update: number; old: number; otherTrade: number; dismissed: number } };
const planIntake = planIntakeJs as (emails: any[], project: any, pid: string, opts: { vendors: string[]; since: string; at: string; updates?: boolean }) => IntakePlan;
const applyStatusUpdates = applyStatusUpdatesJs as (project: any, updates: IntakeUpdate[]) => { rfis: any[]; submittals: any[]; applied: number };

export const CA_STATUS = "In Construction Administration";

export type IntakeDeps = {
  since: string;                                   // YYYY-MM-DD
  at: string;                                      // ISO timestamp stamped on new records
  vendors: string[];                               // caIntake VENDORS names, e.g. ["Procore"]
  dryRun: boolean;
  statusUpdates?: boolean;                         // default true: move logged items forward on closing events
  addNew?: boolean;                                // default true. false = new items are NOT appended; they are
                                                   // reported in `queue` for a person (PortalIntake.html) to add
  budgetMs: number;
  maxProjects: number;
  now: () => number;
  recentProjectIds: (sinceIso: string) => Promise<string[]>;
  emailsFor: (pid: string) => Promise<any[]>;
  // Version-guarded read-modify-write; mutate returns the SAME object for "no change".
  writeProject: (pid: string, mutate: (proj: any) => any) => Promise<unknown>;
  log?: (msg: string) => void;
};

export type IntakeItem = { project: string; kind: "rfi" | "submittal"; number: string; title: string; status: string };
// A new item held for a person: `id` is the record id acceptQueued / dismissQueued take.
export type IntakeQueueItem = IntakeItem & { projectId: string; id: string; vendor: string; specSection: string; dateReceived: string; dueDate: string; from: string };
export type IntakeStatusChange = { project: string; kind: "rfi" | "submittal"; number: string; from: string; to: string };
export type IntakeSummary = {
  since: string; dryRun: boolean; projectsWithMail: number; projectsChecked: number;
  notInCA: number; created: { rfi: number; submittal: number }; items: IntakeItem[];
  updated: { rfi: number; submittal: number }; statusChanges: IntakeStatusChange[];
  skipped: { matched: number; update: number; old: number; otherTrade: number; dismissed: number }; failed: { project: string; error: string }[];
  queue: IntakeQueueItem[];
  stoppedEarly?: boolean; ms: number;
};

export async function runIntakePass(d: IntakeDeps): Promise<IntakeSummary> {
  const t0 = d.now();
  const s: IntakeSummary = {
    since: d.since, dryRun: d.dryRun, projectsWithMail: 0, projectsChecked: 0, notInCA: 0,
    created: { rfi: 0, submittal: 0 }, items: [], updated: { rfi: 0, submittal: 0 }, statusChanges: [],
    skipped: { matched: 0, update: 0, old: 0, otherTrade: 0, dismissed: 0 }, failed: [], queue: [], ms: 0,
  };
  const addNew = d.addNew !== false;
  const pids = [...new Set(await d.recentProjectIds(d.since + "T00:00:00Z"))].sort();
  s.projectsWithMail = pids.length;
  for (const pid of pids.slice(0, d.maxProjects)) {
    if (d.now() - t0 > d.budgetMs) { s.stoppedEarly = true; break; }
    s.projectsChecked++;
    try {
      const emails = await d.emailsFor(pid);
      let plan: IntakePlan | null = null;
      let label = pid;
      await d.writeProject(pid, (proj: any) => {
        label = proj?.projectNumber || proj?.name || pid;
        // Same scope as the tracker's picker: CA jobs only, never archived ones.
        if ((proj?.status || "") !== CA_STATUS || proj?.archived === true || proj?.archived === "true") { s.notInCA++; return proj; }
        plan = planIntake(emails, proj, pid, { vendors: d.vendors, since: d.since, at: d.at, updates: d.statusUpdates !== false });
        const newRfis = addNew ? plan.rfis : [], newSubs = addNew ? plan.submittals : [];
        if (d.dryRun || (!newRfis.length && !newSubs.length && !plan.updates.length)) return proj;
        const upd = applyStatusUpdates(proj, plan.updates);
        return { ...proj, rfis: [...upd.rfis, ...newRfis], submittals: [...upd.submittals, ...newSubs] };
      });
      const p = plan as IntakePlan | null;
      if (!p) continue;
      for (const k of ["matched", "update", "old", "otherTrade", "dismissed"] as const) s.skipped[k] += p.skipped[k] || 0;
      for (const [kind, recs] of [["rfi", p.rfis], ["submittal", p.submittals]] as const) {
        if (addNew) s.created[kind] += recs.length;
        for (const r of recs) {
          const item = { project: label, kind, number: r.number, title: r.title || r.description || "", status: r.status };
          if (addNew) s.items.push(item);
          else s.queue.push({ ...item, projectId: pid, id: r.id, vendor: String((r.intake as any)?.vendor || ""), specSection: String(r.specSection || ""),
            dateReceived: String(r.dateReceived || ""), dueDate: String(r.dueDate || ""), from: String(r.from || "") });
        }
      }
      for (const u of p.updates) {
        s.updated[u.kind]++;
        s.statusChanges.push({ project: label, kind: u.kind, number: u.number, from: u.from, to: u.to });
      }
    } catch (e) {
      const error = String((e as any)?.message ?? e);
      s.failed.push({ project: pid, error });
      d.log?.(`${pid}: ${error}`);
    }
  }
  if (!s.stoppedEarly && pids.length > d.maxProjects) s.stoppedEarly = true;
  s.ms = Math.round(d.now() - t0);
  return s;
}

// YYYY-MM-DD `days` before `nowMs` (UTC).
export function intakeSince(nowMs: number, days: number): string {
  return new Date(nowMs - days * 86400000).toISOString().slice(0, 10);
}

// ── the Portal Intake queue: a person's decision on held items ───────────────
// PortalIntake.html lists the items a pass with addNew:false reported, and an
// admin presses "Add to log" or "Not ours" on each. Both re-plan against the
// project as it is NOW inside the version-guarded write, so a stale page can
// never add a twin or an item that is no longer new.
export type QueueDeps = Pick<IntakeDeps, "at" | "vendors" | "emailsFor" | "writeProject">;
export type AcceptResult = { project: string; added: { kind: "rfi" | "submittal"; id: string; number: string }[]; notAdded: string[]; reason?: string };

// Append the named new items. No age limit (the person chose them), and no
// intakeReviewed:false: a person looked at it, the same as the Tracker's
// manual import. `intake.acceptedBy` records who.
export async function acceptQueued(d: QueueDeps, pid: string, ids: string[], who: string): Promise<AcceptResult> {
  const want = new Set((ids || []).map(String));
  const out: AcceptResult = { project: pid, added: [], notAdded: [] };
  const emails = await d.emailsFor(pid);
  await d.writeProject(pid, (proj: any) => {
    out.project = proj?.projectNumber || proj?.name || pid;
    out.added = [];
    if ((proj?.status || "") !== CA_STATUS || proj?.archived === true || proj?.archived === "true") { out.reason = "The project is not in Construction Administration."; return proj; }
    const plan = planIntake(emails, proj, pid, { vendors: d.vendors, since: "", at: d.at, updates: false });
    const mark = (r: IntakeRecord) => {
      const rec: IntakeRecord = { ...r, intake: { ...(r.intake as any), acceptedBy: who || null } };
      delete rec.intakeReviewed;
      return rec;
    };
    const rfis = plan.rfis.filter((r) => want.has(r.id)).map(mark);
    const subs = plan.submittals.filter((r) => want.has(r.id)).map(mark);
    if (!rfis.length && !subs.length) return proj;
    for (const r of rfis) out.added.push({ kind: "rfi", id: r.id, number: r.number });
    for (const r of subs) out.added.push({ kind: "submittal", id: r.id, number: r.number });
    return { ...proj, rfis: [...(proj.rfis || []), ...rfis], submittals: [...(proj.submittals || []), ...subs] };
  });
  const got = new Set(out.added.map((a) => a.id));
  out.notAdded = [...want].filter((id) => !got.has(id));
  if (out.notAdded.length && !out.reason) out.reason = "Already in the log, marked Not ours, or no longer found in the portal emails.";
  return out;
}

// "Not ours" (restore:false) adds the ids to project.caPortalDismissed so no
// later pass offers them; restore:true takes them back out.
export async function dismissQueued(d: Pick<IntakeDeps, "writeProject">, pid: string, ids: string[], restore = false): Promise<{ project: string; dismissed: number }> {
  const list = [...new Set((ids || []).map(String).filter(Boolean))];
  let label = pid, count = 0;
  await d.writeProject(pid, (proj: any) => {
    label = proj?.projectNumber || proj?.name || pid;
    const had: string[] = Array.isArray(proj?.caPortalDismissed) ? proj.caPortalDismissed.map(String) : [];
    const next = restore ? had.filter((id) => !list.includes(id)) : [...new Set([...had, ...list])];
    count = next.length;
    if (next.length === had.length) return proj;
    return { ...proj, caPortalDismissed: next };
  });
  return { project: label, dismissed: count };
}
