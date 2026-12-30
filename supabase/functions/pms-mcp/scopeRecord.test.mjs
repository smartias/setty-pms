// A scope reconstructed from the records: when it may be written, what is
// written, and how the comps facts are searched.
//   node --test supabase/functions/pms-mcp/scopeRecord.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  planScopeRecord, cleanScopeInput, scopeDescriptionHtml, compsRow, compsMatch, compsView, hasScope, scopeText,
  SCOPE_DESCRIPTION_HEADING, RECONSTRUCTED_MARK, SCOPE_SUMMARY_MAX, SERVICE_TYPES, SCOPE_RECORD_EMPTY_BELOW,
} from "./scopeRecord.ts";

const here = new URL(".", import.meta.url);
const read = (f) => readFileSync(new URL(f, here), "utf8");
const ctx = { date: "2026-12-30T15:00:00.000Z", by: "Sara Arias", id: "abc12345" };
const proj = () => ({
  id: "p1", name: "PS 123 Boiler Replacement", projectNumber: "SAPX250001.00", status: "In Progress",
  owner: "School Construction Authority - New York City", prime: "Some Architect", clientName: "Some Architect",
  projectCity: "Brooklyn", projectState: "NY", scopeContent: "", scopeLocked: false, scopeAuditLog: [],
  squareFootage: 0, manualConstructionCost: 0, buildingCategory: "K-12 School", manualSettyFee: 50000,
  phases: [{ code: "SD", fee: 1 }], feeAuditLog: [{ id: "x" }],
});
const input = () => ({
  summary: "Replacement of two steam boilers and the burner controls at a five-storey public school, with new breeching and a temporary boiler for the heating season. Setty provided mechanical and electrical design through construction.",
  serviceTypes: ["design", "construction-administration"], facilityType: "K-12 school", sizeSf: 92000.4,
  systems: ["steam boilers", "burner controls", "Steam Boilers"], disciplines: ["Mechanical", "Electrical"],
  constructionCost: 3200000, constructionCostNote: "estimate at 100% CD", completionDate: "2025-09",
  caseStudy: "Heating stayed on through the swap.", sources: ["RFP 24-118.pdf (Proposals folder)", "M-101, 100% CD set"],
  notOnFile: ["bid result"], confidence: "high",
});

test("a project with no scope gets the description, a lock and one audit entry", () => {
  const before = proj(), frozen = JSON.stringify(before);
  const r = planScopeRecord(before, input(), ctx);
  assert.equal(r.ok, true);
  assert.equal(JSON.stringify(before), frozen, "the record handed in is not changed");
  const p = r.project;
  assert.equal(p.scopeLocked, true);
  assert.equal(p.scopeContent, `<h2>${SCOPE_DESCRIPTION_HEADING}</h2>` + p.scopeDescription);
  assert.equal(p.scopeIncluded, "", "Included Services stays empty: nothing here knows what the fee covers");
  assert.equal(p.scopeAuditLog.length, 1);
  assert.equal(p.scopeAuditLog[0].action, "locked", "the page shows any other action as Unlocked");
  assert.equal(p.scopeAuditLog[0].user, "Sara Arias");
  assert.match(p.scopeAuditLog[0].note, /Reconstructed from the project records/);
  assert.ok(hasScope(p));
});

test("the text opens by saying it is reconstructed and not the contract scope, and lists its sources", () => {
  const p = planScopeRecord(proj(), input(), ctx).project;
  const text = scopeText(p.scopeDescription);
  assert.ok(text.startsWith(RECONSTRUCTED_MARK));
  assert.match(text, /NOT the contract scope/);
  assert.match(text, /92,000 SF/);
  assert.match(text, /\$3,200,000 · estimate at 100% CD/);
  assert.match(text, /Sources: RFP 24-118\.pdf/);
  assert.match(text, /Not found on file: bid result/);
});

test("no fee field moves: square footage, construction cost, fee, phases and the fee audit log are as they were", () => {
  const before = proj();
  const p = planScopeRecord(before, input(), ctx).project;
  for (const k of ["squareFootage", "manualConstructionCost", "buildingCategory", "manualSettyFee", "phases", "feeAuditLog", "projectCity", "owner", "status"]) {
    assert.deepEqual(p[k], before[k], k);
  }
});

test("a person's scope, a lock, a finalized proposal and a proposal being written are all refused", () => {
  const cases = [
    { scopeContent: "<p>" + "Mechanical design for the gym. ".repeat(3) + "</p>" },
    { scopeLocked: true },
    { proposalFinalized: { at: "2026-01-01" } },
    { status: "Proposal Due" },
  ];
  for (const c of cases) {
    const r = planScopeRecord({ ...proj(), ...c }, input(), ctx);
    assert.equal(r.ok, false, JSON.stringify(c));
    assert.match(r.error, /Nothing was written/);
  }
  assert.equal(planScopeRecord({ ...proj(), status: "Proposal Submitted" }, input(), ctx).ok, true);
  assert.equal(planScopeRecord({ ...proj(), scopeContent: "<p>&nbsp;</p><p> </p>" }, input(), ctx).ok, true, "empty markup is no scope");
  assert.equal(hasScope({ scopeContent: "x".repeat(SCOPE_RECORD_EMPTY_BELOW) }), true);
});

test("the input is checked: summary length, sources, service type, confidence and date shapes", () => {
  const bad = (patch, re) => { const r = cleanScopeInput({ ...input(), ...patch }, proj()); assert.equal(r.ok, false, JSON.stringify(patch)); assert.match(r.error, re); };
  bad({ summary: "Boilers." }, /too short/);
  bad({ summary: "x".repeat(SCOPE_SUMMARY_MAX + 1) }, /limit/);
  bad({ sources: [] }, /No sources/);
  bad({ serviceTypes: ["designing"] }, /Unknown service type/);
  bad({ serviceTypes: [] }, /serviceTypes/);
  bad({ confidence: "sure" }, /confidence/);
  bad({ completionDate: "Fall 2025" }, /completionDate/);
  const ok = cleanScopeInput(input(), proj());
  assert.equal(ok.ok, true);
  assert.equal(ok.facts.sizeSf, 92000);
  assert.deepEqual(ok.facts.systems, ["steam boilers", "burner controls"], "the same system twice is kept once");
  assert.equal(ok.facts.agency, "School Construction Authority - New York City", "agency comes from the record when not given");
  assert.equal(ok.facts.city, "Brooklyn");
});

test("text from a document cannot put markup in the page", () => {
  const c = cleanScopeInput({ ...input(), caseStudy: "<img src=x onerror=alert(1)> & more", sources: ["<script>x</script>"] }, proj());
  const html = scopeDescriptionHtml(c.summary, c.facts, ctx);
  assert.ok(!/<img|<script/i.test(html));
  assert.match(html, /&lt;img/);
});

test("the heading is the one the page gives the Project Description box", () => {
  const page = readFileSync(new URL("../../../SettyPMS.html", here), "utf8");
  const m = page.match(/key: "description", field: "scopeDescription", label: "Project Description", heading: "([^"]+)"/);
  assert.ok(m, "SCOPE_SECTIONS still defines the description box");
  assert.equal(m[1], SCOPE_DESCRIPTION_HEADING);
  assert.match(page, /html \+= "<h2>" \+ s\.heading \+ "<\/h2>" \+ body;/, "composeScopeHtml still writes <h2>heading</h2>body");
});

test("comps search: every filter given must hold, and a cost or size limit leaves out a row with no figure", () => {
  const r = planScopeRecord(proj(), input(), ctx);
  const row = compsRow(r.project, "NY", "recorded", r.summary, r.facts, "sara.arias@setty.com", ctx.date);
  assert.equal(row.construction_cost, 3200000);
  assert.equal(row.size_sf, 92000);
  assert.equal(compsMatch(row, {}), true);
  assert.equal(compsMatch(row, { query: "boiler brooklyn" }), true);
  assert.equal(compsMatch(row, { query: "chiller" }), false);
  assert.equal(compsMatch(row, { facilityType: "school", serviceType: "design", agency: "school construction", system: "burner", state: "ny", team: "ny" }), true);
  assert.equal(compsMatch(row, { serviceType: "study" }), false);
  assert.equal(compsMatch(row, { minCost: 2000000, maxCost: 4000000, minSf: 50000 }), true);
  assert.equal(compsMatch(row, { minCost: 5000000 }), false);
  assert.equal(compsMatch({ ...row, construction_cost: null }, { maxCost: 5000000 }), false);
  assert.equal(compsMatch({ ...row, status: "insufficient" }, {}), false);
  const v = compsView(row);
  assert.equal(v.projectNumber, "SAPX250001.00");
  assert.deepEqual(v.typeOfWork, ["Design", "Construction administration"]);
  assert.ok(!("sizeNote" in v), "empty facts are left out");
});

test("the three tools are registered, the write is fenced like the other writes, and the migration matches", () => {
  const src = read("./index.ts");
  for (const t of ["list_projects_missing_scope", "save_scope_record", "search_project_comps"]) assert.ok(src.includes(`mcp.tool("${t}"`), t);
  const at = src.indexOf('mcp.tool("save_scope_record"');
  const body = src.slice(at, src.indexOf('mcp.tool("search_project_comps"'));
  assert.match(body, /c\.kind !== "user"/);
  assert.match(body, /capFor\(caps, "projects\.edit", pn\)/);
  assert.match(body, /updateProjectRecord\(pid/);
  const sql = readFileSync(new URL("../../migrations/20261230100000_pms_project_comps.sql", here), "utf8");
  assert.match(sql, /create table if not exists public\.pms_project_comps/);
  assert.match(sql, /status in \('recorded', 'insufficient'\)/);
  assert.match(sql, /function public\.pms_projects_missing_scope\(\)/);
  assert.match(sql, new RegExp(`< ${SCOPE_RECORD_EMPTY_BELOW}\\b`), "the SQL and the rule agree on what an empty scope is");
  assert.ok(SERVICE_TYPES.length >= 6);
});
