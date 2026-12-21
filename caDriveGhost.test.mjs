// caDriveGhost.js: the rules behind the "on the network drive" ghost rows.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const SRC = fs.readFileSync(new URL("./caDriveGhost.js", import.meta.url), "utf8");
const g = {};
vm.runInNewContext(SRC, g);

const ROWS = [
  { kind: "RFI", number: "RFI-327", drive: "N", folder: "SAP/2019/SAPX196006.00/70-SAPX196006.00_CA/8. RFIs/RFI-327 HVAC Seismic Joints", files: 4, names: ["a.pdf", "b.pdf"] },
  { kind: "RFI", number: "RFI-004", drive: "N", folder: "SAP/2024/X/8. RFIs/RFI-004 Grease", files: 2, names: [] },
  { kind: "Submittal", number: "260533-021-0", drive: "N", folder: "SAP/2019/X/9. Submittals/260533-021-0", files: 6, names: [] },
  { kind: "RFI", number: "RFI-006", drive: "W", folder: "2023/SAPX239010.00/70-SAPX239010.00_CA/8. RFIs/RFI-006 Bell", files: 1, names: [] },
  { kind: "RFI", number: "RFI-006", drive: "I", folder: "2023/SAPX239010.00/8. RFIs/RFI-006", files: 2, names: [] },
  { kind: "Submittal", number: "230500-001", drive: "SAOP", folder: "2025/P/Submittals/230500-001", files: 3, names: [] },
];

test("an RFI matches whether or not the log wrote the RFI prefix or leading zeros", () => {
  const ix = g.caDriveIndex(ROWS);
  assert.equal(g.caDriveFor(ix, "rfi", "RFI-327").length, 1);
  assert.equal(g.caDriveFor(ix, "rfi", "327").length, 1);
  assert.equal(g.caDriveFor(ix, "rfi", "004").length, 1);
  assert.equal(g.caDriveFor(ix, "rfi", "RFI 4").length, 1);
  assert.equal(g.caDriveFor(ix, "rfi", "RFI-328").length, 0);
});

test("a follow-up RFI (001.1) is not RFI-011", () => {
  const ix = g.caDriveIndex([{ kind: "RFI", number: "RFI-001.1", drive: "W", folder: "a/b", files: 4 }]);
  assert.equal(g.caDriveFor(ix, "rfi", "RFI-011").length, 0);
  assert.equal(g.caDriveFor(ix, "rfi", "11").length, 0);
  assert.equal(g.caDriveFor(ix, "rfi", "1.1").length, 1);
  assert.equal(g.caDriveFor(ix, "rfi", "RFI-001.1").length, 1);
  assert.equal(g.caDriveKey("rfi", "RFI-336."), "336");
});

test("a submittal matches on its whole number; another revision is another item", () => {
  const ix = g.caDriveIndex(ROWS);
  assert.equal(g.caDriveFor(ix, "submittal", "260533-021-0").length, 1);
  assert.equal(g.caDriveFor(ix, "submittal", "260533.021.0").length, 1);
  assert.equal(g.caDriveFor(ix, "submittal", "260533-021-1").length, 0);
  assert.equal(g.caDriveFor(ix, "submittal", "260533-021").length, 0);
});

test("an RFI number never matches a submittal folder, or the reverse", () => {
  const ix = g.caDriveIndex([{ kind: "Submittal", number: "327", drive: "N", folder: "x/y", files: 1 }]);
  assert.equal(g.caDriveFor(ix, "rfi", "327").length, 0);
  assert.equal(g.caDriveFor(ix, "submittal", "327").length, 1);
});

test("an item on two drives keeps both rows", () => {
  const rows = g.caDriveFor(g.caDriveIndex(ROWS), "rfi", "RFI-006");
  assert.equal(rows.length, 2);
  assert.equal(g.caDriveBadgeText(rows), "W: I: 3");
  assert.equal(g.caDriveSummary(rows), "3 files on the W: drive and the I: drive");
});

test("a one-letter label becomes a drive letter path, a longer one stays a name", () => {
  assert.equal(g.caDrivePath(ROWS[0]), "N:\\SAP\\2019\\SAPX196006.00\\70-SAPX196006.00_CA\\8. RFIs\\RFI-327 HVAC Seismic Joints");
  assert.equal(g.caDrivePath(ROWS[5]), "SAOP drive: 2025\\P\\Submittals\\230500-001");
  assert.equal(g.caDriveName(ROWS[5]), "SAOP drive");
  assert.equal(g.caDriveName(ROWS[0]), "N: drive");
});

test("wording for one file", () => {
  const rows = [{ kind: "RFI", number: "1", drive: "n", folder: "a", files: 1 }];
  assert.equal(g.caDriveSummary(rows), "1 file on the N: drive");
  assert.equal(g.caDriveBadgeText(rows), "N: 1");
});

test("bad input gives nothing, never a throw", () => {
  assert.deepEqual(Object.keys(g.caDriveIndex(null)), []);
  assert.deepEqual(Object.keys(g.caDriveIndex([null, {}, { kind: "RFI", number: "", drive: "N", folder: "a", files: 2 },
    { kind: "RFI", number: "5", drive: "N", folder: "a", files: 0 }, { kind: "RFI", number: "5", drive: "", folder: "a", files: 2 }])), []);
  assert.equal(g.caDriveFor(null, "rfi", "1").length, 0);
  assert.equal(g.caDriveFor({}, "rfi", "").length, 0);
  assert.equal(g.caDrivePath(null), "");
  assert.equal(g.caDriveBadgeText([]), "");
  assert.equal(g.caDriveSummary(null), "");
});

test("SettyPMS.html loads the script before its JSX and calls the database function", () => {
  const html = fs.readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8");
  const m = html.match(/<script src="caDriveGhost\.js\?v=([^"]+)"><\/script>/);
  assert.ok(m, "script tag missing, or it has no ?v=");
  assert.equal(m[1], g.CA_DRIVE_GHOST_VERSION, "bump the ?v= in SettyPMS.html together with CA_DRIVE_GHOST_VERSION");
  const tag = m.index;
  assert.ok(tag < html.indexOf('type="text/x-pms-jsx"'), "must load before the JSX blocks");
  assert.ok(html.includes("/rest/v1/rpc/pms_ca_drive_files"));
});

test("the migration keeps the function away from signed-out callers", () => {
  const dir = new URL("./supabase/migrations/", import.meta.url);
  const file = fs.readdirSync(dir).find(f => f.endsWith("_pms_ca_drive_files.sql"));
  const sql = fs.readFileSync(new URL(file, dir), "utf8");
  assert.match(sql, /revoke all on function public\.pms_ca_drive_files\(text\) from public, anon/);
  assert.match(sql, /grant execute on function public\.pms_ca_drive_files\(text\) to authenticated/);
  assert.match(sql, /set search_path = public, pg_temp/);
});

// ── Part 2: Outgoing / Incoming / Emails folders ────────────────────────────
const FOLDERS = [
  { area: "Outgoing", drive: "N", path: "99-X_OUTGOING/2026-08-11-Bulletin#2R2", folder: "SAP/2019/X/99-X_OUTGOING/2026-08-11-Bulletin#2R2", files: 4, modified: "2026-08-11T20:32:17+00:00", total: 120 },
  { area: "Outgoing", drive: "N", path: "99-X_OUTGOING/2026-10-22 HTHW", folder: "SAP/2019/X/99-X_OUTGOING/2026-10-22 HTHW", files: 1, modified: "2026-10-22T15:40:33+00:00", total: 120 },
  { area: "Emails", drive: "N", path: "email/2026-12", folder: "SAP/2019/X/email/2026-12", files: 23, modified: "2026-12-20T12:30:42+00:00", total: 24 },
  { area: "Incoming", drive: "N", path: "01-X_INCOMING/2026-12-17-Study", folder: "SAP/2019/X/01-X_INCOMING/2026-12-17-Study", files: 2, modified: "2026-12-18T14:29:40+00:00", total: 60 },
  { area: "Incoming", drive: "N", path: "01-X_INCOMING/empty", folder: "SAP/2019/X/01-X_INCOMING/empty", files: 0, modified: null, total: 60 },
];

test("folders: outgoing goes by folder name, not by file date", () => {
  const rows = [
    { area: "Outgoing", drive: "N", path: "99-X_OUTGOING/2025-07-08_Bulletin #1 - Copy", folder: "a/2025-07-08_Bulletin #1 - Copy", files: 13, modified: "2026-11-13T04:00:00+00:00" },
    { area: "Outgoing", drive: "N", path: "transfers/outgoing", folder: "a/transfers/outgoing", files: 2590, modified: "2026-12-20T06:00:00+00:00" },
    { area: "Outgoing", drive: "N", path: "99-X_OUTGOING/2026-10-22 HTHW", folder: "a/2026-10-22 HTHW", files: 1, modified: "2026-10-22T15:00:00+00:00" },
    { area: "Outgoing", drive: "N", path: "99-X_OUTGOING/Archive", folder: "a/Archive", files: 2, modified: "2026-12-21T00:00:00+00:00" },
    { area: "Outgoing", drive: "N", path: "99-X_OUTGOING/2026-08-11-Bulletin#2R2", folder: "a/2026-08-11-Bulletin#2R2", files: 4, modified: "2026-08-11T20:00:00+00:00" },
  ];
  assert.deepEqual(g.caDriveFolders(rows, ["Outgoing"]).rows.map(r => g.caDriveFolderLabel(r)),
    ["2026-10-22 HTHW", "2026-08-11-Bulletin#2R2", "2025-07-08_Bulletin #1 - Copy", "Archive", "outgoing"]);
});

test("folders: emails and incoming still go by newest file", () => {
  const out = g.caDriveFolders(FOLDERS, ["Emails", "Incoming"]);
  assert.deepEqual(out.rows.map(r => g.caDriveFolderLabel(r)), ["2026-12", "2026-12-17-Study"]);
});

test("folders: one area, newest first, with the database's total", () => {
  const out = g.caDriveFolders(FOLDERS, ["Outgoing"]);
  assert.deepEqual(out.rows.map(r => g.caDriveFolderLabel(r)), ["2026-10-22 HTHW", "2026-08-11-Bulletin#2R2"]);
  assert.equal(out.total, 120);
  assert.equal(out.files, 5);
});

test("folders: two areas together add their totals and drop empty folders", () => {
  const out = g.caDriveFolders(FOLDERS, ["Emails", "Incoming"]);
  assert.deepEqual(out.rows.map(r => r.area), ["Emails", "Incoming"]);
  assert.equal(out.total, 84);
  assert.equal(g.caDrivePath(out.rows[0]), "N:\\SAP\\2019\\X\\email\\2026-12");
});

test("folders: bad input gives an empty list", () => {
  assert.equal(g.caDriveFolders(null, ["Outgoing"]).rows.length, 0);
  assert.equal(g.caDriveFolders(FOLDERS, "Proposals").total, 0);
  assert.equal(g.caDriveFolderLabel(null), "");
  assert.equal(g.caDriveFolderLabel({ path: "transfers/outgoing" }), "outgoing");
});

test("SettyPMS.html calls the folders function, and its migration is closed to signed-out callers", () => {
  const html = fs.readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8");
  assert.ok(html.includes("/rest/v1/rpc/pms_project_drive_folders"));
  const dir = new URL("./supabase/migrations/", import.meta.url);
  const file = fs.readdirSync(dir).find(f => f.endsWith("_pms_project_drive_folders.sql"));
  const sql = fs.readFileSync(new URL(file, dir), "utf8");
  assert.match(sql, /revoke all on function public\.pms_project_drive_folders\(text\) from public, anon/);
  assert.match(sql, /grant execute on function public\.pms_project_drive_folders\(text\) to authenticated/);
});

// ── Part 3: the note written into SharePoint ────────────────────────────────
test("note entries: one list per SharePoint area folder, in reading order", () => {
  const ca = [
    { kind: "RFI", number: "RFI-010", drive: "N", folder: "SAP/X/8. RFIs/RFI-010 Ducts", files: 2 },
    { kind: "RFI", number: "RFI-9", drive: "N", folder: "SAP/X/8. RFIs/RFI-9 Pipes", files: 1 },
    { kind: "Submittal", number: "260533-021-0", drive: "N", folder: "SAP/X/9. Submittals/260533-021-0", files: 6 },
    { kind: "RFI", number: "RFI-11", drive: "N", folder: "SAP/X/8. RFIs/RFI-11", files: 0 },
  ];
  const out = g.caDriveNoteEntries(ca, FOLDERS);
  assert.deepEqual(Array.from(out.RFIs, e => e.label), ["RFI-9 Pipes", "RFI-010 Ducts"]);
  assert.equal(out.RFIs[0].path, "N:\\SAP\\X\\8. RFIs\\RFI-9 Pipes");
  assert.equal(out.Submittals.length, 1);
  assert.deepEqual(Array.from(out.Outgoing, e => e.label), ["2026-10-22 HTHW", "2026-08-11-Bulletin#2R2"]);
  assert.deepEqual(Array.from(out.Emails, e => e.label), ["Emails: 2026-12", "Incoming: 2026-12-17-Study"]);
});

test("note entries: nothing in, four empty lists out", () => {
  const out = g.caDriveNoteEntries(null, undefined);
  assert.deepEqual(Object.keys(out), ["RFIs", "Submittals", "Outgoing", "Emails"]);
  assert.equal(out.RFIs.length + out.Submittals.length + out.Outgoing.length + out.Emails.length, 0);
});

test("note text: says the files are not in SharePoint, lists each folder with its path", () => {
  const text = g.caDriveNoteText({ heading: "RFI files on the network drive", projectLabel: "SAPX196006.00 - Tabler Quad", when: "2026-12-21",
    entries: [{ label: "RFI-327 HVAC Seismic Joints", files: 4, path: "N:\\SAP\\2019\\X\\8. RFIs\\RFI-327 HVAC Seismic Joints" }, { label: "RFI-9", files: 1, path: "N:\\a" }] });
  const lines = text.split("\r\n");
  assert.equal(lines[0], "RFI files on the network drive");
  assert.equal(lines[1], "SAPX196006.00 - Tabler Quad");
  assert.ok(text.includes("NOT in this SharePoint folder"));
  assert.ok(text.includes("Written by the PMS on 2026-12-21"));
  assert.ok(lines.includes("2 folders:"));
  assert.ok(lines.includes("RFI-327 HVAC Seismic Joints  (4 files)"));
  assert.ok(lines.includes("    N:\\SAP\\2019\\X\\8. RFIs\\RFI-327 HVAC Seismic Joints"));
  assert.ok(lines.includes("RFI-9  (1 file)"));
  assert.ok(!text.replace(/\r\n/g, "").includes("\n"), "CRLF only");
});

test("the note has one fixed name, so a refresh replaces it", () => {
  assert.match(g.CA_DRIVE_NOTE_NAME, /Files on the network drive\.txt$/);
  assert.doesNotMatch(g.CA_DRIVE_NOTE_NAME, /[\\/:*?"<>|]/);
});

test("the drive summaries are closed to signed-out and signed-in table reads", () => {
  const dir = new URL("./supabase/migrations/", import.meta.url);
  const file = fs.readdirSync(dir).find(f => f.endsWith("_pms_drive_summaries.sql"));
  const sql = fs.readFileSync(new URL(file, dir), "utf8");
  assert.match(sql, /revoke all on public\.pms_drive_ca_summary from public, anon, authenticated/);
  assert.match(sql, /revoke all on public\.pms_drive_folder_summary from public, anon, authenticated/);
  assert.match(sql, /revoke all on function public\.pms_drive_summaries_refresh\(\) from public, anon, authenticated/);
});
