// "Answer ready" notice: the email the CA group gets when an engineer marks an
// RFI or submittal answered and hands it over to be issued.
//
// Pure: no fetch, no Deno. runAnswerReadyNotice (index.ts) reads the row and
// sends; answerReadyNotice.test.mjs (repo root) checks the choices and the HTML.

export type ReadyItem = {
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
  stamp?: string | null;
  response?: string | null;       // the answer, HTML already stripped
  ready_at?: string | null;       // raw->answerReady->>at
  ready_by?: string | null;       // raw->answerReady->>by
};

// An item marked ready longer ago than this is not announced. It keeps a
// rebuild of pms_ca_items (rows deleted and inserted again) from emailing
// about hand-offs made days ago.
export const READY_NOTICE_MAX_AGE_HOURS = 24;
// At most this many hand-off emails in any 24 hours. The sender (Resend, free
// plan) allows 100 emails a day for everything the PMS sends; a script that
// marks items ready in bulk must not use that up. A normal day has a handful.
export const READY_NOTICE_DAILY_MAX = 30;
const RESPONSE_MAX = 1500;

// "off" (or "none") switches the notice off; anything else is a comma list.
export function readyRecipients(setting: string | undefined | null, fallback: string): string[] {
  const s = String(setting ?? "").trim();
  if (/^(off|none|false|0)$/i.test(s)) return [];
  return (s || fallback).split(",").map((e) => e.trim().toLowerCase())
    .filter((e) => /^[^@\s,]+@[^@\s,]+\.[^@\s,]+$/.test(e));
}

// Why this item is not announced, or "" when it should be.
export function readySkipReason(item: ReadyItem | undefined | null, now: Date): string {
  if (!item) return "item not found";
  if (!item.ready_at) return "not marked answer ready";
  if (item.is_open === false) return "already issued or closed";
  const at = Date.parse(item.ready_at);
  if (!Number.isFinite(at)) return "answer-ready time unreadable";
  if (now.getTime() - at > READY_NOTICE_MAX_AGE_HOURS * 3600000) return "marked ready more than a day ago";
  return "";
}

const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));

const typeLabel = (t: string) => (t === "rfi" ? "RFI" : "Submittal");

export function readyItemUrl(pmsUrl: string, item: ReadyItem): string {
  return pmsUrl + "#project:" + encodeURIComponent(item.project_row_id) + ":" +
    (item.item_type === "rfi" ? "rfi" : "submittal") + ":" + encodeURIComponent(item.number || "");
}

export function readySubject(item: ReadyItem, projectName: string): string {
  const where = [item.project_number, projectName].filter(Boolean).join(" ");
  return `Ready to issue: ${typeLabel(item.item_type)} ${item.number || "(no number)"}${where ? " · " + where : ""}`;
}

// The inside of the email; index.ts wraps it in the shared shell.
export function readyNoticeInner(item: ReadyItem, o: { projectName: string; pmsUrl: string }): string {
  const label = typeLabel(item.item_type);
  const answer = String(item.response || "").trim();
  const shown = answer.length > RESPONSE_MAX ? answer.slice(0, RESPONSE_MAX).trimEnd() + " …" : answer;
  const facts: [string, string][] = [
    ["Project", [item.project_number, o.projectName].filter(Boolean).join(" · ")],
    [label, [item.number, item.subject].filter(Boolean).join(" · ")],
    ["Discipline", item.discipline || ""],
    ["Due", item.due_date || ""],
    ["Stamp", item.item_type === "rfi" ? "" : (item.stamp || "")],
    ["Status", item.status || ""],
  ];
  const rows = facts.filter(([, v]) => v).map(([k, v]) =>
    `<tr><td style="padding:3px 14px 3px 0;color:#6b7280;font-size:10.5pt;vertical-align:top;white-space:nowrap">${esc(k)}</td>` +
    `<td style="padding:3px 0;font-size:10.5pt;color:#111827">${esc(v)}</td></tr>`).join("");
  return `
      <div style="font-size:15pt;font-weight:700;color:#111827">${esc(label)} ${esc(item.number || "")} is ready to issue</div>
      <div style="font-size:10.5pt;color:#4b5563;margin-top:6px">${esc(item.ready_by || "The engineer")} marked the answer final and handed it to CA. It has not been sent to the contractor.</div>
      <table style="border-collapse:collapse;margin-top:16px">${rows}</table>
      <div style="margin-top:18px;font-size:10pt;font-weight:700;color:#6b7280;text-transform:uppercase;letter-spacing:.04em">${item.item_type === "rfi" ? "Response" : "Review comments"}</div>
      <div style="margin-top:6px;padding:12px 14px;background:#f9fafb;border-left:3px solid #10b981;font-size:10.5pt;color:#111827;white-space:pre-wrap">${
        shown ? esc(shown) : '<span style="color:#b45309">No answer text is saved on the item. Open it before issuing.</span>'}</div>
      <div style="margin-top:20px"><a href="${esc(readyItemUrl(o.pmsUrl, item))}" style="background:#1d4ed8;color:#fff;text-decoration:none;padding:9px 16px;border-radius:5px;font-size:10.5pt;font-weight:700">Open it in the PMS</a></div>`;
}
