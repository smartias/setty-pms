// Related Projects in project-scoped searches (relatedSearch.ts).
import { strict as assert } from "node:assert";
import test from "node:test";

import { makeWithRelated, parseToolResult, mergedRelatedNote, RELATED_MAX_SIBLINGS } from "./relatedSearch.ts";

const asText = (data) => ({ content: [{ type: "text", text: JSON.stringify(data, null, 2) }] });
const P = {
  a: { id: "a", projectNumber: "SAPX1.00", name: "Task 1", relatedGroup: "Bush Terminal", relatedRole: "Task 1" },
  b: { id: "b", projectNumber: "SAPX1.01", name: "Task 2", relatedGroup: "bush terminal ", relatedRole: "" },
  c: { id: "c", projectNumber: "", name: "Task 3 pursuit", relatedGroup: "Bush Terminal" },
  z: { id: "z", projectNumber: "SAPX9.00", name: "Alone", relatedGroup: "" },
};
const norm = (s) => String(s || "").trim().toLowerCase();
const deps = {
  resolveProjectId: async (x) => Object.values(P).find((p) => p.id === x || p.projectNumber === x || p.name === x)?.id ?? null,
  getProjectById: async (id) => P[id] ?? null,
  siblingProjectsOf: async (p) => norm(p.relatedGroup) ? Object.values(P).filter((x) => x.id !== p.id && norm(x.relatedGroup) === norm(p.relatedGroup)) : [],
  asText,
};
const withRelated = makeWithRelated(deps);
// A stand-in tool: lists the milestones of one project.
const calls = [];
const base = async ({ projectNumber, includeCompleted }) => {
  calls.push({ projectNumber, includeCompleted });
  const pid = await deps.resolveProjectId(projectNumber);
  if (!pid) return asText({ error: `No project matching "${projectNumber}"` });
  if (pid === "c") throw new Error("drive unreachable");
  return asText({ project: P[pid].projectNumber, count: 1, milestones: [{ name: "DD for " + pid }] });
};
const tool = withRelated(base, { what: "milestones" });

test("a project with siblings gets each sibling's answer, labelled, and its own answer unchanged", async () => {
  calls.length = 0;
  const out = parseToolResult(await tool({ projectNumber: "SAPX1.00", includeCompleted: false }));
  assert.equal(out.project, "SAPX1.00");
  assert.deepEqual(out.milestones, [{ name: "DD for a" }]);
  assert.equal(out.relatedProjects.included, true);
  assert.equal(out.relatedProjects.group, "Bush Terminal");
  const [b, c] = out.relatedProjects.results;
  assert.equal(b.project, "SAPX1.01");
  assert.deepEqual(b.milestones, [{ name: "DD for b" }]);
  assert.match(out.relatedProjects.note, /SAPX1\.01 \(Task 2\)/);
  // The caller's other arguments reach the siblings; siblings are looked up by row id.
  assert.deepEqual(calls.slice(1).map((x) => x.projectNumber).sort(), ["b", "c"]);
  assert.ok(calls.every((x) => x.includeCompleted === false));
  // A sibling that fails is a row, not a failed call; one with no number is named.
  assert.equal(c.project, "Task 3 pursuit");
  assert.match(c.error, /drive unreachable/);
});

test("includeRelated: false reads only the named project and says the siblings were left out", async () => {
  calls.length = 0;
  const out = parseToolResult(await tool({ projectNumber: "SAPX1.00", includeRelated: false }));
  assert.equal(calls.length, 1);
  assert.equal(out.relatedProjects.included, false);
  assert.equal(out.relatedProjects.results, undefined);
  assert.match(out.relatedProjects.note, /NOT included \(includeRelated: false\)/);
});

test("a project in no group, an unknown project and a missing argument come back untouched", async () => {
  for (const args of [{ projectNumber: "SAPX9.00" }, { projectNumber: "nope" }, {}]) {
    const direct = await base(args.projectNumber ? args : { projectNumber: "nope" });
    const out = await tool(args.projectNumber ? args : { projectNumber: "nope" });
    assert.deepEqual(out, direct);
    assert.equal(parseToolResult(out).relatedProjects, undefined);
  }
});

test("a tool can decline the siblings for a call, with the reason", async () => {
  const t = withRelated(base, {
    what: "drawing hits",
    siblingArgs: (a) => (a.subfolder ? null : { ...a, maxFilesToIndex: 0 }),
    skipReason: () => "subfolder names a folder of the named project",
  });
  calls.length = 0;
  const skipped = parseToolResult(await t({ projectNumber: "SAPX1.00", subfolder: "Outgoing/x" }));
  assert.equal(calls.length, 1);
  assert.match(skipped.relatedProjects.note, /NOT included: subfolder names a folder of the named project/);
  const ran = parseToolResult(await t({ projectNumber: "SAPX1.00" }));
  assert.equal(ran.relatedProjects.included, true);
});

test("a lookup failure costs nothing: the named project's answer is returned as it was", async () => {
  const broken = makeWithRelated({ ...deps, siblingProjectsOf: async () => { throw new Error("db down"); } });
  const t = broken(base, { what: "milestones" });
  assert.deepEqual(await t({ projectNumber: "SAPX1.00" }), await base({ projectNumber: "SAPX1.00" }));
});

test("answers that are not one JSON object are passed through (images, plain text)", async () => {
  const img = async () => ({ content: [{ type: "image", data: "x" }, { type: "text", text: "{}" }] });
  const t = withRelated(img, { what: "photos" });
  assert.deepEqual(await t({ projectNumber: "SAPX1.00" }), await img());
  assert.equal(parseToolResult({ content: [{ type: "text", text: "[1,2]" }] }), null);
  assert.equal(parseToolResult({ content: [{ type: "text", text: "not json" }] }), null);
});

test("a large group is read up to the cap, and the note says so", async () => {
  const many = Array.from({ length: RELATED_MAX_SIBLINGS + 3 }, (_, i) => ({ id: "s" + i, projectNumber: "N" + i, name: "S" + i, relatedGroup: "G" }));
  const d = { ...deps, resolveProjectId: async () => "a", getProjectById: async () => ({ ...P.a, relatedGroup: "G" }), siblingProjectsOf: async () => many };
  const t = makeWithRelated(d)(async ({ projectNumber }) => asText({ project: projectNumber, count: 0 }), { what: "rows" });
  const out = parseToolResult(await t({ projectNumber: "SAPX1.00" }));
  assert.equal(out.relatedProjects.results.length, RELATED_MAX_SIBLINGS);
  assert.match(out.relatedProjects.note, new RegExp(`first ${RELATED_MAX_SIBLINGS} of ${many.length}`));
});

test("the merged-list note names the siblings either way, and is absent with none", () => {
  assert.equal(mergedRelatedNote("G", [], true, "notes"), null);
  assert.match(mergedRelatedNote("G", [P.b], true, "notes"), /Includes notes from sibling project\(s\) SAPX1\.01 \(Task 2\)/);
  assert.match(mergedRelatedNote("G", [P.b], false, "notes"), /Their notes are NOT included/);
});

test("a drive-folder sibling with no Related Projects group is read, and the note says what it is", async () => {
  const host = { id: "h", projectNumber: "SAPX7.00", name: "Base" };
  const pkg = { id: "k", projectNumber: "SAPX7.01", name: "Package A", relatedGroup: "", driveNumber: "SAPX7.00" };
  const wr = makeWithRelated({
    resolveProjectId: async (x) => (x === "SAPX7.01" || x === "k" ? "k" : x === "h" ? "h" : null),
    getProjectById: async (id) => (id === "k" ? pkg : id === "h" ? host : null),
    siblingProjectsOf: async (p) => (p.id === "k" ? [host] : []),
    asText,
  });
  const t = wr(async ({ projectNumber }) => asText({ project: projectNumber, count: projectNumber === "h" ? 3 : 0 }), { what: "drawing hits" });
  const out = parseToolResult(await t({ projectNumber: "SAPX7.01" }));
  assert.equal(out.count, 0, "the named project's own answer is unchanged");
  assert.equal(out.relatedProjects.results[0].project, "SAPX7.00");
  assert.equal(out.relatedProjects.results[0].count, 3);
  assert.match(out.relatedProjects.note, /network drive files are filed in the folder of SAPX7\.00/);
  assert.doesNotMatch(out.relatedProjects.note, /Related Projects group ""/);
});
