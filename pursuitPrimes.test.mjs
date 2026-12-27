// pursuitPrimes.js: one job pursued with more than one prime.
//
//   node --test pursuitPrimes.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const P = require("./pursuitPrimes.js");
const read = f => readFileSync(new URL("./" + f, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const pms = read("SettyPMS.html");
const mkt = read("SettyMarketing.html");

let n = 0;
const newId = () => "id" + (++n);

const SOURCE = {
  id: "src1", name: "Lab Fit-out (Arch Partners)", status: "Proposal Submitted",
  prime: "Arch Partners", clientName: "arch partners", primeProjectNumber: "AP-77", projectNumber: "",
  owner: "State University", projectAddress: "1 Main St", projectCity: "Albany", projectState: "NY",
  rfpReference: "RFP 24-01", rfpDate: "2026-12-01", proposalDueDate: "2027-01-05", startDate: "2027-02-01",
  buildingCategory: "Laboratory", squareFootage: 12000, manualConstructionCost: 4000000, projectType: "Type I Renovation",
  projectManager: "A. Rivera", team: "NY", feeType: "Lump Sum", proposalFeeRequested: "no", probability: 60,
  scopeDisciplines: { mechanical: true, fireProtection: true },
  scopeContent: "<p>Scope text</p>", scopeIncluded: "<p>Included</p>", scopeInternalNotes: "note about Arch Partners",
  scopeLocked: true, scopeAuditLog: [{ at: "x" }],
  phases: [{ id: "ph1", code: "SD", name: "Schematic", pct: 20, pctComplete: 40, billable: true, fee: 20000, calcedFee: 19000, manualFee: 20000, startDate: "2027-02-01", endDate: "2027-03-01" }],
  teamMembers: [{ id: "tm1", name: "A. Rivera", role: "Project Manager", rate: 200 }],
  projectContacts: { proposal: [{ name: "Dana Owner", email: "dana@example.org" }] },
  directory: [{ name: "Dana Owner" }], notes: [{ text: "call with Arch Partners" }],
  proposalFolderUrl: "https://example.org/folder", proposalFinalized: { at: "x" }, statusCheckSentAt: "2026-12-20",
  lockedSettyFee: 100000, manualSettyFee: 100000, proposalFeeData: { total: 100000 }, proposalAlternates: [{ fee: 5000 }],
  feeScheduleFinalized: true, relatedGroup: "Campus labs", emails: [{ subject: "teaming" }],
  somethingAddedLater: "must not travel",
  rfpIntake: {
    kind: "proposal-intake", summary: "A lab fit-out.", sources: ["Email from Dana Owner, 2026-12-01"],
    contacts: [{ name: "Dana Owner", email: "dana@example.org" }],
    project: { owner: "State University", prime: "Arch Partners", client: "Arch Partners", primeProjectNumber: "AP-77", constructionBudget: 4000000 },
    openQuestions: ["Who holds the BIM model?"], at: "2026-12-02T00:00:00Z", appliedAt: "2026-12-02T01:00:00Z",
  },
};

test("the copy carries the job's facts and leaves the first prime behind", () => {
  const before = JSON.stringify(SOURCE);
  const r = P.copyPursuitForPrime(SOURCE, { prime: "BuildCo", copyScope: true, newId });
  assert.equal(r.ok, true);
  const f = r.fields;
  assert.equal(f.name, "Lab Fit-out (BuildCo)");
  assert.equal(f.status, "Proposal Due");
  assert.equal(f.prime, "BuildCo");
  assert.equal(f.clientName, "BuildCo", "client was the prime, so it follows the new prime");
  for (const k of ["owner", "projectAddress", "projectCity", "rfpReference", "proposalDueDate", "squareFootage", "manualConstructionCost", "projectManager", "feeType", "proposalFeeRequested", "probability"]) {
    assert.deepEqual(f[k], SOURCE[k], k);
  }
  assert.deepEqual(f.scopeDisciplines, SOURCE.scopeDisciplines);
  assert.equal(f.scopeContent, SOURCE.scopeContent);
  for (const k of ["primeProjectNumber", "projectNumber", "projectContacts", "directory", "notes", "proposalFolderUrl", "proposalFinalized",
    "statusCheckSentAt", "lockedSettyFee", "manualSettyFee", "proposalFeeData", "proposalAlternates", "feeScheduleFinalized",
    "relatedGroup", "emails", "scopeLocked", "scopeAuditLog", "scopeInternalNotes", "somethingAddedLater", "id"]) {
    assert.equal(k in f, false, k + " must not be copied");
  }
  assert.equal(JSON.stringify(SOURCE), before, "the source is not changed");
});

test("phases keep the schedule and lose the fee; ids are new", () => {
  const f = P.copyPursuitForPrime(SOURCE, { prime: "BuildCo", newId }).fields;
  const ph = f.phases[0];
  assert.equal(ph.code, "SD"); assert.equal(ph.endDate, "2027-03-01"); assert.equal(ph.pctComplete, 0);
  for (const k of ["fee", "calcedFee", "manualFee"]) assert.equal(k in ph, false, k);
  assert.notEqual(ph.id, "ph1");
  assert.notEqual(f.teamMembers[0].id, "tm1");
  assert.equal(f.teamMembers[0].name, "A. Rivera");
});

test("the scope is copied only when asked", () => {
  const f = P.copyPursuitForPrime(SOURCE, { prime: "BuildCo", copyScope: false, newId }).fields;
  for (const k of P.PURSUIT_SCOPE_FIELDS) assert.equal(k in f, false, k);
  assert.deepEqual(f.scopeDisciplines, SOURCE.scopeDisciplines, "disciplines are a fact of the request, not scope text");
});

test("Claude's read travels without the first prime's firm, people and emails", () => {
  const it = P.copyPursuitForPrime(SOURCE, { prime: "BuildCo", newId }).fields.rfpIntake;
  assert.equal(it.summary, "A lab fit-out.");
  assert.deepEqual(it.openQuestions, ["Who holds the BIM model?"]);
  assert.equal(it.project.owner, "State University");
  assert.equal(it.project.constructionBudget, 4000000);
  for (const k of ["prime", "client", "primeProjectNumber"]) assert.equal(k in it.project, false, k);
  assert.deepEqual(it.contacts, []);
  assert.equal(it.sources.length, 1);
  assert.match(it.sources[0], /^Copied from the pursuit "Lab Fit-out \(Arch Partners\)" \(with Arch Partners\)/);
  assert.equal(JSON.stringify(it).includes("dana@example.org"), false);
  assert.equal(it.copiedFrom.id, "src1");
  assert.equal(SOURCE.rfpIntake.contacts.length, 1, "the source's read is untouched");
});

test("a group is made once and reused", () => {
  const a = P.copyPursuitForPrime(SOURCE, { prime: "BuildCo", newId });
  assert.match(a.groupId, /^pg_/);
  assert.equal(a.fields.pursuitGroup, a.groupId);
  const b = P.copyPursuitForPrime({ ...SOURCE, pursuitGroup: "pg_keep" }, { prime: "Third Firm", newId });
  assert.equal(b.groupId, "pg_keep");
});

test("refusals: no prime, the same prime", () => {
  assert.equal(P.copyPursuitForPrime(SOURCE, { prime: "  " }).ok, false);
  assert.match(P.copyPursuitForPrime(SOURCE, { prime: "arch partners" }).error, /already with/);
  assert.equal(P.copyPursuitForPrime(null, { prime: "X" }).ok, false);
});

test("a client that was not the prime is left blank", () => {
  const f = P.copyPursuitForPrime({ ...SOURCE, clientName: "Sub Tier LLC" }, { prime: "BuildCo", newId }).fields;
  assert.equal(f.clientName, "");
});

test("names", () => {
  assert.equal(P.pursuitNameForPrime("Lab Fit-out", "Arch Partners", "BuildCo"), "Lab Fit-out (BuildCo)");
  assert.equal(P.pursuitNameForPrime("Lab Fit-out (arch partners)", "Arch Partners", "BuildCo"), "Lab Fit-out (BuildCo)");
  assert.equal(P.pursuitNameForPrime("Lab (Phase 2)", "Arch Partners", "BuildCo"), "Lab (Phase 2) (BuildCo)");
});

test("siblings: same group, not itself, not archived, lost ones kept", () => {
  const all = [
    { id: "a", pursuitGroup: "g1", prime: "A" }, { id: "b", pursuitGroup: "g1", prime: "B", status: "Lost" },
    { id: "c", pursuitGroup: "g1", prime: "C", archived: true }, { id: "d", pursuitGroup: "g2" }, { id: "e" },
  ];
  assert.deepEqual(P.pursuitSiblings(all[0], all).map(p => p.id), ["b"]);
  assert.deepEqual(P.pursuitSiblings(all[4], all), []);
  assert.equal(P.pursuitSiblingsLabel([{ prime: "B", status: "Proposal Submitted" }, { prime: "C", status: "Proposal Due" }]), "Also with B (Submitted), C");
});

test("it is not Related Projects", () => {
  const src = read("pursuitPrimes.js").replace(/^\s*\/\/.*$/gm, "");
  assert.equal(/relatedGroup/.test(src), false, "pursuitPrimes.js must never read or set relatedGroup");
  assert.equal(P.PURSUIT_COPY_FIELDS.includes("relatedGroup"), false);
});

test("both pages load this version, and neither keeps its own copy", () => {
  const tag = '<script src="pursuitPrimes.js?v=' + P.PURSUIT_PRIMES_VERSION + '"></script>';
  assert.ok(pms.includes(tag), "SettyPMS.html");
  assert.ok(mkt.includes(tag), "SettyMarketing.html");
  for (const page of [pms, mkt]) assert.equal(/function copyPursuitForPrime|function pursuitSiblings\b/.test(page), false);
});

test("the PMS offers it on the pipeline board and the Overview, and takes the Marketing link", () => {
  assert.ok(pms.includes("function AddPrimeDialog("));
  assert.ok(pms.includes("onAddPrime={openAddPrime} />"));
  assert.ok(pms.includes("＋ Prime</Btn>"));
  assert.ok(pms.includes("＋ Add another prime</Btn>"));
  assert.ok(pms.includes('parts[2] === "addprime"'));
  const fn = pms.slice(pms.indexOf("function addPursuitPrime(source, opts) {"), pms.indexOf("function createProjectFromForm(fields) {"));
  assert.ok(fn.includes("copyPursuitForPrime(source, {"));
  assert.ok(fn.includes("const p = newProject(r.fields);"), "the copy goes over a blank project");
  assert.ok(fn.includes("if (!pursuitGroupOf(source)) updateProject({ ...source, pursuitGroup: r.groupId });"));
});

test("the Marketing page shows the link and sends the copy to the PMS", () => {
  assert.ok(mkt.includes('"pursuitGroup:project->>pursuitGroup"'));
  assert.ok(mkt.includes("${primesCell(p)}</td>"));
  const fn = mkt.slice(mkt.indexOf("function primesCell(p){"), mkt.indexOf("function dueCell(p){"));
  assert.ok(fn.includes("':addprime\" target=\"_blank\" '"));
  assert.ok(fn.includes("PIPELINE_ACTIVE.includes(p.status)"));
  assert.equal(/rest\/v1\/pms_projects/.test(fn), false, "the Marketing page creates no record itself");
});

test("the pipeline totals count a linked job once", () => {
  const fee = p => p.fee, prob = p => p.prob;
  const solo = { fee: 100, prob: 50 };
  const a = { fee: 200, prob: 40, pursuitGroup: "pg_1" }, b = { fee: 300, prob: 20, pursuitGroup: "pg_1" }, c = { fee: 0, prob: 90, pursuitGroup: "pg_1" };
  const other = { fee: 50, prob: 100, pursuitGroup: "pg_2" };
  const v = P.pursuitValueTotals([solo, a, b, c, other], fee, prob);
  assert.equal(v.total, 100 + 300 + 50, "the group's highest fee");
  assert.equal(v.weighted, 50 + 80 + 50, "the group's highest fee x probability (200 x 40%), not the sum");
  assert.equal(v.jobs, 3);
  assert.equal(v.notAdded, 2);
  // no groups: the plain sums, as before
  const plain = P.pursuitValueTotals([solo, { fee: 10, prob: 10 }], fee, prob);
  assert.deepEqual(plain, { total: 110, weighted: 51, jobs: 2, notAdded: 0 });
  assert.deepEqual(P.pursuitValueTotals([], fee, prob), { total: 0, weighted: 0, jobs: 0, notAdded: 0 });
  assert.equal(P.pursuitValueTotals([{ pursuitGroup: "pg_9" }], () => undefined, () => undefined).total, 0);
});

test("both pipeline pages use the count-once totals", () => {
  assert.match(pms, /const pipelineValue = pursuitValueTotals\(pipeline,/);
  assert.match(pms, /sub=\{valueNote\}/);
  assert.doesNotMatch(pms, /fee shows once per prime/);
  assert.match(mkt, /const value = pursuitValueTotals\(act, feeOf, probOf\);/);
  assert.match(mkt, /Pipeline value \(each job once\)/);
});

test("an award offers to close the same job's other open pursuits, and only those", () => {
  const won = { id: "a", name: "Greenhouse", prime: "Arch Partners", status: "Not Started", pursuitGroup: "pg_1" };
  const all = [won,
    { id: "b", prime: "BuildCo", status: "Proposal Submitted", pursuitGroup: "pg_1" },
    { id: "c", prime: "Third", status: "Proposal Due", pursuitGroup: "pg_1" },
    { id: "d", prime: "Gone", status: "Lost", archived: true, pursuitGroup: "pg_1" },
    { id: "e", prime: "Other job", status: "Proposal Due", pursuitGroup: "pg_2" },
    { id: "f", prime: "No group", status: "Proposal Due" }];
  assert.deepEqual(P.pursuitsOpenOnAward(won, all).map(p => p.id), ["b", "c"]);
  assert.deepEqual(P.pursuitsOpenOnAward({ id: "f", status: "Not Started" }, all), [], "a pursuit in no group has nothing to close");

  assert.equal(P.pursuitAwardJustHappened({ status: "Proposal Submitted" }, { status: "Not Started" }), true);
  assert.equal(P.pursuitAwardJustHappened({ status: "Proposal Due" }, { status: "In Progress" }), true);
  assert.equal(P.pursuitAwardJustHappened({ status: "Proposal Due" }, { status: "Proposal Submitted" }), false);
  assert.equal(P.pursuitAwardJustHappened({ status: "Proposal Due" }, { status: "Lost" }), false, "closing one is not an award");
  assert.equal(P.pursuitAwardJustHappened({ status: "Proposal Due" }, { status: "Cancelled" }), false);
  assert.equal(P.pursuitAwardJustHappened({ status: "In Progress" }, { status: "Completed" }), false);

  const patch = P.pursuitClosedForAward(won, "2026-12-27");
  assert.deepEqual(patch, { status: "Lost", archived: true, lostDate: "2026-12-27", lostReason: "Won with another prime",
    lostNote: "Setty was awarded this job with Arch Partners (Greenhouse)." });
  assert.equal(P.pursuitWonElsewhere(patch), true);
  assert.equal(P.pursuitWonElsewhere({ lostReason: "Fee / Price" }), false);
});

test("the PMS asks before closing, and a pursuit closed that way is not counted as fee lost", () => {
  assert.match(pms, /pursuitAwardJustHappened\(oldForNudge, updated\)/);
  assert.match(pms, /function ClosePrimesDialog\(/);
  assert.match(pms, /Leave them open/);
  assert.match(pms, /open\.filter\(x => ids\.includes\(x\.id\)\)\.forEach\(x => updateProject\(\{ \.\.\.x, \.\.\.patch \}\)\)/, "only the ticked ones, through the normal save");
  assert.match(pms, /shownLost\.filter\(p => !pursuitWonElsewhere\(p\)\)\.reduce/);
});
