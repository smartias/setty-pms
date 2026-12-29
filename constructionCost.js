// constructionCost.js — the construction cost on record at each deliverable.
//
// The Fee Calculator holds ONE construction cost (project.manualConstructionCost)
// and it can drive the fee the app calculates, so it is not the place to keep
// a figure that moves with every estimate. This module keeps a dated history
// beside it, project.constructionCostLog, one entry each time someone confirms
// or updates the figure: at the proposal, when a cost estimate comes in for
// review, when a deliverable goes out, at bid, at contract award.
//
// Nothing here reads or writes the Fee Calculator's number, except that
// latestConstructionCost falls back to it when the log is empty.
//
// SettyPMS.html (window.ConstructionCost) loads this file; the connector runs a
// byte-identical copy (supabase/functions/pms-mcp/constructionCost.js, kept in
// step by constructionCostDrift.test.mjs).
//
// What the figure is for: preventable RFIs per $1M of construction value, the
// second RFI measure beside the preventable share (rfi_root_cause_summary).
//
// Pure: no DOM, no fetch.

// Where a figure came from. The key is stored; the label is what people see.
export const COST_SOURCES = [
  { key: "cost-estimate", label: "Cost estimate" },
  { key: "owner-budget", label: "Owner's budget" },
  { key: "proposal", label: "Proposal / RFP" },
  { key: "bid", label: "Bid result" },
  { key: "contract", label: "Construction contract" },
  { key: "other", label: "Other" },
];
const SOURCE_KEYS = COST_SOURCES.map((s) => s.key);

// A construction cost below this is a typo or a fee, not a building.
export const COST_MIN = 10000;
export const COST_MAX = 50e9;

export function costSourceLabel(key) {
  const s = COST_SOURCES.find((x) => x.key === key);
  return s ? s.label : "Other";
}

const str = (v, max) => String(v == null ? "" : v).trim().slice(0, max);

// The log, oldest first, entries without a usable value dropped.
export function costLogOf(project) {
  const log = project && Array.isArray(project.constructionCostLog) ? project.constructionCostLog : [];
  return log
    .filter((e) => e && Number.isFinite(+e.value) && +e.value > 0 && e.at)
    .slice()
    .sort((a, b) => (String(a.at) < String(b.at) ? -1 : String(a.at) > String(b.at) ? 1 : 0));
}

// The construction cost a PERSON entered in the Fee Calculator:
//   basis "fee-calculator"     the total, typed
//   basis "fee-calculator-sf"  square footage x a cost per SF, both typed
// or null. With no cost per SF typed the calculator falls back to a built-in
// average for the building category; nobody entered that, so it is not a cost
// on record and is never returned.
export function feeCalculatorCost(project) {
  const num = (v) => { const n = +v; return Number.isFinite(n) && n > 0 ? n : 0; };
  if (!project) return null;
  const typed = num(project.manualConstructionCost);
  if (typed) return { value: typed, basis: "fee-calculator" };
  const sf = num(project.squareFootage), perSF = num(project.manualRSMeansCostPerSF);
  if (sf && perSF) return { value: Math.round(sf * perSF), basis: "fee-calculator-sf", squareFootage: sf, costPerSF: perSF };
  return null;
}

// The construction cost to use for a project today.
//   basis "log"   the newest entry in the history
//   basis "fee-calculator" or "fee-calculator-sf"   no history (feeCalculatorCost)
//   basis null    nothing on record (value null)
export function latestConstructionCost(project) {
  const log = costLogOf(project);
  if (log.length) {
    const e = log[log.length - 1];
    return { value: +e.value, at: e.at, source: e.source || "other", deliverable: e.deliverable || null, basis: "log", checks: log.length };
  }
  const calc = feeCalculatorCost(project);
  if (calc) return { value: calc.value, at: null, source: null, deliverable: null, basis: calc.basis, checks: 0 };
  return { value: null, at: null, source: null, deliverable: null, basis: null, checks: 0 };
}

// The cost the RFIs-per-$1M measure divides by: a real construction cost, so
// never square footage x cost per SF, which is only a way to price a proposal.
export function costForRfiRate(project) {
  const l = latestConstructionCost(project);
  return l.basis === "fee-calculator-sf" ? null : l.value;
}

// A milestone whose completion is a moment to check the figure: a billable
// deliverable of the base contract. Change-order milestones and cancelled ones
// are not.
export function isCostCheckMilestone(m) {
  return !!m && m.type === "billable" && !m.coId && m.phase !== "__CO__" && !m.cancelled;
}

// Mark a milestone as waiting for its cost check. Called when it reaches 100%.
// Returns the same project when the milestone does not qualify or is already
// flagged.
export function flagCostCheck(project, milestoneId) {
  const ms = project && Array.isArray(project.milestones) ? project.milestones : [];
  const m = ms.find((x) => x && x.id === milestoneId);
  if (!isCostCheckMilestone(m) || m.costCheckPending) return project;
  return { ...project, milestones: ms.map((x) => (x === m ? { ...x, costCheckPending: true } : x)) };
}

export function pendingCostChecks(project) {
  const ms = project && Array.isArray(project.milestones) ? project.milestones : [];
  return ms.filter((m) => m && m.costCheckPending && isCostCheckMilestone(m));
}

// Drop the flag without recording anything ("not known yet").
export function skipCostCheck(project, milestoneId) {
  const ms = project && Array.isArray(project.milestones) ? project.milestones : [];
  if (!ms.some((m) => m && m.id === milestoneId && m.costCheckPending)) return project;
  return { ...project, milestones: ms.map((m) => (m && m.id === milestoneId ? { ...m, costCheckPending: null } : m)) };
}

// Find the milestone a caller means: by id, else by exact name, else by phase
// code (the newest completed billable milestone of that phase, else its first).
function findMilestone(project, milestoneId, deliverable) {
  const ms = (project && Array.isArray(project.milestones) ? project.milestones : []).filter(isCostCheckMilestone);
  if (milestoneId) return ms.find((m) => m.id === milestoneId) || null;
  const want = str(deliverable, 200).toLowerCase();
  if (!want) return null;
  const byName = ms.find((m) => str(m.name, 200).toLowerCase() === want);
  if (byName) return byName;
  const inPhase = ms.filter((m) => str(m.phase, 40).toLowerCase() === want);
  if (!inPhase.length) return null;
  const done = inPhase.filter((m) => +m.pctComplete >= 100 || m.status === "Completed");
  return (done.length ? done[done.length - 1] : inPhase[0]) || null;
}

// Plan one entry. Nothing is written here: the caller saves plan.project.
//
// input  { value, unchanged, source, document, note, milestoneId, deliverable }
//          value       dollars; omit with unchanged:true to confirm the figure on record
//          source      one of COST_SOURCES keys
//          document    the file the figure was read from, when there is one
//          deliverable milestone name or phase code, when no milestoneId is known
// stamp  { at, id, by, via }   via: "pms" | "connector"
//
// Returns { ok:false, error } or
//         { ok:true, project, entry, previous, changePct }
// previous is latestConstructionCost before this entry; changePct is the move
// from it (null when there was nothing to compare with).
export function planCostCheck(project, input, stamp) {
  const inp = input || {};
  const st = stamp || {};
  const previous = latestConstructionCost(project);
  const unchanged = inp.unchanged === true && (inp.value === undefined || inp.value === null || inp.value === "");
  let value;
  if (unchanged) {
    if (!previous.value) return { ok: false, error: "There is no construction cost on record to confirm. Give the figure." };
    value = previous.value;
  } else {
    value = Math.round(+inp.value);
    if (!Number.isFinite(value) || value < COST_MIN || value > COST_MAX) {
      return { ok: false, error: "Construction cost must be a dollar amount of at least $10,000 (construction only, not Setty's fee)." };
    }
  }
  const source = SOURCE_KEYS.includes(inp.source) ? inp.source : null;
  if (!source) return { ok: false, error: "Say where the figure came from: " + SOURCE_KEYS.join(", ") + "." };
  if (!st.at || !st.id) return { ok: false, error: "planCostCheck needs a stamp with at and id." };

  const m = findMilestone(project, inp.milestoneId, inp.deliverable);
  const entry = {
    id: st.id,
    at: st.at,
    value,
    unchanged: unchanged || (previous.value ? value === previous.value : false),
    source,
    document: str(inp.document, 300) || null,
    note: str(inp.note, 500) || null,
    milestoneId: m ? m.id : null,
    deliverable: m ? str(m.name, 200) : str(inp.deliverable, 200) || null,
    phase: m ? m.phase || null : null,
    by: str(st.by, 200) || null,
    via: st.via === "connector" ? "connector" : "pms",
  };
  const log = project && Array.isArray(project.constructionCostLog) ? project.constructionCostLog : [];
  const ms = project && Array.isArray(project.milestones) ? project.milestones : [];
  const flags = costDocFlagsOf(project);
  const next = {
    ...project,
    constructionCostLog: [...log, entry],
    ...(m && m.costCheckPending ? { milestones: ms.map((x) => (x === m ? { ...x, costCheckPending: null } : x)) } : {}),
    // Recording a figure answers every cost document flagged so far.
    ...(flags.some((f) => f.status === "open")
      ? { costDocFlags: flags.map((f) => (f.status === "open" ? { ...f, status: "recorded", entryId: entry.id } : f)) }
      : {}),
  };
  const changePct = previous.value ? Math.round(((value - previous.value) / previous.value) * 1000) / 10 : null;
  return { ok: true, project: next, entry, previous, changePct };
}

// ── Cost documents saved to the project folder ───────────────────────────────
// The connector's nightly file sync (pms_documents) calls planCostDocFlags with
// the files it saw for the first time. One that reads like a construction cost
// estimate is flagged on the project (project.costDocFlags) and the Schedule
// tab asks for the figure. The match is on the file and folder NAME only: it
// is a prompt to look, never a figure.
//
// Three ways in (measured on the drive index, 2026-12-21):
//   1. the file's own name reads like an estimate ("100% DD Cost Estimate.pdf");
//   2. it sits in the PMS's own "Cost Estimates" folder;
//   3. it sits in a folder named for an estimate: the drive's standard
//      "50-<number>_COST EST" folder (54 projects), "09-Cost Estimate",
//      "Cost Estimation", or a dated folder such as
//      "01-..._INCOMING/2020-05-27_Pre-Bid Cost Estimate". About 2,500
//      documents on 102 projects were in such a folder under a plain name.
// And one way out: a drawing or spec set sent TO the estimator ("100% CD Cost
// Estimating Set_FP.pdf", ".../2026-05-18_Bid Set to Cost Estimator/Specs/...")
// is not an estimate, whatever it is called.

const COST_DOC_EXT = ["pdf", "xlsx", "xls", "xlsm", "docx", "doc", "csv"];
const COST_DOC_STRONG = /cost est|construction (cost|budget|estimate)|probable (construction )?cost|opinion of (probable )?cost|\bopcc?\b|cost plan|cost model|bid tab|budget estimate|\bgmp\b/;
const COST_DOC_WEAK = /\bestimates?\b/;
// Estimates of something else, and the firm's own commercial paper.
// A vendor's quote for one piece of equipment is not an estimate of the job.
const COST_DOC_NEVER = /\bfees?\b|proposal|invoice|\bquotes?\b|quotation/;
const COST_DOC_NOT_WEAK = /\bloads?\b|energy|\bhours?\b|labor|schedule|\btime\b|\bflow\b|demand|\bfault\b|square f(oo|ee)t|footage|quantit/;
const COST_DOC_NOT_FOLDER = /proposal|contract|invoice|billing|\bfees?\b|accounting/;
// What goes to the estimator, in a file or folder name: the set, not the estimate.
const COST_DOC_FOR_ESTIMATOR = /estimating|estimates? set|\bto (the )?(cost )?estimators?\b|check sets?/;
// In a file name only: "Electrical Drawings_Cost Est.pdf", "Cost Estimate_DWGS.pdf".
const COST_DOC_SET_NAME = /\bdwgs?\b|\bdrawings?\b|\bspecs?\b|specifications?/;
// In a folder named for an estimate, a drawing sheet ("MD102 - FIRST FLOOR
// PLAN") or a spec section ("260533 FL - Raceways") is part of a set.
const COST_DOC_SHEET_OR_SPEC = /^([a-z]{1,3} ?\d{3}\b|\d{6}\b)/;
// The folder the PMS creates under the project folder for uploaded estimates.
// Folders that hold what SUPPORTS an estimate (a life-cycle cost study, energy
// model exports, vendor quotes, the designers' review comments), not the
// estimate. One of these anywhere in the path switches the folder rules off;
// a file whose own NAME says estimate still counts.
const COST_DOC_SUPPORT_FOLDER = /\blcca\b|\btrace\b|\bsupport\b|\bcalcs?\b|\bexports?\b|\bquotes?\b|quotations?|review comments/;
// How far below an estimate-named folder a file still counts on the folder
// alone: in it, or in one subfolder (the drive files estimates as
// "50-..._COST EST/<date and phase>/file"). Deeper is working material: on
// 2026-12-22 one "Individual files" folder three levels down raised 29 lines.
const COST_DOC_FOLDER_DEPTH = 1;
export const COST_DOC_FOLDER_NAME = "Cost Estimates";
const COST_DOC_FOLDER = /(^|\/| )cost estimates?($|\/)/;
export const COST_DOC_FLAG_MAX = 50;

const words = (v) => String(v == null ? "" : v).toLowerCase().replace(/[_\-.,()\[\]]+/g, " ").replace(/\s+/g, " ").trim();

// True when one folder in the path is named for an estimate: its name ENDS in
// "cost est", "cost estimate(s)", "cost estimation" or "... estimate(s)".
export function isCostEstimateFolder(folderPath) {
  const segs = String(folderPath == null ? "" : folderPath).split(/[\\/]+/).map(words).filter(Boolean);
  if (segs.some((seg) => COST_DOC_SUPPORT_FOLDER.test(seg))) return false;
  let at = -1;
  segs.forEach((seg, i) => {
    if (COST_DOC_FOR_ESTIMATOR.test(seg) || COST_DOC_NOT_FOLDER.test(seg)) return;
    if (/\bcost est(imates?|imation)?$/.test(seg) || (/\bestimates?$/.test(seg) && !COST_DOC_NOT_WEAK.test(seg))) at = i;
  });
  return at >= 0 && segs.length - 1 - at <= COST_DOC_FOLDER_DEPTH;
}
export function looksLikeCostDocument(doc) {
  if (!doc || !doc.name) return false;
  const raw = String(doc.name);
  const ext = String(doc.ext || (raw.includes(".") ? raw.split(".").pop() : "")).toLowerCase().replace(/^\./, "");
  if (!COST_DOC_EXT.includes(ext)) return false;
  const name = words(raw.replace(/\.[A-Za-z0-9]+$/, ""));
  const folder = words(doc.folderPath);
  if (COST_DOC_NEVER.test(name)) return false;
  const forEstimator = COST_DOC_FOR_ESTIMATOR.test(name) || COST_DOC_SET_NAME.test(name) || COST_DOC_FOR_ESTIMATOR.test(folder);
  const sheetOrSpec = COST_DOC_SHEET_OR_SPEC.test(name);
  // Anything saved in a "Cost Estimates" folder counts, whatever it is called:
  // that is where the PMS upload puts them.
  if (COST_DOC_FOLDER.test(folder) && !forEstimator && !sheetOrSpec && !COST_DOC_SUPPORT_FOLDER.test(folder)) return true;
  if (COST_DOC_NOT_FOLDER.test(folder) || forEstimator) return false;
  if (COST_DOC_STRONG.test(name)) return true;
  if (COST_DOC_WEAK.test(name) && !COST_DOC_NOT_WEAK.test(name)) return true;
  return isCostEstimateFolder(doc.folderPath) && !sheetOrSpec;
}

export function costDocFlagsOf(project) {
  return project && Array.isArray(project.costDocFlags) ? project.costDocFlags.filter((f) => f && f.itemId) : [];
}
export function openCostDocFlags(project) {
  return costDocFlagsOf(project).filter((f) => f.status === "open");
}

// The same estimate is often copied into several Outgoing packages, and each
// copy is its own file with its own flag (one project had ten open flags for
// four estimates). costDocFlagKey (NAME and SIZE in bytes) says two files are
// the very same copy: the sync uses it so an identical copy is not flagged
// twice, while a same-named file of another size (a revised estimate) still
// is. What the tab SHOWS as one line is wider: see groupCostDocFlags.
const flagSize = (f) => { const n = Number(f && f.size); return Number.isFinite(n) && n > 0 ? n : 0; };
export function costDocFlagKey(f) {
  const size = flagSize(f);
  return size ? String((f && f.name) || "").trim().toLowerCase() + "|" + size : "";
}
// Open flags, one entry per document NAME: { key, flag, copies: [flag...],
// itemIds, folders, versions }. Grouping is by file name alone (trimmed,
// without case): the copies an estimate leaves in each Outgoing package are
// re-saved, so their sizes differ by a few bytes (River Run: five copies of one
// Plumbing estimate, five sizes) and name plus size told almost none of them
// apart. `flag` is the copy to show: the newest seen, and of two as new the
// one with a link. `versions` counts the different known sizes, so the line
// can say when the copies are not all the same file. The order of first
// appearance is kept.
const flagSeen = (f) => String((f && (f.seenAt || f.flaggedAt)) || "");
export function groupCostDocFlags(flags) {
  const groups = [], byKey = new Map();
  for (const f of Array.isArray(flags) ? flags : []) {
    if (!f || !f.itemId) continue;
    const key = String(f.name || "").trim().toLowerCase();
    let g = key ? byKey.get(key) : null;
    if (!g) {
      g = { key: key ? "name:" + key : "id:" + f.itemId, flag: f, copies: [] };
      groups.push(g);
      if (key) byKey.set(key, g);
    }
    g.copies.push(f);
    const a = flagSeen(f), b = flagSeen(g.flag);
    if (a > b || (a === b && !g.flag.webUrl && f.webUrl)) g.flag = f;
  }
  return groups.map((g) => ({
    ...g,
    itemIds: g.copies.map((f) => f.itemId),
    folders: g.copies.map((f) => f.folderPath).filter((v, i, a) => v && a.indexOf(v) === i),
    versions: g.copies.map(flagSize).filter((v, i, a) => v && a.indexOf(v) === i).length,
  }));
}

// sizes: { [itemId]: bytes }. Puts a size on each flag that has none; a flag
// whose file is not in the list gets 0, so it is looked up once and not again.
// Returns the SAME project when no flag changes.
export function fillCostDocFlagSizes(project, sizes) {
  const have = costDocFlagsOf(project);
  if (!have.some((f) => f.size == null)) return project;
  const m = sizes || {};
  return { ...project, costDocFlags: have.map((f) => (f.size == null ? { ...f, size: flagSize({ size: m[f.itemId] }) } : f)) };
}

// docs: [{ itemId, name, folderPath, ext, webUrl, seenAt, size }] newly seen files.
// Adds an open flag for each cost-looking one the project has not been asked
// about before (an answered or dismissed file is never flagged again, and
// neither is another copy of a file already flagged: same name, same size).
// Returns { project, added }; the SAME project reference when nothing is added.
export function planCostDocFlags(project, docs, now) {
  const have = costDocFlagsOf(project);
  const known = new Set(have.map((f) => f.itemId));
  const knownCopies = new Set(have.map(costDocFlagKey).filter(Boolean));
  const added = [];
  for (const d of Array.isArray(docs) ? docs : []) {
    if (!d || !d.itemId || known.has(d.itemId) || !looksLikeCostDocument(d)) continue;
    const size = flagSize(d);
    const copyKey = costDocFlagKey({ name: str(d.name, 300), size });
    if (copyKey && knownCopies.has(copyKey)) continue;
    known.add(d.itemId);
    if (copyKey) knownCopies.add(copyKey);
    added.push({
      itemId: String(d.itemId), name: str(d.name, 300), folderPath: str(d.folderPath, 500) || null,
      webUrl: /^https:\/\//i.test(String(d.webUrl || "")) ? String(d.webUrl) : null,
      seenAt: d.seenAt || now, flaggedAt: now, status: "open", size,
    });
  }
  if (!added.length) return { project, added };
  // Keep the newest; open flags are never the ones dropped while a closed one remains.
  const all = [...have, ...added];
  const closed = all.filter((f) => f.status !== "open");
  const open = all.filter((f) => f.status === "open");
  const keepClosed = closed.slice(Math.max(0, closed.length - Math.max(0, COST_DOC_FLAG_MAX - open.length)));
  return { project: { ...project, costDocFlags: [...keepClosed, ...open].slice(-COST_DOC_FLAG_MAX) }, added };
}

// The kinds of file a cost estimate review can read. Checked BEFORE an upload,
// so a file that would be refused is never saved to SharePoint first.
export function isCostDocumentType(name) {
  const n = String(name || "");
  return COST_DOC_EXT.includes((n.includes(".") ? n.split(".").pop() : "").toLowerCase());
}
export function costDocumentTypeError(name) {
  return "A cost estimate must be a PDF, Excel, Word or CSV file. \"" + str(name, 200) + "\" is not one of those.";
}

// A cost document a person pointed at themselves, because the nightly sync did
// not flag it: uploaded from the Construction Costs tab, or a SharePoint link
// pasted there. No name test (the person says it is the estimate), only that
// it is a kind of file the review can read. A file flagged before, even one
// dismissed, is opened again.
// doc { itemId ("driveId|itemId"), name, folderPath, webUrl }   stamp { at, by }
// Returns { ok:false, error } or { ok:true, project, flag }.
export function addCostDocument(project, doc, stamp) {
  const d = doc || {}, st = stamp || {};
  const itemId = str(d.itemId, 400), name = str(d.name, 300);
  if (!itemId || itemId.indexOf("|") <= 0) return { ok: false, error: "That file could not be identified in SharePoint." };
  if (!name) return { ok: false, error: "That file has no name." };
  if (!isCostDocumentType(name)) return { ok: false, error: costDocumentTypeError(name) };
  const webUrl = String(d.webUrl || "");
  const flag = {
    itemId, name, folderPath: str(d.folderPath, 500) || null,
    webUrl: /^https:\/\//i.test(webUrl) ? webUrl : null,
    seenAt: st.at || null, flaggedAt: st.at || null, status: "open", manual: true, addedBy: str(st.by, 200) || null,
  };
  const have = costDocFlagsOf(project);
  const rest = have.filter((f) => f.itemId !== itemId);
  return { ok: true, project: { ...project, costDocFlags: [...rest, flag].slice(-COST_DOC_FLAG_MAX) }, flag };
}

// "Not a cost estimate": close one flag without recording anything.
// itemId: one id, or a list (every copy of one document).
export function dismissCostDocFlag(project, itemId) {
  const ids = Array.isArray(itemId) ? itemId : [itemId];
  const have = costDocFlagsOf(project);
  const hit = (f) => f.status === "open" && ids.indexOf(f.itemId) !== -1;
  if (!have.some(hit)) return project;
  return { ...project, costDocFlags: have.map((f) => (hit(f) ? { ...f, status: "dismissed" } : f)) };
}

// ── Cost estimate reviews ────────────────────────────────────────────────────
// A cost estimate sent to Claude for review ("Send to Claude for review" on
// the Construction Costs tab, the same hand-off the RFI and submittal
// modals use). The connector's save_cost_estimate_review writes one entry to
// project.costEstimateReviews: what the estimate carries for mechanical,
// electrical and plumbing, what moved since the previous estimate reviewed,
// and, when asked for, where the estimate and the drawings disagree. The
// review is a reading aid for the engineer. It also records the estimate's
// total in the construction cost history, which is the "ingest".

export const ESTIMATE_DISCIPLINES = [
  { key: "mechanical", label: "Mechanical (HVAC)", divisions: "23, 25" },
  { key: "electrical", label: "Electrical", divisions: "26" },
  { key: "plumbing", label: "Plumbing", divisions: "22" },
  { key: "fireProtection", label: "Fire protection", divisions: "21" },
  { key: "technology", label: "Technology / fire alarm / low voltage", divisions: "27, 28" },
];
const DISCIPLINE_KEYS = ESTIMATE_DISCIPLINES.map((d) => d.key);
export const COST_REVIEW_MAX = 30;
const RECON_SEVERITIES = ["high", "medium", "low"];

export function estimateDisciplineLabel(key) {
  const d = ESTIMATE_DISCIPLINES.find((x) => x.key === key);
  return d ? d.label : String(key || "");
}

// Reviews oldest first.
export function costEstimateReviewsOf(project) {
  const list = project && Array.isArray(project.costEstimateReviews) ? project.costEstimateReviews : [];
  return list.filter((r) => r && r.id && r.at).slice()
    .sort((a, b) => (String(a.at) < String(b.at) ? -1 : String(a.at) > String(b.at) ? 1 : 0));
}
export function latestCostEstimateReview(project) {
  const list = costEstimateReviewsOf(project);
  return list.length ? list[list.length - 1] : null;
}

const pct = (from, to) => (Number.isFinite(from) && from > 0 && Number.isFinite(to) ? Math.round(((to - from) / from) * 1000) / 10 : null);
const amountOf = (review, key) => {
  if (!review) return null;
  if (key === "total") return Number.isFinite(+review.total) && review.total !== null ? +review.total : null;
  const d = (review.disciplines || []).find((x) => x && x.discipline === key);
  return d && Number.isFinite(+d.amount) ? +d.amount : null;
};

// What moved between two reviews: the total, then each discipline either one
// carries. A side that has no figure is null, and so is its change: a
// discipline the earlier estimate did not break out is "not comparable", not
// "new cost".
export function compareEstimates(prev, next) {
  if (!prev || !next) return [];
  return ["total", ...DISCIPLINE_KEYS]
    .map((key) => {
      const from = amountOf(prev, key), to = amountOf(next, key);
      if (from === null && to === null) return null;
      const both = from !== null && to !== null;
      return { key, label: key === "total" ? "Total construction cost" : estimateDisciplineLabel(key), from, to, delta: both ? to - from : null, deltaPct: both ? pct(from, to) : null };
    })
    .filter(Boolean);
}

// The request / started stamps, like aiReviewRequested / aiReviewStarted on an
// RFI. state: none | waiting (sent, Claude has not opened it) | reviewing |
// ready (a review is newer than the request).
export function costReviewState(project, nowMs) {
  const t = (x) => (x ? Date.parse(x.at || "") || 0 : 0);
  const req = project ? project.costEstimateReviewRequested : null;
  const st = project ? project.costEstimateReviewStarted : null;
  const last = latestCostEstimateReview(project);
  const reqAt = t(req), stAt = t(st), revAt = t(last);
  const mins = (from) => Math.max(0, Math.round(((nowMs || Date.now()) - from) / 60000));
  if (stAt > revAt && stAt >= reqAt) return { state: "reviewing", mins: mins(stAt), document: (req && req.document) || null };
  if (reqAt > revAt) return { state: "waiting", mins: mins(reqAt), by: (req && req.by) || null, document: (req && req.document) || null };
  return { state: last ? "ready" : "none" };
}

// The click on "Send to Claude for review": {at, by, document, reconcile}.
export function markCostReviewRequested(project, req) {
  const r = req || {};
  return { ...project, costEstimateReviewRequested: { at: r.at, by: str(r.by, 200) || null, document: str(r.document, 300) || null, reconcile: !!r.reconcile } };
}
// The connector's first call for a review.
export function markCostReviewStarted(project, st) {
  const x = st || {};
  return { ...project, costEstimateReviewStarted: { at: x.at, by: str(x.by, 200) || null, document: str(x.document, 300) || null } };
}

const money = (v) => {
  const n = Math.round(+v);
  return Number.isFinite(n) && n >= 0 && n <= COST_MAX ? n : null;
};

// Plan one review. Nothing is written here: the caller saves plan.project.
//
// input {
//   document: { name, webUrl, itemId },   the estimate that was read (name required)
//   deliverable, estimateDate, preparedBy, set
//   total, totalBasis                     total construction cost and what it includes
//   disciplines: [{ discipline, amount, basis, note }]
//   breakdown:   [{ discipline, label, amount }]      the larger line items, optional
//   reconciliation: { against, findings: [{ severity, discipline, issue, estimate, drawings, sheets }], notRun }
//   notes, unknowns: [text]
//   recordTotal                           false = do not add the total to the cost history
// }
// stamp { at, id, by }
//
// Returns { ok:false, error } or
//   { ok:true, project, review, previous, changes, recorded }
// previous is the review before this one (null for the first); changes is
// compareEstimates(previous, review); recorded is the cost-history entry the
// total produced, or null.
export function planCostEstimateReview(project, input, stamp) {
  const inp = input || {}, st = stamp || {};
  if (!st.at || !st.id) return { ok: false, error: "planCostEstimateReview needs a stamp with at and id." };
  const docName = str(inp.document && inp.document.name, 300);
  if (!docName) return { ok: false, error: "Name the estimate document that was read (document.name)." };

  const hasTotal = !(inp.total === undefined || inp.total === null || inp.total === "");
  const total = hasTotal ? money(inp.total) : null;
  if (hasTotal && (total === null || total < COST_MIN)) {
    return { ok: false, error: "total must be the estimate's total construction cost in dollars, at least $10,000. Leave it out if the document gives no total." };
  }
  const disciplines = [];
  for (const d of Array.isArray(inp.disciplines) ? inp.disciplines : []) {
    if (!d || !DISCIPLINE_KEYS.includes(d.discipline)) return { ok: false, error: "Unknown discipline. Use one of: " + DISCIPLINE_KEYS.join(", ") + "." };
    if (disciplines.some((x) => x.discipline === d.discipline)) return { ok: false, error: "Each discipline once: " + d.discipline + " appears twice. Add the parts together and say how in its note." };
    const amount = money(d.amount);
    if (amount === null) return { ok: false, error: "The amount for " + d.discipline + " is not a dollar amount." };
    disciplines.push({ discipline: d.discipline, amount, basis: str(d.basis, 300) || null, note: str(d.note, 500) || null });
  }
  if (total === null && !disciplines.length) {
    return { ok: false, error: "Nothing to save: give the total, at least one discipline amount, or both. If the document has neither, it is not a cost estimate: tell the user." };
  }
  const mepTotal = disciplines.reduce((s, d) => s + d.amount, 0);
  if (total !== null && disciplines.length && mepTotal > total * 1.02) {
    return { ok: false, error: "The discipline amounts add up to more than the total. One of them is not on the same basis (markups, alternates, or a subtotal counted twice): check and resend." };
  }

  const breakdown = (Array.isArray(inp.breakdown) ? inp.breakdown : []).slice(0, 80)
    .map((b) => ({ discipline: DISCIPLINE_KEYS.includes(b && b.discipline) ? b.discipline : null, label: str(b && b.label, 200), amount: money(b && b.amount) }))
    .filter((b) => b.label && b.amount !== null);

  const rec = inp.reconciliation || null;
  const findings = (rec && Array.isArray(rec.findings) ? rec.findings : []).slice(0, 60)
    .map((f) => ({
      severity: RECON_SEVERITIES.includes(f && f.severity) ? f.severity : "medium",
      discipline: DISCIPLINE_KEYS.includes(f && f.discipline) ? f.discipline : null,
      issue: str(f && f.issue, 600),
      estimate: str(f && f.estimate, 300) || null,
      drawings: str(f && f.drawings, 300) || null,
      sheets: (Array.isArray(f && f.sheets) ? f.sheets : []).map((x) => str(x, 40)).filter(Boolean).slice(0, 20),
    }))
    .filter((f) => f.issue);
  const reconciliation = rec
    ? { against: str(rec.against, 300) || null, findings, notRun: str(rec.notRun, 400) || null }
    : null;

  const previous = latestCostEstimateReview(project);
  const webUrl = String((inp.document && inp.document.webUrl) || "");
  const review = {
    id: st.id, at: st.at, by: str(st.by, 200) || null,
    document: { name: docName, webUrl: /^https:\/\//i.test(webUrl) ? webUrl : null, itemId: str(inp.document.itemId, 200) || null },
    deliverable: str(inp.deliverable, 200) || null,
    estimateDate: /^\d{4}-\d{2}-\d{2}$/.test(String(inp.estimateDate || "")) ? inp.estimateDate : null,
    preparedBy: str(inp.preparedBy, 200) || null,
    total, totalBasis: str(inp.totalBasis, 400) || null,
    disciplines, mepTotal: disciplines.length ? mepTotal : null,
    mepShare: total && disciplines.length ? Math.round((mepTotal / total) * 1000) / 10 : null,
    breakdown,
    reconciliation,
    notes: str(inp.notes, 3000) || null,
    unknowns: (Array.isArray(inp.unknowns) ? inp.unknowns : []).map((u) => str(u, 400)).filter(Boolean).slice(0, 20),
    comparedTo: previous ? { id: previous.id, document: previous.document ? previous.document.name : null, at: previous.at } : null,
  };
  const changes = compareEstimates(previous, review);
  review.changes = changes;

  const list = project && Array.isArray(project.costEstimateReviews) ? project.costEstimateReviews : [];
  let next = { ...project, costEstimateReviews: [...list, review].slice(-COST_REVIEW_MAX) };
  let recorded = null;
  if (inp.recordTotal !== false && total !== null) {
    const plan = planCostCheck(next, {
      value: total, source: "cost-estimate", document: docName, deliverable: inp.deliverable,
      note: review.totalBasis ? "From the cost estimate review. " + review.totalBasis : "From the cost estimate review.",
    }, { at: st.at, id: st.id + "c", by: st.by, via: "connector" });
    if (plan.ok) { next = plan.project; recorded = plan.entry; }
  }
  return { ok: true, project: next, review, previous, changes, recorded };
}

// The line-by-line detail of a review is stored in pms_cost_estimate_lines by
// the connector (costEstimateLines.js). The review entry only says that lines
// exist, how many, and how they were read, so the panel can offer them.
//   source "workbook" = read cell by cell from the file; "transcribed" = typed
//   out by the reviewer from a PDF.
// Returns the same project reference when the review is not found.
export function setReviewLines(project, reviewId, info) {
  const list = project && Array.isArray(project.costEstimateReviews) ? project.costEstimateReviews : [];
  if (!list.some((r) => r && r.id === reviewId)) return project;
  const i = info || {};
  const lines = { count: Math.max(0, Math.round(+i.count || 0)), source: i.source === "workbook" ? "workbook" : "transcribed", at: i.at || null };
  return { ...project, costEstimateReviews: list.map((r) => (r && r.id === reviewId ? { ...r, lines } : r)) };
}

// Preventable RFIs per $1M of construction value.
// rows: [{ project, preventable, cost }]; cost null when none is on record.
// Projects without a cost are left out of BOTH sides of the ratio and counted,
// so the number is never quietly computed on a subset without saying so.
export function rfisPerMillion(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const withCost = list.filter((r) => r && Number.isFinite(+r.cost) && +r.cost > 0);
  const cost = withCost.reduce((s, r) => s + +r.cost, 0);
  const preventable = withCost.reduce((s, r) => s + (+r.preventable || 0), 0);
  return {
    projects: list.length,
    projectsWithCost: withCost.length,
    constructionValue: cost,
    preventable,
    perMillion: cost > 0 ? Math.round((preventable / (cost / 1e6)) * 100) / 100 : null,
    missingCost: list.filter((r) => !withCost.includes(r)).map((r) => r.project),
  };
}
