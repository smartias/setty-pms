// termContractRates.js: a term contract's hourly rates and its task orders.
//
//   node --test termContractRates.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const R = require("./termContractRates.js");
const pms = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8").replace(/\r\n/g, "\n");

const list = (from, pm, over = {}) => ({ id: "l" + from, from, note: "", sheetUrl: "", rates: [{ role: "Project Manager", rate: pm }], ...over });
const tc = (over = {}) => ({ id: "t1", name: "SCA IDIQ", rateLists: [list("2026-07-01", 210), list("2025-07-01", 200), list("2027-07-01", 220)], ...over });
const order = (over = {}) => ({ isTaskOrder: true, taskOrderTermContractId: "t1", hourlyRates: [{ role: "Project Manager", rate: 223 }], ...over });
const pmRate = (p, day, proposal) => R.ratesOf(p, [tc()], day, proposal)?.[0].rate;

test("the list in force is the newest one that has started", () => {
  assert.equal(R.listOn(tc(), "2025-06-30"), null);
  assert.equal(R.listOn(tc(), "2025-07-01").rates[0].rate, 200);
  assert.equal(R.listOn(tc(), "2026-12-29").rates[0].rate, 210);
  assert.equal(R.nextList(tc(), "2026-12-29").from, "2027-07-01");
  assert.equal(R.listOn({ rateLists: [list("", 190), list("2026-01-01", 200)] }, "2020-01-01").rates[0].rate, 190);
});

test("a list with no usable row does not count", () => {
  assert.equal(R.lists({ rateLists: [list("", 0), { id: "x", from: "", rates: [{ role: "", rate: 5 }] }] }).length, 0);
  assert.equal(R.lists({}).length, 0);
});

test("an awarded task order moves to the new rates on their start date", () => {
  assert.equal(pmRate(order({ status: "In Progress" }), "2026-12-29"), 210);
  assert.equal(pmRate(order({ status: "In Progress" }), "2027-07-01"), 220);
});

test("what does not move: own rates, a finalized proposal, a job that is no task order", () => {
  assert.equal(pmRate(order({ ratesOwn: true }), "2027-07-01"), 223);
  assert.equal(pmRate(order({ isTaskOrder: false }), "2027-07-01"), 223);
  const fin = order({ proposalFinalized: { hourlyRates: [{ role: "Project Manager", rate: 210 }] } });
  assert.equal(pmRate(fin, "2027-07-01", true), 210);
  assert.equal(pmRate(fin, "2027-07-01"), 220);
});

test("no contract rates: the project's own, else null for Setty's standard", () => {
  assert.equal(R.ratesOf(order(), [{ id: "t1" }], "2026-12-29")[0].rate, 223);
  assert.equal(R.ratesOf(order({ hourlyRates: [] }), [], "2026-12-29"), null);
});

test("an escalation is a new list and leaves the old one alone", () => {
  const old = list("2026-07-01", 221.61), next = R.escalate(old, 3, "2027-07-01", "n");
  assert.equal(next.rates[0].rate, 228.26);
  assert.equal(next.from, "2027-07-01");
  assert.equal(old.rates[0].rate, 221.61);
});

test("base pay, overhead and profit give the billed rate (the MWAA form)", () => {
  const out = R.load([{ role: "Project Manager", rate: "$78.10" }, { role: "Blank", rate: "" }], 159.59, 10);
  assert.equal(Math.round(out[0].rate), 223);
  assert.equal(out[1].rate, "");
});

test("rows pasted from Excel or typed", () => {
  const { rates, skipped } = R.parse("Role\tRate\nPrincipal\t\t\t$117.67\t$-\nSr. Engineer, MEP\t1,212.50\nProject Manager: $223.00/hr\nDesigner 156\nPM\t40\t223\nPE 2\t183");
  assert.deepEqual(rates, [
    { role: "Principal", rate: 117.67 }, { role: "Sr. Engineer, MEP", rate: 1212.5 },
    { role: "Project Manager", rate: 223 }, { role: "Designer", rate: 156 }, { role: "PE 2", rate: 183 },
  ]);
  assert.deepEqual(skipped, ["Role  Rate", "PM  40  223"]);
});

test("the yearly reminder: 30 days ahead, cleared by the next list, off by default", () => {
  const y = over => ({ rateEscalation: "yearly", rateLists: [list("2026-01-15", 200)], ...over });
  assert.deepEqual(R.escalationDue(y(), "2026-12-29"), { date: "2027-01-15", due: true });
  assert.equal(R.escalationDue(y(), "2026-12-01").due, false);
  assert.equal(R.escalationDue(y({ rateLists: [list("2026-01-15", 200), list("2027-01-15", 206)] }), "2026-12-29").due, false);
  assert.equal(R.escalationDue(y({ rateEscalation: "" }), "2026-12-29"), null);
  assert.equal(R.escalationDue(y({ expirationDate: "2026-12-31" }), "2026-12-29"), null);
  assert.equal(R.escalationDue(y({ rateLists: [list("", 200)] }), "2026-12-29"), null);
});

test("the page filter finds contracts with no rates", () => {
  assert.equal(R.inFilter({}, "missing", "2026-12-29"), true);
  assert.equal(R.inFilter(tc(), "missing", "2026-12-29"), false);
  assert.equal(R.inFilter({}, "all", "2026-12-29"), true);
});

test("saving drops blank rows and keeps numbers; two lists cannot start together", () => {
  const c = R.clean({ rateLists: [{ id: "a", from: "", rates: [{ role: " PM ", rate: "210.50" }, { role: "", rate: "" }] }, { id: "b", from: "", rates: [] }] });
  assert.deepEqual(c.rateLists, [{ id: "a", from: "", note: "", sheetUrl: "", rates: [{ role: "PM", rate: 210.5 }] }]);
  assert.match(R.problem({ rateLists: [list("2026-01-01", 1), list("2026-01-01", 2)] }), /same start/);
  assert.equal(R.problem(tc()), "");
});

test("the page loads this version and asks the one rule everywhere", () => {
  assert.ok(pms.includes(`termContractRates.js?v=${R.VERSION}"`));
  // Every "project rates, else the standard" fallback goes through projectRates.
  assert.doesNotMatch(pms, /hourlyRates : HOURLY_RATES_DEFAULT\b/);
  assert.equal((pms.match(/\|\| HOURLY_RATES_DEFAULT\b/g) || []).length, 1);
});
