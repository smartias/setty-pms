// project.otherAgencies: the agencies on a project besides its main one.
//
//   node --test otherAgencies.test.mjs
import { strict as assert } from "node:assert";
import test from "node:test";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const slice = (from, to) => {
  const a = html.indexOf(from), b = html.indexOf(to, a);
  assert.ok(a > 0 && b > a, "could not slice " + from);
  return html.slice(a, b);
};
const src = slice("function otherAgenciesOf(", "\n// The outside company") +
  "\nconst sameCompany = (a, b) => !!a && !!b && a.toLowerCase() === b.toLowerCase();\n" +
  slice("function getCompanyAutoRoles(", "\n// Resolved role(s)") +
  slice("function getProjectCompanies(", "\n// \u2500") +
  "\nexport { otherAgenciesOf, getCompanyAutoRoles, getProjectCompanies };";
const { otherAgenciesOf, getCompanyAutoRoles, getProjectCompanies } =
  await import("data:text/javascript;base64," + Buffer.from(src, "utf8").toString("base64"));

const sparc = { owner: "NYC EDC", prime: "Ennead", clientName: "Ennead", otherAgencies: ["CUNY", " NYC Department of Education ", "cuny", "nyc edc", "", null] };

test("the main agency, repeats and blanks are left out", () => {
  assert.deepEqual(otherAgenciesOf(sparc), ["CUNY", "NYC Department of Education"]);
});
test("a project saved before the field existed has none", () => {
  for (const p of [null, {}, { otherAgencies: "" }, { otherAgencies: "CUNY" }]) assert.deepEqual(otherAgenciesOf(p), []);
});
test("the project directory lists every agency with its role", () => {
  assert.deepEqual(getProjectCompanies(sparc).map(c => c.name + ":" + c.role),
    ["NYC EDC:Owner/Agency", "CUNY:Other agency", "NYC Department of Education:Other agency", "Ennead:Prime"]);
  assert.deepEqual(getCompanyAutoRoles("CUNY", sparc), ["Other agency"]);
  assert.deepEqual(getCompanyAutoRoles("NYC EDC", sparc), ["Owner/Agency"]);
});
