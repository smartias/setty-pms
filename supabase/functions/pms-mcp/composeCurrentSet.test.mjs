// Tests for the transmittal-register FOLD — how "the current set" is composed
// from pms_filing_log rows tagged operation = 'transmittal-generated'.
//
//   node supabase/functions/pms-mcp/composeCurrentSet.test.mjs
//
// The fold now lives in currentSet.ts (the Edge source of truth) and is MIRRORED
// for the browser in currentSetFold.js. This test imports BOTH directly — the .ts
// is importable now that it no longer boots a server — runs the behavioural
// assertions against the Edge source, and then asserts the browser mirror produces
// byte-identical output on the same real fixtures. That equivalence is the drift
// guard: the "Current Set" panel and the connector cannot answer differently.
//
// Every sheet fixture is REAL, read verbatim out of pms_filing_log rows tagged
// operation = 'transmittal-generated' for SAPX196006.00 on 2026-08-02. Two defects
// this file pins down are both invisible to synthetic data:
//   1. The register's own `discipline` field is wrong (Bulletin #2's TECHNOLOGY
//      sheets stored as "Electrical"). Only the sheet-number prefix is reliable.
//   2. Some rows record a building SERIES ("STTQ-01") for BOTH an E and an M sheet.
//      Folding on that key would collapse two disciplines into one row.

import {
  composeCurrentSet, canonicalSheet, canonicalSpec, specRank, disciplineRank, sheetRank,
  DISCIPLINE_ORDER, registerIssueDate, prepareRegisterRows, encodeSpUrl, setDelta, planRenames,
} from "./currentSet.ts";
import * as browser from "../../../currentSetFold.js";
import { readFileSync } from "node:fs";

// ── harness ────────────────────────────────────────────────────────────────
let ran = 0, failures = 0;
function check(cond, label) {
  ran++;
  if (!cond) { failures++; console.error(`  FAIL: ${label}`); }
}

// ── fixtures: real SAPX196006.00 register rows, newest first ───────────────
const row = (tno, setName, issuedAt, sheets, backfilled = true) => ({
  created_at: issuedAt + " 12:00:00+00",
  // Stored DECODED, exactly as transmittal.html writes it (safeDecodeFolderUrl):
  // a set named "Addendum #1" carries a literal '#'. The fold is what encodes.
  sp_folder_url: "https://setty.sharepoint.com/sites/NYCProjects/x/Outgoing/" + setName,
  files: { transmittalNumber: tno, milestoneName: setName, issuedAt, backfilled, sheets },
});

// Bulletin #13: BOTH sheets recorded as the series "STTQ-01". Real, verbatim.
const T001 = row("T-001", "2026-04-17_Bulletin #13", "2026-04-17", [
  { title: "E Bulletin #13", sheetNo: "STTQ-01", filename: "STTQ-01-E_Bulletin #13.pdf", revision: "0", discipline: "STTQ" },
  { title: "M Bulletin #13", sheetNo: "STTQ-01", filename: "STTQ-01-M_Bulletin #13.pdf", revision: "0", discipline: "STTQ" },
]);
// Bulletin #2 Resubmission: TECHNOLOGY sheets filed as discipline "Electrical".
const T023 = row("T-023", "2025-07-08_Bulletin #2_Resubmission", "2025-07-08", [
  { title: "TECHNOLOGY AND SECURITY LEGEND AND NOTES", sheetNo: "T-001", filename: "T001 - TECHNOLOGY AND SECURITY LEGEND AND NOTES.pdf", revision: "0", discipline: "Electrical" },
  { title: "GROUND FLOOR PLAN EAST WING TECHNOLOGY AND SECURITY PLAN", sheetNo: "T-111", filename: "T111 - GROUND FLOOR PLAN - EAST WING -TECHNOLOGY AND SECURITY PLAN.pdf", revision: "0", discipline: "Electrical" },
]);
// Addendum #1, electrical. E-211 here is also present in the 2019 baseline below —
// the newer row must win.
const T014 = row("T-014", "2025-01-21_Addendum #1", "2025-01-21", [
  { title: "GENERAL NOTES, SYMBOLS & ABBREVIATIONS", sheetNo: "E-001", filename: "E001 - GENERAL NOTES, SYMBOLS & ABBREVIATIONS.pdf", revision: "0", discipline: "Electrical" },
  { title: "GROUND FLOOR PLAN EAST WING ELECTRICAL POWER", sheetNo: "E-211", filename: "E211 - GROUND FLOOR PLAN - EAST WING - ELECTRICAL POWER.pdf", revision: "0", discipline: "Electrical", webUrl: "https://setty.sharepoint.com/x/E211.pdf" },
]);
// The 2019 baseline: same sheets, no titles, written "E-001" / "E-111".
const T009 = row("T-009", "2019-11-22_Final CD Submission", "2019-11-22", [
  { title: "", sheetNo: "E-001", filename: "E001.pdf", revision: "0", discipline: "Electrical" },
  { title: "", sheetNo: "E-111", filename: "E111.pdf", revision: "0", discipline: "Electrical" },
  { title: "", sheetNo: "E-211", filename: "E211.pdf", revision: "0", discipline: "Electrical" },
]);
const T011 = row("T-011", "2019-11-22_Final CD Submission", "2019-11-22", [
  { title: "", sheetNo: "M-121", filename: "M121.pdf", revision: "0", discipline: "Mechanical" },
  { title: "", sheetNo: "M-601", filename: "M601.pdf", revision: "0", discipline: "Mechanical" },
]);
const T010 = row("T-010", "2019-11-22_Final CD Submission", "2019-11-22", [
  { title: "", sheetNo: "FP-111", filename: "FP111.pdf", revision: "0", discipline: "Fire Protection" },
]);

const REGISTER = [T001, T023, T014, T009, T011, T010];
const out = composeCurrentSet(REGISTER);

// ── 1. Supersession: newest issuance of a sheet wins ───────────────────────
const flat = new Map(out.disciplines.flatMap((d) => d.sheets.map((s) => [s.sheetNo, s])));
check(flat.has("E211"), "E211 is in the current set");
check(flat.get("E211").issuedIn === "2025-01-21_Addendum #1",
  "E211 is shown at its ADDENDUM #1 issuance, not the 2019 baseline it also appears in");
check(flat.get("E211").title === "GROUND FLOOR PLAN EAST WING ELECTRICAL POWER",
  "...and carries the newer row's title, not the baseline's empty one");
check(flat.get("E001").issuedIn === "2025-01-21_Addendum #1", "E001 likewise resolves to the newer set");
check(flat.get("E111").issuedIn === "2019-11-22_Final CD Submission",
  "E111, never reissued, still resolves to the baseline");
check(out.supersededCount === 2, `2 older sightings were superseded (got ${out.supersededCount})`);

// ── 2. Sheet numbers normalise across eras ─────────────────────────────────
check(canonicalSheet({ sheetNo: "E-211" }).sheetNo === "E211", "a hyphenated sheet number normalises");
check(canonicalSheet({ sheetNo: "E211" }).sheetNo === "E211", "an unhyphenated one lands on the same key");
check(canonicalSheet({ sheetNo: "fp 301a" }).sheetNo === "FP301A", "case, spaces and a revision suffix are handled");
check(canonicalSheet({ sheetNo: "PD101.00" }).sheetNo === "PD101.00", "a DOB-NOW decimal filing sheet number is accepted");
check(canonicalSheet({ sheetNo: "P101.01" }).discipline === "P", "...with discipline read from the prefix");
check(sheetRank("P101.00") === 101, "a .NN filing suffix does not break the numeric sort");
check([...flat.keys()].filter((k) => k === "E211").length === 1, "E211 appears exactly once in the output");

// ── 3. Discipline comes from the PREFIX, never the stored field ────────────
const techs = out.disciplines.find((d) => d.discipline === "T");
check(!!techs, "a Technology discipline group exists");
check(techs.sheetCount === 2, `both T sheets grouped under T (got ${techs?.sheetCount})`);
check(techs.name === "Technology", "the group is named Technology");
const elec = out.disciplines.find((d) => d.discipline === "E");
check(!elec.sheets.some((s) => s.sheetNo.startsWith("T")),
  "the T sheets did NOT land under Electrical, despite the register saying discipline:'Electrical'");
check(canonicalSheet({ sheetNo: "FP-111", discipline: "Fire Protection" }).discipline === "FP",
  "FP is read as a two-letter prefix, not as F");

// ── 4. A building series is unusable, not a sheet ──────────────────────────
check(canonicalSheet({ sheetNo: "STTQ-01" }) === null, "a 4-letter series prefix is rejected");
check(out.unusable.length === 2, `both Bulletin #13 rows are reported unusable (got ${out.unusable.length})`);
check(out.unusable.every((u) => u.recordedAs === "STTQ-01"), "...and say what was recorded");
check(out.unusable[0].filename === "STTQ-01-E_Bulletin #13.pdf", "...and name the file, so it can be re-read");
check(!flat.has("STTQ01"), "the series never becomes a sheet in the set");
check(out.unusable[0].filename !== out.unusable[1].filename,
  "the E and M sheets stayed distinct rather than folding onto one 'STTQ-01' row");

// ── 5. Ordering is SET order, then sheet number ────────────────────────────
check(out.disciplines.map((d) => d.discipline).join(",") === "M,FP,E,T",
  `disciplines run in set order M,FP,E,T (got ${out.disciplines.map((d) => d.discipline).join(",")})`);
check(disciplineRank("M") < disciplineRank("E"), "mechanical precedes electrical");
check(disciplineRank("ZZ") === DISCIPLINE_ORDER.length, "an unknown discipline sorts last");
check(elec.sheets.map((s) => s.sheetNo).join(",") === "E001,E111,E211", "sheets ascend within a discipline");
check(sheetRank("E1000") > sheetRank("E221"), "sheet numbers sort numerically, not as strings");
check(sheetRank("FP301A") === 301, "a revision suffix does not break the numeric sort");

// ── 6. Provenance is reported, because the register is uneven ──────────────
check(out.sheetCount === 8, `8 real sheets composed (got ${out.sheetCount})`);
check(out.disciplines.reduce((n, d) => n + d.sheetCount, 0) === out.sheetCount,
  "the discipline counts add up to the total");
check(out.sourceSets.length === 3, `3 sets contribute current sheets (got ${out.sourceSets.length})`);
check(out.sourceSets[0].issueDate === "2025-07-08", "source sets are listed newest first");
check(out.sourceSets[0].setName === "2025-07-08_Bulletin #2_Resubmission", "...named");
const baseline = out.sourceSets.find((s) => s.issueDate === "2019-11-22");
check(baseline.currentSheets === 4, `the baseline still supplies 4 current sheets (got ${baseline?.currentSheets})`);
check(baseline.transmittalNumbers.join(",") === "T-009,T-010,T-011",
  "one set spanning several discipline transmittals lists all of them");
check(flat.get("E211").backfilled === true, "a backfilled origin is carried through to the sheet");
check(flat.get("E211").transmittalNumber === "T-014", "each sheet names the transmittal it came in on");
check(out.disciplines.every((d) => d.sheets.every((s) => s.discipline === undefined)),
  "discipline is not repeated on every sheet — the group already states it");

// ── 6c. Phase 2: per-file webUrl carried through, folder is the fallback ────
check(flat.get("E211").webUrl === "https://setty.sharepoint.com/x/E211.pdf",
  "a sheet's captured file webUrl is carried into the current set");
check(flat.get("E001").webUrl === null, "a sheet with no captured webUrl reports null (panel falls back to folder)");
check(flat.get("E211").folderUrl === "https://setty.sharepoint.com/sites/NYCProjects/x/Outgoing/2025-01-21_Addendum%20%231",
  "the set folderUrl is still present alongside the file webUrl");

// ── 6d. DOB-NOW filing suffix: identity, not a new sheet ────────────────────
// P101, P101.00 and P101.01 are one physical sheet across filings. The fold
// key strips the suffix so a re-filing SUPERSEDES its predecessor; the display
// number keeps it so the filing designation is never lost.
check(JSON.stringify(canonicalSheet({ sheetNo: "P101.00" })) ===
  JSON.stringify({ sheetNo: "P101.00", key: "P101", discipline: "P" }),
  "a DOB-NOW suffix stays in sheetNo but is stripped from the identity key");
const dobOld = row("T-D1", "2026-01-10_DOB Filing", "2026-01-10", [
  { title: "PLUMBING PLAN", sheetNo: "P101.00", filename: "P101.00.pdf", revision: "0", discipline: "P" },
]);
const dobNew = row("T-D2", "2026-03-05_DOB Refiling", "2026-03-05", [
  { title: "PLUMBING PLAN", sheetNo: "P101.01", filename: "P101.01.pdf", revision: "1", discipline: "P" },
]);
const dobFold = composeCurrentSet(prepareRegisterRows([dobOld, dobNew]));
check(dobFold.sheetCount === 1, `suffix variants fold to ONE sheet (got ${dobFold.sheetCount})`);
check(dobFold.supersededCount === 1, "the earlier filing counts as superseded");
check(dobFold.disciplines[0].sheets[0].sheetNo === "P101.01", "the newer filing's designation is what displays");
const dobMixed = composeCurrentSet(prepareRegisterRows([dobOld,
  row("T-D3", "2026-04-01_CD Set", "2026-04-01", [
    { title: "PLUMBING PLAN", sheetNo: "P-101", filename: "P101.pdf", revision: "2", discipline: "P" }])]));
check(dobMixed.sheetCount === 1 && dobMixed.disciplines[0].sheets[0].sheetNo === "P101",
  "an unsuffixed re-issue supersedes a suffixed DOB filing of the same sheet");

// ── 6e. encodeSpUrl: '%' first, then space and '#'; webUrl-style inputs stay ─
check(encodeSpUrl("https://x/50% CD Set/Addendum #2") === "https://x/50%25%20CD%20Set/Addendum%20%232",
  "'%' encodes FIRST so '50% CD' never becomes an invalid escape");
check(encodeSpUrl(null) === null && encodeSpUrl("") === null, "empty input passes through as null");

// ── 6f. setDelta: what did a set change vs everything issued before it ──────
{
  const priorRows = prepareRegisterRows([T014, T009]); // E-001, E-211 at rev 0 history
  const bulletinSheets = [
    { sheetNo: "E-211", revision: "13", filename: "E211.pdf" },     // label moved 0 -> 13
    { sheetNo: "E-001", revision: "0", filename: "E001.pdf" },      // unchanged re-issue
    { sheetNo: "M-501", revision: "2", filename: "M501.pdf" },      // never seen before
    { sheetNo: "STTQ-01", revision: "13", filename: "STTQ-01-E.pdf" }, // series key: undiffable
    { sheetNo: "E211.00", revision: "13", filename: "dup.pdf" },    // suffix variant of a sheet already in this set
  ];
  const d = setDelta(bulletinSheets, priorRows);
  check(d.newSheets.join(",") === "M501", `new sheets detected (got ${d.newSheets.join(",")})`);
  check(d.revised.length === 1 && d.revised[0].sheet === "E211" && d.revised[0].from === "0" && d.revised[0].to === "13",
    "a revision-label move is reported with from/to");
  check(d.revised[0].previouslyIn === "2025-01-21_Addendum #1", "the revised sheet names where it last appeared");
  check(d.reissued.join(",") === "E001", "an unchanged label is a re-issue, not a revision");
  check(d.unkeyable === 1, "a series key counts as undiffable, never guessed");
  check(d.priorSheetsKnown === 3, `prior fold size reported (E001, E211, E111 — got ${d.priorSheetsKnown})`);
  // With no history everything keyable is new; the E211.00 suffix variant
  // collapses into E211 within the set, so 3 not 4.
  check(setDelta([], priorRows).newSheets.length === 0 && setDelta(bulletinSheets, []).newSheets.length === 3,
    "empty set and empty history both degrade sanely");
}

// ── 7. Degenerate input ────────────────────────────────────────────────────
const empty = composeCurrentSet([]);
check(empty.sheetCount === 0 && empty.disciplines.length === 0, "an empty register composes to an empty set");
check(composeCurrentSet([row("T-1", "s", "2026-01-01", [])]).sheetCount === 0, "a set with no sheets contributes none");
check(canonicalSheet({ sheetNo: "" }) === null, "a blank sheet number is rejected");
check(canonicalSheet({}) === null, "a missing sheet number is rejected");
check(canonicalSheet({ sheetNo: "E1" }) === null, "a one-digit number is rejected as too short to be a sheet");

// ── 8. prepareRegisterRows: drop superseded, order newest-issue-first ──────
const supersededRow = { ...T014, files: { ...T014.files, superseded: true } };
const raw = [T009, T001, supersededRow, T023]; // deliberately out of order, one stale
const prepped = prepareRegisterRows(raw);
check(!prepped.some((r) => r.files.superseded === true), "a marked-superseded row is dropped before folding");
check(prepped.length === 3, `three live rows remain (got ${prepped.length})`);
check(registerIssueDate(prepped[0]) >= registerIssueDate(prepped[prepped.length - 1]),
  "rows come out newest-issue-first");
check(prepped[0].files.transmittalNumber === "T-001", "Bulletin #13 (2026-04-17) sorts first");
check(prepareRegisterRows([]).length === 0, "an empty register prepares to empty");

// ── 8b. Deterministic tiebreak: fetch order must not decide the fold ───────
// Two rows sharing an issue date tiebreak on created_at then id, so the
// connector and the panel (which fetch with different orderings) fold the
// same register identically. first-sighting-wins makes this outcome-affecting.
const tieA = { id: "aaa", created_at: "2026-05-01 12:00:00+00",
  files: { issuedAt: "2026-05-01", milestoneName: "x", sheets: [{ sheetNo: "M-101", filename: "a.pdf", revision: "1" }] } };
const tieB = { id: "bbb", created_at: "2026-05-01 12:00:00+00",
  files: { issuedAt: "2026-05-01", milestoneName: "x", sheets: [{ sheetNo: "M-101", filename: "b.pdf", revision: "2" }] } };
check(JSON.stringify(prepareRegisterRows([tieA, tieB])) === JSON.stringify(prepareRegisterRows([tieB, tieA])),
  "identical-date rows come out in one order regardless of input order");

// ── 8c. Tier-3 created_at is the ET calendar day, not the UTC slice ────────
// An 8:05pm ET filing is the NEXT day in UTC; slicing the UTC string stamped
// it a day late and could outrank a genuinely newer same-day set.
const eveningEt = { created_at: "2026-01-23T01:05:00+00:00", files: { milestoneName: "Bulletin", sheets: [] } };
check(registerIssueDate(eveningEt) === "2026-01-22",
  `a late-evening ET filing keeps its ET date (got ${registerIssueDate(eveningEt)})`);
// The whole browser path in one call: raw rows -> prepare -> compose.
check(composeCurrentSet(prepareRegisterRows(raw)).sheetCount ===
  composeCurrentSet(prepareRegisterRows(raw)).disciplines.reduce((n, d) => n + d.sheetCount, 0),
  "prepare+compose is internally consistent");

// ── 8d. Specification sections: folded like sheets, reported apart ─────────
// Shaped as the transmittal tool writes them since 2026-11-05 (kind:"spec",
// sheetNo = CSI section). K128 Reso A's 100% CD set is the model: eleven
// Division 16 sections plus one combined electrical drawing file.
const S1 = row("T-001", "2026_04_13 CO- SAPX256007.01 — 100% CD", "2026-04-13", [
  { kind: "spec", sheetNo: "16010", title: "General Provisions For Electrical Work", revision: "0", discipline: "Electrical", filename: "16010 - General Provisions For Electrical Work.pdf", webUrl: "https://setty.sharepoint.com/x/16010.pdf" },
  { kind: "spec", sheetNo: "16120", title: "Wiring Systems", revision: "0", discipline: "Electrical", filename: "16120 - Wiring Systems.pdf" },
  { kind: "spec", sheetNo: "15400", title: "Plumbing", revision: "0", discipline: "Plumbing", filename: "15400 - Plumbing.pdf" },
  { kind: "drawing", sheetNo: "", title: "Electrical drawing set", revision: "0", discipline: "Electrical", filename: "SAPX256007.00_E.pdf" },
]);
// A later addendum re-issues one section at a new revision and adds a 2004-style one.
const S2 = row("T-002", "2026-06-01_Addendum #1", "2026-06-01", [
  { kind: "spec", sheetNo: "16120", title: "Wiring Systems", revision: "1", discipline: "Electrical", filename: "16120 - Wiring Systems.pdf" },
  { kind: "spec", sheetNo: "23 05 00", title: "Common Work Results for HVAC", revision: "0", discipline: "Mechanical", filename: "23 05 00 - Common Work Results for HVAC.pdf" },
  { kind: "drawing", sheetNo: "E-101", title: "Electrical plan", revision: "1", discipline: "Electrical", filename: "E-101.pdf" },
]);
const SPEC_REGISTER = prepareRegisterRows([...REGISTER, S1, S2]);
const outS = composeCurrentSet(SPEC_REGISTER);
check(canonicalSpec({ kind: "spec", sheetNo: "16010" })?.key === "SPEC:16010", "a five-digit section keys as SPEC:16010");
check(canonicalSpec({ sheetNo: "23 05 00" })?.section === "23 05 00", "a spaced six-digit section is recognised by shape alone");
check(canonicalSpec({ sheetNo: "230500.13" })?.section === "23 05 00.13", "an unspaced six-digit section with a suffix normalises to pairs");
check(canonicalSpec({ sheetNo: "E-211" }) === null, "a sheet number is not a section");
check(canonicalSpec({ kind: "drawing", sheetNo: "16010" }) === null, "an explicit kind:drawing wins over the number shape");
check(canonicalSpec({ kind: "spec", sheetNo: "DIV 16" })?.key === "SPEC:DIV 16", "a spec with an unreadable number is still listed, keyed on its text");
check(canonicalSheet({ kind: "spec", sheetNo: "16010" }) === null, "canonicalSheet never claims a section");
check(specRank("23 05 00.13") > specRank("23 05 00"), "a suffixed section sorts after its parent");
check(outS.specCount === 4, `4 current sections (got ${outS.specCount})`);
check(outS.specifications.map((s) => s.section).join(",") === "15400,16010,16120,23 05 00",
  `sections run in CSI order (got ${outS.specifications.map((s) => s.section).join(",")})`);
const w = outS.specifications.find((s) => s.section === "16120");
check(w.revision === "1" && w.issuedIn === "2026-06-01_Addendum #1", "a re-issued section shows at its newest issuance");
check(outS.supersededSpecCount === 1, `the earlier 16120 sighting was superseded (got ${outS.supersededSpecCount})`);
check(outS.specifications.find((s) => s.section === "16010").webUrl === "https://setty.sharepoint.com/x/16010.pdf", "a section's file link is carried through");
check(outS.specifications.find((s) => s.section === "15400").discipline === "Plumbing", "a section keeps the discipline the tool set from its division");
check(outS.sheetCount === 9, `sections never count as sheets: 8 + E101 (got ${outS.sheetCount})`);
check(!outS.disciplines.some((d) => d.sheets.some((s) => /^\d/.test(s.sheetNo))), "no section landed in a discipline group");
check(outS.unusable.length === 3, `the combined E file (no sheet number) is unusable, sections are not (got ${outS.unusable.length})`);
check(!outS.unusable.some((u) => u.filename.startsWith("16")), "...and no spec file is reported unusable");
const k128 = outS.sourceSets.find((s) => s.issueDate === "2026-04-13");
check(k128.currentSpecs === 2 && k128.currentSheets === 0, `the 100% CD set still supplies 2 current sections (got ${k128?.currentSpecs}/${k128?.currentSheets})`);
{
  const prior = SPEC_REGISTER.filter((r) => r !== S2);
  const d = setDelta(S2.files.sheets, prior);
  check(d.specs.revised.length === 1 && d.specs.revised[0].section === "16120" && d.specs.revised[0].from === "0" && d.specs.revised[0].to === "1",
    "the addendum's re-issued section is reported as revised, with both labels");
  check(d.specs.newSections.join(",") === "23 05 00", "the new 2004-style section is reported new");
  check(d.newSheets.join(",") === "E101" && d.unkeyable === 0, "sheets are diffed as before and sections are not counted unkeyable");
}
check(JSON.stringify(outS) === JSON.stringify(browser.composeCurrentSet(SPEC_REGISTER)),
  "currentSetFold.js composes IDENTICALLY to currentSet.ts with specification sections in the register");
check(JSON.stringify(browser.setDelta(S2.files.sheets, SPEC_REGISTER.filter((r) => r !== S2))) ===
  JSON.stringify(setDelta(S2.files.sheets, SPEC_REGISTER.filter((r) => r !== S2))),
  "setDelta agrees across edge/browser with sections");
for (const s of [{ kind: "spec", sheetNo: "16010" }, { sheetNo: "23 05 00" }, { kind: "drawing", sheetNo: "16010" }, { sheetNo: "E-211" }]) {
  check(JSON.stringify(browser.canonicalSpec(s)) === JSON.stringify(canonicalSpec(s)), `canonicalSpec agrees across edge/browser for ${JSON.stringify(s)}`);
}

// ── 9. DRIFT GUARD: the browser mirror matches the Edge source exactly ─────
// This is what lets the panel and the connector share one answer. If someone
// edits currentSet.ts without mirroring currentSetFold.js (or vice versa), the
// composed output diverges and this fails.
const edgeJson = JSON.stringify(out);
const browserJson = JSON.stringify(browser.composeCurrentSet(REGISTER));
check(edgeJson === browserJson, "currentSetFold.js composes IDENTICALLY to currentSet.ts on the real register");
check(browser.composeCurrentSet([]).sheetCount === 0, "the mirror handles the empty register too");
for (const s of ["E-211", "fp 301a", "STTQ-01", "E1", "", "P101.00", "PD101.01"]) {
  check(JSON.stringify(browser.canonicalSheet({ sheetNo: s })) === JSON.stringify(canonicalSheet({ sheetNo: s })),
    `canonicalSheet agrees across edge/browser for "${s}"`);
}
for (const u of [null, "https://x/50% CD/Addendum #2", "https://x/plain"]) {
  check(browser.encodeSpUrl(u) === encodeSpUrl(u), `encodeSpUrl agrees across edge/browser for ${JSON.stringify(u)}`);
}
check(browser.registerIssueDate({ created_at: "2026-01-23T01:05:00+00:00", files: {} }) ===
  registerIssueDate({ created_at: "2026-01-23T01:05:00+00:00", files: {} }),
  "tier-3 ET date agrees across edge/browser");
{
  const dp = prepareRegisterRows([T014, T009]);
  const ds = [{ sheetNo: "E-211", revision: "13", filename: "E211.pdf" }, { sheetNo: "M-501", revision: "2", filename: "M501.pdf" }];
  check(JSON.stringify(browser.setDelta(ds, dp)) === JSON.stringify(setDelta(ds, dp)),
    "setDelta agrees across edge/browser");
}
check(browser.SHEET_NO_RE.source === "^([A-Z]{1,3})[-_ ]?(\\d{2,4}[A-Z]?(?:\\.\\d{1,2})?)$",
  "the mirror's SHEET_NO_RE is the shared pattern (incl. the .NN filing suffix)");
check(browser.DISCIPLINE_ORDER.join(",") === DISCIPLINE_ORDER.join(","), "DISCIPLINE_ORDER matches across edge/browser");
check(JSON.stringify(browser.prepareRegisterRows(raw)) === JSON.stringify(prepped),
  "prepareRegisterRows agrees across edge/browser");

// ── 9b. Renumbered sheets (Skyport: ED110 became EM100, 2026-12) ──────────────
// The fold knows sheets by number, so a renumbering used to leave the old number
// "current" beside the new one. Confirmed pairs remove the old number; unconfirmed
// look-alikes are only suggested.
{
  const OLD = row("T-001", "2026-07-10_75% CD Submission", "2026-07-10", [
    { title: "ELECTRICAL DEMOLITION", sheetNo: "ED110", filename: "ED110.pdf", revision: "0" },
    { title: "ELECTRICAL LIGHTING", sheetNo: "E-110", filename: "E110.pdf", revision: "0" },
    { title: "ELECTRICAL RISER", sheetNo: "E-501", filename: "E501.pdf", revision: "0" },
    { title: "MECHANICAL PLAN", sheetNo: "M-101", filename: "M101.pdf", revision: "0" },
  ]);
  const NEW = row("T-003", "2026-12-04_100% Review Set", "2026-12-04", [
    { title: "ELECTRICAL DEMOLITION", sheetNo: "EM-100.00", filename: "EM100.pdf" },
    { title: "ELECTRICAL LIGHTING PLAN", sheetNo: "EM-111.00", filename: "EM111.pdf" },
    { title: "PLANS", sheetNo: "EM-200.00", filename: "EM200.pdf" },
  ]);
  const nums = (c) => c.disciplines.flatMap((d) => d.sheets.map((x) => x.sheetNo)).sort();

  // Nothing confirmed: all seven numbers current, and the one same-title pair is suggested.
  const plain = composeCurrentSet(prepareRegisterRows([OLD, NEW]));
  check(plain.sheetCount === 7 && plain.renamedCount === 0 && plain.renamed.length === 0,
    "no confirmed rename: every number stays current");
  check(plain.possibleRenames.length === 1 && plain.possibleRenames[0].from === "ED110" && plain.possibleRenames[0].to === "EM100.00",
    "same title, new number, old not reissued -> suggested (and only that pair: different title, a generic title and an M sheet are not)");
  check(browser.composeCurrentSet(prepareRegisterRows([OLD, NEW])).possibleRenames.length === 1, "suggestions agree across edge/browser");

  // Confirmed on the row (files.renames): ED110 leaves, the suggestion goes away.
  const withRow = { ...NEW, files: { ...NEW.files, renames: [{ from: "ED-110", to: "EM100.00" }, { from: "E-110", to: "EM-111" }] } };
  const c1 = composeCurrentSet(prepareRegisterRows([OLD, withRow]));
  check(c1.renamedCount === 2 && c1.sheetCount === 5 && !nums(c1).includes("ED110") && !nums(c1).includes("E110"),
    "confirmed renames remove the old numbers (written with or without the hyphen)");
  check(c1.possibleRenames.length === 0, "a confirmed pair is no longer suggested");
  check(c1.renamed[0].replacedIn === "2026-12-04_100% Review Set" && c1.renamed[0].fromLastIssuedIn === "2026-07-10_75% CD Submission",
    "renamed[] says where the old number was last issued and what replaced it");
  check(c1.sourceSets.find((x) => x.setName === "2026-07-10_75% CD Submission").currentSheets === 2,
    "the old set's current-sheet count drops by the renamed sheets");
  check(JSON.stringify(browser.composeCurrentSet(prepareRegisterRows([OLD, withRow]))) === JSON.stringify(c1),
    "a confirmed rename folds identically in edge/browser");

  // Confirmed per sheet (sheets[].replaces), the transmittal tool's shape.
  const withSheet = row("T-003", "2026-12-04_100% Review Set", "2026-12-04", [
    { title: "ELECTRICAL DEMOLITION", sheetNo: "EM-100.00", filename: "EM100.pdf", replaces: "ED110" }]);
  check(!nums(composeCurrentSet(prepareRegisterRows([OLD, withSheet]))).includes("ED110"), "sheets[].replaces removes the old number too");

  // Safety: a rename never removes a sheet that is NEWER than its replacement,
  // or one issued in the same set as it, or when the replacement is not current.
  const backwards = { ...OLD, files: { ...OLD.files, renames: [{ from: "EM100", to: "ED110" }] } };
  check(nums(composeCurrentSet(prepareRegisterRows([backwards, NEW]))).includes("EM100.00"), "a rename pointing back at an older sheet is ignored");
  const sameSet = row("T-009", "2026-12-04_100% Review Set", "2026-12-04", [
    { title: "A", sheetNo: "E-900", filename: "a.pdf" }, { title: "B", sheetNo: "EM-900", filename: "b.pdf", replaces: "E-900" }]);
  check(composeCurrentSet(prepareRegisterRows([sameSet])).sheetCount === 2, "both numbers in one set: both stay (it was issued that way)");
  const dangling = { ...OLD, files: { ...OLD.files, renames: [{ from: "E-501", to: "EM-501" }] } };
  check(nums(composeCurrentSet(prepareRegisterRows([dangling, NEW]))).includes("E501"), "replacement not issued yet: the old number stays");
  check(composeCurrentSet(prepareRegisterRows([OLD, { ...NEW, files: { ...NEW.files, renames: [{ from: "junk", to: "EM-100" }, { from: "ED110", to: "ED110" }] } }])).renamedCount === 0,
    "unreadable or self-referencing pairs are ignored");
}

// ── 9c. planRenames: where a person's "X was renumbered to Y" is written ────────
// One rule for the connector tool and the Current Set panel's buttons.
{
  const OLDR = { ...row("T-001", "2026-07-10_75% CD Submission", "2026-07-10", [
    { title: "ELECTRICAL DEMOLITION", sheetNo: "ED110", filename: "ED110.pdf" },
    { title: "ELECTRICAL LIGHTING", sheetNo: "E-110", filename: "E110.pdf" }]), id: "old" };
  const NEWR = { ...row("T-003", "2026-12-04_100% Review Set", "2026-12-04", [
    { title: "ELECTRICAL DEMOLITION", sheetNo: "EM-100.00", filename: "EM100.pdf" },
    { title: "ELECTRICAL LIGHTING", sheetNo: "EM-110.00", filename: "EM110.pdf" }]), id: "new" };
  const rows = prepareRegisterRows([OLDR, NEWR]);
  const BY = "pm@example.com", AT = "2026-12-07T12:00:00.000Z";
  const plan = planRenames(rows, [{ from: "ED110", to: "EM100" }, { from: "E-110", to: "EM110" }], BY, AT);
  check(plan.results.every((r) => r.done) && plan.patches.length === 1 && plan.patches[0].id === "new" && plan.patches[0].renames.length === 2,
    "pairs are written on the newest row that lists the NEW number, one patch for both");
  check(plan.patches[0].renames[0].by === BY && plan.patches[0].renames[0].at === AT && plan.patches[0].renames[0].from === "ED110",
    "each stored pair carries who and when");
  // The planned write folds the way the panel and the connector expect.
  const applied = rows.map((r) => r.id === "new" ? { ...r, files: { ...r.files, renames: plan.patches[0].renames } } : r);
  check(composeCurrentSet(applied).renamedCount === 2, "the planned write removes both old numbers from the current set");
  // Idempotent, and undo takes the pair back out.
  const again = planRenames(applied, [{ from: "ED110", to: "EM100" }], BY, AT);
  check(again.results[0].alreadyRecorded === true && again.patches.length === 0, "recording a pair twice writes nothing");
  const undone = planRenames(applied, [{ from: "ED110", to: "EM100" }], BY, AT, true);
  check(undone.results[0].undone === true && undone.patches[0].renames.length === 1 && undone.patches[0].renames[0].from === "E110",
    "undo removes just that pair");
  check(planRenames(rows, [{ from: "ED110", to: "EM100" }], BY, AT, true).results[0].done === false, "undo of a pair that was never recorded says so");
  // Refusals.
  const bad = planRenames(rows, [
    { from: "junk", to: "EM100" }, { from: "EM100", to: "EM-100.00" }, { from: "E999", to: "EM100" },
    { from: "ED110", to: "EM999" }, { from: "EM100", to: "ED110" }], BY, AT);
  check(bad.results.every((r) => r.done === false) && bad.patches.length === 0, "not a sheet / same sheet / never issued / not issued yet / reversed: nothing is planned");
  check(/reversed/.test(bad.results[4].why), "a reversed pair is called out as such");
  check(JSON.stringify(browser.planRenames(rows, [{ from: "ED110", to: "EM100" }, { from: "E110", to: "EM110" }, { from: "x", to: "y" }], BY, AT))
    === JSON.stringify(planRenames(rows, [{ from: "ED110", to: "EM100" }, { from: "E110", to: "EM110" }, { from: "x", to: "y" }], BY, AT)),
    "planRenames agrees across edge/browser");
  const shipped2 = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  const tool = shipped2.slice(shipped2.indexOf('mcp.tool("record_sheet_rename"'), shipped2.indexOf('mcp.tool("get_current_set"'));
  check(/planRenames\(/.test(tool) && /capFor\(.*"projects\.edit"/.test(tool),
    "record_sheet_rename uses the shared rules and requires projects.edit");
}

// ── 10. GUARD: index.ts delegates to the module, does not redefine the fold ─
const shipped = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
check(/from ["']\.\/currentSet\.ts["']/.test(shipped), "index.ts imports the fold from ./currentSet.ts");
check(!/function composeCurrentSet\s*\(/.test(shipped), "index.ts no longer DEFINES composeCurrentSet (it imports it)");
check(shipped.includes('mode: "current-full-set"'), "the get_current_set handler still reports mode current-full-set");
check(/subfolder: z\.string\(\)\.optional\(\)/.test(shipped), "subfolder is still OPTIONAL — the full set is the default");

const total = ran;
console.log(failures
  ? `\n${failures} of ${total} assertions FAILED`
  : `\nall ${total} assertions pass (real register fixtures; edge/browser equivalence + index.ts delegation verified)`);
process.exit(failures ? 1 : 0);
