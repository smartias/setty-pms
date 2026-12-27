// Step 1 of a proposal: Claude reads the saved request and stages the facts
// for the record (proposalIntake.js). These are the rules the PMS and the
// connector share, and the anchors that keep the page wired to them.
//
//   node --test proposalIntake.test.mjs

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  cleanIntake, stageIntake, intakePending, intakeApplied, intakeFactCount, buildIntakePrompt, intakeFieldRules,
  INTAKE_LIMITS, INTAKE_DISCIPLINES, INTAKE_FEE_TYPES, PROPOSAL_INTAKE_VERSION, intakeRedFlags,
} from "./proposalIntake.js";

const page = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8");

const sample = () => ({
  kind: "proposal-intake",
  sources: ["Email from Mark Rhoads, 12/22/2026", "RFP 26-014.pdf"],
  summary: "New research greenhouse at SUNY Stony Brook. Setty is asked to carry MEP/FP under LiRo Hill.",
  requestType: "RFQ",
  feeRequested: "no",
  feeNote: "Fee to be negotiated after selection.",
  project: {
    owner: "State University Construction Fund", prime: "LiRo Hill", client: "LiRo Hill",
    rfpReference: "RFQ 26-014 Greenhouse", rfpDate: "2026-12-18", proposalDueDate: "2027-01-08",
    address: "100 Nicolls Road", city: "Stony Brook", state: "NY",
    squareFootage: 12000, constructionBudget: 9500000, buildingCategory: "University", projectType: null,
    feeType: "lump sum", disciplines: ["Mechanical", "E", "plumbing", "FP", "structural"], phases: ["sd", "dd", "CD", "CD"],
    scheduleDates: [{ label: "Questions due", date: "2026-12-30" }, { label: "", date: "2027-01-01" }],
  },
  contacts: [
    { name: "Mark Rhoads", title: "Vice President", company: "LiRo Hill", email: "RhoadsM@LiRo-Hill.com", phone: "646.920.3252", role: "proposal" },
    { name: "Mark Rhoads", email: "rhoadsm@liro-hill.com", role: "pm" },
    { name: "", email: "x@y.com" },
    { name: "Jane Doe", email: "not an email", role: "boss" },
  ],
  submission: { deliverTo: "Mark Rhoads", method: "email", format: "PDF, 10 pages", requirements: ["Resumes of key staff", "", "SDVOB participation 6%"] },
  openQuestions: ["Is the existing boiler plant to be reused?"],
});

test("a read is cleaned: known keys only, lists capped, nothing invented", () => {
  const r = cleanIntake(sample());
  assert.ok(r.ok);
  const it = r.intake;
  assert.equal(it.kind, "proposal-intake");
  assert.equal(it.feeRequested, "no");
  assert.equal(it.project.feeType, "Lump Sum");
  assert.deepEqual(it.project.disciplines, ["mechanical", "electrical", "plumbing", "fireProtection"]);
  assert.deepEqual(it.project.phases, ["SD", "DD", "CD"]);
  assert.equal(it.project.scheduleDates.length, 1, "a date with no label is dropped");
  assert.equal(it.project.projectType, null);
  assert.equal(it.contacts.length, 2, "the same person twice is kept once; a contact with no name is dropped");
  assert.equal(it.contacts[0].email, "rhoadsm@liro-hill.com");
  assert.equal(it.contacts[0].role, "proposal");
  assert.equal(it.contacts[1].email, "", "a bad address is blanked, not kept");
  assert.equal(it.contacts[1].role, "other");
  assert.deepEqual(it.submission.requirements, ["Resumes of key staff", "SDVOB participation 6%"]);
  assert.equal(it.project.somethingElse, undefined);
});

test("blank answers stay blank", () => {
  const r = cleanIntake({ summary: "A job.", project: { squareFootage: 0, constructionBudget: null, feeType: "fixed", disciplines: [], phases: [] }, feeRequested: "maybe" });
  assert.ok(r.ok);
  assert.equal(r.intake.project.squareFootage, null);
  assert.equal(r.intake.project.constructionBudget, null);
  assert.equal(r.intake.project.feeType, "");
  assert.equal(r.intake.feeRequested, "");
  assert.equal(r.intake.project.owner, "");
});

test("an empty or foreign object is refused", () => {
  assert.equal(cleanIntake(null).ok, false);
  assert.equal(cleanIntake([]).ok, false);
  assert.equal(cleanIntake({ project: {} }).ok, false);
  assert.equal(cleanIntake({ kind: "cost-estimate", summary: "x" }).ok, false);
  // A proposal draft's project block is the same shape, so its facts can be read.
  assert.equal(cleanIntake({ kind: "proposal-draft", project: { owner: "SUNY" } }).ok, true);
});

test("lists are capped", () => {
  const many = (n) => Array.from({ length: n }, (_, i) => ({ name: "Person " + i, email: "p" + i + "@x.com" }));
  const r = cleanIntake({ summary: "x", contacts: many(40), openQuestions: Array(40).fill("q?"), sources: Array(40).fill("s") });
  assert.equal(r.intake.contacts.length, INTAKE_LIMITS.contacts);
  assert.equal(r.intake.openQuestions.length, INTAKE_LIMITS.openQuestions);
  assert.equal(r.intake.sources.length, INTAKE_LIMITS.sources);
});

test("staging changes only rfpIntake, and a new read is pending again", () => {
  const project = { id: "p1", name: "Greenhouse", owner: "", clientName: "LiRo Hill" };
  const it = cleanIntake(sample()).intake;
  const staged = stageIntake(project, it, { at: "2026-12-27T17:00:00Z", by: "Sara", via: "connector" });
  assert.deepEqual({ ...staged, rfpIntake: undefined }, { ...project, rfpIntake: undefined });
  assert.equal(staged.owner, "", "staging never fills a record field");
  assert.equal(staged.rfpIntake.via, "connector");
  assert.ok(intakePending(staged) && !intakeApplied(staged));
  const applied = { ...staged, rfpIntake: { ...staged.rfpIntake, appliedAt: "2026-12-27T18:00:00Z" } };
  assert.ok(!intakePending(applied) && intakeApplied(applied));
  assert.ok(intakePending(stageIntake(applied, it, {})), "a newer read asks to be checked again");
  assert.ok(!intakePending({ rfpIntake: { ...staged.rfpIntake, dismissedAt: "2026-12-27" } }));
  assert.ok(!intakePending({}));
  assert.ok(intakeFactCount(it) >= 15);
});

test("the prompt names the project, the tool, the lists and the no-guessing rule", () => {
  const p = buildIntakePrompt({
    label: "SUNY Stony Brook Greenhouse", searchHint: "SUNY Stony Brook Greenhouse", projectRef: "SUNY Stony Brook Greenhouse",
    facts: ["- Client (who we contract with): LiRo Hill"], categories: ["Office", "University"], projectTypes: ["Type II Renovation"],
    phases: [{ code: "SD", name: "Schematic Design" }],
  });
  assert.ok(p.includes('save_proposal_intake (projectNumber: "SUNY Stony Brook Greenhouse")'));
  assert.ok(p.includes("- Client (who we contract with): LiRo Hill"));
  assert.ok(p.includes('"Office", "University"') && p.includes('"Type II Renovation"') && p.includes("SD = Schematic Design"));
  assert.ok(p.includes("Never estimate"));
  assert.ok(p.includes("Do not draft the scope or a fee yet"));
  assert.ok(p.includes('"kind": "proposal-intake"'));
  assert.ok(!p.includes("—"), "no em dashes");
  assert.ok(encodeURIComponent(p).length < 14000, "the prompt must fit in a claude.ai link");
  for (const k of INTAKE_DISCIPLINES) assert.ok(p.includes('"' + k + '"'));
  for (const k of INTAKE_FEE_TYPES) assert.ok(p.includes('"' + k + '"'));
  assert.ok(intakeFieldRules({}).length > 10);
});

test("the page loads this module at this version and is wired to it", () => {
  assert.ok(page.includes('import * as ProposalIntake from "./proposalIntake.js?v=' + PROPOSAL_INTAKE_VERSION + '";'), "bump ?v= in SettyPMS.html with PROPOSAL_INTAKE_VERSION");
  assert.ok(page.includes("function ProposalIntakePanel("), "the step 1 panel");
  assert.ok(page.includes('label: "Set up from the request"'), "step 1 of the Proposal strip");
  assert.ok(page.includes("buildFields={buildRecordFields} applyFields={applyRecordFields}"), "the panel uses the same tick list and writer as the draft import");
  assert.ok(page.includes('feeLater ? "not asked for yet" : "not priced"'), "an RFQ's Fee step waits");
  // Applying is the only path from a read to the record.
  assert.ok(page.includes("rfpIntake: { ...intake, appliedAt: now, appliedBy: getCurrentUser()"), "Apply stamps the read");
  // The page's own lists must be the module's.
  for (const k of INTAKE_DISCIPLINES) assert.ok(new RegExp('\\{ key: "' + k + '",').test(page), "SCOPE_DISCIPLINES lacks " + k);
  for (const t of INTAKE_FEE_TYPES) assert.ok(page.includes("<option>" + t + "</option>"), "Fee Type dropdown lacks " + t);
});

test("the tick list: firms, phases and people are offered with the guards", () => {
  assert.ok(page.includes('out.push({ key: "phases:keep", label: "Design phases"'), "phases are offered");
  assert.ok(page.includes("const phasesUntouched = !project.feeScheduleFinalized && !(project.milestones || []).length && !(project.invoices || []).length"), "phases are only dropped on an untouched project");
  assert.ok(page.includes('if (inDir && inRole) return;'), "a contact already on file is not added twice");
  assert.ok(page.includes('apply: !project.scopeDisciplines'), "disciplines someone already set start unticked");
  // The name match must read "Last, First" and "First Last" as one person.
  const src = page.replace(/\r/g, "").match(/const nameKey = n => \{[^\n]*\};/);
  assert.ok(src, "nameKey not found");
  const nameKey = new Function(src[0] + "; return nameKey;")();
  assert.equal(nameKey("Rhoads, Mark"), nameKey("Mark Rhoads"));
  assert.notEqual(nameKey("Mark Rhoads"), nameKey("Mary Rhoads"));
});

test("a request with no construction budget is a red flag until the record has a cost", () => {
  const read = { project: { constructionBudget: null } };
  const flags = intakeRedFlags(read, {});
  assert.equal(flags.length, 1);
  assert.equal(flags[0].key, "no-construction-budget");
  assert.match(flags[0].text, /No construction budget in the request/);
  // A cost in the read, or one a person entered on the record, clears it.
  assert.deepEqual(intakeRedFlags({ project: { constructionBudget: 9500000 } }, {}), []);
  assert.deepEqual(intakeRedFlags(read, { manualConstructionCost: 4000000 }), []);
  // No read, no flag: nothing is known about the request yet.
  assert.deepEqual(intakeRedFlags(null, {}), []);
  assert.equal(intakeRedFlags({}, null).length, 1);
});

test("the prompt tells Claude to raise a missing budget, not to estimate one", () => {
  const rules = intakeFieldRules({}).join("\n");
  assert.match(rules, /no construction cost or budget is stated, that is a red flag/);
  assert.match(rules, /"What is the construction budget\?" the FIRST open question/);
  assert.match(rules, /Never estimate/);
});

test("the request read is shown in the panel and after award, read-only", () => {
  const lf = page.replace(/\r\n/g, "\n");
  const block = (name) => { const m = lf.match(new RegExp("\\nfunction " + name + "\\([\\s\\S]*?\\n\\}\\n")); assert.ok(m, name + " not found"); return m[0]; };
  const flags = block("RequestReadFlags"), details = block("RequestReadDetails");
  assert.ok(flags.includes("PI.intakeRedFlags(project.rfpIntake, project)"));
  for (const b of [flags, details]) assert.ok(!/onChange|onUpdate|saveProject|onClick/.test(b), "the request read must not write");
  const ref = block("ScopeReference"), panel = block("ProposalIntakePanel");
  for (const b of [ref, panel]) {
    assert.ok(b.includes("<RequestReadFlags project={project} />"));
    assert.ok(b.includes("<RequestReadDetails intake="));
  }
  assert.ok(ref.includes("From the request"));
});
