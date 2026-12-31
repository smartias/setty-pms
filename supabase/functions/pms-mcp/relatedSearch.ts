// Related Projects in project-scoped searches.
//
// Projects that share a Related Projects group are one real-world effort kept
// as several PMS records (phases, sister buildings, task orders). Someone who
// asks about "the Bush Terminal job" means the group, and a search that reads
// one record answers "nothing" for something filed under its sibling.
//
// search_emails and search_rfis_submittals merge the siblings' rows into one
// ranked list. The tools wrapped here do not merge, because their answers are
// not flat lists: a drawing search reports index coverage per project, a
// document search ranks inside one project's folders, a milestone list is one
// project's schedule. Instead the named project's answer is returned exactly
// as before, and each sibling's own answer to the same question is attached
// under `relatedProjects.results`, labelled with its project.
//
// Rules the wrapper keeps:
//   - The named project's answer is never changed or delayed by a sibling: if
//     it is an error, or anything about the siblings fails, it is returned as
//     it was.
//   - A sibling that fails becomes a row with `error`, not a failed call.
//   - includeRelated: false leaves the siblings out and says so.
//   - The answer always says which siblings were searched, or why not.
//
// Pure (the project lookups are passed in), so the tests run the shipped code.

export const RELATED_MAX_SIBLINGS = 6;

type ToolResult = { content: Array<{ type: string; text?: string }> };

/** The object a tool answered with, or null when it is not one JSON object. */
export function parseToolResult(res: unknown): Record<string, unknown> | null {
  const content = (res as ToolResult | null)?.content;
  if (!Array.isArray(content) || content.length !== 1) return null;
  const only = content[0];
  if (!only || only.type !== "text" || typeof only.text !== "string") return null;
  try {
    const v = JSON.parse(only.text);
    return v && typeof v === "object" && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

export const siblingLabel = (s: any): string =>
  [s?.projectNumber, s?.name ? "(" + s.name + ")" : null].filter(Boolean).join(" ") || String(s?.id ?? "");

export type RelatedDeps = {
  /** number, id or name -> project row id, or null */
  resolveProjectId: (identifier: string) => Promise<string | null>;
  getProjectById: (pid: string) => Promise<any | null>;
  /** the other records in the project's Related Projects group */
  siblingProjectsOf: (project: any) => Promise<any[]>;
  asText: (data: unknown) => unknown;
};

export type RelatedOptions = {
  /** Name of the argument that carries the project. Default "projectNumber". */
  projectArg?: string;
  /** What the rows are, for the note: "milestones", "drawing hits". */
  what: string;
  /**
   * Arguments for a sibling's run, from the caller's arguments. Return null to
   * leave the siblings out of this call, with `skipReason` saying why.
   */
  siblingArgs?: (args: any) => any | null;
  skipReason?: (args: any) => string;
};

export function makeWithRelated(deps: RelatedDeps) {
  return function withRelated(handler: (args: any, ...rest: any[]) => Promise<unknown>, opts: RelatedOptions) {
    const projectArg = opts.projectArg ?? "projectNumber";
    return async (args: any, ...rest: any[]) => {
      const primary = await handler(args, ...rest);
      try {
        const named = String(args?.[projectArg] ?? "").trim();
        if (!named) return primary;
        const body = parseToolResult(primary);
        if (!body || body.error) return primary;
        const pid = await deps.resolveProjectId(named);
        const proj = pid ? await deps.getProjectById(pid) : null;
        if (!proj) return primary;
        const all = (await deps.siblingProjectsOf(proj)).filter((s: any) => s && s.id);
        if (!all.length) return primary;
        const group = String(proj.relatedGroup ?? "").trim();
        const names = all.map(siblingLabel).join(", ");
        // No group: the sibling is the project whose network drive folder this
        // one's files are filed in (project.driveNumber), read by the drawing tools.
        const lead = group
          ? `This project is in the Related Projects group "${group}" with sibling record(s) ${names}. `
          : `This project's network drive files are filed in the folder of ${names}, which is read as a sibling here. `;

        if (args?.includeRelated === false) {
          return deps.asText({ ...body, relatedProjects: {
            group, included: false,
            note: lead + `Their ${opts.what} are NOT included (includeRelated: false).`,
          } });
        }
        const sibArgs = opts.siblingArgs ? opts.siblingArgs(args) : args;
        if (sibArgs == null) {
          return deps.asText({ ...body, relatedProjects: {
            group, included: false,
            note: lead + `Their ${opts.what} are NOT included: ` +
              (opts.skipReason ? opts.skipReason(args) : "this call is specific to the named project") +
              ". Ask about a sibling by its own number to see its answer.",
          } });
        }
        const siblings = all.slice(0, RELATED_MAX_SIBLINGS);
        const results = await Promise.all(siblings.map(async (s: any) => {
          const label = { project: s.projectNumber || s.name || String(s.id), name: s.name || null, role: s.relatedRole || null };
          try {
            // By row id, so a sibling with no number yet (or a name shared with
            // another record) is still the right one. includeRelated: false
            // stops a sibling from pulling in its own siblings.
            const res = parseToolResult(await handler({ ...sibArgs, [projectArg]: String(s.id), includeRelated: false }, ...rest));
            if (!res) return { ...label, error: "No readable answer for this project." };
            const { project: _p, relatedProjects: _r, ...own } = res as any;
            return { ...label, ...own };
          } catch (e) {
            return { ...label, error: String((e as any)?.message ?? e).slice(0, 200) };
          }
        }));
        return deps.asText({ ...body, relatedProjects: {
          group, included: true,
          note: lead + `Each sibling's own ${opts.what} are under results, labelled with its project; everything above is the named project only. ` +
            (all.length > siblings.length ? `Only the first ${siblings.length} of ${all.length} siblings were read. ` : "") +
            "Pass includeRelated: false to leave them out.",
          results,
        } });
      } catch {
        // Nothing about the siblings may cost the caller the answer it has.
        return primary;
      }
    };
  };
}

/** One merged-list note, for tools that fold sibling rows into their own list. */
export function mergedRelatedNote(group: unknown, siblings: any[], included: boolean, what: string): string | null {
  if (!siblings?.length) return null;
  const names = siblings.map(siblingLabel).join(", ");
  return included
    ? `Includes ${what} from sibling project(s) ${names} in the Related Projects group "${group}". Each row's project says which record it came from. Pass includeRelated: false to read only the named project.`
    : `This project is in the Related Projects group "${group}" with sibling record(s) ${names}. Their ${what} are NOT included (includeRelated: false).`;
}

// ── A project filed in another project's network drive folder ───────────────
// project.driveNumber names the project whose drive folder holds this one's
// files. The drawing index is keyed by file, so that folder's sheets are
// indexed under THAT project. A tool wrapped here answers for the named
// project first; only when that answer is a miss does it ask the same question
// of the folder's project, and return that answer marked with whose it is.
// The named project's own answer always wins, and a lookup failure costs
// nothing.
export type DriveFolderDeps = {
  resolveProjectId: (identifier: string) => Promise<string | null>;
  getProjectById: (pid: string) => Promise<any | null>;
  /** The project whose drive folder this one is filed in, if the caller can see it. */
  driveFolderProjectOf: (project: any) => Promise<any | null>;
};
export type DriveFolderOptions = {
  projectArg?: string;
  /** What the answer is, for the note: "current set", "sheet index". */
  what: string;
  /** Is this answer a miss? Default: it carries `error`. */
  isMiss?: (body: Record<string, unknown>) => boolean;
};

/** The first content item that is one JSON object, with its position. */
function firstJsonItem(res: unknown): { at: number; body: Record<string, unknown> } | null {
  const content = (res as ToolResult | null)?.content;
  if (!Array.isArray(content)) return null;
  for (let i = 0; i < content.length; i++) {
    const c = content[i];
    if (!c || c.type !== "text" || typeof c.text !== "string") continue;
    try {
      const v = JSON.parse(c.text);
      if (v && typeof v === "object" && !Array.isArray(v)) return { at: i, body: v };
    } catch { /* not this one */ }
    return null; // the answer's own text comes first; anything else is not ours to read
  }
  return null;
}

export function makeWithDriveFolderProject(deps: DriveFolderDeps) {
  return function withDriveFolderProject(handler: (args: any, ...rest: any[]) => Promise<unknown>, opts: DriveFolderOptions) {
    const projectArg = opts.projectArg ?? "projectNumber";
    const isMiss = opts.isMiss ?? ((b: Record<string, unknown>) => !!b.error);
    return async (args: any, ...rest: any[]) => {
      const primary = await handler(args, ...rest);
      try {
        const named = String(args?.[projectArg] ?? "").trim();
        if (!named) return primary;
        const mine = firstJsonItem(primary);
        if (!mine || !isMiss(mine.body)) return primary;
        const pid = await deps.resolveProjectId(named);
        const proj = pid ? await deps.getProjectById(pid) : null;
        if (!proj) return primary;
        const host = await deps.driveFolderProjectOf(proj);
        if (!host || !host.id || host.id === proj.id) return primary;
        const other = await handler({ ...args, [projectArg]: String(host.id) }, ...rest);
        const theirs = firstJsonItem(other);
        if (!theirs) return primary;
        if (isMiss(theirs.body)) {
          // What could not be read over there may be why both came up empty.
          const unread = theirs.body.unreadDrawings;
          if (!unread) return primary;
          const content = [...(primary as ToolResult).content];
          content[mine.at] = { type: "text", text: JSON.stringify({ ...mine.body,
            driveFolderProjectUnreadDrawings: { project: host.projectNumber || host.name || String(host.id), ...(unread as object) } }, null, 2) };
          return { ...(primary as any), content };
        }
        const label = siblingLabel(host);
        const marked = {
          driveFolderProject: {
            project: host.projectNumber || host.name || String(host.id),
            askedFor: proj.projectNumber || named,
            note: `${proj.projectNumber || named} had no ${opts.what} of its own. Its network drive files are filed in the folder of ${label}, ` +
              `so this is ${label}'s ${opts.what}. Other projects may share that folder: say whose answer this is.`,
          },
          ...theirs.body,
        };
        const content = [...(other as ToolResult).content];
        content[theirs.at] = { type: "text", text: JSON.stringify(marked, null, 2) };
        return { ...(other as any), content };
      } catch {
        return primary;
      }
    };
  };
}
