// End-of-day "high risk" email: one message to each project manager listing
// the RFIs and submittals whose Claude review was saved as HIGH risk since
// the last one (the user, 2026-12-27: tell the PM, once a day, all together).
//
// A level exists only once a review is saved (aiReview.risk, caRisk.ts in
// pms-mcp), so this follows the review, not the moment an item is logged.
//
// Pure: no fetch, no Deno. runHighRiskDigest (index.ts) reads the rows and
// sends; highRiskDigest.test.mjs (repo root) checks the choices and the HTML.

import { readyItemUrl } from "./answerReadyNotice.ts";

export type RiskItem = {
  project_row_id: string;
  item_type: string;              // 'rfi' | 'submittal'
  item_id: string;
  project_number?: string | null;
  number?: string | null;
  subject?: string | null;
  status?: string | null;
  is_open?: boolean | null;
  discipline?: string | null;
  due_date?: string | null;
  level?: string | null;          // raw->aiReview->risk->>level
  reasons?: unknown;              // raw->aiReview->risk->reasons
  review_at?: string | null;      // raw->aiReview->>at
};

// A review saved longer ago than this is not announced. It keeps the first
// run, a missed night or a rebuild of pms_ca_items from emailing about
// reviews people have already worked through.
export const HIGH_RISK_WINDOW_HOURS = 48;
// At most this many emails per run. The sender (Resend, free plan) allows 100
// emails a day for everything the PMS sends.
export const HIGH_RISK_MAX_EMAILS = 20;
const REASONS_MAX = 6;

// The two top levels of caRisk.ts (pms-mcp): critical (red: a large cost or a
// life-safety problem from our own error) and high (orange: a large cost that
// is not ours, a moderate one that is, or a delay). The user asked for "high
// risk" before the six levels existed; red alone would have sent nothing on
// the day it was built (0 of 80 open reviews).
export const DIGEST_LEVELS = ["critical", "high"];

// Why this item is not in tonight's email, or "" when it is.
export function riskSkipReason(item: RiskItem | undefined | null, now: Date): string {
  if (!item) return "item not found";
  if (!DIGEST_LEVELS.includes(String(item.level))) return "not high risk";
  if (item.is_open === false) return "already issued or closed";
  const at = Date.parse(String(item.review_at || ""));
  if (!Number.isFinite(at)) return "review time unreadable";
  if (now.getTime() - at > HIGH_RISK_WINDOW_HOURS * 3600000) return "reviewed more than two days ago";
  return "";
}

export function riskReasons(item: RiskItem): string[] {
  const r = Array.isArray(item.reasons) ? item.reasons : [];
  return r.map((x) => String(x ?? "").trim()).filter(Boolean).slice(0, REASONS_MAX);
}

const validEmail = (e: string) => /^[^@\s,]+@[^@\s,]+\.[^@\s,]+$/.test(e);

// The project manager's address(es): team members whose role is exactly
// "Project Manager" (their own email, else the staff directory by name), else
// the record's projectManager name looked up in the directory. Deputies are
// not included: the request was the PM.
export function pmEmailsOf(
  project: { teamMembers?: any[] | null; projectManager?: string | null } | undefined | null,
  nameToEmail: Map<string, string>,
): string[] {
  const out = new Set<string>();
  const add = (email: unknown, name: unknown) => {
    const e = String(email ?? "").toLowerCase().trim();
    const viaName = nameToEmail.get(String(name ?? "").toLowerCase().trim()) || "";
    if (validEmail(e)) out.add(e); else if (validEmail(viaName)) out.add(viaName);
  };
  for (const tm of (project && project.teamMembers) || []) {
    if (tm && String(tm.role || "").trim().toLowerCase() === "project manager") add(tm.email, tm.name);
  }
  if (!out.size && project && project.projectManager) add("", project.projectManager);
  return [...out];
}

// recipient -> the items to tell them about. A project with no PM address on
// record goes to `fallback`, so a high-risk item is never told to nobody.
export function groupByRecipient(
  items: RiskItem[], pmByProject: Map<string, string[]>, fallback: string[],
): Map<string, RiskItem[]> {
  const out = new Map<string, RiskItem[]>();
  for (const it of items) {
    const pms = pmByProject.get(it.project_row_id) || [];
    for (const to of (pms.length ? pms : fallback)) {
      if (!out.has(to)) out.set(to, []);
      out.get(to)!.push(it);
    }
  }
  return out;
}

const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));
const typeLabel = (t: string) => (t === "rfi" ? "RFI" : "Submittal");

export function riskDigestSubject(items: RiskItem[]): string {
  const n = items.length;
  if (n === 1) {
    const it = items[0];
    return `High risk: ${typeLabel(it.item_type)} ${it.number || "(no number)"}${it.project_number ? " · " + it.project_number : ""}`;
  }
  const projects = new Set(items.map((i) => i.project_row_id)).size;
  return `High risk: ${n} RFIs and submittals to read hard${projects > 1 ? ` on ${projects} projects` : ""}`;
}

// The inside of the email; index.ts wraps it in the shared shell.
export function riskDigestInner(
  items: RiskItem[], o: { pmsUrl: string; projectNames: Map<string, string>; noPm?: boolean },
): string {
  const byProject = new Map<string, RiskItem[]>();
  for (const it of items) {
    if (!byProject.has(it.project_row_id)) byProject.set(it.project_row_id, []);
    byProject.get(it.project_row_id)!.push(it);
  }
  let body = "";
  for (const [rowId, list0] of byProject) {
    // Critical first inside a project.
    const list = [...list0].sort((a, b) => Number(b.level === "critical") - Number(a.level === "critical"));
    const head = [list[0].project_number, o.projectNames.get(rowId)].filter(Boolean).join(" · ");
    body += `<div style="margin-top:22px;font-size:11.5pt;font-weight:700;color:#111827">${esc(head || "Project")}</div>`;
    for (const it of list) {
      const reasons = riskReasons(it);
      const facts = [it.discipline, it.status, it.due_date ? "due " + it.due_date : ""].filter(Boolean).join(" · ");
      body += `
      <div style="margin-top:10px;padding:12px 14px;background:${it.level === "critical" ? "#fef2f2" : "#fff7ed"};border-left:4px solid ${it.level === "critical" ? "#dc2626" : "#f97316"}">
        <div style="font-size:9pt;font-weight:800;letter-spacing:.04em;color:${it.level === "critical" ? "#b91c1c" : "#c2410c"}">${it.level === "critical" ? "CRITICAL" : "HIGH RISK"}</div>
        <div style="font-size:11pt;font-weight:700;color:#111827">${esc(typeLabel(it.item_type))} ${esc(it.number || "")}${it.subject ? " · " + esc(it.subject) : ""}</div>
        ${facts ? `<div style="font-size:10pt;color:#6b7280;margin-top:2px">${esc(facts)}</div>` : ""}
        ${reasons.length
          ? `<ul style="margin:8px 0 0 18px;padding:0;font-size:10.5pt;color:#7f1d1d">${reasons.map((r) => `<li>${esc(r)}</li>`).join("")}</ul>`
          : `<div style="margin-top:8px;font-size:10.5pt;color:#7f1d1d">The review gave no reason. Open it to read the red flags.</div>`}
        <div style="margin-top:10px"><a href="${esc(readyItemUrl(o.pmsUrl, it))}" style="color:#1d4ed8;font-size:10.5pt;font-weight:700">Open in the PMS</a></div>
      </div>`;
    }
  }
  const n = items.length;
  return `
      <div style="font-size:15pt;font-weight:700;color:#991b1b">&#9888; ${n} high-risk ${n === 1 ? "item" : "items"} to read hard</div>
      <div style="font-size:10.5pt;color:#4b5563;margin-top:6px">Claude's review rated ${n === 1 ? "this item" : "these items"} critical or high risk. Critical: a large cost, or a life-safety problem, that comes from an error in our own documents. High: a large cost that is not our error, a moderate cost that is, or a delay to the job. Nothing has been sent to the contractor. The level says where to look hard; a person still reviews every item.</div>
      ${o.noPm ? `<div style="margin-top:10px;font-size:10pt;color:#b45309">You are getting this because no project manager with an email address is on the project team in the PMS.</div>` : ""}
      ${body}`;
}
