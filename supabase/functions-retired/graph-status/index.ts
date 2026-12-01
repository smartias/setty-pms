// Private gated diagnostic: checks app-only Graph connectivity to the SharePoint
// site WITHOUT returning any document content. Reads the project-wide GRAPH_* secrets.
// (Retired. The fixed URL key that gated it is redacted; see ../README.md.)
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
const KEY = "<redacted>";
const TENANT = Deno.env.get("GRAPH_TENANT_ID");
const CLIENT = Deno.env.get("GRAPH_CLIENT_ID");
const SECRET = Deno.env.get("GRAPH_CLIENT_SECRET");
const SITE = Deno.env.get("GRAPH_SITE_ID") ?? "setty.sharepoint.com,aa580464-13e9-4eb4-8ad4-ca6ff5b9e001,c97a67e8-fb1b-4a23-a29a-753a5d57d410";
const LIB = Deno.env.get("GRAPH_DOC_LIBRARY") ?? "Project Document Library";

Deno.serve(async (req) => {
  if (new URL(req.url).searchParams.get("key") !== KEY) return new Response("nope", { status: 401 });
  const out: Record<string, unknown> = {
    configured: !!(TENANT && CLIENT && SECRET),
    tenantSet: !!TENANT, clientSet: !!CLIENT, secretSet: !!SECRET, siteId: SITE, library: LIB,
  };
  if (!out.configured) return Response.json({ ...out, note: "Set GRAPH_TENANT_ID / GRAPH_CLIENT_ID / GRAPH_CLIENT_SECRET, then retry." });
  try {
    const tokRes = await fetch(`https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/token`, {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: CLIENT!, client_secret: SECRET!, scope: "https://graph.microsoft.com/.default", grant_type: "client_credentials" }),
    });
    const tok = await tokRes.json();
    out.tokenOk = !!tok.access_token;
    if (!tok.access_token) return Response.json({ ...out, tokenError: tok.error_description || tok.error });
    const drivesRes = await fetch(`https://graph.microsoft.com/v1.0/sites/${SITE}/drives?$select=id,name`, { headers: { Authorization: "Bearer " + tok.access_token } });
    out.drivesHttp = drivesRes.status;
    if (!drivesRes.ok) return Response.json({ ...out, ok: false, drivesError: (await drivesRes.text()).slice(0, 300) });
    const drives = await drivesRes.json();
    const names = (drives.value || []).map((d: any) => d.name);
    out.driveCount = names.length; out.libraryFound = names.includes(LIB); out.drives = names;
    return Response.json({ ...out, ok: true });
  } catch (e) {
    return Response.json({ ...out, ok: false, error: String((e as any)?.message ?? e) });
  }
});
