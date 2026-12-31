// The connector's two portfolio reads go through database functions that
// unpack each project document once (migration 20261223140000). The function
// must return exactly the columns the old PostgREST projection did, or the
// row mapping in getProjectsUnfiltered silently loses a field.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const here = new URL(".", import.meta.url);
const index = readFileSync(new URL("index.ts", here), "utf8");
const migDir = new URL("../../migrations/", here);
// The newest migration that defines the wide read (a new column means a new file).
const migName = readdirSync(migDir).sort().filter((f) =>
  /function public\.pms_projects_slim\(\)\s*\n?returns table/.test(readFileSync(new URL(f, migDir), "utf8"))).at(-1);
const sql = readFileSync(new URL(migName, migDir), "utf8");

const returnsOf = (fn) => {
  const m = sql.match(new RegExp(`function public\\.${fn}\\(\\)\\s*returns table \\(([\\s\\S]*?)\\)\\s*language`));
  assert.ok(m, `${fn} not found in the migration`);
  return m[1].split(",").map((c) => c.trim().split(/\s+/)[0].replace(/"/g, "")).filter(Boolean);
};
const aliasesOf = (projection) =>
  projection.split(",").map((c) => c.trim()).filter(Boolean).map((c) => c.split(":")[0]);

test("pms_projects_slim returns the columns of the SLIM projection, in order", () => {
  const block = index.match(/const SLIM = ([\s\S]*?);\n\s*const rows = await sbGetAllRpcOr\("pms_projects_slim"/);
  assert.ok(block, "SLIM projection not found next to its sbGetAllRpcOr call");
  const slim = [...block[1].matchAll(/"([^"]*)"/g)].map((m) => m[1]).join("");
  assert.deepEqual(returnsOf("pms_projects_slim"), aliasesOf(slim));
});

test("pms_project_refs returns the columns of the fallback projection", () => {
  const m = index.match(/sbGetAllRpcOr\("pms_project_refs", "pms_projects\?select=([^&]*)&/);
  assert.ok(m, "pms_project_refs call not found");
  assert.deepEqual(returnsOf("pms_project_refs"), aliasesOf(m[1]));
});

test("both functions unpack the document once and are for the service role only", () => {
  assert.equal((sql.match(/jsonb_to_record\(p\.project\)/g) || []).length, 2);
  assert.doesNotMatch(sql.replace(/^--.*$/gm, ""), /project\s*->>?\s*'/);
  for (const fn of ["pms_projects_slim", "pms_project_refs"]) {
    assert.match(sql, new RegExp(`revoke all on function public\\.${fn}\\(\\) from public, anon, authenticated`));
    assert.match(sql, new RegExp(`grant execute on function public\\.${fn}\\(\\) to service_role`));
  }
});

test("only a missing function falls back to the per-field read", () => {
  const fn = index.match(/async function sbGetAllRpcOr[\s\S]*?\n}\n/)[0];
  assert.match(fn, /PGRST202/);
  assert.match(fn, /throw e/);
});
