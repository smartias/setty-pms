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
  const tag = html.indexOf('<script src="caDriveGhost.js"></script>');
  assert.ok(tag > 0, "script tag missing");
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
