// One firm spelled two ways is one firm: "Perkins&Will" in an RFP is the
// directory's "Perkins and Will". The PMS compares company names through
// sameCompany / findCompanyByName (SettyPMS.html), not letter for letter.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";

const page = fs.readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const a = page.indexOf("const COMPANY_LEGAL_SUFFIXES"), b = page.indexOf("function CompanyDupWarning");
const { sameCompany, findCompanyByName, companySquash, companyOtherNames, companyOtherNamesLine, parseAkaInput, companyQueryRank, companyMatchedAlias, findDuplicateCompanies, companyProjectRoles, companyLinkedProjects } = new Function(
  page.slice(a, page.lastIndexOf("\n//", b)) + "\nreturn { sameCompany, findCompanyByName, companySquash, companyOtherNames, companyOtherNamesLine, parseAkaInput, companyQueryRank, companyMatchedAlias, findDuplicateCompanies, companyProjectRoles, companyLinkedProjects };")();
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

// Other names: company.legalName and company.aka. "SCA" finds the School
// Construction Authority; the directory name is what a project stores.
const sca = { id: "1", name: "School Construction Authority - New York City", aka: ["SCA", "NYC SCA"], contacts: [] };
const ayon = { id: "2", name: "Ayon Studio", legalName: "AYON Studio Architecture . Preservation, P.C.", contacts: [] };
const dir = [{ id: "3", name: "Scalable Design", contacts: [] }, sca, ayon];

test("a company's other names are its legal name and its AKAs, without repeats of its own name", () => {
  assert.deepEqual(companyOtherNames(sca), ["SCA", "NYC SCA"]);
  assert.deepEqual(companyOtherNames(ayon), ["AYON Studio Architecture . Preservation, P.C."]);
  assert.deepEqual(companyOtherNames({ name: "Perkins and Will", legalName: "Perkins&Will", aka: ["perkins + will", "P&W", "p&w"] }), ["P&W"]);
  assert.deepEqual(companyOtherNames({ name: "X" }), []);
  assert.deepEqual(parseAkaInput(" SCA, NYC SCA ;sca\nNYCSCA,, "), ["SCA", "NYC SCA", "NYCSCA"]);
  assert.equal(companyOtherNamesLine(ayon), "Legal name: AYON Studio Architecture . Preservation, P.C.");
  assert.equal(companyOtherNamesLine(sca), "Also known as: SCA, NYC SCA");
  assert.equal(companyOtherNamesLine({ name: "A", legalName: "A Inc. of NY", aka: ["AA"] }), "Legal name: A Inc. of NY · Also known as: AA");
  assert.equal(companyOtherNamesLine({ name: "X" }), "");
});

test("typing an AKA or a legal name finds the company, exact matches first", () => {
  assert.equal(findCompanyByName(dir, "SCA"), sca);
  assert.equal(findCompanyByName(dir, "nyc sca"), sca);
  assert.equal(findCompanyByName(dir, "AYON Studio Architecture . Preservation, P.C."), ayon);
  assert.equal(findCompanyByName(dir, "Ayon Preservation"), null, "a different name is not guessed");
  assert.equal(companyQueryRank(sca, "sca"), 3);
  assert.equal(companyQueryRank(dir[0], "sca"), 2, "Scalable Design only starts with it");
  assert.equal(companyQueryRank(sca, "school"), 2);
  assert.equal(companyQueryRank(sca, "authority"), 1);
  assert.equal(companyQueryRank(sca, "zzz"), 0);
  assert.equal(companyMatchedAlias(sca, "sca"), "SCA");
  assert.equal(companyMatchedAlias(sca, "school"), "", "matched by its own name: nothing to explain");
});

test("adding a company named like an existing one's AKA is a hard duplicate", () => {
  const d = findDuplicateCompanies({ name: "SCA", contacts: [] }, dir, null);
  assert.equal(d[0].company, sca);
  assert.equal(d[0].hard, true);
});

test("the directory shows and edits both, and the pick lists search them", () => {
  assert.match(page, /<Field label="Legal Name">/);
  assert.match(page, /<Field label="Also Known As">/);
  assert.match(page, /\{companyOtherNamesLine\(c\)\}/);
  assert.match(page, /if \(companyOtherNames\(c\)\.some\(a => a\.toLowerCase\(\)\.includes\(q\)\)\) return true;/);
  assert.match(page, /companyQueryRank\(c, q\)/);
  assert.match(page, /also known as \{companyMatchedAlias\(c, value\)\}/);
  assert.match(page, /<option key=\{o\.name\} value=\{o\.name\} label=\{o\.label\} \/>/);
});

test("the Global Directory finds a firm's projects by clientName, prime and owner, under any of its names", () => {
  const arcadis = { name: "Arcadis Architects P.C.", aka: ["Arcadis"] };
  const projects = [
    { id: "a", clientName: "Arcadis Architects P.C." },
    { id: "b", prime: "ARCADIS" },
    { id: "c", owner: "arcadis", clientName: "Someone Else" },
    { id: "d", clientName: "Arcadis Architects P.C.", archived: true },
    { id: "e", clientName: "Arup" },
    { id: "f" },
  ];
  assert.deepEqual(companyLinkedProjects(projects, arcadis).map(p => p.id), ["a", "b", "c"]);
  assert.deepEqual(companyProjectRoles({ clientName: "Arcadis", prime: "Arcadis" }, arcadis), ["Client", "Prime"]);
  assert.deepEqual(companyProjectRoles({ owner: "Arcadis" }, arcadis), ["Owner"]);
  assert.deepEqual(companyProjectRoles({ clientName: "" }, arcadis), []);
  assert.deepEqual(companyProjectRoles({ clientName: "Arcadis" }, { name: "" }), []);
  // No project has a "client" field: a read of p.client finds nothing.
  assert.doesNotMatch(page, /\bp\.client\b(?!Name)/, "use clientName");
  assert.equal((page.match(/companyLinkedProjects\(projects, /g) || []).length, 4, "the function, then the delete warning, Linked Projects table and list chips");
  assert.match(page, /if \(matches\(p\.clientName\)\) \{ next\.clientName = newTrim/, "a rename carries the client field");
});
