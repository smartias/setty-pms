// readinessCheck.js: the "Run a Readiness check" button on the Schedule tab.
//
//   node --test readinessCheck.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const R = createRequire(import.meta.url)("./readinessCheck.js");
const pms = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const connector = readFileSync(new URL("./supabase/functions/pms-mcp/index.ts", import.meta.url), "utf8");

test("the phase comes from the deliverable's name", () => {
  const cases = { "Schematic Design": "SD", "Design Development": "DD", "100% CD": "CD", "100%CD": "CD", "Bid Phase": "CD",
    "Construction Administration": "CA", "B, C, D – Discovery, SD/DD": "SD,DD", "Mobilization": "", "Site Visit": "" };
  for (const [name, want] of Object.entries(cases)) assert.equal(R.phases(name).join(), want, name);
});

test("a reused phase code never picks the list", () => {
  assert.match(R.prompt({ projectNumber: "X" }, { name: "100% CD", phase: "DD" }), /phase CD,/);
  const t = R.prompt({ projectNumber: "X" }, { name: "Mobilization", phase: "SD" });
  assert.doesNotMatch(t, /, phase SD/);
  assert.match(t, /tell me which you used/);
});

test("offered on open work only", () => {
  assert.equal(R.offered({ name: "DD", pctComplete: 99 }), true);
  assert.equal(R.offered({ name: "DD" }), true);
  assert.equal(R.offered({ name: "DD", pctComplete: 100 }), false);
  assert.equal(R.offered({ name: "DD", cancelled: true }), false);
  assert.equal(R.offered({ name: "  " }), false);
});

test("the request names the project, deliverable and date, and only reads", () => {
  const t = R.prompt({ projectNumber: "SAPX1.00", name: "Library" }, { name: "50% DD", dueDate: "2027-02-01", pctComplete: 40 });
  assert.match(t, /SAPX1\.00 \(Library\)/);
  assert.match(t, /"50% DD", due 2027-02-01, 40% complete/);
  assert.match(t, /never "not done"/);
  assert.match(t, /Do not create, save or send anything/);
  assert.match(R.prompt({ name: "Pursuit" }, { name: "SD" }), /project Pursuit with .*no due date set/);
  assert.ok(encodeURIComponent(t).length < 14000, "fits in a claude.ai link");
});

test("every connector tool it names exists", () => {
  const t = R.prompt({ name: "x" }, { name: "DD" });
  const tools = new Set(t.match(/\b(?:get|list|search|find|read)_[a-z_]+/g));
  assert.ok(tools.size > 8);
  for (const name of tools) assert.ok(connector.includes('"' + name + '"'), name);
});

test("the Schedule tab loads this version and shows the button per row", () => {
  assert.ok(pms.includes('src="readinessCheck.js?v=' + R.VERSION + '"'));
  assert.equal(pms.split("Run a Readiness check</Btn>").length - 1, 1);
  assert.ok(pms.includes("ReadinessCheck.offered(m)"));
});
