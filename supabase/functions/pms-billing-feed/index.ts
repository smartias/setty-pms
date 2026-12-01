// PMS → SETTYfy billing feed — Endpoint A of INTRANET_API_CONTRACT.md.
// GET /v1/pms/billable-milestones[?projectNumber=SAPX...]
// Auth: Bearer token stored in pms_integration_secrets (name 'settyfy_feed'),
// rotatable from the Admin Console without redeploying this function.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const URL_ = Deno.env.get("SUPABASE_URL")!;
const KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const H = { apikey: KEY, Authorization: "Bearer " + KEY };

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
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
    .filter((co: any) => co && co.status !== "Void" && co.cancelled !== true)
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

  if (!/\/v1\/pms\/billable-milestones\/?$/.test(url.pathname)) {
    return json({
      service: "pms-billing-feed",
      endpoints: ["GET /v1/pms/billable-milestones", "GET /v1/pms/billable-milestones?projectNumber=SAPX..."],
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
