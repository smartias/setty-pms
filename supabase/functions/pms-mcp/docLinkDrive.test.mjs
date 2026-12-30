// docLinkDrive.ts: which reference links a review may keep (https, or a file
// on the project's network drive), plus drift anchors for the two save tools
// and the PMS page that opens a drive link.
//
//   node --test supabase/functions/pms-mcp/docLinkDrive.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { splitDocLinks, docLinksDroppedNote, DOC_LINK_PATH_MAX } from "./docLinkDrive.ts";
import { parseDriveBrowseBody } from "./driveBrowse.ts";

const here = dirname(fileURLToPath(import.meta.url));
const index = readFileSync(join(here, "index.ts"), "utf8");
const page = readFileSync(join(here, "..", "..", "..", "SettyPMS.html"), "utf8");
const SPEC = "SAP/2019/SAPX196006.00/40-SAPX196006.00_OUTGOING/2025-05-08_100% Submission/Specs/23 33 00 Air Duct Accessories.pdf";

test("an https link is kept as it was", () => {
  const r = splitDocLinks([{ label: "M601", url: "https://setty.sharepoint.com/x/M601.pdf", kind: "sheet" }], "NY");
  assert.deepEqual(r.web, [{ label: "M601", url: "https://setty.sharepoint.com/x/M601.pdf", kind: "sheet" }]);
  assert.equal(r.drive.length + r.dropped.length, 0);
});

test("a drive file is kept as drive + path, with no url", () => {
  const r = splitDocLinks([{ label: "23 33 00", driveId: "az:NY.N:" + SPEC, kind: "spec" }], "ny");
  assert.deepEqual(r.drive, [{ label: "23 33 00", drive: "N", path: SPEC, kind: "spec" }]);
  assert.equal("url" in r.drive[0], false);
  assert.equal(r.dropped.length, 0);
});

test("a drive link with no label is named for its file", () => {
  const r = splitDocLinks([{ driveId: "az:NY.N:" + SPEC }], "NY");
  assert.equal(r.drive[0].label, "23 33 00 Air Duct Accessories.pdf");
});

test("anything that is not https is refused with its reason", () => {
  const r = splitDocLinks([
    { label: "a", url: "javascript:alert(1)" },
    { label: "b", url: "http://example.com/x.pdf" },
    { label: "c", url: "file://N:/x.pdf" },
    { label: "d" },
  ], "NY");
  assert.equal(r.web.length + r.drive.length, 0);
  assert.deepEqual(r.dropped.map((d) => d.label), ["a", "b", "c", "d"]);
  assert.match(r.dropped[0].reason, /not an https address/);
  assert.match(r.dropped[3].reason, /no url and no driveId/);
});

test("a drive id that is malformed, unlabelled, on another region or at the share root is refused", () => {
  const r = splitDocLinks([
    { label: "bad", driveId: "N:\\SAP\\x.pdf" },
    { label: "nolabel", driveId: "az:NY:" + SPEC },
    { label: "other", driveId: "az:DC.I:" + SPEC },
    { label: "root", driveId: "az:NY.N:SAPX196006.00" },
    { label: "up", driveId: "az:NY.N:SAP/../secret/x.pdf" },
    { label: "long", driveId: "az:NY.N:SAP/" + "x".repeat(DOC_LINK_PATH_MAX) },
  ], "NY");
  assert.equal(r.drive.length, 0);
  assert.deepEqual(r.dropped.map((d) => d.label), ["bad", "nolabel", "other", "root", "up", "long"]);
});

test("a file loose in a project's top folder is refused: the page lists the parent, and drive-browse refuses that one", () => {
  const r = splitDocLinks([
    { label: "loose", driveId: "az:DC.I:SIPX262012.00/Specs.pdf" },
    { label: "deep", driveId: "az:DC.I:SIPX262012.00/Specs/23 33 00.pdf" },
  ], "DC");
  assert.deepEqual(r.drive.map((d) => d.label), ["deep"]);
  assert.deepEqual(r.dropped.map((d) => d.label), ["loose"]);
  assert.match(r.dropped[0].reason, /top folder/);
  // Every kept link's parent passes the route's own check.
  for (const d of r.drive) {
    const parent = d.path.slice(0, d.path.lastIndexOf("/"));
    assert.equal(parseDriveBrowseBody({ projectNumber: "X", drive: d.drive, folder: parent }).ok, true);
  }
});

test("a project with no region keeps no drive link", () => {
  const r = splitDocLinks([{ label: "x", driveId: "az:NY.N:" + SPEC }], "");
  assert.equal(r.drive.length, 0);
  assert.equal(r.dropped.length, 1);
});

test("the note names every refused link, or is null", () => {
  assert.equal(docLinksDroppedNote([]), null);
  assert.equal(docLinksDroppedNote([{ label: "a", reason: "r1" }, { label: "b", reason: "r2" }]), "Not saved as links: a (r1); b (r2).");
});

test("both save tools use the rule and check the project before keeping a drive link", () => {
  // The two review tools, and log_completed_milestones for a milestone's folder link.
  assert.equal((index.match(/await docLinksForProject\(/g) || []).length, 3);
  const fn = index.slice(index.indexOf("async function docLinksForProject"), index.indexOf("// A SharePoint composite id"));
  assert.match(fn, /azurePathProject\(team, d\.path\)/);
  assert.match(fn, /sameProjectNumber\(gate\.projectNumber, p\?\.projectNumber\)/);
  // The old filter dropped a drive file without a word.
  assert.equal(/docLinks \?\? \[\]\)\.filter/.test(index), false);
});

test("the PMS page opens a drive link through drive-browse, never as an href", () => {
  assert.match(page, /function reviewDocLinks\(/);
  assert.match(page, /async function openDriveDocLink\(/);
  const fn = page.slice(page.indexOf("async function openDriveDocLink("), page.indexOf("function ReviewDocLink("));
  assert.match(fn, /driveBrowse\(projectNumber, link\.drive, /);
});
