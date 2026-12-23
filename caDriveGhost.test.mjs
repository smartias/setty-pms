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

const plain = (v) => JSON.parse(JSON.stringify(v));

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

test("the drive summaries are closed to signed-out and signed-in table reads", () => {
  const dir = new URL("./supabase/migrations/", import.meta.url);
  const file = fs.readdirSync(dir).find(f => f.endsWith("_pms_drive_summaries.sql"));
  const sql = fs.readFileSync(new URL(file, dir), "utf8");
  assert.match(sql, /revoke all on public\.pms_drive_ca_summary from public, anon, authenticated/);
  assert.match(sql, /revoke all on public\.pms_drive_folder_summary from public, anon, authenticated/);
  assert.match(sql, /revoke all on function public\.pms_drive_summaries_refresh\(\) from public, anon, authenticated/);
});

test("opening a drive file: what is shown in a tab and what is downloaded", () => {
  assert.equal(g.caDriveViewType("RFI26 - MEPS Seismic Joint.PDF", 10158818), "application/pdf");
  assert.equal(g.caDriveViewType("photo.jpeg"), "image/jpeg");
  assert.equal(g.caDriveViewType("notes.txt", 0), "text/plain");
  assert.equal(g.caDriveViewType("model.rvt", 5), "");
  assert.equal(g.caDriveViewType("Submittal Forwarded.msg"), "");
  assert.equal(g.caDriveViewType("page.html"), "", "HTML from a drive is never rendered in the PMS origin");
  assert.equal(g.caDriveViewType("drawing.svg"), "", "nor SVG, which can carry script");
  assert.equal(g.caDriveViewType("huge.pdf", 200 * 1024 * 1024), "", "too big to hold in a tab");
  assert.equal(g.caDriveViewType("no extension"), "");
  assert.equal(g.caDriveViewType(null), "");
});

test("file sizes read like File Explorer", () => {
  assert.equal(g.caDriveFileSize(512), "512 B");
  assert.equal(g.caDriveFileSize(146408), "143 KB");
  assert.equal(g.caDriveFileSize(10158818), "9.7 MB");
  assert.equal(g.caDriveFileSize(52 * 1024 * 1024), "52 MB");
  assert.equal(g.caDriveFileSize(3 * 1024 * 1024 * 1024), "3.0 GB");
  assert.equal(g.caDriveFileSize(null), "");
  assert.equal(g.caDriveFileSize("x"), "");
});

test("not-logged list: drive items the log does not have, newest first", () => {
  const ix = g.caDriveIndex([
    { kind: "RFI", number: "RFI-294", drive: "N", folder: "SAP/2019/X/8. RFIs/RFI-294 MEPS Seismic Joint", files: 3, modified: "2026-11-09T00:00:00Z" },
    { kind: "RFI", number: "RFI-327", drive: "N", folder: "SAP/2019/X/8. RFIs/RFI-327 HVAC Seismic Joints", files: 4, modified: "2026-12-08T00:00:00Z" },
    { kind: "RFI", number: "RFI-339", drive: "N", folder: "SAP/2019/X/8. RFIs/RFI-339 Door Operator", files: 4, modified: "2026-12-18T00:00:00Z" },
    { kind: "Submittal", number: "230529-004-0", drive: "N", folder: "SAP/2019/X/9. Submittals/M/230529-004-0 Metraflex Connectors", files: 4, modified: "2026-12-01T00:00:00Z" },
  ]);
  const out = g.caDriveUnlogged(ix, "rfi", [{ number: "327" }, { number: "RFI-001" }]);
  assert.equal(out.map(u => u.number).join(","), "RFI-339,RFI-294");
  assert.equal(out[1].title, "MEPS Seismic Joint");
  assert.equal(out[1].files, 3);
  assert.equal(g.caDriveUnlogged(ix, "submittal", []).length, 1);
  assert.equal(g.caDriveUnlogged(ix, "submittal", [{ number: "230529-004-0" }]).length, 0);
  assert.equal(g.caDriveUnlogged(ix, "submittal", [{ number: "230529-004-1" }]).length, 1, "another revision is another item");
  assert.equal(g.caDriveUnlogged(null, "rfi", null).length, 0);
});

test("not-logged list: one item on two drives is one entry", () => {
  const ix = g.caDriveIndex([
    { kind: "RFI", number: "RFI-006", drive: "W", folder: "2023/P/8. RFIs/RFI-006 Bell", files: 1, modified: "2026-01-02T00:00:00Z" },
    { kind: "RFI", number: "RFI-006", drive: "I", folder: "2023/P/8. RFIs/RFI-006", files: 2, modified: "2026-03-02T00:00:00Z" },
  ]);
  const out = g.caDriveUnlogged(ix, "rfi", []);
  assert.equal(out.length, 1);
  assert.equal(out[0].files, 3);
  assert.equal(out[0].rows.length, 2);
  assert.equal(out[0].title, "Bell");
  assert.equal(out[0].modified, "2026-03-02T00:00:00Z");
});

test("a folder name gives the item its title", () => {
  const t = (number, folder) => g.caDriveTitle({ number, folder });
  assert.equal(t("RFI-294", "a/8. RFIs/RFI-294 MEPS Seismic Joint"), "MEPS Seismic Joint");
  assert.equal(t("220523-001-2", "a/P/220523-001-2 R2 WATTS Valves"), "WATTS Valves");
  assert.equal(t("284621.11-008-3", "a/FA/284621.11-008-3 Addressable Fire-Alarm System SD"), "Addressable Fire-Alarm System SD");
  assert.equal(t("RFI-129", "a/6. RFIs/RFI-129"), "");
  assert.equal(t("RFI-316", "a/RFI-316 - Coordination Study (E-061)"), "Coordination Study (E-061)");
  assert.equal(t("RFI-4", "a/RFI-004 Grease Trap"), "Grease Trap", "the folder wrote the number another way");
  assert.equal(t("15836-007-1", "a/M/15836-007-1 (NSCC) Electric Heaters"), "(NSCC) Electric Heaters");
  assert.equal(t("RFI-10", "a/RFI-10 R22 Refrigerant"), "R22 Refrigerant", "R22 is part of the title, not a revision mark");
});

test("a submittal number gives its spec section", () => {
  assert.equal(g.caDriveSpecSection("230529-004-0"), "23 05 29");
  assert.equal(g.caDriveSpecSection("284621.11-008-3"), "28 46 21.11");
  assert.equal(g.caDriveSpecSection("15836-007-1"), "15836");
  assert.equal(g.caDriveSpecSection("SUB-012"), "");
  assert.equal(g.caDriveSpecSection("2305291-004"), "");
  assert.equal(g.caDriveSpecSection(null), "");
});

test("caDriveSearchWords: the words a drive file search uses", () => {
  const w = t => g.caDriveSearchWords(t).join("|");
  assert.equal(w("  seismic   joint "), "seismic|joint");
  assert.equal(w("M2 plan"), "M2|plan");
  assert.equal(w("a b cd"), "", "no word of 3 or more characters");
  assert.equal(w("ab"), "");
  assert.equal(w(""), "");
  assert.equal(w(null), "");
  assert.equal(w("one two three four five six"), "one|two|three|four|five", "5 words at most");
  assert.equal(w("x rfi"), "rfi", "a single letter is dropped");
});

test("the search migration uses the same word rule as caDriveSearchWords", () => {
  const sql = fs.readFileSync(new URL("./supabase/migrations/20261222110000_pms_project_drive_search.sql", import.meta.url), "utf8");
  assert.match(sql, /length\(t\.x\) >= 2/);
  assert.match(sql, /limit 5\b/);
  assert.match(sql, /length\(u\.x\) >= 3/);
  assert.match(sql, /revoke all on function public\.pms_project_drive_search\(text, text\) from public, anon/);
});

test("the drive search matches a word in the file name or in a folder on its path", () => {
  const sql = fs.readFileSync(new URL("./supabase/migrations/20261223120000_pms_project_drive_search_folders.sql", import.meta.url), "utf8");
  assert.match(sql, /\(d\.name ilike %L or d\.folder_path ilike %L\)/, "each word: name or folder");
  assert.doesNotMatch(sql, /and d\.name ilike %L/, "no name-only clause left");
  assert.match(sql, /length\(t\.x\) >= 2/);
  assert.match(sql, /limit 5\b/);
  assert.match(sql, /length\(u\.x\) >= 3/);
  assert.match(sql, /pms_project_drive_number\(p_project_number\)/, "still follows the project's drive folder number");
  assert.match(sql, /pms_project_drive_filter\(p_project_number\)/, "still honours 'show only folders containing'");
  assert.match(sql, /limit 61\b/);
  assert.match(sql, /revoke all on function public\.pms_project_drive_search\(text, text\) from public, anon/);
  const page = fs.readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8");
  assert.doesNotMatch(page, /not folder names/, "the page no longer says folder names are not searched");
});

test("transmittal.html loads the same caDriveGhost.js version and can copy a drive folder", () => {
  const tx = fs.readFileSync(new URL("./transmittal.html", import.meta.url), "utf8");
  const m = tx.match(/<script src="caDriveGhost\.js\?v=([^"]+)"><\/script>/);
  assert.ok(m, "script tag missing, or it has no ?v=");
  assert.equal(m[1], g.CA_DRIVE_GHOST_VERSION, "bump the ?v= in transmittal.html together with CA_DRIVE_GHOST_VERSION");
  // The upload loop must fetch a drive file itself: it has no bytes until then.
  assert.match(tx, /typeof f\.fetchBlob === "function" \? await f\.fetchBlob\(/);
  assert.match(tx, /id="driveImportBtn"/);
  // Never a hand-built drive link: files come from the connector's listing.
  assert.match(tx, /\/functions\/v1\/pms-mcp\/drive-browse/);
});

test("the PM folder's subfolders are listed in name order, and the Photos folder is one row", () => {
  const rows = [
    { area: "Project Management", drive: "N", path: "02-X_PM/05-Meeting Minutes", folder: "SAP/2019/X/02-X_PM/05-Meeting Minutes", files: 59, modified: "2026-05-01", total: 3 },
    { area: "Project Management", drive: "N", path: "02-X_PM/01-SOW-Contracts-COs", folder: "SAP/2019/X/02-X_PM/01-SOW-Contracts-COs", files: 1, modified: "2020-01-01", total: 3 },
    { area: "Project Management", drive: "N", path: "02-X_PM", folder: "SAP/2019/X/02-X_PM", files: 5, modified: "2026-06-01", total: 3 },
    { area: "Photos", drive: "N", path: "05-X_PHOTOS", folder: "SAP/2019/X/05-X_PHOTOS", files: 10, modified: "2026-06-01", total: 1 },
  ];
  assert.deepEqual(g.caDriveFolders(rows, ["Project Management"]).rows.map(r => g.caDriveFolderLabel(r)),
    ["02-X_PM", "01-SOW-Contracts-COs", "05-Meeting Minutes"]);
  assert.equal(g.caDriveFolders(rows, ["Photos"]).rows.length, 1);

  const dir = new URL("./supabase/migrations/", import.meta.url);
  const file = fs.readdirSync(dir).find(f => f.endsWith("_pms_drive_folders_pm_photos.sql"));
  const sql = fs.readFileSync(new URL(file, dir), "utf8");
  assert.match(sql, /'Outgoing', 'Incoming', 'Emails', 'Project Management', 'Photos'/);
  assert.match(sql, /revoke all on public\.pms_drive_folder_summary from public, anon, authenticated/);
  assert.match(sql, /create unique index pms_drive_folder_summary_key/);

  const page = fs.readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8");
  assert.match(page, /areas=\{\["Project Management"\]\}/);
  assert.match(page, /areas=\{\["Photos"\]\}[^\n]*liveOnly/);
});

test("a submittal's revision matches whatever its zero padding; the rest is compared whole", () => {
  assert.equal(g.caDriveKey("submittal", "262726-108-001"), g.caDriveKey("submittal", "262726-108-1"));
  assert.equal(g.caDriveKey("submittal", "230593-006-000"), g.caDriveKey("submittal", "230593-006-0"));
  assert.equal(g.caDriveKey("submittal", "233300-113-01"), g.caDriveKey("submittal", "233300-113-1"));
  assert.notEqual(g.caDriveKey("submittal", "260533-021-0"), g.caDriveKey("submittal", "260533-021-1"));
  assert.notEqual(g.caDriveKey("submittal", "260533-021-0"), g.caDriveKey("submittal", "260533-21-0"));
  assert.notEqual(g.caDriveKey("submittal", "260533-021-10"), g.caDriveKey("submittal", "260533-021-1"));
  assert.equal(g.caDriveKey("submittal", "238216.11-002-0"), "23821611" + "002" + "0");
  assert.equal(g.caDriveKey("submittal", "053"), "053");
  assert.equal(g.caDriveKey("submittal", "127-01"), "12701");
});

test("log selected: only the ticked entries, in list order, capped per press", () => {
  const all = ["5", "4", "3", "2", "1"].map((n) => ({ number: "RFI-" + n }));
  assert.equal(g.CA_DRIVE_BULK_MAX, 100);
  assert.deepEqual(plain(g.caDriveBulkPick(all, {}, 100)), { list: [], over: 0 }, "nothing is ticked to start");
  const two = g.caDriveBulkPick(all, { "RFI-2": true, "RFI-5": true, "RFI-9": true }, 100);
  assert.deepEqual(two.list.map((u) => u.number).join(), "RFI-5,RFI-2", "an entry no longer in the list is not added");
  const capped = g.caDriveBulkPick(all, { "RFI-1": true, "RFI-2": true, "RFI-3": true }, 2);
  assert.equal(capped.list.map((u) => u.number).join(), "RFI-3,RFI-2");
  assert.equal(capped.over, 1);
  assert.equal(g.caDriveBulkPick(all, { "RFI-1": "yes" }, 100).list.length, 0, "only a real tick counts");
  assert.deepEqual(plain(g.caDriveBulkPick(null, null)), { list: [], over: 0 });
});

test("log selected: a second press is needed, and both tabs can do it", () => {
  const pms = fs.readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8");
  assert.equal(pms.split("onLogMany={logManyFromDrive}").length - 1, 2, "the RFI and the Submittals tab both pass it");
  assert.equal(pms.split("function logManyFromDrive(list)").length - 1, 2);
  // The batch is only added from the confirm box's button.
  assert.equal(pms.split("onLogMany(list)").length - 1, 1);
  assert.match(pms, /const logPicked = \(\) => \{[^\n]*onLogMany\(list\)/);
  assert.match(pms, /confirming && bulk\.list\.length > 0[\s\S]{0,2500}onClick=\{logPicked\}/);
  // Items go in Unreviewed, without dates, and never twice.
  assert.match(pms, /function caLogManyFromDrive[\s\S]{0,900}have\[k\][\s\S]{0,300}caItemFromDrive\(/);
  assert.match(pms, /function caItemFromDrive[\s\S]{0,500}dateReceived: "", dueDate: ""[\s\S]{0,300}intakeReviewed: false/);
});
