// The proposal draft reads project-record facts out of the RFP (address, area,
// building category, project type, construction budget). The rules live in two
// places that must agree: buildClaudeDraftPrompt in SettyPMS.html and the
// proposal-draft edge function. The PMS drops any category or type it does not
// know, so a list that drifts silently loses the field.
//
//   node --test proposalRecordFacts.test.mjs

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8");
const edge = readFileSync(new URL("./supabase/functions/proposal-draft/index.ts", import.meta.url), "utf8");

const quoted = (s) => [...s.matchAll(/"([^"]+)"/g)].map((m) => m[1]);

test("the edge function's building categories are the app's cost-per-SF keys", () => {
  const app = page.match(/const RS_MEANS_COST_PER_SF = \{([\s\S]*?)\};/);
  const fn = edge.match(/const BUILDING_CATEGORIES = \[([\s\S]*?)\];/);
  assert.ok(app && fn, "category list not found");
  const appKeys = [...app[1].matchAll(/"([^"]+)":/g)].map((m) => m[1]);
  assert.deepEqual(quoted(fn[1]), appKeys);
});

test("both prompts ask for buildingCategory and carry it in the schema", () => {
  assert.ok(page.includes('squareFootage, buildingCategory, projectType, constructionBudget): I review'), "app prompt rule");
  assert.ok(page.includes('\\"buildingCategory\\": null'), "app prompt schema");
  assert.ok(page.includes("Object.keys(RS_MEANS_COST_PER_SF).map("), "app prompt must list the categories from the constant");
  assert.ok(edge.includes("squareFootage, buildingCategory, projectType, constructionBudget): the PM"), "edge prompt rule");
  assert.ok(edge.includes('"buildingCategory": null'), "edge prompt schema");
  assert.ok(edge.includes("${BUILDING_CATEGORY_LIST}"), "edge prompt must list the categories");
});

test("the import preview offers the category and drops unknown values", () => {
  assert.ok(page.includes('add("buildingCategory", "Building category", cat || ""'), "buildRecordFields does not offer buildingCategory");
  assert.ok(page.includes("Object.keys(RS_MEANS_COST_PER_SF).find(t => t.toLowerCase() === wantedCat)"), "category must be matched against the known list");
});

test("facts for fields still on the new-project default start ticked", () => {
  // The defaults named in buildRecordFields must be the ones a new project gets.
  assert.ok(page.includes('buildingCategory: "Office",'), "new-project default building category changed");
  assert.ok(page.includes('projectType: "Type II New Construction",'), "new-project default project type changed");
  assert.ok(page.includes('"Sets the cost per SF in the fee calculator.", "Office");'), "building category default not passed to add()");
  assert.ok(page.includes('"Drives the fee curve and discipline percentages.", "Type II New Construction");'), "project type default not passed to add()");
  assert.ok(page.includes("const untouched = blank(current) || (dflt !== undefined && current === dflt);"), "pre-tick rule changed");
  assert.ok(page.includes("if (blank(proposed) || proposed === current) return;"), "a fact that already matches the record should not be listed");
});

test("both prompts ask for the people and dates, with the same rule", () => {
  // The rule is one sentence in two files; compare it with the page's string escapes removed.
  const pageRule = page.match(/"- People and dates for the project record \(([^\n]*?)\): I review these too, so report ([^\n]*)",\r?\n/);
  const edgeRule = edge.match(/- People and dates for the project record \(([^\n]*?)\): the PM reviews these too, so report ([^\n]*)\n/);
  assert.ok(pageRule && edgeRule, "rule not found in both prompts");
  assert.equal(pageRule[1], edgeRule[1]);
  assert.equal(pageRule[2].replace(/\\"/g, '"'), edgeRule[2]);
  for (const key of ["prime", "rfpReference", "rfpDate", "proposalDueDate", "anticipatedStartDate", "scheduleDates"]) {
    assert.ok(page.includes('\\"' + key + '\\": '), "app schema lacks " + key);
    assert.ok(edge.includes('"' + key + '": '), "edge schema lacks " + key);
  }
});

test("the import offers owner, prime, due date and start date, and only full dates", () => {
  assert.ok(page.includes('firm("owner", "Owner / agency", dp.owner);'));
  assert.ok(page.includes('firm("prime", "Prime", dp.prime);'));
  assert.ok(page.includes('add("rfpReference", "RFP / RFQ",'), "the RFP's name is not offered");
  assert.ok(page.includes('updateField("rfpReference", e.target.value)') && page.includes('updateField("rfpDate", e.target.value)'), "Overview lacks the RFP fields");
  assert.ok(page.includes('add("proposalDueDate", "Proposal due", due, project.proposalDueDate);'));
  assert.ok(page.includes('if (newStart) nextProject = projectWithRebuiltSchedule(nextProject, newStart);'), "a new start date must rebuild the schedule, not be written as a bare field");
  const src = page.match(/function rfpDate\(v\) \{[\s\S]*?\n  \}/);
  assert.ok(src, "rfpDate not found");
  const rfpDate = new Function(src[0].replace(/\r/g, "") + "; return rfpDate;")();
  assert.equal(rfpDate("2027-03-15"), "2027-03-15");
  for (const bad of ["", null, "March 2027", "2027-03", "2027-02-30", "2027-13-01", "1999-01-01", "03/15/2027", "TBD"]) {
    assert.equal(rfpDate(bad), "", String(bad));
  }
});

test("an RFP date that ends a phase pins it, and a rebuild keeps the pin", () => {
  assert.ok(page.includes('nextProject = projectWithSyncedPhaseEnd(nextProject, pe.id, pe.date);'), "phase ends must go through projectWithSyncedPhaseEnd");
  assert.ok(page.includes('if (!project.feeScheduleFinalized) {'), "phase ends are offered only before the fee schedule is locked");
  assert.ok(page.includes('endDate: ph.endDateManual && ph.endDate ? ph.endDate : edStr'), "buildSchedule must keep a pinned phase end");
});

test("buildSchedule: a pinned phase end survives, the other phases are unchanged", () => {
  const src = page.replace(/\r/g, "");
  const grab = (re) => { const m = src.match(re); assert.ok(m, "not found: " + re); return m[0]; };
  const code = [
    grab(/const PHASE_DURATIONS_WD = \{[^}]*\};/),
    grab(/function addWorkDays\([\s\S]*?\n\}/),
    grab(/function buildSchedule\([\s\S]*?\n\}/),
  ].join("\n");
  const buildSchedule = new Function(code + "; return buildSchedule;")();
  const phases = [
    { code: "SD", billable: true, fee: 10 },
    { code: "DD", billable: true, fee: 10 },
  ];
  const plain = buildSchedule("2027-03-01", phases);
  const pinned = buildSchedule("2027-03-01", [{ ...phases[0], endDate: "2027-05-14", endDateManual: true }, phases[1]]);
  assert.equal(pinned[0].endDate, "2027-05-14");
  assert.equal(pinned[0].startDate, plain[0].startDate);
  assert.deepEqual(pinned[1], plain[1]);
  assert.notEqual(plain[0].endDate, "2027-05-14");
});
