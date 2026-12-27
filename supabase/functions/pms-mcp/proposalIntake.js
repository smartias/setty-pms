// proposalIntake.js: step 1 of every proposal, "Set up from the request".
//
// A proposal starts with someone saving the request (the teaming email and its
// attachments, the RFP or RFQ) to the project. Claude then reads what was
// saved and reports every fact the PMS record has a field for, so nobody
// retypes it. That happens whether or not a fee is being asked for yet: an RFQ
// gets its record filled in now and its fee later.
//
//   project.rfpIntake = { ...cleanIntake(), at, by, via, appliedAt, appliedBy, appliedFields }
//
// Claude STAGES the read (the connector's save_proposal_intake, or the same
// JSON pasted into the PMS). Nothing reaches the record until a person ticks
// the facts and presses Apply on the Scope page: `appliedAt` is that press.
// The `project` block has the same shape as the proposal draft's
// (buildRecordFields in SettyPMS.html reads both), plus feeType,
// primeProjectNumber, disciplines and phases.
//
// One file, two readers: the PMS page (window.ProposalIntake) and the pms-mcp
// connector, which runs a byte-identical copy
// (supabase/functions/pms-mcp/proposalIntake.js, proposalIntakeDrift.test.mjs).
// String work only, no DOM: proposalIntake.test.mjs runs it in node as is.

export const PROPOSAL_INTAKE_VERSION = "2026-12-27b";

export const INTAKE_FEE_TYPES = ["Lump Sum", "Hourly", "Hourly Not-to-Exceed", "Unit Price"];
export const INTAKE_CONTACT_ROLES = ["proposal", "pm", "contract", "accounting", "other"];
// The keys of SCOPE_DISCIPLINES in SettyPMS.html.
export const INTAKE_DISCIPLINES = ["mechanical", "electrical", "plumbing", "fireProtection", "lighting", "lowVoltage"];
const DISCIPLINE_WORDS = {
  m: "mechanical", mech: "mechanical", mechanical: "mechanical", hvac: "mechanical",
  e: "electrical", elec: "electrical", electrical: "electrical",
  p: "plumbing", plumbing: "plumbing",
  fp: "fireProtection", fireprotection: "fireProtection", firesuppression: "fireProtection", sprinkler: "fireProtection",
  lighting: "lighting", lightingdesign: "lighting",
  lowvoltage: "lowVoltage", lv: "lowVoltage", it: "lowVoltage", telecom: "lowVoltage", technology: "lowVoltage",
};

export const INTAKE_LIMITS = { contacts: 12, scheduleDates: 30, requirements: 20, openQuestions: 15, sources: 12, phases: 12, summary: 1500 };

const text = (v, max) => String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, max);
const list = (v, max, each) => (Array.isArray(v) ? v : []).map((x) => text(x, each)).filter(Boolean).slice(0, max);
// A number, or the text Claude gave for one ("45,000 SF"): the PMS parses and
// range-checks it when it offers the field. Anything else is dropped.
const numberish = (v) => (typeof v === "number" ? (isFinite(v) && v > 0 ? v : null) : (text(v, 40) || null));

function cleanFeeRequested(v) {
  if (v === true) return "yes";
  if (v === false) return "no";
  const t = text(v, 20).toLowerCase();
  return t === "yes" || t === "no" ? t : "";
}

function cleanProject(p) {
  p = p && typeof p === "object" ? p : {};
  const out = {
    name: text(p.name, 200),
    address: text(p.address, 200), city: text(p.city, 100), state: text(p.state, 20),
    squareFootage: numberish(p.squareFootage),
    constructionBudget: numberish(p.constructionBudget),
    buildingCategory: text(p.buildingCategory, 60) || null,
    projectType: text(p.projectType, 60) || null,
    owner: text(p.owner, 120), prime: text(p.prime, 120), client: text(p.client, 120),
    primeProjectNumber: text(p.primeProjectNumber, 60),
    rfpReference: text(p.rfpReference, 200), rfpDate: text(p.rfpDate, 10),
    proposalDueDate: text(p.proposalDueDate, 10), anticipatedStartDate: text(p.anticipatedStartDate, 10),
    feeType: INTAKE_FEE_TYPES.find((t) => t.toLowerCase() === text(p.feeType, 40).toLowerCase()) || "",
    scheduleDates: (Array.isArray(p.scheduleDates) ? p.scheduleDates : [])
      .map((x) => ({ label: text(x && x.label, 120), date: text(x && x.date, 10), phase: text(x && x.phase, 12).toUpperCase() }))
      .filter((x) => x.label && x.date).slice(0, INTAKE_LIMITS.scheduleDates),
    disciplines: [],
    phases: [],
  };
  (Array.isArray(p.disciplines) ? p.disciplines : []).forEach((d) => {
    const raw = text(d, 40);
    const key = INTAKE_DISCIPLINES.find((k) => k.toLowerCase() === raw.toLowerCase())
      || DISCIPLINE_WORDS[raw.toLowerCase().replace(/[^a-z]/g, "")];
    if (key && !out.disciplines.includes(key)) out.disciplines.push(key);
  });
  (Array.isArray(p.phases) ? p.phases : []).forEach((c) => {
    const code = text(c, 12).toUpperCase();
    if (code && !/\s/.test(code) && !out.phases.includes(code)) out.phases.push(code);
  });
  out.phases = out.phases.slice(0, INTAKE_LIMITS.phases);
  return out;
}

function cleanContacts(v) {
  const seen = new Set();
  const out = [];
  (Array.isArray(v) ? v : []).forEach((c) => {
    if (!c || typeof c !== "object") return;
    const name = text(c.name, 120);
    const email = text(c.email, 160).toLowerCase();
    if (!name) return;
    const key = email || name.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    const role = text(c.role, 20).toLowerCase();
    out.push({
      name, title: text(c.title, 120), company: text(c.company, 120),
      email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : "",
      phone: text(c.phone, 40),
      role: INTAKE_CONTACT_ROLES.includes(role) ? role : "other",
    });
  });
  return out.slice(0, INTAKE_LIMITS.contacts);
}

// How many separate things the read carries, for "N facts to review".
// Red flags a person should see before pricing or agreeing to anything. One so
// far (Sara, 2026-12-27): a request that states no construction budget. The fee
// is checked against construction cost, so a job with none is priced blind.
// Cleared once the record carries a cost, wherever it came from.
// Returns [{ key, text }].
export function intakeRedFlags(intake, project) {
  if (!intake) return [];
  const flags = [];
  const read = Number(intake.project && intake.project.constructionBudget) || 0;
  const onRecord = Number(project && project.manualConstructionCost) || 0;
  if (read <= 0 && onRecord <= 0) {
    flags.push({
      key: "no-construction-budget",
      text: "No construction budget in the request. Ask the client for it before the fee is set: the fee cannot be checked against construction cost without one.",
    });
  }
  return flags;
}

export function intakeFactCount(intake) {
  if (!intake) return 0;
  const p = intake.project || {};
  let n = 0;
  ["address", "city", "state", "squareFootage", "constructionBudget", "buildingCategory", "projectType", "owner", "prime", "client",
    "primeProjectNumber", "rfpReference", "rfpDate", "proposalDueDate", "anticipatedStartDate", "feeType"].forEach((k) => { if (p[k]) n++; });
  if ((p.disciplines || []).length) n++;
  if ((p.phases || []).length) n++;
  n += (p.scheduleDates || []).length;
  n += (intake.contacts || []).length;
  if (intake.feeRequested) n++;
  return n;
}

// Normalises what Claude sent (tool arguments or pasted JSON). Returns
// { ok: true, intake } or { ok: false, error }. Trims and caps every text,
// drops keys it does not know, and never invents a value. Whether a category,
// a date or a firm is usable is decided by the PMS when it offers the field.
export function cleanIntake(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "The intake must be one JSON object." };
  if (raw.kind && raw.kind !== "proposal-intake" && raw.kind !== "proposal-draft") {
    return { ok: false, error: 'This is not a proposal intake (kind is "' + text(raw.kind, 40) + '").' };
  }
  const sub = raw.submission && typeof raw.submission === "object" ? raw.submission : {};
  const intake = {
    schemaVersion: 1,
    kind: "proposal-intake",
    sources: list(raw.sources, INTAKE_LIMITS.sources, 200),
    summary: text(raw.summary, INTAKE_LIMITS.summary),
    requestType: text(raw.requestType, 40),
    feeRequested: cleanFeeRequested(raw.feeRequested),
    feeNote: text(raw.feeNote, 300),
    project: cleanProject(raw.project),
    contacts: cleanContacts(raw.contacts),
    submission: {
      deliverTo: text(sub.deliverTo, 200), method: text(sub.method, 200), format: text(sub.format, 200),
      requirements: list(sub.requirements, INTAKE_LIMITS.requirements, 300),
    },
    openQuestions: list(raw.openQuestions, INTAKE_LIMITS.openQuestions, 300),
  };
  const s = intake.submission;
  if (!intakeFactCount(intake) && !intake.summary && !s.deliverTo && !s.method && !s.format && !s.requirements.length) {
    return { ok: false, error: "The intake carries no facts: nothing was read from the request." };
  }
  return { ok: true, intake };
}

// The record with a cleaned read staged on it for a person to review. A new
// read replaces the last one and is pending again.
export function stageIntake(project, intake, stamp) {
  stamp = stamp || {};
  return {
    ...project,
    rfpIntake: { ...intake, at: stamp.at || new Date().toISOString(), by: stamp.by || "", via: stamp.via || "paste", appliedAt: "", appliedBy: "", appliedFields: [] },
  };
}

// A read is waiting when it was staged and nobody has applied or set it aside.
export function intakePending(project) {
  const it = project && project.rfpIntake;
  return !!(it && it.at && !it.appliedAt && !it.dismissedAt);
}
export function intakeApplied(project) {
  const it = project && project.rfpIntake;
  return !!(it && it.appliedAt);
}

// What each field means. ONE list, used by the prompt the PMS hands to Claude
// and by the connector tool's description, so the two cannot drift.
export function intakeFieldRules(opts) {
  opts = opts || {};
  const cats = (opts.categories || []).map((t) => '"' + t + '"').join(", ");
  const types = (opts.projectTypes || []).map((t) => '"' + t + '"').join(", ");
  const phases = (opts.phases || []).map((p) => p.code + " = " + p.name).join(", ");
  return [
    "Report only what the saved emails and documents STATE. Leave a field \"\" (null for a number, [] for a list) when it is not stated. Never estimate, never infer one fact from another, never fill a field to be helpful: an empty field is a correct answer and a guess costs more than a blank.",
    "sources: each email and file you read, one line each (who sent it and when, or the file name), so I can see what the read rests on.",
    "summary: two to four sentences on what the job is and what Setty is being asked to do.",
    "requestType: what arrived, in a word or two: \"RFP\", \"RFQ\", \"teaming request\", \"task order\", \"fee request\".",
    "feeRequested: \"yes\" when a fee or price is asked for with this submission, \"no\" when it asks only for qualifications, a team listing or an expression of interest (a typical RFQ), \"\" when it does not say. feeNote: one sentence quoting or paraphrasing what it says about the fee and when it would be due.",
    "project.owner is the building owner or agency. project.prime is the firm Setty would work under (\"\" when Setty is the prime). project.client is the firm that would hire Setty, usually the prime. Give each firm's name as the document writes it, no contact person. project.primeProjectNumber is the prime's own number for the job, when the email gives one.",
    "project.rfpReference is the solicitation as it names itself, with its number (the teaming email's subject when there is no formal document). project.rfpDate is the date printed on it. project.proposalDueDate is when Setty's response is due TO THE CLIENT (when the prime asks for our material before the owner's deadline, use the prime's date and list the owner's deadline in scheduleDates). project.anticipatedStartDate is the stated design start or notice to proceed. All dates are \"YYYY-MM-DD\" and \"\" unless the document gives a full calendar date.",
    "project.scheduleDates: every other dated item, in the document's order, as { \"label\": \"\", \"date\": \"YYYY-MM-DD\", \"phase\": \"\" }: questions due, pre-proposal meeting, site walk, interviews, award, design submissions, bid, construction start and completion. phase is the code of the design phase that date ENDS" + (phases ? " (" + phases + ")" : "") + ", \"\" for every other date.",
    "project.address is the street address only, city the city, state the two-letter code. project.squareFootage is the gross area of the work as a number, or null. project.constructionBudget is construction cost in dollars as a number (not total project cost, not a fee), or null; a range is null, with the range in summary.",
    "project.buildingCategory must be exactly one of: " + (cats || "the PMS's building categories") + ", or null (a college or university building is \"University\"). project.projectType must be exactly one of: " + (types || "the PMS's project types") + ", or null when the documents do not make it clear.",
    "project.feeType is how the fee is to be stated, exactly one of: " + INTAKE_FEE_TYPES.map((t) => '"' + t + '"').join(", ") + ", or \"\".",
    "project.disciplines: the trades Setty is asked to carry, from: " + INTAKE_DISCIPLINES.map((t) => '"' + t + '"').join(", ") + ". [] when the request does not say which (do not assume all four). \"lighting\" only when Setty is asked for the full lighting design, \"lowVoltage\" only for telecom, AV or security design.",
    "project.phases: the codes of the design phases the request covers" + (phases ? ", from " + phases : "") + ". [] when it does not say. A study or assessment with no design phases is [] with the fact in summary.",
    "contacts: every person the request names with a part in this pursuit (who sent it, who the response goes to, who answers questions, the owner's project manager). name, title, company, email, phone as written; role is \"proposal\" for the person our proposal goes to, \"pm\" for the client's project manager, \"contract\" or \"accounting\" when the document says so, else \"other\". No Setty staff.",
    "submission: deliverTo (person or address the response goes to), method (email, portal, hard copies and how many), format (page limit, file type, required sections or forms), and requirements: one line each for anything Setty must supply or meet (resumes, project sheets, MWBE or SDVOB participation, insurance limits, licenses, rate sheets, signed forms).",
    "openQuestions: what we need to know that the documents do not say, each phrased as a question to the client. When no construction cost or budget is stated, that is a red flag: leave project.constructionBudget null, make \"What is the construction budget?\" the FIRST open question, and say so plainly in your reply.",
  ];
}

export const INTAKE_JSON_SHAPE = [
  "{",
  "  \"schemaVersion\": 1,",
  "  \"kind\": \"proposal-intake\",",
  "  \"sources\": [\"\"],",
  "  \"summary\": \"\",",
  "  \"requestType\": \"\",",
  "  \"feeRequested\": \"\",",
  "  \"feeNote\": \"\",",
  "  \"project\": { \"owner\": \"\", \"prime\": \"\", \"client\": \"\", \"primeProjectNumber\": \"\", \"rfpReference\": \"\", \"rfpDate\": \"\", \"proposalDueDate\": \"\", \"anticipatedStartDate\": \"\", \"scheduleDates\": [], \"address\": \"\", \"city\": \"\", \"state\": \"\", \"squareFootage\": null, \"constructionBudget\": null, \"buildingCategory\": null, \"projectType\": null, \"feeType\": \"\", \"disciplines\": [], \"phases\": [] },",
  "  \"contacts\": [ { \"name\": \"\", \"title\": \"\", \"company\": \"\", \"email\": \"\", \"phone\": \"\", \"role\": \"proposal\" } ],",
  "  \"submission\": { \"deliverTo\": \"\", \"method\": \"\", \"format\": \"\", \"requirements\": [\"\"] },",
  "  \"openQuestions\": [\"\"]",
  "}",
];

// The prompt the PMS opens Claude with. ctx: { label, searchHint, projectRef,
// facts: ["- Client: ..."], categories, projectTypes, phases: [{code, name}] }.
export function buildIntakePrompt(ctx) {
  ctx = ctx || {};
  const label = ctx.label || "this project";
  const hint = ctx.searchHint || label;
  const ref = ctx.projectRef || label;
  return [
    "Set up the proposal record for " + label + " in the Setty PMS from the request we received. I saved the email and its attachments to the project; read them and fill in the record so I do not have to type it. Use the Setty PMS connector.",
    "",
    "1. Find what was saved. search_emails for this project (\"" + hint + "\") and read the request and every message in its thread with read_email, attachments included: the RFP or RFQ is often an attachment. Then look in the project's Proposals folder (list_project_documents, find_document) and read any RFP, RFQ, addendum, scope description or drawing list end to end with read_document. If you find nothing saved, stop and tell me: the email has to be filed to the project from Outlook first.",
    "2. Pull out every fact listed below that those documents state.",
    "3. Save it with save_proposal_intake (projectNumber: \"" + ref + "\"). That stages the facts in the PMS for me to tick and apply; it does not change the record by itself. If that tool is not available, give me the same content as ONE JSON code block in the shape below and I will paste it into the PMS.",
    "4. Then tell me in a few lines: what the job is, whether a fee is being asked for now or only qualifications, what is due and when, what you could not find, and anything unusual (tight turnaround, required forms, insurance or participation goals, terms we would push back on). Do not draft the scope or a fee yet: that is the next step, after I have checked the record.",
    "",
    "What the PMS has now (the documents win where they disagree; say so when they do):",
    ...((ctx.facts && ctx.facts.length) ? ctx.facts : ["- (nothing filled in yet)"]),
    "",
    "The fields:",
    ...intakeFieldRules(ctx).map((r) => "- " + r),
    "",
    "Shape (schemaVersion 1):",
    ...INTAKE_JSON_SHAPE,
  ].join("\n");
}
