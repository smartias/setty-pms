// driveMapping.js: labels, sort and filter for the Admin console's
// "Drive folders" tab.
//
//   node --test driveMapping.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

// A plain browser script: run it the way a page does and read the globals.
const SRC = readFileSync(new URL("./driveMapping.js", import.meta.url), "utf8");
const D = {};
vm.runInNewContext(SRC, D);
const plain = (v) => JSON.parse(JSON.stringify(v));

const row = (o) => ({ id: "x", number: "SAPX1.01", name: "Job", team: "NY", status: "In Progress", drive_number: null, folder_filter: null,
  own_files: false, used_files: false, own_folders: 0, own_ca: 0, used_folders: 0, used_ca: 0, shown_folders: 0, shown_ca: 0,
  used_is_project: true, same_base: [], log_items: 0, ...o });

test("the folder text splits on commas, semicolons and new lines", () => {
  assert.deepEqual(plain(D.driveFilterTerms(" Package A; Kissena ,\n a ,, 9. Submittals/P ")), ["Package A", "Kissena", "9. Submittals/P"]);
  assert.deepEqual(plain(D.driveFilterTerms(null)), []);
  assert.deepEqual(plain(D.driveFilterTerms(" , ; ")), []);
});

test("the database splits the folder text on the same characters and drops the same short pieces", () => {
  const sql = readFileSync(new URL("./supabase/migrations/20261222160000_pms_drive_mapping_admin.sql", import.meta.url), "utf8");
  assert.ok(sql.includes(String.raw`regexp_split_to_array(coalesce(p_text, ''), '[,;\n\r]+')`), "the split in pms_drive_filter_patterns changed: change driveFilterTerms with it");
  assert.ok(sql.includes("where length(t.x) >= 2;"), "the minimum length in pms_drive_filter_patterns changed");
  assert.ok(SRC.includes(String.raw`split(/[,;\n\r]+/)`) && SRC.includes("s.length >= 2"));
});

test("a row's state", () => {
  assert.equal(D.driveMapState(row({ own_files: true, used_files: true, used_folders: 5 })), "ok");
  assert.equal(D.driveMapState(row({})), "missing");
  assert.equal(D.driveMapState(row({ same_base: [{ number: "SAPX1.00", folders: 9, ca: 2, is_project: true }] })), "suggest");
  assert.equal(D.driveMapState(row({ drive_number: "SAPX1.00", used_files: true, used_folders: 9, shown_folders: 9 })), "mapped");
  assert.equal(D.driveMapState(row({ drive_number: "SAPX9.00" })), "broken");
  assert.equal(D.driveMapState(row({ drive_number: "SAPX1.00", folder_filter: "Pakage A", used_files: true, used_folders: 9, used_ca: 3 })), "hidden");
  // A filter on a number whose files are all outside the listed areas hides nothing that was shown.
  assert.equal(D.driveMapState(row({ drive_number: "SAPX1.00", folder_filter: "Package A", used_files: true })), "mapped");
  // A one-character filter is no filter.
  assert.equal(D.driveMapState(row({ own_files: true, used_files: true, used_folders: 4, folder_filter: "a" })), "ok");
});

test("needs attention: no folder, a number that finds nothing, a filter that hides everything", () => {
  const states = { ok: false, mapped: false, missing: true, suggest: true, broken: true, hidden: true };
  const rows = {
    ok: row({ used_files: true, used_folders: 1 }), mapped: row({ drive_number: "A", used_files: true }), missing: row({}),
    suggest: row({ same_base: [{ number: "SAPX1.00" }] }), broken: row({ drive_number: "A" }),
    hidden: row({ folder_filter: "zz", used_files: true, used_folders: 2 }),
  };
  for (const [k, want] of Object.entries(states)) {
    assert.equal(D.driveMapState(rows[k]), k);
    assert.equal(D.driveMapNeedsAttention(rows[k]), want, k);
  }
});

test("the suggestion prefers a PMS project, then the most folders", () => {
  const r = row({ same_base: [
    { number: "SAPX1.05", folders: 400, ca: 0, is_project: false },
    { number: "SAPX1.02", folders: 3, ca: 0, is_project: true },
    { number: "SAPX1.00", folders: 200, ca: 79, is_project: true },
  ] });
  assert.equal(D.driveMapSuggestion(r).number, "SAPX1.00");
  assert.equal(D.driveMapSuggestion(row({})), null);
});

test("filter and sort: attention first, then the projects with the most logged items", () => {
  const rows = [
    row({ id: "a", number: "SAPX2.00", used_files: true, used_folders: 3 }),
    row({ id: "b", number: "SAPX3.01", log_items: 2 }),
    row({ id: "c", number: "SAPX4.01", log_items: 58, same_base: [{ number: "SAPX4.00" }] }),
    row({ id: "d", number: "DC1.00", team: "DC", drive_number: "DC1.99" }),
    row({ id: "e", number: "SAPX5.01", name: "Bush Terminal", drive_number: "SAPX5.00", used_files: true }),
  ];
  const ids = (o) => plain(D.driveMapFilterRows(rows, o).map((r) => r.id));
  assert.deepEqual(ids({ show: "all" }), ["d", "c", "b", "e", "a"]);
  assert.deepEqual(ids({ show: "attention" }), ["d", "c", "b"]);
  assert.deepEqual(ids({ show: "mapped" }), ["d", "e"]);
  assert.deepEqual(plain(D.driveMapFilterRows([...rows, row({ id: "f", number: "SAPX6.00", used_files: true, hide_unlogged: true })], { show: "mapped" }).map((r) => r.id)), ["d", "e", "f"], "the hide switch is a setting too");
  assert.deepEqual(ids({ show: "all", team: "ny" }), ["c", "b", "e", "a"]);
  assert.deepEqual(ids({ show: "all", q: "bush TERM" }), ["e"]);
  assert.deepEqual(ids({ show: "all", q: "sapx5.00" }), ["e"], "the drive number is searched too");
  assert.deepEqual(plain(D.driveMapCounts(rows)), { broken: 1, suggest: 1, missing: 1, hidden: 0, mapped: 1, ok: 1, attention: 3, total: 5 });
});

test("the Admin console loads this version of the script, and has the tab", () => {
  const html = readFileSync(new URL("./SettyAdmin.html", import.meta.url), "utf8");
  assert.ok(html.includes(`<script src="driveMapping.js?v=${D.DRIVE_MAPPING_VERSION}"></script>`), "bump the ?v= in SettyAdmin.html with DRIVE_MAPPING_VERSION");
  assert.ok(html.includes('{ key: "drivemap", label:') && html.includes("drivemap: renderDriveMap"));
  for (const fn of ["pms_admin_drive_mapping", "pms_admin_set_project_drive"]) {
    assert.ok(html.includes(`/rest/v1/rpc/${fn}`), `${fn} is not called`);
  }
});

test("the hide switch: the Admin console sends it, the database stores it, the PMS page reads it", () => {
  const html = readFileSync(new URL("./SettyAdmin.html", import.meta.url), "utf8");
  assert.ok(html.includes("p_hide_unlogged: hide"), "the Admin console does not send the switch");
  const sql = readFileSync(new URL("./supabase/migrations/20261222160100_pms_drive_hide_unlogged.sql", import.meta.url), "utf8");
  assert.ok(sql.includes("p_hide_unlogged boolean default null") && sql.includes("'{driveHideUnlogged}'"));
  assert.ok(sql.includes("drop function if exists public.pms_admin_set_project_drive(text, text, text);"), "two versions of the save function leave PostgREST unable to choose");
  const pms = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8");
  assert.equal(pms.split("hidden={project.driveHideUnlogged === true}").length - 1, 2, "both the RFI and the Submittals tab pass the switch");
  // Hidden still says how many, so a PM knows something is there.
  assert.match(pms, /if \(hidden\) \{[\s\S]{0,400}all\.length/);
});

test("the report unpacks each project's document once (it timed out for a signed-in admin when it did not)", () => {
  const sql = readFileSync(new URL("./supabase/migrations/20261222160200_pms_drive_mapping_fast.sql", import.meta.url), "utf8");
  const body = sql.slice(sql.indexOf("create or replace function public.pms_admin_drive_mapping"));
  assert.ok(body.includes("jsonb_to_record(p.project)"));
  // A signed-in user's statement limit is 8 s; `project->>'x'` re-reads a ~1 MB document per field.
  assert.equal((body.match(/project\s*->/g) || []).length, 0, "read fields from the unpacked record, not project->");
});
