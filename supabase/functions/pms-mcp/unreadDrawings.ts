// The drawings the indexer could not read, said out loud.
//
// A page too heavy for the server is skipped and a file that keeps cutting off
// its worker is given up (drawingCrashPlan.ts). A search that finds nothing
// then reads as "it is not on the drawings". Every tool that answers from the
// drawing index is wrapped so the answer names what was not read.
//
// The PMS project page lists the same files through
// pms_project_unread_drawings (migration 20261231200000): keep the two rules
// the same.
import { skippedPagesOf } from "./drawingCrashPlan.ts";

export const UNREAD_LISTED = 15;

type Row = { file_name?: string | null; folder_path?: string | null; status?: string | null; attempts?: number | string | null; size_bytes?: number | string | null; error?: string | null };

export function unreadQuery(numPrefix: string, maxAttempts: number, maxBytes: number): string {
  return "pms_drawing_index_files?select=file_name,folder_path,status,attempts,size_bytes,error" +
    "&project_prefix=eq." + encodeURIComponent(numPrefix) +
    "&or=(error.like.*skipped%20page*,and(status.in.(pending,failed),attempts.gte." + maxAttempts + ")," +
    "and(status.eq.skipped,size_bytes.gt." + maxBytes + "))&order=folder_path.desc,file_name";
}

export function unreadDrawingsOf(rows: Row[], maxAttempts: number, maxBytes: number) {
  const files: { file: string; folder: string; notRead: string }[] = [];
  for (const r of rows || []) {
    const pages = skippedPagesOf(r.error);
    let notRead = "";
    if (r.status === "skipped") {
      if (Number(r.size_bytes) > maxBytes) notRead = "the whole file (too large)";
    } else if (r.status !== "done" && Number(r.attempts || 0) >= maxAttempts) notRead = "the whole file";
    else if (pages.length) notRead = `page${pages.length > 1 ? "s" : ""} ${pages.join(", ")}`;
    if (notRead) files.push({ file: String(r.file_name || "(no name)"), folder: String(r.folder_path || ""), notRead });
  }
  if (!files.length) return null;
  return {
    count: files.length,
    files: files.slice(0, UNREAD_LISTED),
    ...(files.length > UNREAD_LISTED ? { more: files.length - UNREAD_LISTED } : {}),
    tellThePerson: "Tell the person, in your reply, that these drawings were not read (name the files and pages), " +
      "so nothing found about them does not mean it is not on them. They can open the file themselves; " +
      "the PMS lists them on the project's Overview tab under Files & links.",
  };
}

type Deps = {
  resolveProjectId: (projectNumber: any) => Promise<any>;
  getProjectById: (id: any) => Promise<any>;
  read: (query: string) => Promise<any[]>;
  maxAttempts: number;
  maxBytes: number;
};

/** Adds `unreadDrawings` to a tool's JSON answer. Never turns an answer into a failure. */
export function makeWithUnreadDrawings(deps: Deps) {
  return (handler: (args: any) => Promise<any>) => async (args: any) => {
    const result = await handler(args);
    try {
      const block = result?.content?.find((c: any) => c?.type === "text");
      if (!block) return result;
      const data = JSON.parse(block.text);
      // An error that names its project ("no such sheet") is when the warning
      // matters most. One that does not may be "no such project" or "you may
      // not see it", so nothing is added to it.
      if (!data || Array.isArray(data) || typeof data !== "object" || (data.error && !data.project) || result.isError) return result;
      const pid = await deps.resolveProjectId(args?.projectNumber);
      const project = pid ? await deps.getProjectById(pid) : null;
      const numPrefix = String(project?.projectNumber || "").toLowerCase().trim();
      if (!numPrefix) return result;
      const unread = unreadDrawingsOf(await deps.read(unreadQuery(numPrefix, deps.maxAttempts, deps.maxBytes)), deps.maxAttempts, deps.maxBytes);
      if (unread) block.text = JSON.stringify({ unreadDrawings: unread, ...data }, null, 2);
    } catch (e) {
      console.warn("[unread-drawings]", String((e as any)?.message ?? e));
    }
    return result;
  };
}
