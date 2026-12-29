// termContractPursuit.js: a pipeline pursuit that is FOR a term contract
// (IDIQ, on-call, master agreement), and how it reaches the Term Contracts page.
//
// A term contract is not a project: it is one entry in the Term Contracts list
// (pms_meta, `termContracts`), and the jobs under it are task orders. While it
// is being pursued, though, it is an ordinary pipeline record, because that is
// where the request emails, the proposal and the award status live. This file
// is the link between the two:
//
//   - `project.termContractPursuit: true` marks the pursuit (a tick box
//     on its Overview tab; the pipeline board has no button for it).
//   - The Term Contracts page lists marked pursuits under "Being pursued" with
//     their award status. That list is READ from the projects: nothing is
//     stored for it.
//   - On award a person is offered "Move to Term Contracts": that makes the
//     Term Contracts entry (`fromProjectId` = the pursuit's id) and archives
//     the pursuit record, which keeps its filed emails. The entry's Points of
//     Contact start as the pursuit's own contacts. Nothing moves without
//     that press, and a pursuit that already has an entry is never moved twice.
//
// On 2026-12-28 about 80 term contracts that had been logged as project
// records were moved to the list by hand. This is so that does not build up
// again: do not make the award create a second ACTIVE record of the contract.
//
// A plain <script src> (not a module): SettyPMS.html loads it. Bump
// TERM_CONTRACT_PURSUIT_VERSION and the ?v= together.
// Tests: termContractPursuit.test.mjs.
var TERM_CONTRACT_PURSUIT_VERSION = "2026-12-29f";

var TCP_OPEN_STATUSES = ["Proposal Due", "Proposal Submitted"];
var TCP_NOT_A_WIN = ["Lost", "Cancelled", "No Bid"];
var TCP_STAGE_LABEL = { pursuing: "Being pursued", awarded: "Awarded", lost: "Not won" };

function tcpIsFlagged(p) { return !!(p && p.termContractPursuit); }

// Where the pursuit stands: "pursuing", "awarded" or "lost".
function tcpStage(p) {
  var s = String((p && p.status) || "");
  if (TCP_OPEN_STATUSES.indexOf(s) >= 0) return "pursuing";
  if (TCP_NOT_A_WIN.indexOf(s) >= 0) return "lost";
  return "awarded";
}

// The Term Contracts entry made from this pursuit, if there is one.
function tcpEntryFor(p, termContracts) {
  var id = p && p.id;
  if (!id) return null;
  var list = termContracts || [];
  for (var i = 0; i < list.length; i++) if (list[i] && list[i].fromProjectId === id) return list[i];
  return null;
}

// True when this save turned a marked pursuit into an awarded one.
function tcpAwardJustHappened(before, after) {
  if (!before || !after || !tcpIsFlagged(after)) return false;
  return tcpStage(before) === "pursuing" && tcpStage(after) === "awarded";
}

// The rows of "Being pursued": marked pursuits with no entry yet. An archived
// record is left out unless it was lost (marking a pursuit Lost archives it,
// and a lost term contract is still part of the award history). Awarded ones
// waiting to be moved come first, then open ones by due date, then lost.
function tcpRows(projects, termContracts) {
  var order = { awarded: 0, pursuing: 1, lost: 2 };
  var rows = [];
  (projects || []).forEach(function (p) {
    if (!tcpIsFlagged(p) || tcpEntryFor(p, termContracts)) return;
    var stage = tcpStage(p);
    if (p.archived && stage !== "lost") return;
    rows.push({ project: p, stage: stage });
  });
  rows.sort(function (a, b) {
    if (order[a.stage] !== order[b.stage]) return order[a.stage] - order[b.stage];
    var da = String(a.project.proposalDueDate || "9999"), db = String(b.project.proposalDueDate || "9999");
    if (da !== db) return da < db ? -1 : 1;
    return String(a.project.name || "").localeCompare(String(b.project.name || ""));
  });
  return rows;
}

// The pursuit's contacts, for the entry's Points of Contact: the people on its
// Contract, PM, Proposal and Accounting contact lists (project.projectContacts),
// in that order, each person once (same email, else same name, without case).
// A row with neither a name nor an email is left out. Copies, so a later edit
// on the Term Contracts page does not touch the archived pursuit.
var TCP_CONTACT_ROLES = ["contract", "pm", "proposal", "accounting"];
function tcpContactsFromPursuit(p) {
  var lists = (p && p.projectContacts) || {};
  var seen = {}, out = [];
  TCP_CONTACT_ROLES.forEach(function (role) {
    (Array.isArray(lists[role]) ? lists[role] : []).forEach(function (c) {
      if (!c) return;
      var name = String(c.name || "").trim();
      var email = String(c.email || "").trim();
      if (!name && !email) return;
      var keys = [];
      if (email) keys.push("e:" + email.toLowerCase());
      if (name) keys.push("n:" + name.toLowerCase());
      if (keys.some(function (k) { return seen[k]; })) return;
      keys.forEach(function (k) { seen[k] = true; });
      out.push({
        id: c.id || ("tcp-" + (out.length + 1)), name: name || email,
        title: String(c.title || "").trim(), email: email, phone: String(c.phone || "").trim(),
      });
    });
  });
  return out;
}

// Who the contract is with. `client` is always the firm Setty's own contract is
// with. `settyRole` says which kind of firm that is:
//   "prime"  Setty holds the contract with the agency: client = the agency.
//   "sub"    Setty is under another prime: client = that prime, and `agency`
//            is the agency the prime works for.
//   ""       not set (every entry saved before 2026-12-29): client could be
//            either, so it is shown with no label rather than guessed.
function tcpText(v) { return String(v || "").trim(); }

// What the card shows: [{ label, name }], only what is filled in.
function tcpParties(tc) {
  tc = tc || {};
  var role = tc.settyRole, client = tcpText(tc.client), agency = tcpText(tc.agency), out = [];
  if (role === "sub") {
    if (client) out.push({ label: "Prime", name: client });
    if (agency) out.push({ label: "Agency", name: agency });
  } else if (client) {
    out.push({ label: role === "prime" ? "Agency (we are prime)" : "", name: client });
  }
  return out;
}

// The entry after its role is changed in the form. A name already typed is
// kept, in the field it now belongs to. A name whose kind was never set stays
// in `client`; the form's label says what that field now means. "Not set"
// moves nothing, so a sub entry keeps both its prime and its agency.
function tcpWithRole(tc, role) {
  var out = Object.assign({}, tc, { settyRole: role });
  var from = tc.settyRole || "";
  var client = tcpText(tc.client), agency = tcpText(tc.agency);
  if (from === "prime" && role === "sub") { out.client = ""; out.agency = client; }
  if (role === "prime" && agency) { out.client = agency; out.agency = ""; }
  return out;
}

// When a contract ends, measured from `today` ("YYYY-MM-DD"): { state, days }.
//   "expired"  the end date has passed (the end date itself still counts)
//   "soon"     it ends within TCP_SOON_DAYS
//   "active"   it ends later than that
//   "none"     no end date on the entry, so nobody can say; never counted as
//              expired and never as in force
var TCP_SOON_DAYS = 90;
function tcpExpiry(tc, today) {
  var end = tcpText(tc && tc.expirationDate).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(end)) return { state: "none", days: null };
  var days = Math.round((Date.parse(end + "T00:00:00Z") - Date.parse(today + "T00:00:00Z")) / 86400000);
  if (isNaN(days)) return { state: "none", days: null };
  return { state: days < 0 ? "expired" : days <= TCP_SOON_DAYS ? "soon" : "active", days: days };
}

// The page's expiry filter. "current" is everything not known to have expired,
// so a contract with no end date stays in it.
function tcpInExpiryFilter(tc, filter, today) {
  if (!filter || filter === "all") return true;
  var s = tcpExpiry(tc, today).state;
  return filter === "current" ? s !== "expired" : s === filter;
}

// Search: every word typed must appear somewhere in the entry (name, firms,
// number, notes, which hold the Setty number, contacts) or in the number or
// name of one of its task orders.
function tcpMatches(tc, query, taskOrders) {
  var words = tcpText(query).toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  var parts = [tc.name, tc.client, tc.agency, tc.contractNumber, tc.description, tc.notes];
  (tc.contacts || []).forEach(function (c) { if (c) parts.push(c.name, c.email); });
  (taskOrders || []).forEach(function (p) { parts.push(p.projectNumber, p.name); });
  var hay = parts.map(tcpText).join(" ").toLowerCase();
  return words.every(function (w) { return hay.indexOf(w) >= 0; });
}

// Contracts ending within TCP_SOON_DAYS, the nearest first.
function tcpExpiringSoon(termContracts, today) {
  return (termContracts || [])
    .map(function (tc) { return { tc: tc, days: tcpExpiry(tc, today).days, state: tcpExpiry(tc, today).state }; })
    .filter(function (r) { return r.state === "soon"; })
    .sort(function (a, b) { return a.days - b.days || String(a.tc.name || "").localeCompare(String(b.tc.name || "")); });
}

// The agency a contract is for, or "" when the entry does not say. `lookup(name)`
// is the company directory: { name, isAgency } or null. As sub it is `agency`, as
// prime it is `client`. With no role set, `client` counts only when the
// directory lists that firm as an agency: otherwise it may be the prime we are
// under, and the title is never read to guess one.
function tcpAgencyOf(tc, lookup) {
  tc = tc || {};
  var role = tc.settyRole, client = tcpText(tc.client), agency = tcpText(tc.agency);
  if (role === "sub") return agency;
  if (role === "prime") return client;
  if (agency) return agency;
  var hit = client && lookup ? lookup(client) : null;
  return hit && hit.isAgency ? client : "";
}

// The contracts grouped by agency: [{ key, name, items }], by name, with the
// ones that name no agency last (key "", name ""). Two spellings of one agency
// are one group, under its directory name.
function tcpAgencyGroups(termContracts, lookup) {
  var byKey = {}, out = [];
  (termContracts || []).forEach(function (tc) {
    var said = tcpAgencyOf(tc, lookup);
    var hit = said && lookup ? lookup(said) : null;
    var name = (hit && hit.name) || said;
    var key = name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    if (!Object.prototype.hasOwnProperty.call(byKey, key)) { byKey[key] = { key: key, name: name, items: [] }; out.push(byKey[key]); }
    byKey[key].items.push(tc);
  });
  return out.sort(function (a, b) { return (a.key ? 0 : 1) - (b.key ? 0 : 1) || a.name.localeCompare(b.name); });
}

// The same three fields read off a pursuit. A blank Prime means the role is not
// known (the proposal tools read it the same way), so it is left for a person
// to set; it is not taken to mean that Setty is the prime.
function tcpPartiesFromPursuit(p) {
  var prime = tcpText(p.prime), client = tcpText(p.clientName), owner = tcpText(p.owner);
  var same = function (a, b) { return a.toLowerCase() === b.toLowerCase(); };
  if (prime && !/^setty\b/i.test(prime)) {
    return { settyRole: "sub", client: prime, agency: owner || (same(client, prime) ? "" : client) };
  }
  if (prime) return { settyRole: "prime", client: owner || client, agency: "" };
  return { settyRole: "", client: client || owner, agency: "" };
}

// The Term Contracts entry for an awarded pursuit. `ctx` = { id, today }.
// Only what the pursuit record already holds is carried; the rest is filled
// in on the Term Contracts page.
function tcpEntryFromPursuit(p, ctx) {
  p = p || {}; ctx = ctx || {};
  var number = String(p.projectNumber || "").trim();
  var who = tcpPartiesFromPursuit(p);
  var note = "Awarded pursuit moved from the pipeline" + (ctx.today ? " on " + ctx.today : "") + "." +
    (number ? " Setty number " + number + "." : "");
  return {
    id: ctx.id,
    name: String(p.name || "").trim(),
    contractNumber: String(p.contractNumber || "").trim(),
    settyRole: who.settyRole,
    client: who.client,
    agency: who.agency,
    contractStatus: p.contractStatus || "Waiting for NTP/Contract",
    startDate: p.contractDate || "",
    expirationDate: p.contractExpirationDate || "",
    ceilingValue: 0,
    description: "",
    notes: note,
    folderUrl: p.contractFolderUrl || "",
    region: String(p.team || "").toUpperCase().trim(),
    fromProjectId: p.id,
    contacts: tcpContactsFromPursuit(p),
  };
}

// Whether "Move to Term Contracts" may be offered for this pursuit.
function tcpCanMove(p, termContracts) {
  return tcpIsFlagged(p) && !p.archived && tcpStage(p) === "awarded" && !tcpEntryFor(p, termContracts);
}

var TermContractPursuit = {
  VERSION: TERM_CONTRACT_PURSUIT_VERSION, STAGE_LABEL: TCP_STAGE_LABEL,
  isFlagged: tcpIsFlagged, stage: tcpStage, entryFor: tcpEntryFor,
  awardJustHappened: tcpAwardJustHappened, rows: tcpRows,
  entryFromPursuit: tcpEntryFromPursuit, contactsFromPursuit: tcpContactsFromPursuit, canMove: tcpCanMove,
  parties: tcpParties, withRole: tcpWithRole,
  SOON_DAYS: TCP_SOON_DAYS, expiry: tcpExpiry, inExpiryFilter: tcpInExpiryFilter,
  matches: tcpMatches, expiringSoon: tcpExpiringSoon,
  agencyOf: tcpAgencyOf, agencyGroups: tcpAgencyGroups,
};
if (typeof window !== "undefined") window.TermContractPursuit = TermContractPursuit;
if (typeof module !== "undefined" && module.exports) module.exports = TermContractPursuit;
