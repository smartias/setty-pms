import { existsSync } from "node:fs";
// Project search: describing a job rather than naming it.
//
// Runs the shipped rules (projectSearch.ts). The fixtures are REAL rows: the
// St. Therese job is the one that prompted this (Sara: "people might refer to a
// project citing the agency, name and prime, ie Feasibility Study with SCA for
// Morphosis"), and searching that exact phrase returned zero before this change.
import { strict as assert } from "node:assert";
import test from "node:test";

import {
  searchTerms as termsOf, projectHaystack, projectAka, projectSearchExtras, matchProject, searchProjectPool,
  matchDriveCandidates, driveFolderForMissingNumber, DRIVE_FOLDER_NO_RECORD_NOTE, NO_RECORD_WORK_NOTE, wordStartMatch, CLOSE_MATCH_MAX, projectNameAliases,
} from "./projectSearch.ts";
import { companyPhrases, companyAliasLookup, searchProjectPool as poolSearch } from "./projectSearch.ts";

// What search_projects returns as `projects`: the projects carrying every term.
const search = (pool, raw) => searchProjectPool(pool, termsOf(raw)).full.map((r) => r.project);

const STTHERESE = {
  name: "St. Therese of Lisieux Feasibility Study", projectNumber: "",
  status: "Proposal Due", owner: "School Construction Authority - New York City",
  prime: "Morphosis Architects", clientName: "Morphosis Architects",
  projectType: "Type II New Construction",
};
const Q526 = {
  name: "SCA Q526", projectNumber: "", status: "Proposal Submitted",
  owner: null, prime: "Morphosis Architects", clientName: "Morphosis Architects",
  projectType: "Type II New Construction",
};
const BROADWAY = {
  name: "280 Broadway", projectNumber: "SAPX256018.00", status: "In Progress",
  owner: "NYC DDC", prime: "Slade Architecture", clientName: "Slade Architecture",
  projectType: "Renovation", projectCity: "New York",
};
const TABLER = {
  name: "SUNY Stony Brook Tabler Quad Red Hall", projectNumber: "SAPX196006.00",
  status: "In Progress", owner: "SUNY Stony Brook", prime: "Perkins Eastman",
  projectType: "Renovation",
};
const POOL = [STTHERESE, Q526, BROADWAY, TABLER];

test("THE CASE THAT PROMPTED THIS: a spoken description finds the job", () => {
  // Agency by acronym, prime by firm, type by word. None of these is the name.
  const hits = search(POOL, "Feasibility Study with SCA for Morphosis");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].name, "St. Therese of Lisieux Feasibility Study");
});

test("the old whole-string match could never have worked", () => {
  // Guards the actual defect: the query as one substring appears in no field.
  const whole = "feasibility study with sca for morphosis";
  assert.ok(!POOL.some((p) => projectHaystack(p).includes(whole)));
});

test("an agency acronym matches the spelled-out agency", () => {
  const hits = search(POOL, "SCA");
  assert.ok(hits.some((h) => h.name.startsWith("St. Therese")), "full agency name must match 'SCA'");
  assert.ok(hits.some((h) => h.name === "SCA Q526"), "literal 'SCA' in a name must still match");
});

test("prime firm alone finds every job with that prime", () => {
  const hits = search(POOL, "Morphosis");
  assert.equal(hits.length, 2);
});

test("prime plus agency returns BOTH Morphosis SCA jobs, which is correct", () => {
  // Both really are Morphosis jobs for the SCA: St. Therese carries the agency
  // in `owner`, and Q526 carries "SCA" in its NAME with owner left blank. An
  // earlier version of this test expected 1 and was simply wrong about the data.
  const hits = search(POOL, "Morphosis SCA");
  assert.equal(hits.length, 2);
});

test("the type word is what narrows two sibling jobs to one", () => {
  const hits = search(POOL, "Morphosis SCA feasibility");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].name, "St. Therese of Lisieux Feasibility Study");
});

test("EVERY term must match: an unrelated term returns nothing", () => {
  // Partial matching would return all Morphosis jobs here, which is worse than
  // nothing when the caller is about to act on the answer.
  assert.equal(search(POOL, "Morphosis DASNY").length, 0);
});

test("existing behaviour still works: name and number", () => {
  assert.equal(search(POOL, "280 Broadway")[0].name, "280 Broadway");
  assert.equal(search(POOL, "SAPX196006.00")[0].projectNumber, "SAPX196006.00");
  assert.equal(search(POOL, "Tabler")[0].name, "SUNY Stony Brook Tabler Quad Red Hall");
});

test("status search still works", () => {
  const hits = search(POOL, "Proposal Due");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].status, "Proposal Due");
});

test("stopwords alone are not a query", () => {
  // "the project for our job" is all stopwords: must list everything rather
  // than match nothing, since no real constraint was expressed.
  assert.equal(search(POOL, "the project for our job").length, POOL.length);
});

test("single characters are dropped", () => {
  // "a" and "of" would otherwise be terms nothing satisfies.
  assert.deepEqual(termsOf("St. Therese of Lisieux"), ["st.", "therese", "lisieux"]);
});

test("city is searchable", () => {
  assert.equal(search(POOL, "Slade New York")[0].name, "280 Broadway");
});

// ── Secondary fields, close matches, drive folders (2026-11-24) ──────────────
// 147 of 366 searches came back empty in the 30 days before this. Replayed
// against the portfolio: 20 named a project by something outside the primary
// fields, 21 named a drive folder with no PMS record, 64 had at least half
// their terms on a real project.
const withExtras = (p, r) => ({ ...p, searchExtras: projectSearchExtras(r) });
const HOSPITAL = withExtras(
  { name: "Tower Fit-Out", projectNumber: "SAPX246011.00", status: "In Progress", owner: "DASNY", prime: "Perkins Eastman" },
  { projectAddress: "2 Battery Park Plaza", projectManager: "Dana Whitfield", drivePath: "\\\\nyc\\Projects\\2024\\SAPX246011 TOWER FITOUT",
    directory: [{ company: "Gilbane Building Company", name: "Pat Moreno", email: "pm@gilbane.example" }],
    teamMembers: [{ name: "Lee Okafor", role: "Engineer" }] },
);
const POOL2 = [...POOL, HOSPITAL];

test("a firm in the project directory finds the project, and the answer says where", () => {
  const r = searchProjectPool(POOL2, termsOf("Gilbane"));
  assert.equal(r.full.length, 1);
  assert.equal(r.full[0].project.name, "Tower Fit-Out");
  assert.deepEqual(r.full[0].match.matchedOn, { gilbane: "project directory" });
});

test("site address, project manager and team are searchable", () => {
  assert.equal(search(POOL2, "Battery Park")[0].name, "Tower Fit-Out");
  assert.equal(search(POOL2, "Whitfield DASNY")[0].name, "Tower Fit-Out");
  assert.equal(search(POOL2, "Okafor")[0].name, "Tower Fit-Out");
  assert.equal(matchProject(HOSPITAL, ["okafor"]).matchedOn.okafor, "team");
});

test("secondary fields match at the start of a word only", () => {
  assert.equal(search(POOL2, "bane").length, 0, "'bane' is inside Gilbane, not a word start");
  assert.ok(wordStartMatch("gilbane building co", "gil"));
  assert.ok(!wordStartMatch("textile works", "tx"));
  assert.ok(wordStartMatch("a.b (c++)", "(c++"), "regex characters in a term are literal");
});

test("an email address in the directory is not searched", () => {
  assert.equal(search(POOL2, "example").length, 0);
});

test("a primary match outranks a directory match", () => {
  const perkinsJob = withExtras({ name: "Annex", projectNumber: "SAPX250001.00" }, { directory: [{ company: "Perkins Eastman" }] });
  const hits = search([perkinsJob, TABLER], "Perkins");
  assert.deepEqual(hits.map((h) => h.name), ["SUNY Stony Brook Tabler Quad Red Hall", "Annex"]);
});

test("projects carrying every term never come with close matches", () => {
  const r = searchProjectPool(POOL2, termsOf("Morphosis SCA"));
  assert.equal(r.full.length, 2);
  assert.equal(r.close.length, 0);
});

test("one wrong word returns the nearest projects apart from the answer", () => {
  const r = searchProjectPool(POOL2, termsOf("Morphosis DASNY"));
  assert.equal(r.full.length, 0, "still no project carries both");
  assert.deepEqual(r.close.map((c) => c.project.name).sort(), ["SCA Q526", "St. Therese of Lisieux Feasibility Study", "Tower Fit-Out"]);
  const st = r.close.find((c) => c.project.name.startsWith("St."));
  assert.deepEqual(st.match.matched, ["morphosis"]);
  assert.deepEqual(st.match.missing, ["dasny"]);
});

test("a close match needs half the terms, one of them in the primary fields", () => {
  assert.equal(searchProjectPool(POOL2, termsOf("Tabler chiller plant replacement")).close.length, 0, "1 of 4 terms is not close");
  assert.equal(searchProjectPool(POOL2, termsOf("Tabler chiller")).close[0].project.name, "SUNY Stony Brook Tabler Quad Red Hall");
  assert.equal(searchProjectPool(POOL2, termsOf("Gilbane warehouse")).close.length, 0, "a shared directory entry alone is not close");
  assert.equal(searchProjectPool(POOL2, termsOf("Zebra")).close.length, 0, "a single term has no close matches");
});

test("close matches are capped and the total is reported", () => {
  const many = Array.from({ length: 9 }, (_, i) => ({ name: "Library " + i, projectNumber: "", status: "In Progress" }));
  const r = searchProjectPool(many, termsOf("Library Queens"));
  assert.equal(r.close.length, CLOSE_MATCH_MAX);
  assert.equal(r.closeTotal, 9);
});

test("no terms lists the pool unchanged", () => {
  assert.equal(searchProjectPool(POOL2, []).full.length, POOL2.length);
});

const FOLDERS = [
  { project_number: "SIPX268040.00", name_from_folder: "HOUSTON TRANSIT HUB", folder_name: "SIPX268040", team: "DC", year: "2026" },
  { project_number: "SIPX202054.00", name_from_folder: null, folder_name: "SIPX202054 EDGEWOOD LABS", team: "DC", year: "2020" },
];

test("a drive folder with no PMS record is found by name or by number", () => {
  assert.deepEqual(matchDriveCandidates(FOLDERS, ["houston"], null),
    [{ projectNumber: "SIPX268040.00", folderName: "HOUSTON TRANSIT HUB", team: "DC", year: "2026" }]);
  assert.equal(matchDriveCandidates(FOLDERS, ["sipx202054"], "sipx202054")[0].folderName, "SIPX202054 EDGEWOOD LABS");
  assert.equal(matchDriveCandidates(FOLDERS, ["edgewood", "labs"], null).length, 1);
  assert.equal(matchDriveCandidates(FOLDERS, ["edgewood", "hospital"], null).length, 0, "every term must be on the folder");
  assert.equal(matchDriveCandidates(FOLDERS, [], null).length, 0);
  assert.equal(matchDriveCandidates(null, ["houston"], null).length, 0);
});

test("the shipped handler uses these rules and keeps close matches out of `projects`", async () => {
  const { readFileSync } = await import("node:fs");
  const shipped = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  assert.ok(shipped.includes("let found = searchProjectPool(pool, terms, aliasOf);"));
  assert.ok(shipped.includes("count: 0, includeArchived: !!includeArchived, projects: [],\n        interpreted: { terms },\n        ...extras,"), "close matches ride beside an empty list");
  assert.ok(shipped.includes('return Object.defineProperty(p, "searchExtras", { value: projectSearchExtras(row), enumerable: false });'), "search text never leaves with a record");
  assert.ok(!/function scoreProjectMatch|const AGENCY_ALIASES/.test(shipped), "index.ts has no second copy of the rules");
});

// ── Spoken names for records that use a short form (misses to 2026-12-17) ───
test("a job is found by the name people say, not only the one on the record", () => {
  const BMS = { name: "CUNY Brooklyn Campus Wide BMS", projectNumber: "SAPX250001.00" };
  const BAT = { name: "BAT Building B Roof", projectNumber: "SAPX250002.00" };
  const SBU = { name: "SBU Res Hall HVAC", projectNumber: "SAPX250003.00" };
  const pool = [BMS, BAT, SBU];
  assert.deepEqual(search(pool, "brooklyn college bms"), [BMS]);
  assert.deepEqual(search(pool, "brooklyn army terminal"), [BAT]);
  assert.deepEqual(search(pool, "stony brook residence hall"), [SBU]);
  // The record's own words still work.
  assert.deepEqual(search(pool, "bat roof"), [BAT]);
});

test("an alias needs the whole word, and a plain name gets none", () => {
  assert.equal(projectNameAliases("Battery Park Combat Center"), "");
  assert.equal(projectNameAliases("Stem Lab Renovation"), "");
  assert.equal(projectNameAliases(null), "");
  assert.equal(projectNameAliases("BAT Annex"), "brooklyn army terminal");
});

// ── The directory's legal names and AKAs (2026-12-27) ────────────────────────
test("a project is found by another name of its owner, prime or client", () => {
  const dir = [
    { name: "School Construction Authority - New York City", aka: ["SCA", "NYC SCA"] },
    { name: "Perkins and Will", aka: ["Perkins&Will"] },
    { name: "Ayon Studio", legalName: "AYON Studio Architecture . Preservation, P.C." },
    { name: "Tobin Parnes Design", aka: ["TPD"] },
  ];
  const A = { name: "PS 12 Boiler", owner: "School Construction Authority - New York City" };
  const B = { name: "Lab Fitout", prime: "Perkins&Will" };
  const C = { name: "Church Roof", clientName: "Ayon Studio" };
  const D = { name: "Office Refresh", prime: "TPD" };
  const E = { name: "Garage", prime: "Somebody Else" };
  const pool = [A, B, C, D, E];
  const aliasOf = companyAliasLookup(dir);
  const find = (q) => poolSearch(pool, q.split(" "), aliasOf).full.map((r) => r.project);
  assert.deepEqual(find("nyc sca boiler"), [A]);
  assert.deepEqual(find("perkins and will"), [B], "spelling aside");
  assert.deepEqual(find("preservation"), [C], "legal name");
  assert.deepEqual(find("tobin parnes"), [D], "the record uses the AKA, the search the name");
  assert.deepEqual(find("tpd"), [D]);
  assert.equal(aliasOf(E), "");
  assert.equal(aliasOf({}), "");
  // Without the directory the search is what it was.
  assert.deepEqual(poolSearch(pool, ["tobin"]).full, []);
});

// ── A company named in the query is one phrase (2026-12-27) ─────────────────
test("a company name in the query is matched whole, not word by word", () => {
  const dir = [
    { name: "Perkins and Will", aka: ["Perkins&Will"] },
    { name: "Perkins Eastman" },
    { name: "School Construction Authority - New York City", aka: ["SCA", "School Construction Authority"] },
  ];
  const withExtras = (p, text) => Object.defineProperty(p, "searchExtras", { value: [{ label: "project directory", text }], enumerable: false });
  const PW = { name: "MCCA Master Plan", prime: "Perkins&Will" };
  const PE = withExtras({ name: "LaGuardia 9th Floor", prime: "Perkins Eastman" }, "perkins eastman william jones");
  const DIRONLY = withExtras({ name: "Training Facility", prime: "Populous" }, "populous perkins + will jane roe");
  const LAND = { name: "Landscape Plan", owner: "Parks" };
  const PS = { name: "PS 12 Boiler", owner: "SCA" };
  const pool = [PW, PE, DIRONLY, LAND, PS];
  const aliasOf = companyAliasLookup(dir);
  const run = (q) => {
    const ph = companyPhrases(q, dir);
    return { ph, hits: poolSearch(pool, ph.terms, aliasOf, ph.phrases).full };
  };

  const a = run("Perkins and Will");
  assert.deepEqual(a.ph.terms, ["perkins and will"]);
  assert.deepEqual(a.hits.map((r) => r.project), [PW, DIRONLY], "Perkins Eastman with a William is out; the prime leads");
  assert.equal(a.hits[1].match.matchedOn["perkins and will"], "project directory");

  const b = run("perkins & will master plan");
  assert.deepEqual(b.ph.terms, ["perkins & will", "master", "plan"]);
  assert.deepEqual(b.hits.map((r) => r.project), [PW]);

  // A short AKA is a whole word: "SCA" is not in "landscape".
  const c = run("school construction authority");
  assert.deepEqual(c.hits.map((r) => r.project), [PS]);

  // No company in the query: the terms are what they were.
  assert.deepEqual(companyPhrases("lab fitout brooklyn", dir), { terms: ["lab", "fitout", "brooklyn"], phrases: new Map() });
  assert.equal(companyPhrases("perkins", dir).phrases.size, 0, "one word is never a phrase");
  assert.equal(companyPhrases("perkins and will", []).phrases.size, 0, "no directory, no phrases");
});

test("the tool searches the phrase first and falls back to the words", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  assert.match(src, /const phrased = companyPhrases\(raw, clients\);/);
  assert.match(src, /if \(asPhrase\.full\.length\) \{ found = asPhrase; terms = phrased\.terms; \}/);
});

test("a project is found by a short name on its record (project.aka)", () => {
  const pool = [
    { id: "a", name: "Data Science and Artificial Intelligence Building", projectNumber: "SAPX256001.00", aka: ["DSAI", " dsai ", "", 7] },
    { id: "b", name: "Science Hall Renovation", projectNumber: "SAPX256002.00" },
  ];
  assert.deepEqual(projectAka(pool[0].aka), ["DSAI"]);
  assert.deepEqual(projectAka("DSAI"), []);
  assert.deepEqual(projectAka(undefined), []);
  const found = searchProjectPool(pool, termsOf("dsai"));
  assert.deepEqual(found.full.map((r) => r.project.id), ["a"]);
  assert.equal(searchProjectPool(pool, termsOf("scic")).full.length, 0);
});

test("a missing project number that has an office-drive folder is named as not set up, never by folder name", () => {
  const rows = [
    { project_number: "SAPX259004.00", name_from_folder: "Apple CFD Glasgow", team: "DC" },
    { project_number: "SAPQ229903.01", folder_name: "CVille Clark Elementary BAS", team: "DC" },
  ];
  assert.deepEqual(driveFolderForMissingNumber(rows, "sapx259004.00"), { projectNumber: "SAPX259004.00", team: "DC" });
  assert.deepEqual(driveFolderForMissingNumber(rows, " SAPX259004 "), { projectNumber: "SAPX259004.00", team: "DC" }, "no suffix matches any suffix");
  assert.equal(driveFolderForMissingNumber(rows, "SAPX259004.01"), null, "another suffix is another job");
  assert.equal(driveFolderForMissingNumber(rows, "SAPX25900"), null, "part of a number is not a match");
  assert.equal(driveFolderForMissingNumber(rows, "Apple CFD Glasgow"), null, "a name is left to search_projects");
  assert.equal(driveFolderForMissingNumber(rows, ""), null);
  assert.equal(driveFolderForMissingNumber(null, "SAPX259004.00"), null);
  assert.equal(JSON.stringify(driveFolderForMissingNumber(rows, "SAPX259004.00")).includes("Glasgow"), false, "the folder name is never returned");
  assert.match(DRIVE_FOLDER_NO_RECORD_NOTE, /NO PMS project record/);
  assert.match(DRIVE_FOLDER_NO_RECORD_NOTE, /connector is working/);
});

test("the no-record note names only skills that exist, and puts the record-bound ones under what does not work", () => {
  const dir = new URL("../../../.claude/skills/", import.meta.url);
  const [works, doesNot] = NO_RECORD_WORK_NOTE.split("WHAT DOES NOT WORK");
  for (const s of ["submittal-rfi-review", "meeting-minutes", "design-narrative", "review-comment-responses", "cost-estimate-review"]) {
    assert.ok(works.includes(s), s + " is listed as working from files");
    assert.ok(existsSync(new URL(s + "/SKILL.md", dir)), s + " exists");
  }
  for (const s of ["invoice-tracking", "project-risk-review"]) {
    assert.ok(doesNot.includes(s), s + " needs the record");
    assert.ok(existsSync(new URL(s + "/SKILL.md", dir)), s + " exists");
  }
  assert.match(doesNot, /PMS\s+Checker/);
  assert.match(NO_RECORD_WORK_NOTE, /nothing was saved to the PMS/);
  assert.match(NO_RECORD_WORK_NOTE, /network drive/);
});
