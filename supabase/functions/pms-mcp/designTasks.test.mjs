import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { designTaskPhase, designTaskDiscipline, shapeDesignTasks, DESIGN_TASKS_NOTE } from "./designTasks.ts";

const here = new URL(".", import.meta.url);
const src = readFileSync(new URL("index.ts", here), "utf8");
const sql = readFileSync(new URL("../../migrations/20261229120000_pms_design_tasks.sql", here), "utf8");
const seed = [...sql.matchAll(/^\('(dt-[a-z]+-(\d)[a-z])','([^']+)','([^']+)','(\d[A-Z])',(\d+),/gm)]
  .map((m) => ({ id: m[1], group: m[2], discipline: m[3], phase: m[4], code: m[5] }));

test("the seed holds every row of the five exports, once", () => {
  const count = {};
  for (const r of seed) count[r.discipline] = (count[r.discipline] || 0) + 1;
  assert.deepEqual(count, { "Project Management": 19, Mechanical: 53, Electrical: 36, Plumbing: 38, "Fire Protection": 23 });
  assert.equal(new Set(seed.map((r) => r.id)).size, seed.length);
  const phaseOf = { 1: "SD", 2: "DD", 3: "CD", 4: "CA" };
  for (const r of seed) assert.equal(r.phase, r.discipline === "Project Management" ? "Start-up" : phaseOf[r.group], r.id);
  assert.doesNotMatch(sql.slice(sql.indexOf("insert into")), /&nbsp;|\n\? /);
});

test("phase and discipline are read from the way people say them", () => {
  for (const [said, want] of [["100% CD Submission", "CD"], ["50% DDs", "DD"], ["Schematic Design", "SD"], ["Permit", "CD"],
    ["construction documents", "CD"], ["Construction Administration", "CA"], ["design development", "DD"], ["kickoff", "Start-up"], ["lunch", null]]) {
    assert.equal(designTaskPhase(said), want, said);
  }
  for (const [said, want] of [["HVAC", "Mechanical"], ["FP", "Fire Protection"], ["Fire Alarm", "Electrical"], ["P", "Plumbing"],
    ["PM", "Project Management"], ["Electrical", "Electrical"], ["Telecom", null]]) {
    assert.equal(designTaskDiscipline(said), want, said);
  }
});

const rows = [
  { task_id: "dt-e-2b", discipline: "Electrical", phase: "DD", code: "2B", title: "Load Letter", task: "Submit load letter application", responsibility: "Lead Engineer" },
  { task_id: "dt-e-4b", discipline: "Electrical", phase: "CA", code: "4B", title: null, task: "Answer RFIs", responsibility: "Lead Engineer" },
  { task_id: "dt-m-2c", discipline: "Mechanical", phase: "DD", code: "2C", title: "Load Calculations", task: "Perform calculations", responsibility: "" },
];

test("filters group by discipline and phase, and a miss says why", () => {
  const dd = shapeDesignTasks(rows, { phase: "DD" });
  assert.equal(dd.tasks, 2);
  assert.deepEqual(dd.groups.map((g) => g.discipline), ["Electrical", "Mechanical"]);
  assert.equal(dd.note, DESIGN_TASKS_NOTE);
  assert.equal(shapeDesignTasks(rows, { query: "load letter" }).groups[0].tasks[0].id, "dt-e-2b");
  assert.match(shapeDesignTasks(rows, { discipline: "Telecom" }).reason, /no design task list for "Telecom"/);
  assert.match(shapeDesignTasks(rows, { phase: "lunch" }).reason, /not a phase/);
  assert.equal(shapeDesignTasks(rows, { discipline: "M", phase: "CA" }).tasks, 0);
});

test("the tool is registered once, reads enabled rows, and never claims a task was not done", () => {
  assert.equal(src.split('mcp.tool("get_design_tasks"').length - 1, 1);
  assert.ok(src.includes('"pms_design_tasks?select=task_id,discipline,phase,code,title,task,responsibility&enabled=eq.true&order='));
  assert.match(DESIGN_TASKS_NOTE, /never 'not done'/);
  assert.match(sql, /using \(is_pms_admin\(\)\) with check \(is_pms_admin\(\)\)/);
});
