// Does an agency preference apply to a project's Owner?
//
// Preferences are filed under a short agency name ("SCA", "NYCEDC", "SUNY",
// "NYC Parks"); a project's Owner field is free text written the long way
// ("School Construction Authority - New York City", "NYC EDC", "SUNY Stony
// Brook", "NYC Parks Dept"). The QA packet used to match with
// `agency ilike '*<owner>*'`, which only works when the Owner text sits inside
// the preference's agency name: on 2026-12-03 just 4 of 18 owner names in use
// (DASNY, CUNY, two counties) found their preferences, and the 26 SCA projects
// were told there were none while 53 were active.
//
// The rule: reduce both names to their significant words, add the acronym of
// any agency whose full name appears (AGENCY_ALIASES, projectSearch.ts), and
// read a leading "nyc" off an acronym ("NYCEDC" is "EDC"). The preference
// applies when every one of its significant words is among the Owner's. So
// "SUNY" applies to "SUNY Stony Brook", but "SUNY Stony Brook" does not apply
// to "SUNY Albany", and a preference that reduces to nothing applies to nobody.
//
// Pure; agencyMatch.test.mjs.

import { AGENCY_ALIASES } from "./projectSearch.ts";

// Words that say where or what kind of body, not which one.
const GENERIC = new Set(["nyc", "ny", "new", "york", "city", "state", "of", "the", "and", "dept", "department"]);

const norm = (s: unknown) => " " + String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim() + " ";

export function agencyKeys(name: unknown): Set<string> {
  const text = norm(name);
  const out = new Set<string>();
  for (const w of text.trim().split(" ")) {
    if (!w || GENERIC.has(w)) continue;
    const bare = w.startsWith("nyc") && w.length > 3 && AGENCY_ALIASES[w.slice(3)] ? w.slice(3) : w;
    out.add(bare);
  }
  for (const [acr, full] of Object.entries(AGENCY_ALIASES)) {
    if (text.includes(" " + full + " ")) out.add(acr);
  }
  return out;
}

export function preferenceAppliesToOwner(prefAgency: unknown, owner: unknown): boolean {
  const pref = agencyKeys(prefAgency);
  if (!pref.size) return false;
  const own = agencyKeys(owner);
  for (const k of pref) if (!own.has(k)) return false;
  return true;
}

// The distinct preference agency names that apply to this Owner, for the
// packet to name (so a review searches "SCA", not the Owner's long text).
export function agenciesForOwner(prefAgencies: unknown[], owner: unknown): string[] {
  const seen = new Map<string, string>();
  for (const a of prefAgencies ?? []) {
    const name = String(a ?? "").trim();
    if (name && !seen.has(name.toLowerCase()) && preferenceAppliesToOwner(name, owner)) seen.set(name.toLowerCase(), name);
  }
  return [...seen.values()].sort();
}
