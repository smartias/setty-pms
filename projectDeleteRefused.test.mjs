// A project that still has filed emails cannot be deleted (migration
// 20261201160000). The PMS save loop must keep such a project instead of
// failing every later save on the same refused delete.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const mig = readFileSync(new URL("./supabase/migrations/20261201160000_project_emails_project_fk.sql", import.meta.url), "utf8");

function pageFn(name) {
  const a = page.indexOf("function " + name + "(");
  assert.ok(a > 0, name + " not found");
  return page.slice(a, page.indexOf("\n}\n", a) + 2);
}

test("the database refuses, it does not cascade, and tolerates the existing orphans", () => {
  assert.match(mig, /foreign key \(project_id\) references public\.pms_projects\(id\)\s+on delete restrict\s+not valid;/);
  assert.doesNotMatch(mig, /on delete cascade\s*\n\s*not valid/i);
});

test("isProjectDeleteRefused recognises PostgREST's 23503 answer and nothing else", () => {
  const isProjectDeleteRefused = new Function("return " + pageFn("isProjectDeleteRefused"))();
  assert.equal(isProjectDeleteRefused(new Error('Supabase DELETE 409: {"code":"23503","details":"Key (id)=(p1) is still referenced"}')), true);
  assert.equal(isProjectDeleteRefused(new Error('update or delete on table "pms_projects" violates foreign key constraint "x"')), true);
  assert.equal(isProjectDeleteRefused(new Error("Supabase DELETE 500: boom")), false);
  assert.equal(isProjectDeleteRefused(new Error("Supabase DELETE 409: version 123503 conflict")), false, "a longer number is not the code");
  assert.equal(isProjectDeleteRefused(null), false);
});

test("the save loop keeps a refused project, and the caller restores it and says so", () => {
  const loop = page.slice(page.indexOf("// Detect deletions:"), page.indexOf("// ── Clients ──"));
  assert.match(loop, /try \{\s*await deleteProjectV2\(id\);\s*\} catch \(e\) \{\s*if \(!isProjectDeleteRefused\(e\)\) throw e;/);
  assert.match(loop, /keptProjects\.push\(kept\);\s*continue;/, "a refused project stays in last and versions");
  assert.match(page, /return \{ projectsSaved, clientsSaved, metaSaved, conflicts, restoredProjects, keptProjects \};/);
  assert.match(page, /if \(result\.keptProjects\?\.length\) \{\s*setProjects\(prev => \{/);
});
