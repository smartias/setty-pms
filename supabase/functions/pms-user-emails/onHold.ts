// "On hold" line in the Monday email: the recipient's own projects that are
// on hold, in small print, so their PM knows why nothing from them is listed
// (Sara, 2026-12-30). On-hold projects are left out of the rest of the email
// (DIGEST_STATUSES in index.ts). All offices.
//
// Pure: no fetch, no Deno. onHold.test.mjs (repo root) checks it.

export type HeldProject = { projectNumber: string; projectName: string };

const lc = (s: unknown) => String(s ?? "").toLowerCase().trim();
const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// Keyed by the project manager's email.
export function onHoldByPm(rows: any[], nameToEmail: Map<string, string>): Map<string, HeldProject[]> {
  const out = new Map<string, HeldProject[]>();
  for (const row of rows ?? []) {
    const p = row?.project;
    if (!p || p.archived || !/\bhold\b/i.test(String(p.status ?? ""))) continue;
    const pm = nameToEmail.get(lc(p.projectManager));
    if (!pm) continue;
    out.set(pm, [...(out.get(pm) ?? []), { projectNumber: String(p.projectNumber ?? ""), projectName: String(p.name ?? "") }]);
  }
  for (const list of out.values()) list.sort((a, b) => a.projectNumber.localeCompare(b.projectNumber));
  return out;
}

export function onHoldBlock(list: HeldProject[]): string {
  if (!list?.length) return "";
  const names = list.map((p) => esc([p.projectNumber, p.projectName].filter(Boolean).join(" "))).join(" · ");
  return `
    <div style="font-size:8pt;color:#999;margin-top:18px;line-height:1.5">
      <span style="font-weight:700;letter-spacing:1px;text-transform:uppercase">On hold (${list.length})</span> — not listed above, and their dates are not checked: ${names}
    </div>`;
}
