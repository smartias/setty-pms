// Newest drawing set per discipline.
//
//   node --test supabase/functions/pms-mcp/latestDrawingSets.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pickLatestSets, kindOf, isPartial, dateOf, disciplineOf, newestDatedFolders, groupSets } from "./latestDrawingSets.ts";

const here = new URL(".", import.meta.url);
const read = (p) => readFileSync(new URL(p, here), "utf8");

const az = (folderPath, name, extra = {}) => ({ itemId: "az:NY.N:SAP/2023/SAPX236010.00/" + folderPath + "/" + name, name, folderPath, storage: "drive", ...extra });

// Skyport Marina as it stood on 2026-12-02.
const SKYPORT = [
  az("26-SAPX236010.00_E/04-PDF-CHECK SETS/2026-12-01", "SAPX236010.00_E_MARINA.pdf", { modified: "2026-12-02T14:36:13Z" }),
  az("26-SAPX236010.00_E/04-PDF-CHECK SETS/2026-11-18", "SAPX236010.00_E_GARAGE.pdf", { modified: "2026-12-01T21:35:19Z" }),
  az("26-SAPX236010.00_E/04-PDF-CHECK SETS/2026-11-18", "SAPX236010.00_E_MARINA (1).pdf", { modified: "2026-12-01T21:35:01Z" }),
  az("26-SAPX236010.00_E/04-PDF-CHECK SETS/2026-11-17_Marina", "SAPX236010.00_E_Marina.pdf"),
  az("26-SAPX236010.00_E/03-MARKUPS", "SAPX236010.00_E_MARINA_DM Markups.pdf", { modified: "2026-11-17T00:23:58Z" }),
  az("26-SAPX236010.00_E/03-MARKUPS/2026-07-19_LJ Markups", "SAPX236010.00_E_MARINA.pdf", { modified: "2026-07-22T13:53:51Z" }),
  az("60-SAPX236010.00_QA-QC/Plumbing", "2026-07-21_PLUMBING_SKYPORT MARINA_FULL SET.pdf", { area: "QAQC", discipline: "P", modified: "2026-07-21T15:09:09Z" }),
  az("60-SAPX236010.00_QA-QC/Plumbing", "2026-07-21_PLUMBING_SKYPORT MARINA_FULL SET-DTQC.pdf", { area: "QAQC", discipline: "P", modified: "2026-07-22T19:12:15Z" }),
  az("99-SAPX236010.00_OUTGOING/2026-07-10_75% CD Submission", "SAPX236010.00_P.pdf", { area: "Outgoing", setDate: "2026-07-10" }),
  az("99-SAPX236010.00_OUTGOING/2026-07-10_75% CD Submission", "SAPX236010.00_E_MARINA.pdf", { area: "Outgoing", setDate: "2026-07-10" }),
  az("99-SAPX236010.00_OUTGOING/2026-08-03_Demo Sheets", "SAPX236010_P_Demo.pdf", { area: "Outgoing", setDate: "2026-08-03" }),
  az("99-SAPX236010.00_OUTGOING/2026-08-03_Demo Sheets", "SAPX236010_E_Demo.pdf", { area: "Outgoing", setDate: "2026-08-03" }),
  az("99-SAPX236010.00_OUTGOING/2026-07-30_Forms", "14.0 - PW3 Setty.pdf", { area: "Outgoing", setDate: "2026-07-30" }),
  az("99-SAPX236010.00_OUTGOING/2026-11-24_Panel Information Needed", "Panel Schedule Sheet Extracted.pdf", { area: "Outgoing" }),
  az("22-SAPX236010.00_P/06-CUTSHEETS", "Water heater plumbing cut sheet.pdf"),
];

test("Skyport: electrical from the 12/01 check set, plumbing from the 07-21 QA-QC set", () => {
  const r = pickLatestSets(SKYPORT);
  const e = r.disciplines.find((d) => d.discipline === "E");
  const p = r.disciplines.find((d) => d.discipline === "P");
  assert.equal(e.latest.date, "2026-12-01");
  assert.equal(e.latest.kind, "check-set");
  assert.deepEqual(e.latest.files.map((f) => f.name), ["SAPX236010.00_E_MARINA.pdf"]);
  assert.equal(e.latestIssued.date, "2026-07-10");
  assert.equal(p.latest.date, "2026-07-21");
  assert.equal(p.latest.kind, "qaqc");
  assert.deepEqual(p.latest.files.map((f) => f.name), ["2026-07-21_PLUMBING_SKYPORT MARINA_FULL SET.pdf"]);
  assert.equal(p.latestIssued.date, "2026-07-10");
  // The demo sheets are newer than the full set but only part of it.
  assert.equal(p.newerPartials.length, 1);
  assert.equal(p.newerPartials[0].files[0].name, "SAPX236010_P_Demo.pdf");
  // The marked-up copy beside it is a QC markup to back-check, not the set.
  assert.equal(p.qcMarkups.length, 1);
  assert.match(p.qcMarkups[0].files[0].name, /DTQC/);
  // Plumbing is months behind electrical.
  assert.equal(r.newestDate, "2026-12-01");
  assert.equal(p.daysBehindNewest, 133);
  assert.equal(p.stale, true);
  assert.equal(e.stale, false);
  assert.deepEqual(r.staleDisciplines, ["P"]);
  assert.deepEqual(r.notFound, ["M", "FP", "FA"]);
});

test("markups since the last issued set are offered to back-check, not as markups of the newest set", () => {
  const r = pickLatestSets(SKYPORT);
  const e = r.disciplines.find((d) => d.discipline === "E");
  assert.equal(e.qcMarkups.length, 0);
  // Electrical was last issued 07-10; DM (11-17) and LJ (07-19) marked up
  // plots made since, and the 12-01 set should have picked them up.
  assert.deepEqual(e.markupsSinceIssue.map((m) => m.date), ["2026-11-17", "2026-07-19"]);
  assert.match(e.markupsSinceIssue[0].files[0].name, /DM Markups/);
  assert.match(e.markupsSinceIssue[1].folderPath, /LJ Markups$/);
  // Plumbing's DTQC copy marks up the newest set itself.
  const p = r.disciplines.find((d) => d.discipline === "P");
  assert.equal(p.qcMarkups.length, 1);
  assert.equal(p.markupsSinceIssue.length, 0);
});

test("a markup from before the last issue is not offered", () => {
  const r = pickLatestSets([
    az("26-X_E/04-PDF-CHECK SETS/2026-12-01", "X_E.pdf"),
    az("99-X_OUTGOING/2026-07-10_75% CD", "X_E.pdf", { area: "Outgoing" }),
    az("26-X_E/03-MARKUPS/2026-05-01_AB Markups", "X_E.pdf"),
  ]);
  assert.equal(r.disciplines[0].markupsSinceIssue.length, 0);
});

test("two buildings in one dated folder are one set", () => {
  const sets = groupSets(SKYPORT).filter((s) => s.discipline === "E" && s.date === "2026-11-18");
  assert.equal(sets.length, 1);
  assert.equal(sets[0].files.length, 2);
});

test("kinds", () => {
  assert.equal(kindOf({ name: "x_E.pdf", folderPath: "26-X_E/04-PDF-CHECK SETS/2026-12-01" }), "check-set");
  assert.equal(kindOf({ name: "x_E.pdf", folderPath: "26-X_E/03-MARKUPS/2026-07-19_LJ Markups" }), "markup");
  assert.equal(kindOf({ name: "2024-02-12_ELECTRICAL_SKYPORT MARINA-MK Comments.pdf", folderPath: "60-X_QA-QC" }), "markup");
  assert.equal(kindOf({ name: "set.pdf", folderPath: "09 ✅ QAQC/2026-11-20_CD QAQC" }), "qaqc");
  assert.equal(kindOf({ name: "set.pdf", folderPath: "Outgoing/2026-07-10 75 CD" }), "issued");
  assert.equal(kindOf({ name: "calc.pdf", folderPath: "22-X_P/05-CALC" }), null);
});

test("partial sets", () => {
  assert.equal(isPartial("SAPX236010_P_Demo.pdf"), true);
  assert.equal(isPartial("236010.00_E-501.00.pdf"), true);
  assert.equal(isPartial("236010.00_ED-110.00.pdf"), true);
  assert.equal(isPartial("SAPX236010.00_E_MARINA.pdf"), false);
  assert.equal(isPartial("2026-07-21_PLUMBING_SKYPORT MARINA_FULL SET.pdf"), false);
});

test("dates: file name, then the deepest dated folder, then set date, then modified", () => {
  assert.deepEqual(dateOf({ name: "2026-07-21_PLUMBING.pdf", folderPath: "60-X_QA-QC/Plumbing" }), { date: "2026-07-21", basis: "file name" });
  assert.deepEqual(dateOf({ name: "x.pdf", folderPath: "26-X_E/04-PDF-CHECK SETS/2026-11-17_Marina" }), { date: "2026-11-17", basis: "folder name" });
  assert.deepEqual(dateOf({ name: "x.pdf", folderPath: "Outgoing/2026_07_10 75 CD" }), { date: "2026-07-10", basis: "folder name" });
  assert.deepEqual(dateOf({ name: "x.pdf", folderPath: "Outgoing/Bid", setDate: "2026-03-01" }), { date: "2026-03-01", basis: "set date" });
  assert.deepEqual(dateOf({ name: "x.pdf", folderPath: "QAQC", modified: "2026-05-05T10:00:00Z" }), { date: "2026-05-05", basis: "modified" });
});

test("disciplines: index value, then the name, then the folder; forms and reports drop out", () => {
  assert.equal(disciplineOf({ name: "SAPX236010.00_P.pdf", folderPath: "Outgoing/x" }), "P");
  assert.equal(disciplineOf({ name: "MARINA.pdf", folderPath: "21-SAPX236010.00_FP/04-PDF-CHECK SETS/2026-10-01" }), "FP");
  assert.equal(disciplineOf({ name: "Fire Alarm Set.pdf", folderPath: "Outgoing/x" }), "FA");
  assert.equal(disciplineOf({ name: "14.0 - PW3 Setty.pdf", folderPath: "Outgoing/2026-07-30_Forms" }), null);
  assert.equal(disciplineOf({ name: "x.pdf", folderPath: "y", discipline: "EN" }), null);
});

test("SharePoint and drive copies of the same set stay separate sets", () => {
  const r = groupSets([
    az("99-X_OUTGOING/2026-08-03_Demo Sheets", "SAPX236010_P_Demo.pdf", { area: "Outgoing" }),
    { itemId: "b!x|1", name: "SAPX236010_P_Demo.pdf", folderPath: "Outgoing/2026-08-03_Demo Sheets", storage: "sharepoint" },
  ]);
  assert.equal(r.length, 2);
});

test("newest dated check-set folders first", () => {
  assert.deepEqual(newestDatedFolders(["2023-11-13", "2026-12-01", "2026-07-09_Marina", "2026-11-18", "Old"], 3), ["2026-12-01", "2026-11-18", "2026-07-09_Marina"]);
});

test("the tool reads the check-set folders live and the skill calls it in Step 0", () => {
  const src = read("index.ts");
  assert.match(src, /mcp\.tool\("find_latest_drawing_sets"/);
  assert.match(src, /newestDatedFolders\(/);
  assert.match(src, /for \(const want of \[CHECK_SET_FOLDER_RE, MARKUP_FOLDER_RE\]\)/, "03-MARKUPS is read live too");
  assert.match(src, /markupsSinceIssue: d\.markupsSinceIssue\.map\(setOut\)/);
  const skill = read("../../../.claude/skills/qa-coordination-review/SKILL.md");
  assert.match(skill, /find_latest_drawing_sets/);
  assert.match(skill, /`markupsSinceIssue`/);
});
