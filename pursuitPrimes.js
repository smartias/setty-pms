// pursuitPrimes.js: one job pursued with more than one prime.
//
// A teaming request for the same job can come from several primes. Each prime
// gets its OWN pursuit record (its own contact, role, scope, fee, proposal and
// outcome), and the records are tied together by one shared value,
// project.pursuitGroup. Nothing else is shared after the copy is made.
//
// This is NOT project.relatedGroup (Related Projects: phases, sister
// buildings). The connector searches a related group's emails and files
// TOGETHER, which is right for phases of one job and wrong here: one prime's
// teaming email and fee must not surface in another prime's proposal. Do not
// set relatedGroup from this file, and do not make the connector read
// pursuitGroup as a reason to search siblings.
//
// copyPursuitForPrime is a whitelist: a field is carried to the new record
// only if it is named in COPY_FIELDS (facts about the job) or, when the person
// ticks it, SCOPE_FIELDS. Everything about the first prime (the firm, its
// contacts, its project number, the fee, the proposal status, folders, notes,
// filed emails) is left behind, including any field added to the PMS later.
//
// A plain <script src> (not a module): SettyPMS.html and SettyMarketing.html
// load it. Bump PURSUIT_PRIMES_VERSION and both ?v= values together.
// Tests: pursuitPrimes.test.mjs.
var PURSUIT_PRIMES_VERSION = "2026-12-29b";

// Facts about the job itself, the same whichever prime asks.
var PURSUIT_COPY_FIELDS = [
  "owner", "otherAgencies", "projectAddress", "projectCity", "projectState",
  "rfpReference", "rfpDate", "proposalDueDate", "startDate",
  "buildingCategory", "squareFootage", "manualConstructionCost", "manualRSMeansCostPerSF", "projectType",
  "projectManager", "deputyProjectManager", "team",
  "feeType", "proposalFeeRequested", "probability",
  "disciplinePercentOverrides", "scopeDisciplines",
  "isTaskOrder", "taskOrderTermContractId", "taskOrderNumber",
];

// The proposal text, carried only when the person asks for it.
var PURSUIT_SCOPE_FIELDS = [
  "scopeContent", "scopeDescription", "scopeIncluded", "scopeExcluded",
  "scopeAssumptions", "scopeAdditional", "scopeProvisions",
];

function pursuitNorm(s) { return String(s == null ? "" : s).trim().toLowerCase(); }
// One firm spelled two ways ("Perkins&Will", "Perkins and Will") is one prime.
function pursuitFirmKey(s) { return pursuitNorm(s).replace(/\s*[&+]\s*/g, " and ").replace(/[^a-z0-9]/g, ""); }
function pursuitClone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }

function pursuitGroupOf(project) { return String((project && project.pursuitGroup) || "").trim(); }

// The other live records for the same job. Archived records are left out, a
// lost or cancelled one is kept: "the other team lost" is worth seeing.
function pursuitSiblings(project, all) {
  var g = pursuitGroupOf(project);
  if (!g) return [];
  return (all || []).filter(function (p) {
    return p && p.id !== project.id && !p.archived && String(p.archived) !== "true" && pursuitGroupOf(p) === g;
  });
}

// "Lab Fit-out (Prime A)" -> "Lab Fit-out (Prime B)". The prime goes in the
// name so the Outlook pane's project picker and the pipeline tell them apart.
function pursuitNameForPrime(name, oldPrime, newPrime) {
  var base = String(name || "").trim();
  var old = String(oldPrime || "").trim();
  if (old && pursuitNorm(base).endsWith(pursuitNorm(" (" + old + ")"))) {
    base = base.slice(0, base.length - (old.length + 3)).trim();
  }
  var np = String(newPrime || "").trim();
  return np ? (base || "New Project") + " (" + np + ")" : (base || "New Project");
}

// Claude's read of the request, without what belongs to the first prime: the
// firm, the client, its project number, its people and the emails it rests on.
function pursuitIntakeForCopy(intake, source) {
  if (!intake || typeof intake !== "object") return undefined;
  var out = pursuitClone(intake);
  var from = String((source && source.name) || "another pursuit").trim();
  var fromPrime = String((source && source.prime) || "").trim();
  out.sources = ["Copied from the pursuit \"" + from + "\"" + (fromPrime ? " (with " + fromPrime + ")" : "") + ". Read the request again if this prime sent different material."];
  out.contacts = [];
  if (out.project && typeof out.project === "object") {
    delete out.project.prime;
    delete out.project.client;
    delete out.project.primeProjectNumber;
  }
  out.copiedFrom = { id: (source && source.id) || "", name: from, prime: fromPrime };
  return out;
}

// The fields of a new pursuit record for `opts.prime`, made from `source`.
//   opts.prime      the other prime (required)
//   opts.copyScope  carry the proposal text as a starting point
//   opts.groupId    the group to join when the source has none yet
//   opts.newId      () => a fresh id, for the copied phases and team rows
// Returns { ok, error } or { ok, fields, groupId }. `fields` goes over the
// PMS's blank project (newProject), so anything not named here is blank.
function copyPursuitForPrime(source, opts) {
  opts = opts || {};
  var prime = String(opts.prime || "").trim();
  if (!source || !source.id) return { ok: false, error: "No pursuit to copy." };
  if (!prime) return { ok: false, error: "Name the other prime." };
  if (pursuitFirmKey(prime) === pursuitFirmKey(source.prime)) {
    return { ok: false, error: "This pursuit is already with " + prime + "." };
  }
  var newId = typeof opts.newId === "function" ? opts.newId : function () { return Math.random().toString(36).slice(2, 10); };
  var groupId = pursuitGroupOf(source) || String(opts.groupId || "").trim() || ("pg_" + newId());

  var fields = {};
  PURSUIT_COPY_FIELDS.forEach(function (k) {
    if (source[k] !== undefined) fields[k] = pursuitClone(source[k]);
  });
  if (opts.copyScope) {
    PURSUIT_SCOPE_FIELDS.forEach(function (k) {
      if (source[k] !== undefined) fields[k] = pursuitClone(source[k]);
    });
  }

  fields.name = pursuitNameForPrime(source.name, source.prime, prime);
  fields.status = "Proposal Due";
  fields.prime = prime;
  // Setty's client is usually the prime. Carry that pattern, not the firm.
  fields.clientName = pursuitNorm(source.clientName) && pursuitFirmKey(source.clientName) === pursuitFirmKey(source.prime) ? prime : "";
  fields.pursuitGroup = groupId;

  // The schedule, without the first prime's fee.
  if (Array.isArray(source.phases)) {
    fields.phases = source.phases.map(function (ph) {
      var c = pursuitClone(ph) || {};
      delete c.fee; delete c.calcedFee; delete c.manualFee;
      c.id = newId();
      c.pctComplete = 0;
      return c;
    });
  }
  if (Array.isArray(source.teamMembers)) {
    fields.teamMembers = source.teamMembers.map(function (m) {
      var c = pursuitClone(m) || {};
      c.id = newId();
      return c;
    });
  }
  var intake = pursuitIntakeForCopy(source.rfpIntake, source);
  if (intake) fields.rfpIntake = intake;

  return { ok: true, fields: fields, groupId: groupId };
}

// One line for a table row: "Also with Prime B (Submitted), Prime C".
function pursuitSiblingsLabel(siblings) {
  var list = (siblings || []).map(function (p) {
    var who = String(p.prime || "").trim() || String(p.name || "").trim() || "another prime";
    var st = String(p.status || "").trim();
    var note = st === "Proposal Submitted" ? "Submitted" : st === "Proposal Due" ? "" : st;
    return who + (note ? " (" + note + ")" : "");
  });
  return list.length ? "Also with " + list.join(", ") : "";
}

// Pipeline totals with each JOB counted once. Pursuits of one job with
// several primes share a pursuitGroup; only one of them can be won, so the
// group adds its highest fee to the total and its highest fee x probability
// to the weighted value. A pursuit in no group counts by itself, as before.
// feeOf(p) -> dollars, probOf(p) -> 0..100. Returns { total, weighted,
// jobs, notAdded }: notAdded is how many linked pursuits were left out.
function pursuitValueTotals(list, feeOf, probOf) {
  var groups = {};
  var total = 0, weighted = 0, jobs = 0, notAdded = 0;
  (list || []).forEach(function (p) {
    var fee = Number(feeOf(p)) || 0;
    var w = fee * (Number(probOf(p)) || 0) / 100;
    var g = pursuitGroupOf(p);
    if (!g) { total += fee; weighted += w; jobs++; return; }
    var have = groups[g];
    if (!have) { groups[g] = { fee: fee, w: w }; jobs++; return; }
    notAdded++;
    if (fee > have.fee) have.fee = fee;
    if (w > have.w) have.w = w;
  });
  Object.keys(groups).forEach(function (g) { total += groups[g].fee; weighted += groups[g].w; });
  return { total: total, weighted: weighted, jobs: jobs, notAdded: notAdded };
}

// ── When one prime's pursuit is awarded ───────────────────────────────────
// The job is won, so the pursuits of the same job with other primes are over.
// They close as "Lost" (the status that archives a pursuit and keeps it on
// the Lost Pursuits list), with this reason so nobody reads them as a loss.
var PURSUIT_WON_ELSEWHERE = "Won with another prime";
var PURSUIT_OPEN_STATUSES = ["Proposal Due", "Proposal Submitted"];
var PURSUIT_NOT_A_WIN = ["Lost", "Cancelled", "No Bid"];

// True when this save turned a pursuit into an awarded project.
function pursuitAwardJustHappened(before, after) {
  if (!before || !after) return false;
  return PURSUIT_OPEN_STATUSES.indexOf(String(before.status || "")) >= 0 &&
    PURSUIT_OPEN_STATUSES.indexOf(String(after.status || "")) < 0 &&
    PURSUIT_NOT_A_WIN.indexOf(String(after.status || "")) < 0;
}
// The same job's pursuits with other primes that are still open.
function pursuitsOpenOnAward(awarded, all) {
  return pursuitSiblings(awarded, all).filter(function (p) {
    return PURSUIT_OPEN_STATUSES.indexOf(String(p.status || "")) >= 0;
  });
}
// The fields that close one of them. today: YYYY-MM-DD.
function pursuitClosedForAward(awarded, today) {
  var who = String((awarded && awarded.prime) || "").trim();
  var name = String((awarded && awarded.name) || "").trim();
  return {
    status: "Lost", archived: true, lostDate: String(today || ""),
    lostReason: PURSUIT_WON_ELSEWHERE,
    lostNote: "Setty was awarded this job" + (who ? " with " + who : "") + (name ? " (" + name + ")" : "") + ".",
  };
}
function pursuitWonElsewhere(p) { return !!p && String(p.lostReason || "") === PURSUIT_WON_ELSEWHERE; }

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    PURSUIT_PRIMES_VERSION: PURSUIT_PRIMES_VERSION, PURSUIT_COPY_FIELDS: PURSUIT_COPY_FIELDS, PURSUIT_SCOPE_FIELDS: PURSUIT_SCOPE_FIELDS,
    pursuitGroupOf: pursuitGroupOf, pursuitSiblings: pursuitSiblings, pursuitNameForPrime: pursuitNameForPrime,
    pursuitIntakeForCopy: pursuitIntakeForCopy, copyPursuitForPrime: copyPursuitForPrime, pursuitSiblingsLabel: pursuitSiblingsLabel,
    pursuitValueTotals: pursuitValueTotals,
    PURSUIT_WON_ELSEWHERE: PURSUIT_WON_ELSEWHERE, pursuitAwardJustHappened: pursuitAwardJustHappened,
    pursuitsOpenOnAward: pursuitsOpenOnAward, pursuitClosedForAward: pursuitClosedForAward, pursuitWonElsewhere: pursuitWonElsewhere,
  };
}
