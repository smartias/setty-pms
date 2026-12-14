// RFI/Submittal auto-sync: reads the Procore / Forma / Kahua notification emails
// filed on projects "In Construction Administration" and appends NEW, deduped,
// slim RFI and submittal records to the project document.
// DRY-RUN BY DEFAULT (reports only). Pass ?apply=1 to actually write records.
//
// Each email is read ONCE and the result kept in pms_vendor_notices: first by
// the fixed text rules, and when those cannot read it, by Claude (notices.ts).
// Reading and storing notices happens in a dry run too; only the project
// records wait for ?apply=1. With no ANTHROPIC_API_KEY secret the function
// works as it did before 2026-12-14: rules only.
//
// ?limit=N caps how many emails Claude reads in one call (default 40, most
// 120), so a backlog is worked off over a few nights. A project gets new
// records only once none of its emails are waiting to be read, because a
// record is written once and never updated.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import Anthropic from "npm:@anthropic-ai/sdk@1.20.0";
import {
  claudeInput, BODY_LIMIT, NOTICE_SCHEMA, noticeFromClaude, planProject, READER_VERSION,
  readWithRules, SYSTEM_PROMPT, vendorOf,
} from "./notices.ts";

const URL_ = Deno.env.get("SUPABASE_URL");
const KEY  = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const H = { apikey: KEY, Authorization: "Bearer " + KEY };
const CA_STATUS = "In Construction Administration";
const NOW = () => new Date().toISOString();

const MODEL = "claude-opus-5-5";
const CLAUDE_DEFAULT = 40, CLAUDE_MOST = 120, CLAUDE_AT_ONCE = 4;
// Stop starting new reads after this long, so the call ends well inside the
// platform's time limit with what it has.
const READ_BUDGET_MS = 90_000;

async function getJson(path){ const r=await fetch(URL_+"/rest/v1/"+path,{headers:H}); if(!r.ok) throw new Error(path.slice(0,80)+" -> "+r.status+" "+(await r.text()).slice(0,180)); return r.json(); }
// PostgREST returns at most 1000 rows per request.
async function getAll(path){ const out=[]; for(let off=0;;off+=1000){ const page=await getJson(`${path}&limit=1000&offset=${off}`); out.push(...page); if(page.length<1000) return out; } }
const inList = (ids) => ids.map((id) => `"${String(id).replace(/"/g, '\\"')}"`).join(",");

// One email through Claude. Returns a notice, or { failed, fatal? } when the
// email should be tried again on a later run.
async function readWithClaude(client, vendor, email) {
  try {
    const resp = await client.messages.create({
      model: MODEL,
      max_tokens: 4000,
      system: SYSTEM_PROMPT,
      output_config: { effort: "low", format: { type: "json_schema", schema: NOTICE_SCHEMA } },
      messages: [{ role: "user", content: claudeInput(vendor, email) }],
    });
    // A refusal or a cut-off reply will not change on a retry: keep a notice
    // that says so, so the email is not sent again every night.
    if (resp.stop_reason === "refusal" || resp.stop_reason === "max_tokens") {
      return { ...noticeFromClaude(vendor, null, resp.model), error: "claude: " + resp.stop_reason };
    }
    const text = resp.content.find((b) => b.type === "text")?.text ?? "";
    const notice = noticeFromClaude(vendor, JSON.parse(text), resp.model);
    if ((email.body_text || "").length > BODY_LIMIT && !notice.error) notice.error = "body cut at " + BODY_LIMIT + " characters";
    return notice;
  } catch (e) {
    // A bad key or no permission fails every email the same way: stop the batch.
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) {
      return { failed: "claude refused the API key (" + e.status + ")", fatal: true };
    }
    if (e instanceof Anthropic.RateLimitError) return { failed: "claude rate limit", fatal: true };
    if (e instanceof Anthropic.APIError) return { failed: "claude " + (e.status ?? "connection") + ": " + String(e.message).slice(0, 160) };
    return { failed: String((e && e.message) || e).slice(0, 160) };
  }
}

Deno.serve(async (req) => {
  try {
    const q = new URL(req.url).searchParams;
    const apply = q.get("apply") === "1";
    const asked = parseInt(q.get("limit") ?? "", 10);
    const claudeLimit = Number.isFinite(asked) ? Math.max(0, Math.min(CLAUDE_MOST, asked)) : CLAUDE_DEFAULT;
    const started = Date.now();

    const all = await getJson(`pms_projects?select=id,name:project->>name,number:project->>projectNumber,status:project->>status&order=id.asc`);
    const ca = (all||[]).filter(p => (p.status||"") === CA_STATUS);
    const caIds = ca.map(p => p.id);
    if (!caIds.length) return Response.json({ dryRun: !apply, caProjects: 0, note: "no CA projects" });
    const meta = {}; for (const p of ca) meta[p.id] = p;
    const projIn = caIds.join(",");

    // Every vendor email of those projects, without the body.
    const emails = (await getAll(`pms_project_emails?project_id=in.(${projIn})&or=(from_address.ilike.*procoretech*,from_address.ilike.*forma*,from_address.ilike.*kahua*)&select=record_id,project_id,subject,from_address,email_date,sp_folder_url&order=email_date.asc`))
      .map((e) => ({ ...e, vendor: vendorOf(e.from_address) })).filter((e) => e.vendor);
    const emailById = new Map(emails.map((e) => [e.record_id, e]));

    // What earlier runs already read.
    const stored = await getAll(`pms_vendor_notices?project_id=in.(${projIn})&reader_version=eq.${READER_VERSION}&select=*&order=record_id.asc`);
    const noticeById = new Map(stored.filter((n) => emailById.has(n.record_id)).map((n) => [n.record_id, n]));

    // Read what is new: rules first, Claude for the rest.
    const unread = emails.filter((e) => !noticeById.has(e.record_id));
    const fresh = []; const forClaude = [];
    for (let i = 0; i < unread.length; i += 40) {
      const chunk = unread.slice(i, i + 40);
      const bodies = await getJson(`pms_project_emails?record_id=in.(${encodeURIComponent(inList(chunk.map((e) => e.record_id)))})&select=record_id,body_text`);
      const bodyById = new Map(bodies.map((b) => [b.record_id, b.body_text]));
      for (const e of chunk) {
        const email = { ...e, body_text: bodyById.get(e.record_id) || "" };
        const n = readWithRules(e.vendor, email);
        if (n) fresh.push({ email: e, notice: n }); else forClaude.push(email);
      }
    }

    const apiKey = Deno.env.get("ANTHROPIC_API_KEY") ?? "";
    const claude = { configured: !!apiKey, model: apiKey ? MODEL : null, waiting: forClaude.length, read: 0, failed: 0, stopped: "", keyRefused: false, failures: [] };
    if (apiKey && claudeLimit > 0 && forClaude.length) {
      const client = new Anthropic({ apiKey, maxRetries: 2, timeout: 45_000 });
      // One project's emails together, so a project is finished before the next starts.
      forClaude.sort((a, b) => String(a.project_id).localeCompare(String(b.project_id)) || new Date(a.email_date) - new Date(b.email_date));
      const queue = forClaude.slice(0, claudeLimit);
      let next = 0;
      const worker = async () => {
        while (next < queue.length && !claude.stopped) {
          if (Date.now() - started > READ_BUDGET_MS) { claude.stopped = "time budget reached"; break; }
          const email = queue[next++];
          const r = await readWithClaude(client, email.vendor, email);
          if (r.failed) {
            claude.failed++; if (claude.failures.length < 5) claude.failures.push(r.failed);
            if (r.fatal) { claude.stopped = r.failed; claude.keyRefused = !/rate limit/.test(r.failed); }
          } else { claude.read++; fresh.push({ email, notice: r }); }
        }
      };
      await Promise.all(Array.from({ length: CLAUDE_AT_ONCE }, worker));
      if (claude.failed) console.error("rfi-submittal-autosync: claude failed on", claude.failed, "email(s):", claude.failures.join(" | "));
    }

    // Keep what was read, whatever happens to the project records below.
    if (fresh.length) {
      const rows = fresh.map(({ email, notice }) => ({ ...notice, record_id: email.record_id, project_id: email.project_id,
        vendor: email.vendor, reader_version: READER_VERSION, read_at: NOW() }));
      const r = await fetch(`${URL_}/rest/v1/pms_vendor_notices?on_conflict=record_id`, {
        method: "POST", headers: { ...H, "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify(rows) });
      if (!r.ok) throw new Error("saving notices -> " + r.status + " " + (await r.text()).slice(0, 180));
      for (const row of rows) noticeById.set(row.record_id, row);
    }
    claude.waiting = emails.filter((e) => !noticeById.has(e.record_id)).length;

    const logged = await getJson(`pms_projects?id=in.(${projIn})&select=id,rfis:project->rfis,submittals:project->submittals`);
    const loggedById = {}; for (const r of (logged||[])) loggedById[r.id] = r;
    const byProj = {}; const waitingByProj = {};
    for (const e of emails) {
      const n = noticeById.get(e.record_id);
      if (!n) { waitingByProj[e.project_id] = (waitingByProj[e.project_id] || 0) + 1; continue; }
      (byProj[e.project_id] = byProj[e.project_id] || []).push({ ...n, vendor: e.vendor, email_date: e.email_date, sp_folder_url: e.sp_folder_url });
    }

    // Emails still waiting hold a project's records back only while Claude can
    // actually read them. With no key (or a refused one) nothing would ever
    // clear the wait, so the sync writes what the rules read, as it always did.
    const holdForWaiting = claude.configured && !claude.keyRefused;
    const report = []; const toWrite = {}; let totalNew = 0; let totalHeld = 0;
    for (const pid of caIds) {
      const notices = byProj[pid]; const waiting = waitingByProj[pid] || 0;
      if ((!notices || !notices.length) && !waiting) continue;
      const lg = loggedById[pid] || {};
      const { newRfis, newSubs, held } = planProject(pid, notices || [], lg.rfis || [], lg.submittals || [], NOW());
      if (!newRfis.length && !newSubs.length && !held.length && !waiting) continue;
      totalHeld += held.length;
      const entry = { project: meta[pid]?.number || meta[pid]?.name || pid, projectId: pid,
        newRfis: newRfis.map(r => ({ number: r.number, xref: r.extNumber, title: r.title, status: r.status, source: r.source })),
        newSubs: newSubs.map(s => ({ number: s.number, spec: s.specSection, status: s.status })),
        held };
      if (waiting && holdForWaiting) {
        // Not all of this project's emails are read yet: write nothing for it this run.
        report.push({ ...entry, emailsWaiting: waiting, note: "records wait until every email is read" });
        continue;
      }
      report.push(waiting ? { ...entry, emailsUnread: waiting } : entry);
      if (newRfis.length || newSubs.length) {
        totalNew += newRfis.length + newSubs.length;
        toWrite[pid] = { rfis: newRfis, submittals: newSubs };
      }
    }

    const writeResults = []; let totalApplied = 0;
    if (apply) {
      for (const pid of Object.keys(toWrite)) {
        try {
          const rows = await getJson(`pms_projects?id=eq.${pid}&select=id,project,version`);
          if (!rows.length) { writeResults.push({ pid, error: "project not found" }); continue; }
          const proj = rows[0].project, ver = rows[0].version;
          const haveR = new Set((proj.rfis||[]).map(r => r.id)), haveS = new Set((proj.submittals||[]).map(s => s.id));
          const addR = toWrite[pid].rfis.filter(r => !haveR.has(r.id));
          const addS = toWrite[pid].submittals.filter(s => !haveS.has(s.id));
          if (!addR.length && !addS.length) { writeResults.push({ pid, added: 0 }); continue; }
          const updated = { ...proj, rfis: [...(proj.rfis||[]), ...addR], submittals: [...(proj.submittals||[]), ...addS] };
          const pr = await fetch(`${URL_}/rest/v1/pms_projects?id=eq.${pid}&version=eq.${ver}`, {
            method: "PATCH", headers: { ...H, "Content-Type": "application/json", Prefer: "return=representation" },
            body: JSON.stringify({ project: updated, version: ver + 1, updated_at: NOW() }) });
          const back = await pr.json();
          if (!pr.ok || !back.length) { writeResults.push({ pid, error: "version conflict — will retry next run" }); continue; }
          totalApplied += addR.length + addS.length;
          writeResults.push({ pid, addedRfis: addR.length, addedSubs: addS.length, newVersion: back[0].version });
        } catch (e) { writeResults.push({ pid, error: String((e && e.message) || e) }); }
      }
    }

    const readBy = { rules: 0, claude: 0 };
    for (const n of noticeById.values()) if (n.reader in readBy) readBy[n.reader]++;
    return Response.json({ dryRun: !apply, ranAt: NOW(), caProjects: caIds.length, vendorEmails: emails.length,
      emailsRead: readBy, claude, projectsWithNew: Object.keys(toWrite).length, totalNew, totalHeld, totalApplied, report, writeResults });
  } catch (e) {
    return Response.json({ stage: "handler", error: String((e && e.message) || e) }, { status: 500 });
  }
});
