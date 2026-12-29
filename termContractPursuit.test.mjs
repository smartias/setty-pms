// termContractPursuit.js: a pipeline pursuit that is for a term contract.
//
//   node --test termContractPursuit.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const T = require("./termContractPursuit.js");
const read = f => readFileSync(new URL("./" + f, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const pms = read("SettyPMS.html");

const pursuit = (over = {}) => ({
  id: "p1", name: "City MEP On-Call 2027", status: "Proposal Submitted", termContractPursuit: true,
  team: "ny", clientName: "City Agency", prime: "Arch Partners", proposalDueDate: "2027-01-10", ...over,
});

test("stage reads the status: open, awarded, not won", () => {
  assert.equal(T.stage(pursuit({ status: "Proposal Due" })), "pursuing");
  assert.equal(T.stage(pursuit({ status: "Proposal Submitted" })), "pursuing");
  assert.equal(T.stage(pursuit({ status: "Not Started" })), "awarded");
  assert.equal(T.stage(pursuit({ status: "In Progress" })), "awarded");
  assert.equal(T.stage(pursuit({ status: "Lost" })), "lost");
  assert.equal(T.stage(pursuit({ status: "Cancelled" })), "lost");
});

test("an award is noticed only on a marked pursuit leaving the pipeline for a win", () => {
  const before = pursuit();
  assert.equal(T.awardJustHappened(before, pursuit({ status: "Not Started" })), true);
  assert.equal(T.awardJustHappened(before, pursuit({ status: "Lost" })), false);
  assert.equal(T.awardJustHappened(before, pursuit({ status: "Proposal Due" })), false);
  assert.equal(T.awardJustHappened(before, pursuit({ status: "Not Started", termContractPursuit: false })), false);
  // An edit to a record that was already awarded is not a new award.
  assert.equal(T.awardJustHappened(pursuit({ status: "Not Started" }), pursuit({ status: "In Progress" })), false);
  assert.equal(T.awardJustHappened(null, pursuit({ status: "Not Started" })), false);
});

test("the entry carries what the pursuit holds and points back at it", () => {
  const e = T.entryFromPursuit(pursuit({
    status: "Not Started", projectNumber: " SAPQ276901.00 ", contractNumber: "C-9", contractDate: "2027-02-01",
    contractExpirationDate: "2032-01-31", contractFolderUrl: "https://example.org/f", contractStatus: "Fully Executed",
  }), { id: "tc9", today: "2027-02-03" });
  assert.equal(e.id, "tc9");
  assert.equal(e.fromProjectId, "p1");
  assert.equal(e.name, "City MEP On-Call 2027");
  assert.deepEqual([e.settyRole, e.client, e.agency], ["sub", "Arch Partners", "City Agency"]);
  assert.equal(e.region, "NY");
  assert.equal(e.contractNumber, "C-9");
  assert.equal(e.startDate, "2027-02-01");
  assert.equal(e.expirationDate, "2032-01-31");
  assert.equal(e.folderUrl, "https://example.org/f");
  assert.equal(e.contractStatus, "Fully Executed");
  assert.match(e.notes, /2027-02-03/);
  assert.match(e.notes, /Setty number SAPQ276901\.00\./);
});

test("the entry starts with the pursuit's contacts, each person once", () => {
  const e = T.entryFromPursuit(pursuit({ projectContacts: {
    proposal: [{ id: "a", name: "Ann Lee", title: "Director", email: "ann@city.example", phone: "555-0101" },
               { id: "b", name: "Bo Diaz", email: "" }],
    pm: [{ id: "a2", name: "Lee, Ann", email: "ANN@city.example" }, { id: "c", name: "", email: "" }, null],
    contract: [{ id: "d", name: "Cy Roe", email: "cy@city.example" }],
    accounting: [{ name: " bo diaz ", phone: "555-0102" }, { email: "ap@city.example" }],
  } }), { id: "x" });
  assert.deepEqual(e.contacts.map(c => c.name), ["Cy Roe", "Lee, Ann", "Bo Diaz", "ap@city.example"]);
  assert.deepEqual(e.contacts[0], { id: "d", name: "Cy Roe", title: "", email: "cy@city.example", phone: "" });
  assert.ok(e.contacts.every(c => c.id), "every contact has an id for the list key");
});

test("a pursuit with no contact lists gives an empty list, not a missing key", () => {
  assert.deepEqual(T.entryFromPursuit(pursuit(), { id: "x" }).contacts, []);
  assert.deepEqual(T.contactsFromPursuit(null), []);
  assert.deepEqual(T.contactsFromPursuit({ projectContacts: { pm: "oops" } }), []);
});

test("a pursuit's firms become the role, who we contract with, and the agency", () => {
  const who = over => { const e = T.entryFromPursuit(pursuit(over), { id: "x" }); return [e.settyRole, e.client, e.agency]; };
  assert.deepEqual(who({ prime: "Arch Partners", clientName: "Arch Partners", owner: "City" }), ["sub", "Arch Partners", "City"]);
  assert.deepEqual(who({ prime: "Setty & Associates", clientName: "", owner: "City" }), ["prime", "City", ""]);
  // A blank Prime is an unknown role: a person has to say which it is.
  assert.deepEqual(who({ prime: "", clientName: "City", owner: "City" }), ["", "City", ""]);
  assert.deepEqual(who({ prime: "", clientName: "Arch Partners", owner: "City" }), ["", "Arch Partners", ""]);
  assert.deepEqual(who({ prime: "", clientName: "", owner: "" }), ["", "", ""]);
});

test("the card names the prime and the agency, and does not guess on an old entry", () => {
  assert.deepEqual(T.parties({ settyRole: "sub", client: "Arch", agency: "City" }),
    [{ label: "Prime", name: "Arch" }, { label: "Agency", name: "City" }]);
  assert.deepEqual(T.parties({ settyRole: "prime", client: "City" }), [{ label: "Agency (we are prime)", name: "City" }]);
  assert.deepEqual(T.parties({ client: "Arch" }), [{ label: "", name: "Arch" }]);
  assert.deepEqual(T.parties({}), []);
});

test("changing the role keeps a typed name in the field it belongs to", () => {
  const pick = t => [t.settyRole, t.client, t.agency || ""];
  assert.deepEqual(pick(T.withRole({ client: "Arch" }, "sub")), ["sub", "Arch", ""]);
  assert.deepEqual(pick(T.withRole({ client: "City" }, "prime")), ["prime", "City", ""]);
  assert.deepEqual(pick(T.withRole({ settyRole: "prime", client: "City" }, "sub")), ["sub", "", "City"]);
  assert.deepEqual(pick(T.withRole({ settyRole: "sub", client: "Arch", agency: "City" }, "prime")), ["prime", "City", ""]);
  assert.deepEqual(pick(T.withRole({ settyRole: "sub", client: "Arch" }, "prime")), ["prime", "Arch", ""]);
  const unset = T.withRole({ settyRole: "sub", client: "Arch", agency: "City" }, "");
  assert.deepEqual(pick(unset), ["", "Arch", "City"]);
  assert.deepEqual(pick(T.withRole(unset, "sub")), ["sub", "Arch", "City"]);
  assert.deepEqual(pick(T.withRole(unset, "prime")), ["prime", "City", ""]);
});

test("the entry falls back to the prime and to a waiting status", () => {
  const e = T.entryFromPursuit(pursuit({ clientName: "", contractStatus: "" }), { id: "x" });
  assert.equal(e.client, "Arch Partners");
  assert.equal(e.contractStatus, "Waiting for NTP/Contract");
  assert.doesNotMatch(e.notes, /Setty number/);
});

test("the list: marked pursuits with no entry, awarded first, lost last", () => {
  const projects = [
    pursuit({ id: "open-late", proposalDueDate: "2027-03-01" }),
    pursuit({ id: "lost", status: "Lost", archived: true }),
    pursuit({ id: "open-early", proposalDueDate: "2027-01-05" }),
    pursuit({ id: "won", status: "Not Started" }),
    pursuit({ id: "moved", status: "Not Started", archived: true }),
    pursuit({ id: "has-entry", status: "Not Started" }),
    pursuit({ id: "not-marked", termContractPursuit: false }),
    pursuit({ id: "archived-open", archived: true }),
  ];
  const rows = T.rows(projects, [{ id: "tc1", fromProjectId: "has-entry" }, { id: "tc2", fromProjectId: "moved" }]);
  assert.deepEqual(rows.map(r => r.project.id), ["won", "open-early", "open-late", "lost"]);
  assert.deepEqual(rows.map(r => r.stage), ["awarded", "pursuing", "pursuing", "lost"]);
});

test("a pursuit is offered the move once: awarded, active, no entry yet", () => {
  assert.equal(T.canMove(pursuit({ status: "Not Started" }), []), true);
  assert.equal(T.canMove(pursuit(), []), false);
  assert.equal(T.canMove(pursuit({ status: "Lost" }), []), false);
  assert.equal(T.canMove(pursuit({ status: "Not Started", archived: true }), []), false);
  assert.equal(T.canMove(pursuit({ status: "Not Started" }), [{ fromProjectId: "p1" }]), false);
  assert.equal(T.canMove(pursuit({ status: "Not Started", termContractPursuit: false }), []), false);
});

test("the page loads the file under its own version and keeps no copy of the rules", () => {
  assert.ok(pms.includes(`<script src="termContractPursuit.js?v=${T.VERSION}"></script>`),
    "SettyPMS.html must load termContractPursuit.js with ?v= equal to TERM_CONTRACT_PURSUIT_VERSION");
  assert.ok(!/function tcpEntryFromPursuit|function tcpRows/.test(pms), "the page must not keep its own copy");
});

test("a pursuit is marked inside its record, not from the pipeline board", () => {
  assert.equal((pms.match(/updateField\("termContractPursuit"/g) || []).length, 1);
  assert.ok(!/termContractPursuit: !/.test(pms), "no toggle button on the pipeline board");
});

test("nothing moves without a press: the page makes the entry in one place", () => {
  const calls = pms.match(/\.entryFromPursuit\(/g) || [];
  assert.equal(calls.length, 1, "entryFromPursuit is called only from moveToTermContracts");
  assert.ok(/function moveToTermContracts\(/.test(pms));
});

test("expiry: the end date itself still counts, and no date is never expired", () => {
  const at = d => T.expiry({ expirationDate: d }, "2026-12-29");
  assert.deepEqual(at("2026-12-28"), { state: "expired", days: -1 });
  assert.deepEqual(at("2026-12-29"), { state: "soon", days: 0 });
  assert.equal(at("2027-03-29").state, "soon");   // day 90
  assert.equal(at("2027-03-30").state, "active"); // day 91
  assert.equal(at("").state, "none");
  assert.equal(at("2025").state, "none");
});

test("the expiry filter keeps undated contracts when expired ones are hidden", () => {
  const f = (d, filter) => T.inExpiryFilter({ expirationDate: d }, filter, "2026-12-29");
  assert.equal(f("2020-01-01", "current"), false);
  assert.equal(f("", "current"), true);
  assert.equal(f("2027-01-05", "current"), true);
  assert.equal(f("2020-01-01", "expired"), true);
  assert.equal(f("", "none"), true);
  assert.equal(f("2020-01-01", "all"), true);
});

test("search needs every word, across the entry, its contacts and its task orders", () => {
  const tc = { name: "City MEP IDIQ", client: "Arch Partners", agency: "City", notes: "Setty number SIPQ192904.00.", contacts: [{ name: "Ann Lee", email: "alee@city.gov" }] };
  const tos = [{ projectNumber: "SIPQ262904.03", name: "City Hall Energy Audit" }];
  for (const q of ["", "mep city", "192904", "ANN", "alee@", "262904.03", "energy arch"]) assert.equal(T.matches(tc, q, tos), true, q);
  assert.equal(T.matches(tc, "mep county", tos), false);
});

test("expiring soon lists the nearest end first and leaves the rest out", () => {
  const list = [["a", "2027-02-01"], ["b", "2026-12-31"], ["c", "2026-01-01"], ["d", ""], ["e", "2028-01-01"]].map(([name, expirationDate]) => ({ name, expirationDate }));
  assert.deepEqual(T.expiringSoon(list, "2026-12-29").map(r => [r.tc.name, r.days]), [["b", 2], ["a", 34]]);
});

test("agency groups: one per agency whatever the spelling, unknown ones last", () => {
  const dir = { "mwaa": { name: "MWAA", isAgency: true }, "metro airports": { name: "MWAA", isAgency: true }, "arch co": { name: "Arch Co", isAgency: false } };
  const lookup = n => dir[n.toLowerCase()] || null;
  const list = [
    { id: "1", client: "Arch Co" },                                            // no role, a private firm: agency not known
    { id: "2", client: "Planner", settyRole: "sub", agency: "Metro Airports" },
    { id: "3", client: "MWAA" },                                               // no role, but the directory says agency
    { id: "4", client: "City of Bowie", settyRole: "prime" },                  // not in the directory
    { id: "5", client: "Arch Co", settyRole: "sub", agency: "" },              // the prime is never shown as the agency
    { id: "6", client: "city of bowie", settyRole: "prime" },
    { id: "7", client: "Arch Co", agency: "MWAA" },
  ];
  const g = T.agencyGroups(list, lookup);
  assert.deepEqual(g.map(x => [x.name, x.items.map(t => t.id).join("")]), [["City of Bowie", "46"], ["MWAA", "237"], ["", "15"]]);
  assert.equal(T.agencyOf({ client: "City" }), "", "no directory, no role: not guessed");
  assert.deepEqual(T.agencyGroups([], lookup), []);
});
