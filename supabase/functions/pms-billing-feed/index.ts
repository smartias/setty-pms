// PMS → SETTYfy billing feed — Endpoint A of INTRANET_API_CONTRACT.md.
// GET /v1/pms/billable-milestones[?projectNumber=SAPX...]
//
// SETTYfy → PMS timesheet hours (the other direction, same token):
// POST /v1/pms/timesheet-hours   body { from?, to?, entries: [...] }
//   The body is described in timesheetFeed.js. With from/to the post replaces
//   that whole period; without them entries are added or replaced only.
//   ?dryRun=1 checks the body and writes nothing.
// GET  /v1/pms/timesheet-hours   the last five loads, to confirm a post landed.
//
// Auth: Bearer token stored in pms_integration_secrets (name 'settyfy_feed'),
// rotatable from the Admin Console without redeploying this function.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { readTimesheetFeed as readTimesheetFeedJs } from "./timesheetFeed.js";

// timesheetFeed.js is plain JS (tested from the repo root); give its result a shape here.
interface TimesheetFeed {
  ok: boolean;
  error?: string;
  errorCount?: number;
  errors?: { index: number; field: string; message: string }[];
  from: string;
  to: string;
  rows: { project_number: string; work_date: string; hours: number }[];
  zeroHours: number;
}
const readTimesheetFeed = readTimesheetFeedJs as unknown as (body: unknown) => TimesheetFeed;

const URL_ = Deno.env.get("SUPABASE_URL")!;
const KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const H = { apikey: KEY, Authorization: "Bearer " + KEY };

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...CORS } });

async function getJson(path: string) {
  const r = await fetch(URL_ + "/rest/v1/" + path, { headers: H });
  if (!r.ok) throw new Error(path.slice(0, 60) + " -> " + r.status);
  return r.json();
}

const num = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const round2 = (n: number) => Math.round(n * 100) / 100;

// Does an add service add to the contract value sent to SETTYfy? The same
// rule as countsInContract in addServices.js, which every contract total in
// the PMS page and the connector asks: approved, and without a project record
// of its own (that record carries the fee). A draft, one sent and not yet
// approved, or a declined one adds nothing. This folder is deployed on its
// own, so the rule is repeated here; addServices.test.mjs runs the lines
// between the two marks against addServices.js and fails if they differ.
// contract-rule:start
const countsInContract = (co: any): boolean =>
  !!(co && co.approved === true && !String(co.linkedProjectId ?? "").trim());
// contract-rule:end

function buildProject(p: any, settyfyId: string | null, sovByKey: Map<string, string>) {
  const milestones = (Array.isArray(p.milestones) ? p.milestones : [])
    .filter((m: any) => m && m.type === "billable" && m.cancelled !== true)
    .map((m: any) => ({
      id: m.id ?? null,
      name: m.name ?? "",
      phase: m.phase ?? null,
      fee: round2(num(m.fee)),
      dueDate: m.dueDate ?? null,
      status: m.status ?? null,
      pctComplete: num(m.pctComplete),
      manualDate: m.dueDateManual === true,
      // from pms_settyfy_sov_map — SETTYfy's fee-schedule line id, when mapped
      settyfyLineId: (m.id && sovByKey.get(p.projectNumber + "|" + m.id)) ?? null,
    }));

  const billablePhases = (Array.isArray(p.phases) ? p.phases : [])
    .filter((ph: any) => ph && ph.billable === true && num(ph.fee) > 0)
    .map((ph: any) => ({
      code: ph.code ?? null,
      name: ph.name ?? "",
      startDate: ph.startDate ?? null,
      endDate: ph.endDate ?? null,
      fee: round2(num(ph.fee)),
    }));

  const coTotal = (Array.isArray(p.changeOrders) ? p.changeOrders : [])
    .filter(countsInContract)
    .reduce((s: number, co: any) => s + num(co.fee ?? co.amount ?? co.value), 0);
  const contractValuePMS = round2(billablePhases.reduce((s: number, ph: any) => s + ph.fee, 0) + coTotal);

  // Forward-looking projections, recomputed each pull. Computable today for
  // Milestone billing (fee lands in its due month); Percent-Complete and
  // PM-entered Hourly projections come later per the contract.
  const monthlyProjections: { month: string; amount: number }[] = [];
  if (p.billingMethod === "Milestone") {
    const thisMonth = new Date().toISOString().slice(0, 7);
    const byMonth = new Map<string, number>();
    for (const m of milestones) {
      if (!m.dueDate || m.status === "Completed") continue;
      const month = String(m.dueDate).slice(0, 7);
      if (month >= thisMonth) byMonth.set(month, (byMonth.get(month) ?? 0) + m.fee);
    }
    for (const [month, amount] of [...byMonth.entries()].sort()) {
      monthlyProjections.push({ month, amount: round2(amount) });
    }
  }

  return {
    projectNumber: p.projectNumber ?? null,
    settyfyId,                      // from pms_settyfy_map — SETTYfy's internal id, when mapped
    projectName: p.name ?? "",
    status: p.status ?? null,
    billingMethod: p.billingMethod ?? null,
    contractValuePMS,
    milestones,
    billablePhases,
    monthlyProjections,
  };
}

// The readable part of a PostgREST error body.
function dbMessage(raw: string): string {
  try { const j = JSON.parse(raw); return String(j?.message ?? raw).slice(0, 400); } catch (_) { return raw.slice(0, 400); }
}

async function timesheetHours(req: Request, url: URL): Promise<Response> {
  if (req.method === "GET") {
    const loads = await getJson(
      "pms_timesheet_loads?select=id,loaded_at,file_name,row_count,inserted,updated,removed,hours_total,date_from,date_to&order=id.desc&limit=5");
    return json({ loads });
  }
  if (req.method !== "POST") return json({ error: "Use POST to send hours, GET to see the last loads." }, 405);

  let body: unknown;
  try { body = await req.json(); } catch (_) { return json({ error: "The body is not valid JSON." }, 400); }
  const feed = readTimesheetFeed(body);
  if (!feed.ok) return json({ error: feed.error, errorCount: feed.errorCount ?? 0, errors: feed.errors ?? [] }, 400);

  const period = feed.from ? { from: feed.from, to: feed.to } : null;
  const dryRun = /^(1|true)$/i.test(url.searchParams.get("dryRun") ?? "");
  if (dryRun) {
    return json({
      dryRun: true, wouldLoad: feed.rows.length, zeroHoursLeftOut: feed.zeroHours, period,
      hours: round2(feed.rows.reduce((s, r) => s + r.hours, 0)),
    });
  }

  const r = await fetch(URL_ + "/rest/v1/rpc/pms_timesheet_load", {
    method: "POST",
    headers: { ...H, "Content-Type": "application/json" },
    body: JSON.stringify({
      p_rows: feed.rows,
      p_file_name: "SETTYfy feed" + (period ? ` ${period.from} to ${period.to}` : ""),
      p_from: feed.from || null,
      p_to: feed.to || null,
    }),
  });
  const raw = await r.text();
  // The database refuses a whole post it cannot store (P0001 from the
  // function's own checks); anything else is ours to fix, not the sender's.
  if (!r.ok) return json({ error: "Nothing was loaded. " + dbMessage(raw) }, r.status === 400 ? 400 : 502);
  let out: any = null;
  try { out = JSON.parse(raw); } catch (_) { /* handled below */ }
  if (!out || out.load_id == null) return json({ error: "The database gave no answer, so the load is not confirmed." }, 502);
  return json({
    loadId: out.load_id, loaded: out.rows, inserted: out.inserted, updated: out.updated, removed: out.removed ?? 0,
    hours: out.hours, zeroHoursLeftOut: feed.zeroHours, period,
    dateFrom: out.date_from, dateTo: out.date_to,
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  const url = new URL(req.url);

  // Auth — fail closed, token compared against the rotatable stored secret.
  const auth = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  let expected = "";
  try {
    const rows = await getJson("pms_integration_secrets?name=eq.settyfy_feed&select=token");
    expected = rows?.[0]?.token ?? "";
  } catch (_) { /* fall through to 401 */ }
  if (!expected || auth !== expected) {
    return json({ error: "unauthorized" }, 401);
  }

  if (/\/v1\/pms\/timesheet-hours\/?$/.test(url.pathname)) {
    try { return await timesheetHours(req, url); }
    catch (e) { return json({ error: String((e as Error)?.message ?? e) }, 500); }
  }

  if (!/\/v1\/pms\/billable-milestones\/?$/.test(url.pathname)) {
    return json({
      service: "pms-billing-feed",
      endpoints: ["GET /v1/pms/billable-milestones", "GET /v1/pms/billable-milestones?projectNumber=SAPX...",
        "POST /v1/pms/timesheet-hours", "GET /v1/pms/timesheet-hours"],
      contract: "INTRANET_API_CONTRACT.md (Setty PMS ↔ Intranet, Endpoint A)",
    });
  }

  try {
    const wanted = url.searchParams.get("projectNumber");
    const [rows, maps, sovMaps] = await Promise.all([
      getJson("pms_projects?select=project&order=id.asc&limit=1000"),
      getJson("pms_settyfy_map?select=project_number,settyfy_id"),
      getJson("pms_settyfy_sov_map?select=project_number,milestone_id,settyfy_line_id"),
    ]);
    const mapByNumber = new Map<string, string>(
      (maps ?? []).filter((m: any) => m.settyfy_id).map((m: any) => [m.project_number, m.settyfy_id]));
    const sovByKey = new Map<string, string>(
      (sovMaps ?? []).filter((m: any) => m.settyfy_line_id).map((m: any) => [m.project_number + "|" + m.milestone_id, m.settyfy_line_id]));

    const projects = (rows ?? [])
      .map((r: any) => r.project)
      .filter((p: any) => p && p.projectNumber && String(p.archived) !== "true")
      .filter((p: any) => !wanted || p.projectNumber === wanted)
      .map((p: any) => buildProject(p, mapByNumber.get(p.projectNumber) ?? null, sovByKey))
      .filter((p: any) => p.milestones.length > 0 || p.billablePhases.length > 0);

    return json({ generatedAt: new Date().toISOString(), projects });
  } catch (e) {
    return json({ error: String((e as Error)?.message ?? e) }, 500);
  }
});
