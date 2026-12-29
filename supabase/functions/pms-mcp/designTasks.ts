// get_design_tasks: the firm's design task lists (pms_design_tasks), by
// discipline and phase. Pure: filters and shapes rows; index.ts reads them.

export type DesignTaskRow = {
  task_id: string; discipline: string; phase: string; code: string;
  title?: string | null; task: string; responsibility?: string | null;
};

export const DESIGN_TASK_PHASES = ["Start-up", "SD", "DD", "CD", "CA"] as const;

/** "50% DD Submission" -> DD. Permit and bid sets are CD work. null = not recognised. */
export function designTaskPhase(input: string): string | null {
  const s = input.toLowerCase();
  if (/start[\s-]*up|kick[\s-]*off|inception|initiation/.test(s)) return "Start-up";
  if (/\bca\b|construction admin|construction phase/.test(s)) return "CA";
  if (/\bsds?\b|schematic|concept/.test(s)) return "SD";
  if (/\bdds?\b|design development/.test(s)) return "DD";
  if (/\bcds?\b|construction doc|permit|\bbid\b/.test(s)) return "CD";
  return null;
}

/** The list a discipline name means. null = the firm has no list for it. */
export function designTaskDiscipline(input: string): string | null {
  const s = input.toLowerCase().trim();
  if (/^(fp|f)$|fire\s*prot|sprinkler/.test(s)) return "Fire Protection";
  // The electrical list covers Division 28 (fire alarm).
  if (/^(e|fa)$|\belec|fire\s*alarm/.test(s)) return "Electrical";
  if (/^(m|h)$|mech|hvac/.test(s)) return "Mechanical";
  if (/^p$|plumb/.test(s)) return "Plumbing";
  if (/^(pm|pmtf)$|project\s*man/.test(s)) return "Project Management";
  return null;
}

export const DESIGN_TASKS_NOTE =
  "Nobody ticks these off, so there is no status to report. Do not hand the person the whole list or ask them to go " +
  "through it. When the question is about a PROJECT ('are we ready for DD?', 'what are we missing?', 'I just took this " +
  "job over'), look for evidence of each task yourself (get_project, list_project_documents, find_document, " +
  "search_emails, search_notes, find_latest_drawing_sets, list_action_items), then answer with the FEW that matter: " +
  "the ones with nothing on file, or whose evidence is out of date, most consequential first, each with what you " +
  "searched and what to do next. Say 'nothing found on file', never 'not done': calculations, calls and reviews often " +
  "leave no file. Skip tasks that do not fit the job (its scope, size, disciplines, performance specification, no " +
  "existing building, no CA in the contract) and check the contracted scope before suggesting work. When the question " +
  "is general ('what does an electrical engineer do in SD?'), explain from the tasks in plain words. These are the " +
  "firm's general lists; a project's contract and the agency's own submission requirements come first.";

export function shapeDesignTasks(rows: DesignTaskRow[], args: { discipline?: string; phase?: string; query?: string }) {
  const lists = [...new Set(rows.map((r) => r.discipline))];
  let discipline: string | null = null, phase: string | null = null;
  if (args.discipline?.trim()) {
    discipline = designTaskDiscipline(args.discipline);
    if (!discipline) return { tasks: 0, reason: `The firm has no design task list for "${args.discipline.trim()}".`, listsOnFile: lists };
  }
  if (args.phase?.trim()) {
    phase = designTaskPhase(args.phase);
    if (!phase) return { tasks: 0, reason: `"${args.phase.trim()}" is not a phase of these lists.`, phases: [...DESIGN_TASK_PHASES] };
  }
  const words = (args.query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const hits = rows.filter((r) =>
    (!discipline || r.discipline === discipline) && (!phase || r.phase === phase) &&
    words.every((w) => `${r.title ?? ""} ${r.task}`.toLowerCase().includes(w)));
  if (!hits.length) {
    return { tasks: 0, reason: "No task matches those filters.",
      coverage: "The project management list covers starting a job only (phase 'Start-up'); the discipline lists run SD to CA, except fire protection, which stops at CD." };
  }
  const groups = new Map<string, { discipline: string; phase: string; tasks: unknown[] }>();
  for (const r of hits) {
    const key = r.discipline + "|" + r.phase;
    if (!groups.has(key)) groups.set(key, { discipline: r.discipline, phase: r.phase, tasks: [] });
    groups.get(key)!.tasks.push({ id: r.task_id, code: r.code, ...(r.title ? { title: r.title } : {}), task: r.task,
      ...(r.responsibility ? { responsibility: r.responsibility } : {}) });
  }
  return { tasks: hits.length, groups: [...groups.values()], note: DESIGN_TASKS_NOTE };
}
