import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { unreadDrawingsOf, makeWithUnreadDrawings, unreadQuery } from "./unreadDrawings.ts";
import { makeWithRelated, makeWithDriveFolderProject } from "./relatedSearch.ts";

const row = (o) => ({ file_name: "A.pdf", folder_path: "Outgoing/x", status: "done", attempts: 0, size_bytes: 10, error: null, ...o });
const of = (rows) => unreadDrawingsOf(rows, 3, 100);

test("skipped pages, given-up and oversized files are named; the rest are not", () => {
  const r = of([
    row({ error: "skipped pages 2, 5 (too heavy to read here)" }),
    row({ file_name: "B.pdf", status: "pending", attempts: 3 }),
    row({ file_name: "C.pdf", status: "skipped", size_bytes: 101 }),
    row({ file_name: "read.pdf" }),
    row({ file_name: "queued.pdf", status: "pending", attempts: 1 }),
    row({ file_name: "old-cap.pdf", status: "skipped", size_bytes: 50 }),
  ]);
  assert.deepEqual(r.files.map((f) => [f.file, f.notRead]), [["A.pdf", "pages 2, 5"], ["B.pdf", "the whole file"], ["C.pdf", "the whole file (too large)"]]);
  assert.match(r.tellThePerson, /Tell the person/);
  assert.equal(of([row({})]), null);
  const many = of(Array.from({ length: 20 }, () => row({ status: "failed", attempts: 3 })));
  assert.equal(many.files.length, 15); assert.equal(many.more, 5); assert.equal(many.count, 20);
});

test("the wrapper adds the list to a good answer and leaves errors alone", async () => {
  let asked = "";
  const wrap = makeWithUnreadDrawings({
    resolveProjectId: async () => 1, getProjectById: async () => ({ projectNumber: "SAPX1.00 " }),
    read: async (q) => { asked = q; return [row({ status: "failed", attempts: 3 })]; }, maxAttempts: 3, maxBytes: 100,
  });
  const say = (d) => wrap(async () => ({ content: [{ type: "text", text: JSON.stringify(d) }] }))({ projectNumber: "x" });
  const good = JSON.parse((await say({ matches: [] })).content[0].text);
  assert.equal(good.unreadDrawings.count, 1);
  assert.deepEqual(good.matches, []);
  assert.equal(asked, unreadQuery("sapx1.00", 3, 100));
  assert.equal(JSON.parse((await say({ error: "no" })).content[0].text).unreadDrawings, undefined);
  const broken = makeWithUnreadDrawings({ resolveProjectId: async () => { throw new Error("down"); }, getProjectById: async () => null, read: async () => [], maxAttempts: 3, maxBytes: 100 });
  const kept = await broken(async () => ({ content: [{ type: "text", text: "{}" }] }))({});
  assert.equal(kept.content[0].text, "{}");
});

test("every tool that answers from the drawing index says what was not read", () => {
  const index = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  for (const name of ["search_drawings", "find_equipment", "read_drawing_schedule", "check_tag_schedule_coverage", "check_deferred_decisions", "check_controls_coverage", "check_revision_carried"]) {
    const at = index.indexOf(`mcp.tool("${name}", {`);
    const next = index.indexOf("mcp.tool(", at + 10);
    // Inside the related / drive-folder wrappers, so each project searched says its own.
    assert.match(index.slice(at, next), /handler: (with(RelatedDrawings|DriveFolderProject)\()?withUnreadDrawings\(/, name);
  }
});

test("the PMS list asks by the same rule, behind the project's view permission", () => {
  const sql = readFileSync(new URL("../../migrations/20261231200000_project_unread_drawings.sql", import.meta.url), "utf8");
  assert.match(sql, /security definer/);
  assert.match(sql, /pms_has_cap\('projects\.view', p_project_number\)/);
  assert.match(sql, /attempts >= 3/);
  assert.match(sql, /419430400/);
  assert.match(sql, /skipped pages\? /);
  assert.match(sql, /revoke all on function public\.pms_project_unread_drawings\(text\) from public, anon;/);
  const page = readFileSync(new URL("../../../SettyPMS.html", import.meta.url), "utf8");
  assert.ok(page.includes("/rest/v1/rpc/pms_project_unread_drawings"));
  assert.ok(page.includes("<UnreadDrawingsField "));
});

// Project 1 asks; project 2 is its sibling and drive-folder host. Each has its own unread file.
const asText = (d) => ({ content: [{ type: "text", text: JSON.stringify(d) }] });
const projects = { 1: { id: "1", projectNumber: "A.00" }, 2: { id: "2", projectNumber: "B.00" } };
const lookups = { resolveProjectId: async (x) => String(x), getProjectById: async (id) => projects[id] };
const unreadWrap = makeWithUnreadDrawings({ ...lookups, maxAttempts: 3, maxBytes: 100,
  read: async (q) => [row({ file_name: q.includes("eq.a.00") ? "a.pdf" : "b.pdf", status: "failed", attempts: 3 })] });
const parsed = (r) => JSON.parse(r.content[0].text);

test("a related project's unread files are named under its own answer", async () => {
  const wrap = makeWithRelated({ ...lookups, asText, siblingProjectsOf: async () => [projects[2]] });
  const run = wrap(unreadWrap(async (a) => asText({ project: a.projectNumber, matches: [] })), { what: "hits" });
  const out = parsed(await run({ projectNumber: "1" }));
  assert.equal(out.unreadDrawings.files[0].file, "a.pdf");
  assert.equal(out.relatedProjects.results[0].unreadDrawings.files[0].file, "b.pdf");
});

test("a sheet not found still says what was not read, here and in the drive folder's project", async () => {
  const wrap = makeWithDriveFolderProject({ ...lookups, driveFolderProjectOf: async () => projects[2] });
  const miss = wrap(unreadWrap(async (a) => asText({ project: a.projectNumber, error: "No sheet" })), { what: "sheet" });
  const out = parsed(await miss({ projectNumber: "1" }));
  assert.equal(out.unreadDrawings.files[0].file, "a.pdf");
  assert.equal(out.driveFolderProjectUnreadDrawings.project, "B.00");
  assert.equal(out.driveFolderProjectUnreadDrawings.files[0].file, "b.pdf");
  const found = wrap(unreadWrap(async (a) => asText(a.projectNumber === "1" ? { project: "A.00", error: "No sheet" } : { project: "B.00", sheet: "E1" })), { what: "sheet" });
  assert.equal(parsed(await found({ projectNumber: "1" })).unreadDrawings.files[0].file, "b.pdf");
});
