// One firm spelled two ways is one firm: "Perkins&Will" in an RFP is the
// directory's "Perkins and Will". The PMS compares company names through
// sameCompany / findCompanyByName (SettyPMS.html), not letter for letter.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";

const page = fs.readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const a = page.indexOf("const COMPANY_LEGAL_SUFFIXES"), b = page.indexOf("function companyDomain");
const { sameCompany, findCompanyByName, companySquash } = new Function(
  page.slice(a, b).replace(/const FREEMAIL_DOMAINS[^\n]*\n/, "") + "\nreturn { sameCompany, findCompanyByName, companySquash };")();
const P = createRequire(import.meta.url)("./pursuitPrimes.js");

test("& and + read as and; punctuation, case and legal suffixes do not matter", () => {
  for (const v of ["Perkins&Will", "Perkins & Will", "perkins + will", "Perkins and Will", "PERKINS AND WILL, Inc."]) {
    assert.equal(sameCompany("Perkins and Will", v), true, v);
  }
  assert.equal(sameCompany("Perkins and Will", "Perkins Eastman"), false);
  assert.equal(sameCompany("Perkins Eastman", "Perkins Eastman DC"), false);
  assert.equal(sameCompany("", ""), false, "two blanks are not a match");
  assert.equal(companySquash("Perkins&Will"), "perkinsandwill");
});

test("a lookup takes the exact spelling first, then the same firm spelled another way", () => {
  const clients = [{ name: "Perkins Eastman" }, { name: "Perkins and Will", rateSchedule: [{}] }, { name: "AB & C" }, { name: "AB and C", exact: true }];
  assert.equal(findCompanyByName(clients, "Perkins&Will").name, "Perkins and Will");
  assert.equal(findCompanyByName(clients, "ab and c").exact, true, "exact wins over a looser match listed first");
  assert.equal(findCompanyByName(clients, "Perkins + Will", c => Array.isArray(c.rateSchedule)).name, "Perkins and Will");
  assert.equal(findCompanyByName(clients, "Perkins&Will", c => c.name === "Perkins Eastman"), null);
  assert.equal(findCompanyByName(clients, "Unknown Firm"), null);
  assert.equal(findCompanyByName(clients, ""), null);
});

test("the request read, add-prime and the role lookups use it", () => {
  assert.match(page, /const hit = findCompanyByName\(clients, name\);\n\s+add\(key, label, hit \? hit\.name : name/, "an RFP's firm is written the directory's way");
  assert.match(page, /\[project, \.\.\.siblings\]\.find\(x => sameCompany\(x\.prime, p\)\)/);
  assert.match(page, /if \(sameCompany\(project\.prime, co\)\) roles\.push\("Prime"\)/);
  assert.doesNotMatch(page, /c\.name\.toLowerCase\(\) === companyName\.toLowerCase\(\)/);
});

test("a second pursuit with the same prime spelled another way is refused", () => {
  const r = P.copyPursuitForPrime({ id: "a", name: "Res Hall", prime: "Perkins and Will" }, { prime: "Perkins&Will" });
  assert.equal(r.ok, false);
});
