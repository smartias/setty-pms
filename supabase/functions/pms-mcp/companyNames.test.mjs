// The connector finds a directory company by its legal name or AKA too.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { companySquash, companyOtherNames, companyQueryRank, companyMatchedAlias, companyNameKeys, findCompanyByName } from "./companyNames.js";

const sca = { name: "School Construction Authority - New York City", aka: ["SCA", "NYC SCA"] };
const ayon = { name: "Ayon Studio", legalName: "AYON Studio Architecture . Preservation, P.C." };
const pw = { name: "Perkins and Will", aka: ["Perkins&Will", "Perkins+Will"] };
const dir = [{ name: "Scalable Design" }, sca, ayon, pw];

test("other names are the legal name and AKAs that differ from the name", () => {
  assert.deepEqual(companyOtherNames(sca), ["SCA", "NYC SCA"]);
  assert.deepEqual(companyOtherNames(ayon), ["AYON Studio Architecture . Preservation, P.C."]);
  assert.deepEqual(companyOtherNames(pw), [], "the same name spelled another way is not another name");
  assert.deepEqual(companyOtherNames({ name: "X" }), []);
  assert.equal(companySquash("Perkins & Will, Inc."), companySquash("Perkins+Will"));
});

test("a query is ranked by how well it fits the name or another name", () => {
  assert.equal(companyQueryRank(sca, "SCA"), 3);
  assert.equal(companyQueryRank(dir[0], "sca"), 2);
  assert.equal(companyQueryRank(sca, "school"), 2);
  assert.equal(companyQueryRank(sca, "authority"), 1);
  assert.equal(companyQueryRank(pw, "Perkins&Will"), 3);
  assert.equal(companyQueryRank(ayon, "zzz"), 0);
  assert.equal(companyMatchedAlias(sca, "sca"), "SCA");
  assert.equal(companyMatchedAlias(sca, "school"), "");
});

test("a project's prime or client text finds the company by any of its names", () => {
  assert.equal(findCompanyByName(dir, "SCA"), sca);
  assert.equal(findCompanyByName(dir, "perkins + will"), pw);
  assert.equal(findCompanyByName(dir, "AYON Studio Architecture . Preservation, P.C."), ayon);
  assert.equal(findCompanyByName(dir, "Nobody"), null);
  assert.ok(companyNameKeys(sca).includes("sca"));
  assert.ok(companyNameKeys(pw).includes("~perkinsandwill"));
});

test("the company and contact tools use them", () => {
  const src = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  assert.match(src, /from "\.\/companyNames\.js"/);
  assert.match(src, /if \(q && !companyQueryRank\(c, q\)\) return false;/);
  assert.match(src, /if \(co && !companyQueryRank\(c, co\)\) continue;/);
  assert.match(src, /alsoKnownAs: companyOtherNames\(c\)/);
});
