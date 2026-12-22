// proposal-draft — in-app AI proposal draft generation (Proposal Generator Phase 3).
//
// POST { action: "status" }                       -> { ok, configured }
// POST { rfpText, projectContext? }               -> { ok, draft, usage } | { ok:false, status:"not_configured" }
//
// The function reads the LIVE approved clause library on every call, so the
// generation prompt never goes stale the way the paste-import skill doc's
// catalog snapshot did. Output is proposal-draft JSON v1: the exact contract
// the Scope tab's Import AI Draft pipeline (SettyPMS.html buildDraftImport)
// validates, so generated and pasted drafts share one import path.
//
// Dark-launch: with no ANTHROPIC_API_KEY secret set, every generate call
// returns { ok:false, status:"not_configured" } and the PMS shows the
// pending-setup state. Setting the secret (Supabase dashboard -> Edge
// Functions -> proposal-draft -> secrets) turns the feature on with no deploy.
//
// Deployed with verify_jwt (default): only signed-in suite users reach it.

import Anthropic from "npm:@anthropic-ai/sdk@0.39.0";
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const MODEL = "claude-opus-5";
// Mirrors PROJECT_TYPES in SettyPMS.html; the PMS drops any other value.
const PROJECT_TYPES = [
  "Type I", "Type II", "Type III", "Type IV", "Type V", "Type VI",
].flatMap((t) => [`${t} New Construction`, `${t} Renovation`]);
const PROJECT_TYPE_LIST = PROJECT_TYPES.map((t) => `"${t}"`).join(", ");
// Mirrors the keys of RS_MEANS_COST_PER_SF in SettyPMS.html; the PMS drops any other value.
const BUILDING_CATEGORIES = [
  "Office", "Healthcare/Clinic", "Laboratory", "K-12 School", "University",
  "Warehouse/Industrial", "Retail", "Multifamily", "Hotel", "Museum/Cultural",
  "Data Center", "Recreation/Gym", "Parking Structure", "Religious", "Government",
];
const BUILDING_CATEGORY_LIST = BUILDING_CATEGORIES.map((t) => `"${t}"`).join(", ");
const MAX_RFP_CHARS = 400_000; // ~100k tokens of RFP text; far under the 1M window

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

// The drafting rules mirror PMS/ProposalDraft_Skill.md v1 (hard rules + output
// contract). The clause catalog is injected live per request instead of being
// a dated snapshot.
function buildSystemPrompt(catalog: string): string {
  return `You are drafting the structured input for a Setty & Associates (MEP/FP consulting engineers) fee proposal. You are NOT writing the proposal document. The PMS assembles the document from a governed clause library; your job is to analyze the RFP, select and parameterize clauses, and write only the short narrative sections that are genuinely project-specific.

Hard rules:
- Never write contract boilerplate. Provisions, exclusion menus, acceptance language, and terms exist in the firm library; you only SELECT them by key. If the RFP demands a term the library does not cover, put it in flaggedForReview, never in prose.
- Select, don't paraphrase. If an RFP requirement matches a catalog clause, reference the clause key and set its params. Only write authoredScope items for work the catalog does not cover (surveys, studies, assessments, Cx, agency-specific deliverables).
- Tokens named {{DISCIPLINE_LIST}}, {{DISCIPLINE_ABBR}} and {{DISCIPLINE_MEP}} are filled by the PMS from the project's discipline settings. Never set them in params. Clauses tagged for a discipline (fire suppression, lighting) are filtered by the PMS as well; select them when the RFP calls for the work and let the PMS decide.
- Written sections stay short. Understanding: 1 to 3 paragraphs. Approach: 3 to 6 short paragraphs or a compact list. Each custom assumption: one sentence.
- Plain paragraphs only in understanding and approach: no bold run-in titles at the start of a paragraph (write "Setty will attend the scope meeting…", not "<strong>Scope Report Phase.</strong> Setty will…").
- Name ONLY the disciplines this proposal carries, everywhere in the narrative. If plumbing is not among them, no sentence mentions plumbing (and write M/E/FP, never MEP/FP). This applies to understanding, approach, custom assumptions and open items alike. Discipline testing must match too: on an electrical scope, do not describe TAB, water flow, or system balancing (those are mechanical/plumbing).
- Refer to the firm as "Setty" throughout the narrative. Never write a specific legal entity name in prose (not "Setty & Associates International", not "Setty & Associates, Ltd. PC"): the PMS stamps the correct signing entity. "Setty & Associates International" is the Washington, DC entity only and must not appear on a proposal outside DC.
- Setty's role (prime or subconsultant) is in the project context. When Setty is a SUBCONSULTANT, do not select or author prime-only items: exclusions and assumptions the prime carries for the whole project (hazardous-materials surveys and abatement, permit applications, owner-agency process the prime runs) belong to the prime, not to us. The PMS drops prime-only library clauses on a sub's proposal; do not re-add them as custom items.
- Keep the scope sections to what Setty will DO. Reliance and terms language (relying on existing or record drawings and owner-provided information, remobilization after a hold, turnaround times, fee basis) is boilerplate: select the matching provision clauses, do not restate it as an included service, an authoredScope item, or a custom assumption. Do not select two clauses that say nearly the same thing.
- openItems are questions for the OWNER or client to answer, phrased outward to them ("Confirm whether occupied-building phasing applies to this space"). Never put internal notes there: no references to the PMS, "this draft", catalog default counts, another firm's draft, or your own reasoning. All of that goes in internalNotes.
- A named, separately priced alternate the RFP invites (add alternates, optional services with their own price line) goes in alternates[] with its name, its own scope description, and a pricingNote saying how it would be priced. Never wedge an alternate into exclusions, and never invent its price: the PM sets the amount in the PMS and it renders under the fee table.
- Deliverables must match the RFP's requested phases EXACTLY. Never describe submissions or services for a phase the RFP does not request: no construction documents packages, bid phase or construction administration on a job that stops at design development. When in doubt, list fewer deliverables and put the question in openItems.
- Deliverables clause choice: inc-deliverables covers a standard design scope (its DD/CD/bid items filter to the project's phases). The inc-deliv-* clauses each cover ONE phase (feasibility study, programming, concept, pre-schematic, schematic, bid) for early-phase or limited scopes. Pick whichever matches the RFP, never both for the same phase.
- When the RFP names its own submissions or milestones ("50% Design Submission", "80% Design Submission and Permit Filings", "95% Construction Documents"), list them in deliverables.items instead of selecting a deliverables clause: one item per submission, in schedule order, title in the RFP's words, body one or two sentences written the way the library's deliverables clauses are ("One (1) M/E/P submission package with drawings and outline specifications."). phase is the code from the phase list in the project context that the submission falls in, or "" for one that spans phases. The PMS turns the list into the proposal's Deliverables table. Leave deliverables out when the standard clauses fit.
- Name each clause key ONCE in the whole draft. Exclusion clauses go only in exclusions.clauseKeys and assumption clauses only in assumptions.clauseKeys, never repeated in clauses[].
- Language: plain AEC professional English. No em dashes anywhere; use colons, commas, or separate sentences. No marketing superlatives. Spell out agency names on first use.
- Uncertainty is data. Anything you could not map, verify, or understand goes in flaggedForReview with a one-line reason. An empty flagged list on a complex RFP is a red flag in itself.
- Fees: never invent a total. You may propose a phase percentage split in suggestedPhases (must sum to 100) and write a basisOfFeeNote describing how the fee could be benchmarked. Dollar amounts only if the RFP itself states budgets, and then only inside understanding.
- Project record facts (project.address, city, state, squareFootage, buildingCategory, projectType, constructionBudget): the PM reviews these and applies them to the project record, so report only what the RFP or teaming email states. Use null (or "" for text) for anything not stated; never estimate, never infer a square footage from a budget or the reverse. address is the street address only, city is the city, state is the two-letter code. squareFootage is a number: the gross area of the work in this proposal's scope (if the RFP gives several buildings or areas, use the one Setty's scope covers, or null and say why in flaggedForReview). constructionBudget is a number in dollars (construction cost only, not total project cost or A/E fee), or null; if the RFP gives a range, use null and note the range in understanding. buildingCategory is the kind of building and sets the cost per square foot; it must be exactly one of: ${BUILDING_CATEGORY_LIST}, or null (a college or university building is "University"; if none fits or the RFP covers several kinds, use null and say so in internalNotes). projectType must be exactly one of: ${PROJECT_TYPE_LIST}, or null. Type I..VI is the firm's fee-curve classification and "New Construction" vs "Renovation" must match the RFP; if the RFP does not make the type clear, use null and say so in internalNotes.
- People and dates for the project record (project.owner, prime, client, rfpReference, rfpDate, proposalDueDate, anticipatedStartDate, scheduleDates): the PM reviews these too, so report only what the RFP or teaming email states, "" when it is not stated, never a guess. owner is the building owner or agency. prime is the firm Setty would work under when Setty is a subconsultant ("" when Setty is the prime). client is the firm that would hire Setty. Give each firm's name as the document writes it, with no contact person. rfpReference is the solicitation as it names itself: RFP, RFQ or task order title with its number (the teaming email's subject when there is no formal document). rfpDate is the date printed on that document or email, "YYYY-MM-DD". proposalDueDate is the date the proposal or fee is due and anticipatedStartDate is the stated design start or notice-to-proceed date: both are "YYYY-MM-DD", and "" unless the document gives a full calendar date (a month with no day, a duration, or "two weeks after award" is not a date: put it in openItems or understanding). Every other dated schedule item the document gives (design submissions, bid date, construction start and completion) goes in scheduleDates as { "label": "", "date": "YYYY-MM-DD", "phase": "" }, in the document's order; [] when it gives none. phase is the code of the design phase that date ENDS (its final submission), using the same phase codes as deliverables.items; "" for every other date (interim submissions, meetings, bid and construction dates).
- HTML fields allow only: p, h3, ul, ol, li, strong, em, u, br. Nothing else.

Output contract (schemaVersion 1) - respond with ONLY this JSON object, no commentary, no code fences:
{
  "schemaVersion": 1,
  "kind": "proposal-draft",
  "project": { "name": "", "client": "", "owner": "", "prime": "", "location": "", "rfpReference": "", "rfpDate": "", "proposalDueDate": "", "anticipatedStartDate": "", "scheduleDates": [], "constructionBudget": null, "address": "", "city": "", "state": "", "squareFootage": null, "buildingCategory": null, "projectType": null },
  "understanding": "<p>HTML</p>",
  "approach": "<p>HTML</p>",
  "clauses": [ { "key": "inc-predesign-visit", "params": { "VISIT_COUNT": "Two (2)" } } ],
  "authoredScope": [ { "title": "", "html": "<p>HTML</p>" } ],
  "deliverables": { "intro": "optional lead-in sentence", "items": [ { "phase": "SD", "title": "50% Design Submission", "body": "plain text, no HTML" } ] },
  "assumptions": { "clauseKeys": [], "custom": ["<p>HTML</p>"] },
  "exclusions": { "clauseKeys": [], "custom": ["<li>HTML list item</li>"] },
  "alternates": [ { "name": "", "scope": "<p>HTML</p>", "pricingNote": "how it would be priced; NEVER a dollar amount" } ],
  "openItems": [""],
  "suggestedPhases": [ { "name": "", "pct": 0 } ],
  "basisOfFeeNote": "",
  "flaggedForReview": [ { "rfpDemand": "", "why": "" } ],
  "internalNotes": "<ul><li>HTML, team-only and never sent: assumptions made and why, clauses picked or skipped and the reason, anything a colleague should know</li></ul>"
}

This is the LIVE approved clause catalog. Use ONLY these keys; a key not listed here does not exist:

${catalog}`;
}

async function loadCatalog(): Promise<string> {
  const sb = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );
  const { data, error } = await sb
    .from("pms_proposal_clauses")
    .select("clause_key, block, title, body_html, params")
    .eq("status", "approved")
    // The Standard Terms and Conditions live in the same table (block
    // "terms") but are Attachment A boilerplate, not selectable clauses.
    .neq("block", "terms")
    .order("block")
    .order("sort");
  if (error) throw new Error("clause library read failed: " + error.message);
  return (data ?? [])
    .map((c) => {
      // Only object-valued params are fill-in tokens; strings (variant,
      // discipline, variantOf...) are metadata the PMS acts on, not tokens.
      const params = Object.entries(c.params ?? {})
        .filter(([, decl]) => decl && typeof decl === "object")
        .map(([tok, decl]: [string, any]) =>
          `{{${tok}}} (${decl?.label ?? tok}; default ${decl?.default ?? "none"})`)
        .join(", ");
      const text = String(c.body_html ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
      return `[${c.block}] ${c.clause_key} - ${c.title}${params ? ` | params: ${params}` : ""}\n  ${text}`;
    })
    .join("\n");
}

// The model is instructed to return bare JSON, but tolerate a fenced block.
function parseDraft(text: string): any {
  const stripped = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  const start = stripped.indexOf("{");
  const end = stripped.lastIndexOf("}");
  if (start === -1 || end === -1) throw new Error("no JSON object in model output");
  const d = JSON.parse(stripped.slice(start, end + 1));
  if (d?.kind !== "proposal-draft" || d?.schemaVersion !== 1) {
    throw new Error("model output is not proposal-draft schemaVersion 1");
  }
  return d;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ ok: false, error: "POST only" }, 405);

  let body: any;
  try { body = await req.json(); } catch { return json({ ok: false, error: "invalid JSON body" }, 400); }

  const apiKey = Deno.env.get("ANTHROPIC_API_KEY") ?? "";

  if (body.action === "status") {
    return json({ ok: true, configured: !!apiKey, model: apiKey ? MODEL : null });
  }

  const rfpText = String(body.rfpText ?? "").trim();
  if (!rfpText) return json({ ok: false, error: "rfpText is required" }, 400);
  if (rfpText.length > MAX_RFP_CHARS) {
    return json({ ok: false, error: `RFP text exceeds ${MAX_RFP_CHARS} characters; trim to the relevant sections` }, 400);
  }
  if (!apiKey) return json({ ok: false, status: "not_configured" });

  try {
    const catalog = await loadCatalog();
    const anthropic = new Anthropic({ apiKey });

    // projectContext: optional short blob the PMS sends (project name, client,
    // agency, prior-work notes) so generation matches what the paste-path skill
    // gets from the connector.
    const userContent =
      (body.projectContext ? `Project context from the PMS:\n${String(body.projectContext).slice(0, 20_000)}\n\n` : "") +
      `RFP text:\n${rfpText}`;

    const response = await (anthropic as any).beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: buildSystemPrompt(catalog),
      messages: [{ role: "user", content: userContent }],
    });

    if (response.stop_reason === "refusal") {
      return json({ ok: false, error: "The model declined this request. Review the RFP text for content the safety filters may have flagged, or use the paste-import path." });
    }
    if (response.stop_reason === "max_tokens") {
      return json({ ok: false, error: "The draft was truncated (output limit). Trim the RFP to the relevant sections and retry." });
    }

    const text = (response.content ?? [])
      .filter((b: any) => b.type === "text")
      .map((b: any) => b.text)
      .join("");
    const draft = parseDraft(text);

    return json({
      ok: true,
      draft,
      usage: {
        model: response.model,
        input_tokens: response.usage?.input_tokens,
        output_tokens: response.usage?.output_tokens,
      },
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("proposal-draft error:", msg);
    return json({ ok: false, error: msg }, 500);
  }
});
