// The PMS top bar stays on the screen: the links to the other pages are in the
// Tools menu, and the bar wraps instead of scrolling sideways out of sight.
//   node --test topMenuFits.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8");
const nav = page.slice(page.indexOf('<nav aria-label="Primary"'), page.indexOf("</nav>", page.indexOf('<nav aria-label="Primary"')));
const css = page.slice(page.indexOf(".pms-nav{"), page.indexOf("@media (prefers-reduced-motion"));

test("the bar wraps and never scrolls sideways with its scrollbar hidden", () => {
  assert.match(css, /\.pms-nav\{[^}]*flex-wrap:wrap/);
  assert.doesNotMatch(css, /overflow-x:auto|scrollbar-width:none|::-webkit-scrollbar/);
  assert.match(css, /\.pms-nav > \*\{[^}]*white-space:nowrap/, "a label never breaks in two");
  assert.doesNotMatch(nav.slice(0, nav.indexOf(">")), /height: 54|gap: 24/, "size and gaps come from the stylesheet, where the narrow-screen rules can change them");
});

test("the other pages and the CSV export are in the Tools menu, not in the bar", () => {
  assert.match(nav, /<NavMenu label="Tools"/);
  for (const f of ["SiteReport.html", "SettyFieldPhotos.html", "RFISubmittalSync_Preview.html", "Accolades.html", "SettyIntelligence.html?tab=heatmap"]) {
    assert.equal(nav.split(f).length - 1, 1, f + " is linked once");
    assert.doesNotMatch(nav, new RegExp('<a href="[^"]*' + f.replace(/[.?]/g, "\\$&")), f + " is not a link in the bar itself");
  }
  assert.match(nav, /pmsCan\("heatmap\.view"\) \? \{ label: "🔥 Heat Map"/, "Heat Map still needs its capability");
  assert.match(nav, /onClick: exportCSV/);
  assert.match(nav, /<Btn small onClick=\{addProject\}>\+ New Project<\/Btn>/, "New Project stays in the bar");
});

test("the menu is placed from the button's place on screen, so the bar cannot cut it off", () => {
  const menu = page.slice(page.indexOf("function NavMenu("), page.indexOf("function DropMenu("));
  assert.match(menu, /position: "fixed"/);
  assert.match(menu, /getBoundingClientRect\(\)/);
  assert.match(menu, /window\.innerWidth - WIDTH - 8/, "kept inside the right edge");
});
