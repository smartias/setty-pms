// "Logged for you" in the Monday email: what the Claude connector added or
// renamed on a project's schedule in the past week, told to that project's PM
// so a wrong entry gets caught (Sara, 2026-12-30). NY projects only.
//
// The connector stamps its own rows (nonBillableLog.ts in pms-mcp): loggedBy
// on one it added, renamedBy on one it renamed, completedBy on an open one it finished, dateSyncedBy on one whose date it
// matched to the NYC calendar. Nothing else is reported here.
//
// Pure: no fetch, no Deno. runDigest (index.ts) reads the rows and sends;
// connectorLog.test.mjs (repo root) checks the choices and the HTML.

export type LogLine = { kind: "added" | "completed" | "renamed" | "moved"; name: string; from?: string; date: string; by: string; projectName: string; projectNumber: string };

const lc = (s: unknown) => String(s ?? "").toLowerCase().trim();
const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function connectorLogByPm(rows: any[], nameToEmail: Map<string, string>, sinceIso: string): Map<string, LogLine[]> {
  const out = new Map<string, LogLine[]>();
  const since = Date.parse(sinceIso);
  for (const row of rows ?? []) {
    const p = row?.project;
    if (row?.team !== "NY" || !p) continue;
    const pm = nameToEmail.get(lc(p.projectManager));
    if (!pm) continue;
    for (const m of p.milestones ?? []) {
      if (!m || m.cancelled) continue;
      const recent = (x: any) => x?.via === "connector" && Date.parse(x.at) >= since;
      const kind: LogLine["kind"] | null = recent(m.loggedBy) ? "added" : recent(m.completedBy) ? "completed" : recent(m.dateSyncedBy) ? "moved" : recent(m.renamedBy) ? "renamed" : null;
      if (!kind) continue;
      const stamp = { added: m.loggedBy, completed: m.completedBy, moved: m.dateSyncedBy, renamed: m.renamedBy }[kind];
      const line: LogLine = {
        kind, name: String(m.name ?? ""), date: String(m.dueDate ?? "").slice(0, 10),
        ...(kind === "added" ? {} : { from: String(stamp.from ?? "") }),
        by: String(stamp.by ?? ""),
        projectName: String(p.name ?? ""), projectNumber: String(p.projectNumber ?? ""),
      };
      out.set(pm, [...(out.get(pm) ?? []), line]);
    }
  }
  for (const list of out.values()) list.sort((a, b) => a.projectNumber.localeCompare(b.projectNumber) || a.date.localeCompare(b.date));
  return out;
}

const shortDate = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) ? `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}` : "";

// What Claude did, in the PM's words (Sara, 2026-12-30). Who asked is not shown.
export function whatWasDone(l: LogLine): string {
  const from = shortDate(l.from || "");
  if (l.kind === "added") return "Added to the PMS as complete";
  if (l.kind === "completed") return "Closed out" + (from && from !== shortDate(l.date) ? `, date changed from ${from}` : "");
  if (l.kind === "moved") return `Date changed${from ? ` from ${from}` : ""} to match the NYC calendar`;
  return `Renamed from "${l.from || ""}"`;
}

export function connectorLogBlock(lines: LogLine[], pmsUrl: string): string {
  if (!lines.length) return "";
  return `
    <div style="margin-top:20px;padding:10px 14px;background:#eef3fb;border-left:3px solid #1F3864;border-radius:3px">
      <div style="font-size:9pt;color:#1F3864;font-weight:700;letter-spacing:1.5px;text-transform:uppercase;margin-bottom:4px">Logged for you last week (${lines.length})</div>
      <div style="font-size:9pt;color:#666;margin-bottom:4px">Claude logged or updated these milestones on your projects. Please fix any that are wrong in the <a href="${esc(pmsUrl)}" style="color:#1F3864">PMS</a>.</div>
      ${lines.map((l) => `
      <div style="padding:4px 0;font-size:10pt;color:#222">
        <b>${esc(shortDate(l.date))}</b> &nbsp;${esc(l.name)}
        <span style="color:#1F3864;font-size:9pt;font-weight:600"> · ${esc(whatWasDone(l))}</span>
        <span style="color:#999;font-size:8.5pt"> · ${esc(l.projectNumber)} ${esc(l.projectName)}</span>
      </div>`).join("")}
    </div>`;
}
