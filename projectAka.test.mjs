// project.aka: the short names people use for one project ("DSAI"), typed on
// the Overview tab as "Also known as" and read by every project search.
//
//   node --test projectAka.test.mjs
import { strict as assert } from "node:assert";
import test from "node:test";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const a = html.indexOf("function projectAkaOf("), b = html.indexOf("\n// The outside company", a);
assert.ok(a > 0 && b > a, "could not find the helpers");
const src = html.slice(a, b) + "\nexport { projectAkaOf, projectAkaFromText, projectSearchText };";
const { projectAkaOf, projectAkaFromText, projectSearchText } =
  await import("data:text/javascript;base64," + Buffer.from(src, "utf8").toString("base64"));

test("blanks, repeats and anything that is not text are left out", () => {
  assert.deepEqual(projectAkaOf({ aka: ["DSAI", " dsai ", "", null, 7, "Red Hall"] }), ["DSAI", "Red Hall"]);
  for (const p of [null, {}, { aka: "DSAI" }, { aka: {} }]) assert.deepEqual(projectAkaOf(p), []);
  assert.equal(projectAkaOf({ aka: Array.from({ length: 30 }, (_, i) => "n" + i) }).length, 12);
});

test("the box takes names split on a comma, a semicolon or a new line", () => {
  assert.deepEqual(projectAkaFromText("DSAI, Red Hall;SCIC\n dsai "), ["DSAI", "Red Hall", "SCIC"]);
  assert.deepEqual(projectAkaFromText(""), []);
});

test("a search on the page reads the number, the name and the short names", () => {
  const p = { projectNumber: "SAPX256001.00", name: "Data Science Building", aka: ["DSAI"] };
  const text = projectSearchText(p);
  for (const q of ["dsai", "data science", "sapx256001"]) assert.ok(text.includes(q), q);
  assert.equal(projectSearchText({ name: "Science Hall" }).includes("dsai"), false);
  assert.equal(projectSearchText(null), "");
});

test("the Overview box and the three project searches use the helpers", () => {
  assert.match(html, /<Field label="Also known as"/);
  assert.match(html, /updateField\("aka", next\)/);
  assert.equal((html.match(/projectSearchText\(p\)/g) || []).length, 3);
});

test("the connector cleans the list the same way", async () => {
  const ts = readFileSync(new URL("./supabase/functions/pms-mcp/projectSearch.ts", import.meta.url), "utf8");
  const body = (s, name) => s.slice(s.indexOf(name)).match(/const seen[\s\S]*?return out;/)[0].replace(/<string>|: string\[\]/g, "").replace(/\s+/g, " ");
  assert.equal(body(ts, "export function projectAka(").replace("Array.isArray(v) ? v : []", "list"), body(html, "function projectAkaOf("));
});
