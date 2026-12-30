// One text in, one embedding out. Called only by the PMS connector (pms-mcp).
//
// Why it is its own function: each edge function worker gets 256 MB of memory
// and 2 s of CPU. On 2026-12-30 the connector's worker was killed three times
// in twenty seconds, each time one to three seconds after it ran this model
// while building a review packet (which also reads PDFs in the same worker).
// Here the model has a worker and an allowance of its own, so it cannot take
// a packet down with it.
//
//   GET                  -> {"ok":true,"build":...,"model":...} (no key needed)
//   POST {"text":"..."}  -> {"embedding":[384 numbers]}
//
// verify_jwt is off and the function checks the caller itself: the bearer
// token must be this project's service key, which only server code holds.
// The text is not logged or stored.

import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const BUILD = "2026-12-30-pms-embed-v1";
// Must be the model the connector indexed with (CA_EMBED_MODEL in
// pms-mcp/caItems.ts): vectors from another model do not compare.
const MODEL = "gte-small";
const DIMS = 384;
const MAX_CHARS = 8000;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8" } });
}

// Compares every character, so the time taken does not reveal a partial match.
function sameKey(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

let session: any = null;
function modelSession(): any {
  if (session) return session;
  const ai = (globalThis as any).Supabase?.ai;
  if (!ai?.Session) throw new Error("Supabase.ai is not available in this runtime.");
  session = new ai.Session(MODEL);
  return session;
}

Deno.serve(async (req) => {
  if (req.method === "GET") return json({ ok: true, build: BUILD, model: MODEL });
  if (req.method !== "POST") return json({ error: "POST {text}" }, 405);
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!sameKey(token, SERVICE_KEY)) return json({ error: "not allowed" }, 401);
  let text = "";
  try { text = String((await req.json())?.text ?? "").trim(); } catch { return json({ error: "body must be JSON {text}" }, 400); }
  if (!text) return json({ error: "text is empty" }, 400);
  try {
    const out = await modelSession().run(text.slice(0, MAX_CHARS), { mean_pool: true, normalize: true });
    const embedding = Array.from(out as ArrayLike<number>, (x) => Number(x));
    if (embedding.length !== DIMS || embedding.some((x) => !Number.isFinite(x))) throw new Error("the model returned an unexpected shape");
    return json({ embedding });
  } catch (e) {
    console.error("[pms-embed] failed:", String((e as any)?.message ?? e));
    return json({ error: "embedding failed" }, 500);
  }
});
