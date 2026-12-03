// Which agency preferences apply to a project's Owner.
//
//   node --test supabase/functions/pms-mcp/agencyMatch.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { agencyKeys, preferenceAppliesToOwner, agenciesForOwner } from "./agencyMatch.ts";

// Preference agency names and project Owners as they were in production on 2026-12-03.
const PREFS = ["SCA", "SUNY", "CUNY", "DASNY", "NYCEDC", "NYC Parks", "DDC", "FDNY", "DEP", "BPL", "OGS", "CHCR",
  "Cornell", "Suffolk County", "Dutchess County", "SUNY Stony Brook"];

test("each Owner in use finds the preferences filed under its short name", () => {
  const cases = {
    "School Construction Authority - New York City": ["SCA"],
    "NYC EDC": ["NYCEDC"],
    "DASNY": ["DASNY"],
    "OGS - New York State": ["OGS"],
    "NYC DDC": ["DDC"],
    "NYC Parks Dept": ["NYC Parks"],
    "CUNY": ["CUNY"],
    "SUNY Stony Brook": ["SUNY", "SUNY Stony Brook"],
    "SUNY Albany": ["SUNY"],
    "NYC DEP": ["DEP"],
    "Cornell University": ["Cornell"],
    "CHCR Richmond": ["CHCR"],
    "Brooklyn Public Library": ["BPL"],
    "Dutchess County": ["Dutchess County"],
  };
  for (const [owner, want] of Object.entries(cases)) assert.deepEqual(agenciesForOwner(PREFS, owner), want, owner);
});

test("no false matches: other owners, other campuses, and names that reduce to nothing", () => {
  for (const owner of ["Queens Public Library", "Yonkers Public Schools", "NYC DOT", "NYC Health and Hospitals",
    "Port Authority of NYNJ", "Prince George's County Public Schools", "SUCF"]) {
    assert.deepEqual(agenciesForOwner(PREFS, owner), [], owner);
  }
  assert.equal(preferenceAppliesToOwner("SUNY Stony Brook", "SUNY Albany"), false, "one campus's rules stay on that campus");
  assert.equal(preferenceAppliesToOwner("SUNY Stony Brook", "SUNY"), false);
  assert.equal(preferenceAppliesToOwner("NYC", "NYC DDC"), false, "a name of only generic words applies to nobody");
  assert.equal(preferenceAppliesToOwner("", "SCA"), false);
  assert.equal(preferenceAppliesToOwner("SCA", ""), false);
});

test("keys: generic words drop, full names add their acronym, NYC comes off an acronym", () => {
  assert.deepEqual([...agencyKeys("School Construction Authority - New York City")].sort(), ["authority", "construction", "sca", "school"]);
  assert.deepEqual([...agencyKeys("NYCEDC")], ["edc"]);
  assert.deepEqual([...agencyKeys("NYC Parks Dept")], ["parks"]);
  assert.deepEqual([...agencyKeys("nycha")], ["nycha"], "an acronym that starts with nyc stays whole");
});

test("the QA packet and search_agency_preferences use the matcher, not the Owner text", () => {
  const src = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  assert.ok(!src.includes('pms_agency_preferences?select=pref_id&status=eq.active&agency=ilike."'), "the old ilike-on-Owner count is gone");
  assert.match(src, /agenciesForOwner\(prefRows\.map/);
  assert.match(src, /preferenceAgencies: ownerAgencies/);
  assert.match(src, /has\(r\.agency, a\) \|\| preferenceAppliesToOwner\(r\.agency, agency\)/);
});
