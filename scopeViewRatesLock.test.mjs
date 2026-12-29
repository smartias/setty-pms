// The Scope editor must not read `scopeLocked` before the line that declares
// it: doing so threw "Cannot access 'scopeLocked' before initialization" and
// the Scope tab went blank (2026-12-29).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8");
const at = page.indexOf("\nfunction ScopeView(");
const decl = page.indexOf("  const scopeLocked = project.scopeLocked || false;", at);

test("ScopeView declares scopeLocked once, and nothing above it reads it while rendering", () => {
  assert.ok(at > 0 && decl > at);
  const above = page.slice(at, decl).split(/\r?\n/);
  // Lines at the component's own indent (two spaces) run during render; deeper
  // lines sit inside functions that run later, after the declaration.
  const early = above.filter((l) => /^  \S/.test(l) && /\bscopeLocked\b/.test(l.replace(/project\.scopeLocked/g, "")) && !/^\s*\/\//.test(l));
  assert.deepEqual(early, []);
  assert.match(page.slice(at, decl), /const ratesLocked = !!project\.scopeLocked \|\| !!contractRates;/);
});
