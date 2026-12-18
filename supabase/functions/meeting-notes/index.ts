// meeting-notes: the server half of the PMS Notes tab's "Record meeting".
//
// The browser records a meeting in pieces of a few minutes. This function
// turns each piece into text (Azure Speech fast transcription) and, when the
// person stops, turns the whole transcript into draft notes (Claude). It holds
// the two keys so the browser never sees one, and it STORES NOTHING: no audio,
// no transcript, no draft. Filing the approved notes is a separate call to
// pms-mcp (/meeting/file), made only when the person presses File.
//
// POST { action: "status" }                         -> { ok, configured, speech, drafting }
// POST multipart: audio=<file>, phrases=<JSON list>  -> { ok, text } | { ok:false, status, error }
// POST { action: "draft", transcript, meetingDate, ... }
//                                                    -> { ok, draft } | { ok:false, status, error }
//
// Secrets (Supabase dashboard -> Edge Functions -> Secrets):
//   AZURE_SPEECH_ENDPOINT            https://<resource>.cognitiveservices.azure.com
//   AZURE_SPEECH_KEY                 Key 1 of that Speech resource
//   MEETING_NOTES_ANTHROPIC_API_KEY  an Anthropic API key for this function only
// The Anthropic key has its own name on purpose: pms-mcp reads
// ANTHROPIC_API_KEY, secrets are shared by every function in the project, and
// the connector is meant to hold no model key.
//
// Dark launch: with a secret missing, "status" says so and the PMS shows the
// button as "not set up yet". Entering the secrets turns the feature on with
// no deploy; removing one turns it off.
//
// verify_jwt is off (a browser's CORS preflight carries no JWT), so every
// call is checked here: the caller's Supabase session must belong to someone
// who may edit projects (pms_has_cap, the same rule the app's own saves use).
//
// Never log a transcript, a draft or audio. Errors name what failed, not what
// was said.

import Anthropic from "npm:@anthropic-ai/sdk@1.22.0";
import {
  MAX_AUDIO_BYTES, audioFileName, cleanDraftRequest, cleanPhrases, draftSystemPrompt,
  draftUserContent, parseDraft, speechDefinition, transcriptFromSpeech,
} from "./notesDraft.js";

const BUILD = "2026-12-16-meeting-notes-v1";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SPEECH_ENDPOINT = (Deno.env.get("AZURE_SPEECH_ENDPOINT") ?? "").trim().replace(/\/+$/, "");
const SPEECH_KEY = (Deno.env.get("AZURE_SPEECH_KEY") ?? "").trim();
const ANTHROPIC_KEY = (Deno.env.get("MEETING_NOTES_ANTHROPIC_API_KEY") ?? "").trim();

const MODEL = "claude-opus-5-5";
const SPEECH_API_VERSION = "2025-10-15";
const SPEECH_TIMEOUT_MS = 120_000;
// A blank is written to the draft response this often so the connection is
// never idle long enough for the platform to drop it while the notes are
// being written. JSON.parse ignores the leading blanks.
const KEEPALIVE_MS = 10_000;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
}

// Only an Azure Speech address is ever sent the key and the audio, whatever
// the secret was set to.
function speechEndpointOk(): boolean {
  try {
    const u = new URL(SPEECH_ENDPOINT);
    return u.protocol === "https:" && /(\.cognitiveservices\.azure\.com|\.api\.cognitive\.microsoft\.com)$/i.test(u.hostname);
  } catch { return false; }
}

// The caller may edit projects. PostgREST checks the JWT's signature and
// expiry; pms_has_cap reads the email out of it.
async function callerMayRecord(req: Request): Promise<boolean> {
  const auth = req.headers.get("Authorization") || "";
  if (!/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/.test(auth)) return false;
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/pms_has_cap`, {
      method: "POST",
      headers: { apikey: ANON_KEY, Authorization: auth, "Content-Type": "application/json" },
      body: JSON.stringify({ p_cap: "projects.edit" }),
    });
    if (!res.ok) return false;
    return (await res.json()) === true;
  } catch (e) {
    console.error("[meeting-notes] sign-in check failed:", String((e as Error)?.message ?? e));
    return false;
  }
}

async function transcribe(req: Request): Promise<Response> {
  if (!SPEECH_KEY || !speechEndpointOk()) return json({ ok: false, status: "not_configured", error: "Transcription is not set up yet." });
  // Refuse an oversized upload before reading it, when the browser says how big it is.
  const declared = Number(req.headers.get("content-length") || 0);
  if (declared > MAX_AUDIO_BYTES + 64 * 1024) return json({ ok: false, status: "too_large", error: "That piece of audio is too large." }, 413);
  let form: FormData;
  try { form = await req.formData(); } catch { return json({ ok: false, status: "bad_request", error: "The audio did not arrive intact." }, 400); }
  const audio = form.get("audio");
  if (!(audio instanceof File) || audio.size === 0) return json({ ok: false, status: "bad_request", error: "No audio was sent." }, 400);
  if (audio.size > MAX_AUDIO_BYTES) return json({ ok: false, status: "too_large", error: "That piece of audio is too large." }, 413);
  const name = audioFileName(audio.type);
  if (!name) return json({ ok: false, status: "bad_request", error: "That is not an audio format the recorder produces." }, 400);
  let phrases: string[] = [];
  try { phrases = cleanPhrases(JSON.parse(String(form.get("phrases") ?? "[]"))); } catch { /* no hints */ }

  const out = new FormData();
  out.append("audio", audio, name);
  out.append("definition", JSON.stringify(speechDefinition({ phrases })));
  let res: Response;
  try {
    res = await fetch(`${SPEECH_ENDPOINT}/speechtotext/transcriptions:transcribe?api-version=${SPEECH_API_VERSION}`, {
      method: "POST",
      headers: { "Ocp-Apim-Subscription-Key": SPEECH_KEY },
      body: out,
      signal: AbortSignal.timeout(SPEECH_TIMEOUT_MS),
    });
  } catch (e) {
    console.error("[meeting-notes] speech call failed:", String((e as Error)?.name ?? e));
    return json({ ok: false, status: "speech_unreachable", error: "The transcription service did not answer.", retry: true });
  }
  if (!res.ok) {
    // Azure's error body describes the request, not the speech, so its code is safe to log.
    let code = "";
    try { code = String((await res.json())?.code ?? "").slice(0, 60); } catch { /* not JSON */ }
    console.error(`[meeting-notes] speech answered ${res.status} ${code}`);
    if (res.status === 401 || res.status === 403) return json({ ok: false, status: "speech_key_refused", error: "The transcription service refused the key. An administrator needs to check the Azure Speech secrets." });
    return json({ ok: false, status: "speech_failed", error: `The transcription service answered with an error (${res.status}).`, retry: res.status === 429 || res.status >= 500 });
  }
  let answer: unknown;
  try { answer = await res.json(); } catch { return json({ ok: false, status: "speech_failed", error: "The transcription service's answer could not be read.", retry: true }); }
  return json({ ok: true, text: transcriptFromSpeech(answer) });
}

// The draft itself. Throws nothing: every outcome is an object for the body.
async function writeDraft(r: ReturnType<typeof cleanDraftRequest>["request"]): Promise<Record<string, unknown>> {
  const client = new Anthropic({ apiKey: ANTHROPIC_KEY });
  try {
    // Streamed so a long transcript cannot hit a request timeout. If a safety
    // check declines the request, the API retries it on its default fallback
    // model rather than failing the meeting.
    const stream = client.beta.messages.stream({
      model: MODEL,
      max_tokens: 32000,
      output_config: { effort: "medium" },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: [{ type: "text", text: draftSystemPrompt(), cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: draftUserContent(r) }],
    });
    const message = await stream.finalMessage();
    if (message.stop_reason === "refusal") {
      return { ok: false, status: "declined", error: "The notes could not be drafted from this recording. You can still write them by hand from the transcript." };
    }
    if (message.stop_reason === "max_tokens") {
      return { ok: false, status: "too_long", error: "The notes came out too long to finish. Try filing the meeting in two halves." };
    }
    const text = message.content.filter((b) => b.type === "text").map((b) => (b as { text: string }).text).join("");
    try {
      return { ok: true, draft: parseDraft(text), usage: { input: message.usage?.input_tokens ?? null, output: message.usage?.output_tokens ?? null } };
    } catch (e) {
      return { ok: false, status: "unreadable", error: String((e as Error).message), retry: true };
    }
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) {
      console.error("[meeting-notes] drafting key refused");
      return { ok: false, status: "drafting_key_refused", error: "The note-writing service refused the key. An administrator needs to check the Anthropic secret." };
    }
    if (e instanceof Anthropic.RateLimitError) {
      return { ok: false, status: "busy", error: "The note-writing service is busy. Try again in a minute.", retry: true };
    }
    if (e instanceof Anthropic.APIError) {
      console.error(`[meeting-notes] drafting failed: ${e.status ?? "no status"}`);
      return { ok: false, status: "drafting_failed", error: `The note-writing service answered with an error (${e.status ?? "no answer"}).`, retry: !e.status || e.status >= 500 };
    }
    console.error("[meeting-notes] drafting failed:", String((e as Error)?.name ?? e));
    return { ok: false, status: "drafting_failed", error: "The notes could not be drafted.", retry: true };
  }
}

function draft(body: unknown): Response {
  if (!ANTHROPIC_KEY) return json({ ok: false, status: "not_configured", error: "Note writing is not set up yet." });
  const checked = cleanDraftRequest(body);
  if (!checked.ok) return json({ ok: false, status: "bad_request", error: checked.problems.join(" ") }, 400);
  const enc = new TextEncoder();
  let timer: number | undefined;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(enc.encode(" "));
      timer = setInterval(() => { try { controller.enqueue(enc.encode(" ")); } catch { /* closed */ } }, KEEPALIVE_MS);
      writeDraft(checked.request).then((result) => {
        clearInterval(timer);
        try { controller.enqueue(enc.encode(JSON.stringify(result))); controller.close(); } catch { /* the browser went away */ }
      });
    },
    cancel() { clearInterval(timer); },
  });
  return new Response(stream, { status: 200, headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store" } });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  // Unauthenticated on purpose: it says only which build is deployed.
  if (req.method === "GET") return json({ ok: true, build: BUILD });
  if (req.method !== "POST") return json({ ok: false, error: "POST only" }, 405);
  if (!(await callerMayRecord(req))) return json({ ok: false, status: "forbidden", error: "Sign in to the PMS with an account that can edit projects." }, 403);

  const type = (req.headers.get("content-type") || "").toLowerCase();
  if (type.startsWith("multipart/form-data")) return await transcribe(req);

  let body: any;
  try { body = await req.json(); } catch { return json({ ok: false, status: "bad_request", error: "The request could not be read." }, 400); }
  if (body?.action === "status") {
    const speech = !!SPEECH_KEY && speechEndpointOk();
    const drafting = !!ANTHROPIC_KEY;
    return json({ ok: true, configured: speech && drafting, speech, drafting, build: BUILD });
  }
  if (body?.action === "draft") return draft(body);
  return json({ ok: false, status: "bad_request", error: "Unknown action." }, 400);
});
