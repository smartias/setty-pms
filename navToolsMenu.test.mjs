// The PMS top bar: six everyday views as tabs, the rest in the Tools menu.
//   node --test navToolsMenu.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8");
const navAt = page.indexOf('<nav aria-label="Primary"');
const nav = page.slice(navAt, page.indexOf("</nav>", navAt));
const menu = page.slice(page.indexOf("const NAV_TOOLS_VIEWS"), page.indexOf("function App()"));

test("the bar keeps six tabs; the other four views are in the Tools menu", () => {
  const tabs = /\{\[(\{ label: "Dashboard"[\s\S]*?)\]\.map\(/.exec(nav)[1];
  assert.deepEqual([...tabs.matchAll(/key: "([a-z]+)"/g)].map((m) => m[1]),
    ["dashboard", "myprojects", "pipeline", "list", "termcontracts", "pendingcos"]);
  assert.deepEqual([...menu.slice(0, menu.indexOf("];")).matchAll(/key: "([a-z]+)"/g)].map((m) => m[1]),
    ["clients", "teamwbs", "staff", "archive"]);
});

test("moving a view changed where its button is, not its key or its permission", () => {
  for (const k of ["clients", "teamwbs", "staff", "archive"]) {
    // Archive shares the Projects list; the others have a view of their own.
    assert.ok(page.includes(k === "archive" ? '(view === "list" || view === "archive") && (' : `{view === "${k}" && <`), k + " still renders");
    assert.ok(new RegExp(`\\[[^\\]]*"${k}"[^\\]]*\\]\\.includes\\(hash\\)`).test(page), "#" + k + " still opens it");
  }
  assert.match(menu, /\{ label: "Team WBS", key: "teamwbs", cap: "staffing\.view" \}/);
  assert.match(menu, /\{ label: "Staff", key: "staff", cap: "staffing\.view" \}/);
  assert.match(menu, /NAV_TOOLS_VIEWS\.filter\(v => !v\.cap \|\| pmsCan\(v\.cap\)\)/);
  assert.match(nav, /<NavToolsMenu view=\{view\} onGo=\{setView\} \/>/);
});

test("the Tools button says which of its views is open", () => {
  assert.match(menu, /here \? "Tools · " \+ here\.label : "Tools"/);
});
