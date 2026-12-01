// ONE-TIME backfill: decompress body_html_compressed -> readable body_text.
// Hardened: bounded concurrency, per-row + handler try/catch, returns errors.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import pako from "npm:pako@2.1.0";

const URL_ = Deno.env.get("SUPABASE_URL")!;
const KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const H = { apikey: KEY, Authorization: "Bearer " + KEY };

function decompress(b64: string): string {
  try {
    return pako.inflate(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)), { to: "string" });
  } catch {
    return "";
  }
}

function htmlToText(html: string): string {
  return html
    .replace(new RegExp("<script[^>]*>[^]*?</script>", "gi"), " ")
    .replace(new RegExp("<style[^>]*>[^]*?</style>", "gi"), " ")
    .replace(new RegExp("<br[^>]*>", "gi"), "\n")
    .replace(new RegExp("</(p|div|tr|li|h[1-6])>", "gi"), "\n")
    .replace(new RegExp("<[^>]+>", "g"), " ")
    .replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<").replace(/&gt;/gi, ">")
    .replace(/&#39;/gi, "'").replace(/&apos;/gi, "'").replace(/&quot;/gi, '"')
    .replace(/ +/g, " ").replace(/\n +/g, "\n")
    .trim();
}

async function remaining(): Promise<string> {
  const res = await fetch(
    `${URL_}/rest/v1/pms_project_emails?select=record_id&body_text=is.null&body_html_compressed=not.is.null&limit=1`,
    { headers: { ...H, Prefer: "count=exact" } },
  );
  return res.headers.get("content-range")?.split("/")[1] ?? "?";
}

Deno.serve(async (req) => {
  try {
    const u = new URL(req.url);
    const batch = Math.min(Math.max(Number(u.searchParams.get("batch") ?? "100"), 1), 400);
    const conc = 8;
    const sel = `${URL_}/rest/v1/pms_project_emails?select=record_id,body_html_compressed` +
      `&body_text=is.null&body_html_compressed=not.is.null&limit=${batch}`;
    const resp = await fetch(sel, { headers: H });
    if (!resp.ok) {
      return Response.json({ stage: "select", status: resp.status, body: (await resp.text()).slice(0, 300) });
    }
    const rows = await resp.json();
    if (!Array.isArray(rows)) return Response.json({ stage: "select", note: "not array", rows });
    let updated = 0, failed = 0;
    for (let i = 0; i < rows.length; i += conc) {
      const chunk = rows.slice(i, i + conc);
      await Promise.all(chunk.map(async (r: any) => {
        try {
          const out = htmlToText(decompress(r.body_html_compressed)) || " ";
          const pr = await fetch(
            `${URL_}/rest/v1/pms_project_emails?record_id=eq.` + encodeURIComponent(r.record_id),
            {
              method: "PATCH",
              headers: { ...H, "Content-Type": "application/json", Prefer: "return=minimal" },
              body: JSON.stringify({ body_text: out }),
            },
          );
          if (pr.ok) updated++; else failed++;
        } catch {
          failed++;
        }
      }));
    }
    return Response.json({ fetched: rows.length, updated, failed, remaining: await remaining() });
  } catch (e) {
    return Response.json({ stage: "handler", error: String((e as any)?.message ?? e) });
  }
});
