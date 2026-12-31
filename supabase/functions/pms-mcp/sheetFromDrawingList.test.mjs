// Tests for sheetFromDrawingList.ts: numbering the pages of a combined drawing
// book from the book's own drawing list.
import { strict as assert } from "node:assert";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  sheetTokenRe, pageCandidates, resolveSheetAssignments, assignSheetsFromList, DRAWING_LIST_LAYOUT,
  assignSheetsFromProjectList, projectSheetIndex, PROJECT_LIST_LAYOUT, PROJECT_LIST_LAYOUT_OLD, registerKnownSheets,
} from "./sheetFromDrawingList.ts";

const LIST = [
  { sheetNo: "M-001", sheetTitle: "MECHANICAL GENERAL NOTES" },
  { sheetNo: "M-101", sheetTitle: "FIRST FLOOR HVAC PLAN" },
  { sheetNo: "M-102", sheetTitle: "SECOND FLOOR HVAC PLAN" },
  { sheetNo: "M-501", sheetTitle: "MECHANICAL DETAILS" },
  { sheetNo: "M-601", sheetTitle: "MECHANICAL SCHEDULES" },
];
const COVER = "MECHANICAL DRAWING LIST SHEET DRAWING TITLE 1 M-001 MECHANICAL GENERAL NOTES 2 M-101 FIRST FLOOR HVAC PLAN " +
  "3 M-102 SECOND FLOOR HVAC PLAN 4 M-501 MECHANICAL DETAILS 5 M-601 MECHANICAL SCHEDULES";
const page = (n, text) => ({ page: n, text });

test("the number must stand alone", () => {
  const re = sheetTokenRe("M-101");
  assert.ok(re.test("SEE M-101 FOR"));
  assert.ok(re.test("M101"), "the hyphen is optional");
  assert.ok(re.test("M 101"), "or a space");
  assert.ok(!re.test("AM-101"));
  assert.ok(!re.test("M-1010"));
  assert.ok(!re.test("M-101A"), "a lettered sheet is another sheet");
  assert.ok(!re.test("M-101.01"), "so is one with a filing suffix");
  assert.ok(sheetTokenRe("FA001.00").test("FA001.00 FIRE ALARM NOTES"));
  assert.equal(sheetTokenRe("COVER"), null);
  // The letter after the number matches in either case, and not when absent.
  assert.ok(sheetTokenRe("E2.3a").test("SECOND FLOOR POWER PLAN E2.3A"));
  assert.ok(sheetTokenRe("E2.3A").test("SECOND FLOOR POWER PLAN E2.3a"));
  assert.equal(sheetTokenRe("E2.3").test("SECOND FLOOR POWER PLAN E2.3a"), false);
  assert.equal(sheetTokenRe("E2.3a").test("SECOND FLOOR POWER PLAN E2.3"), false);
});

test("sheets numbered by floor and decimal are matched whole", () => {
  assert.ok(sheetTokenRe("M1.1").test("FIRST FLOOR PLAN M1.1"));
  assert.ok(!sheetTokenRe("M1.1").test("SEE M1.10"), "M1.10 is another sheet");
  assert.ok(!sheetTokenRe("M1.1").test("SEE MD1.1"), "so is MD1.1");
  assert.ok(sheetTokenRe("MD1.0").test("DEMOLITION PLAN MD1.0"));
  const list = [
    { sheetNo: "M0.1", sheetTitle: "GENERAL NOTES, SYMBOLS & ABBREVIATIONS" },
    { sheetNo: "MD1.0", sheetTitle: "BASEMENT FLOOR PLAN - MECHANICAL DEMOLITION" },
    { sheetNo: "M1.0", sheetTitle: "BASEMENT FLOOR PLAN - MECHANICAL DUCTWORK" },
    { sheetNo: "M1.1", sheetTitle: "GROUND FLOOR PLANS - MECHANICAL DUCTWORK" },
  ];
  const out = assignSheetsFromList([
    page(1, "cover"),
    page(2, "BASEMENT FLOOR PLAN - MECHANICAL DEMOLITION SEE M1.0 FOR NEW WORK MD1.0"),
    page(3, "BASEMENT FLOOR PLAN - MECHANICAL DUCTWORK MATCHLINE SEE M1.1 M1.0"),
    page(4, "GROUND FLOOR PLANS - MECHANICAL DUCTWORK M1.1"),
  ], list, [1]);
  assert.deepEqual(out.map((a) => [a.page, a.sheetNo]), [[2, "MD1.0"], [3, "M1.0"], [4, "M1.1"]]);
});

test("a sheet split into parts is its own sheet", () => {
  // E101-A and E101-B are two sheets; neither is "E101".
  assert.ok(sheetTokenRe("E101-A").test("LIGHTING PLAN PART A E101-A"));
  assert.ok(!sheetTokenRe("E101-A").test("LIGHTING PLAN PART B E101-B"));
  assert.ok(!sheetTokenRe("E101").test("SEE E101-A"));
  assert.ok(sheetTokenRe("E101").test("SEE E101 - TYPICAL"), "a spaced dash is not a part suffix");
  assert.ok(sheetTokenRe("E101").test("E101-GARAGE"), "nor is a word");
  const list = [
    { sheetNo: "E034", sheetTitle: "FIRE ALARM OPERATIONAL MATRIX" },
    { sheetNo: "E101-A", sheetTitle: "LIGHTING PLAN - FIRST FLOOR - PART A" },
    { sheetNo: "E101-B", sheetTitle: "LIGHTING PLAN - FIRST FLOOR - PART B" },
  ];
  const out = assignSheetsFromList([
    page(1, "cover"),
    page(2, "FIRE ALARM OPERATIONAL MATRIX E034"),
    page(3, "LIGHTING PLAN - FIRST FLOOR - PART A MATCHLINE SEE E101-B E-502 E101-A"),
    page(4, "LIGHTING PLAN - FIRST FLOOR - PART B MATCHLINE SEE E101-A E-502 E101-B"),
  ], list, [1]);
  assert.deepEqual(out.map((a) => [a.page, a.sheetNo]), [[2, "E034"], [3, "E101-A"], [4, "E101-B"]]);
});

test("a page with its number and its title is that sheet", () => {
  const out = assignSheetsFromList([
    page(1, COVER),
    page(2, "GENERAL NOTES 1. ALL WORK ... MECHANICAL GENERAL NOTES M-001"),
    page(3, "FIRST FLOOR HVAC PLAN SCALE: 1/8 SEE M-501 FOR DETAILS M-101"),
    page(4, "SECOND FLOOR HVAC PLAN SCALE: 1/8 SEE M-501 FOR DETAILS M-102"),
    page(5, "MECHANICAL DETAILS NOT TO SCALE M-501"),
  ], LIST, [1]);
  assert.deepEqual(out.map((a) => [a.page, a.sheetNo, a.basis]),
    [[2, "M-001", "title"], [3, "M-101", "title"], [4, "M-102", "title"], [5, "M-501", "title"]]);
  assert.equal(out[1].sheetTitle, "FIRST FLOOR HVAC PLAN");
});

test("the cover is never numbered, though it carries every number and title", () => {
  const out = assignSheetsFromList([page(1, COVER), page(2, "MECHANICAL DETAILS M-501"), page(3, "MECHANICAL SCHEDULES M-601")], LIST, [1]);
  assert.deepEqual(out.map((a) => a.page), [2, 3]);
});

test("a reference to another sheet does not number the page", () => {
  // Page 3 is a riser diagram whose own number is not in the list; it only
  // says "SEE M-601". The schedules page carries the title, so it wins and
  // page 3 stays unnumbered.
  const out = assignSheetsFromList([
    page(1, COVER),
    page(2, "MECHANICAL GENERAL NOTES M-001"),
    page(3, "RISER DIAGRAM SEE M-601 FOR EQUIPMENT"),
    page(4, "MECHANICAL SCHEDULES M-601"),
  ], LIST, [1]);
  assert.deepEqual(out.map((a) => [a.page, a.sheetNo]), [[2, "M-001"], [4, "M-601"]]);
});

test("without a title, the number counts only where the book's order agrees", () => {
  const untitled = (n, no) => page(n, "PLAN SCALE: 1/8 " + no);
  const inOrder = assignSheetsFromList(
    [page(1, COVER), untitled(2, "M-001"), untitled(3, "M-101"), untitled(4, "M-102"), untitled(5, "M-501")], LIST, [1]);
  assert.deepEqual(inOrder.map((a) => [a.sheetNo, a.basis]), [["M-001", "order"], ["M-101", "order"], ["M-102", "order"], ["M-501", "order"]]);
  // The same numbers on pages in no order are references, not title blocks.
  const shuffled = assignSheetsFromList(
    [page(1, COVER), untitled(2, "M-501"), untitled(3, "M-001"), untitled(4, "M-102"), untitled(5, "M-101")], LIST, [1]);
  assert.equal(shuffled.length, 0);
  // One page out of place is dropped; the run around it stands.
  const one = assignSheetsFromList(
    [page(1, COVER), untitled(2, "M-001"), untitled(3, "M-601"), untitled(4, "M-101"), untitled(5, "M-102"), untitled(6, "M-501")], LIST, [1]);
  assert.deepEqual(one.map((a) => a.sheetNo), ["M-001", "M-101", "M-102", "M-501"]);
});

test("a title that fits two pages settles neither", () => {
  const out = assignSheetsFromList([
    page(1, COVER), page(2, "MECHANICAL DETAILS M-501"), page(3, "MECHANICAL DETAILS M-501 CONTINUED"),
  ], LIST, [1]);
  assert.equal(out.length, 0);
});

test("a list printed twice does not make each sheet its own rival", () => {
  const out = assignSheetsFromList(
    [page(1, COVER), page(2, "MECHANICAL DETAILS M-501"), page(3, "MECHANICAL SCHEDULES M-601")], [...LIST, ...LIST], [1]);
  assert.deepEqual(out.map((a) => a.sheetNo), ["M-501", "M-601"]);
});

test("too short a list, or a single page, numbers nothing", () => {
  assert.equal(assignSheetsFromList([page(1, "x"), page(2, "MECHANICAL DETAILS M-501")], LIST.slice(0, 2), [1]).length, 0);
  assert.equal(resolveSheetAssignments([{ page: 2, cands: [0], titled: [0] }], 5).length, 0);
  assert.equal(assignSheetsFromList([], null, []).length, 0);
});

test("pageCandidates reports the numbers and the titled ones", () => {
  const c = pageCandidates(3, "FIRST FLOOR HVAC PLAN SEE M-501 M-101", LIST);
  assert.deepEqual(c, { page: 3, cands: [1, 3], titled: [1] });
});

// The pages whose title blocks parseTitleBlock DOES read (13 files, 3
// projects, 2026-11-24), reduced to what the rule sees: per page, the list
// rows whose number is on it ("t" = with the title) and the row the title
// block says it is ("?" = not parsed). Nothing of the drawings themselves.
const REAL = [
  {"n": 22, "pages": "2:?:1t,2,4 3:?:1,2t 4:?:3t,4 5:?:1,3,4t 6:?:5t,6 7:?:5,6t 8:?:7t 9:?:8t,11,15 10:?:9t,15 11:?:10t,11 12:?:8,10,11t 13:?:12t 14:?:13t 15:?:14t 16:15:9,15t 17:?: 18:?: 19:?:17t 20:?:18t 21:?:19t 22:?:20 23:?:21"},
  {"n": 8, "pages": "2:1:0,1t,5 3:2:0,2t,5 4:3:0,3t,5 5:4:4t 6:5: 7:6: 8:7:"},
  {"n": 54, "pages": "2:1:1t,2,3 3:2:2t 4:3:3t 5:4:4t,14,26,27,28,30,31 6:5:5t,26,27,28,29 7:6:6t,26,27,28,29 8:7:7t,26,27,28,29 9:8:8t 10:9:9t,14,26,27,28,29,30 11:10:10t,26,27,28,29 12:11:11t,26,27,28,29 13:12:12t,26,27,28,29 14:13:13t 15:14:4,9,14t 16:15:15t,25,26,27,28,30,31 17:16:16t,26,27,28,29 18:17:17t,26,27,28,29 19:18:18t,26,27,28,29 20:19:19t 21:20:20t,25,26,27,28,29,30 22:21:21t,26,27,28,29 23:22:22t,26,27,28,29 24:23:23t,26,27,28,29 25:24:24t 26:25:15,20,25t 27:26:26t 28:27:27t 29:28:28t 30:29:29t 31:30:30t 32:31:1,31t 33:32:32t 34:33:33t 35:34:34t 36:35:35t,36 37:36:35,36t 38:37:3,37t,38,46 39:38:37,38t 40:39:39t 41:40:40t,49,50,51,52,53 42:41:41t,50,51 43:42:42t 44:43:43t 45:44:44t 46:45:45t 47:46:46t 48:47:44t,47t 49:48:0,48t 50:49:49t 51:50:50t 52:51:51t 53:52:52t 54:53:53"},
  {"n": 7, "pages": "2:1:1t 3:2:2t 4:3:3t 5:4:4t 6:5:5t,6 7:6:"},
  {"n": 6, "pages": "2:1:1t 3:2:2t 4:3:3t 5:4:4t 6:5:5t"},
  {"n": 19, "pages": "2:1:0,1t 3:2:0,2t 4:3:0,3t 5:?:4t 6:?:5t 7:6:6t 8:7:7t 9:8:8t 10:9:9t 11:10: 12:11: 13:12: 14:13: 15:14: 16:15:15t 17:16:16t 18:17: 19:18:"},
  {"n": 7, "pages": "2:1:1t 3:2:2t 4:3:3t 5:4:4t 6:5:5t,6 7:6:"},
  {"n": 7, "pages": "2:1:1t 3:2:2t 4:3:3t 5:4:4t 6:5:5t 7:6:"},
  {"n": 10, "pages": "2:1:0,1t 3:2:0,2t 4:3:0,3t 5:4:0,4t 6:5:5t 7:6:5 8:7:5 9:8: 10:9:9t"},
  {"n": 10, "pages": "2:1:1t 3:2:2t,3,5 4:3:3t,5 5:4:4t 6:5:5t 7:6:6t,7t 8:7:9 9:8: 10:9:9t"},
  {"n": 26, "pages": "2:?:1 3:1:1t,11,12,13,14,25 4:2:2t,12,13,14 5:3:3t,12,13,14 6:4:4t,12,13,14 7:5:5 8:?:6 9:6:6t,11,12,13,14 10:7:7t,12,13,14 11:8:8t,12,13,14 12:9:9t,12,13,14 13:10:10 14:?:1,6,11t 15:11:1,6,11t 16:12:1,6,12t,25 17:13:1,6,13t 18:14:1,6,14t,25 19:15:15t,16t,18,25 20:16:15t,16t,17t,18 21:17:16t,17t,18,25 22:18:18t 23:19:19t,21,25 24:20:20t,21,25 25:21:21t 26:22:22t 27:23:23t 28:24:24t 29:25:25"},
  {"n": 54, "pages": "2:5:5t,26,27,28,29 3:7:7t,26,27,28,29 4:8:8t 5:10:10t,26,27,28,29 6:12:12t,26,27,28,29 7:13:13t 8:16:16t,26,27,28,29 9:17:17t,26,27,28,29 10:18:18t,26,27,28,29 11:19:19t,40 12:21:21t,26,27,28,29 13:22:22t,26,27,28,29 14:23:23t,26,27,28,29 15:24:24t,40 16:33:33t 17:34:34t 18:40:40t,49,50,51,52,53 19:51:51t"},
  {"n": 19, "pages": "2:1:0,1t 3:2:0,2t 4:3:0,3t 5:?:4t 6:?:5t 7:6:6t 8:7:7t 9:8:8t 10:9:9t 11:10: 12:11: 13:12: 14:13: 15:14: 16:15:15t 17:16:16t 18:17: 19:18:"}
];
test("on real books with known sheet numbers it is never wrong", () => {
  let known = 0, right = 0, wrong = 0;
  for (const f of REAL) {
    const pages = f.pages.split(" ").map((s) => {
      const [pg, truth, cs] = s.split(":");
      const parts = (cs || "").split(",").filter(Boolean);
      return { page: +pg, truth: truth === "?" ? null : +truth, cands: parts.map((x) => parseInt(x)), titled: parts.filter((x) => x.endsWith("t")).map((x) => parseInt(x)) };
    });
    const out = new Map(resolveSheetAssignments(pages, f.n).map((a) => [a.page, a.index]));
    for (const p of pages) {
      if (p.truth === null) continue;
      known++;
      if (!out.has(p.page)) continue;
      if (out.get(p.page) === p.truth) right++; else wrong++;
    }
  }
  assert.equal(wrong, 0, "a wrong sheet number is worse than none");
  assert.equal(known, 177);
  assert.ok(right >= 140, "at least 140 of the 177 known pages are numbered (was 146): " + right);
});

test("the connector runs this rule and only fills empty rows", () => {
  const shipped = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  assert.equal(DRAWING_LIST_LAYOUT, "drawing-list.3");
  assert.ok(shipped.includes('"&sheet_no=is.null&select=page"'), "a sheet number read off a title block is never overwritten");
  assert.ok(shipped.includes("title_block_layout: DRAWING_LIST_LAYOUT,"), "rows it fills are stamped, so they can be found and undone");
  assert.ok(shipped.includes('{ sheets_rule: DRAWING_LIST_LAYOUT }'), "a file is marked done under the rule's name");
  const mig = readFileSync(new URL("../../migrations/20261124110000_drawing_index_sheets_rule.sql", import.meta.url), "utf8");
  assert.ok(mig.includes("add column if not exists sheets_rule text"));
});

// ── Sheets the rest of the project names ─────────────────────────────────────

const KNOWN = [
  { sheetNo: "M-101", sheetTitle: "FIRST FLOOR HVAC PLAN" },
  { sheetNo: "M-102", sheetTitle: "SECOND FLOOR HVAC PLAN" },
  { sheetNo: "M101", sheetTitle: "First Floor HVAC Plan" },          // the same sheet, from another file
  { sheetNo: "P-501", sheetTitle: "PLUMBING DETAILS" },
  { sheetNo: "P-502", sheetTitle: "PLUMBING DETAILS" },                // a title two sheets share
  { sheetNo: "E-001", sheetTitle: "ELECTRICAL NOTES" },
  { sheetNo: "E-002", sheetTitle: "ELECTRICAL NOTES AND SYMBOLS" },    // ...or that begins a longer one
  { sheetNo: "FA1.1", sheetTitle: "BASEMENT FLOOR PLAN FIRE ALARM" },
  { sheetNo: "G-001", sheetTitle: "NOTES" },                           // one word
];
const TB = " SETTY PROJECT NUMBER 1234 ";

test("a book with no list of its own is numbered from the project's sheets, by number and title", () => {
  const out = assignSheetsFromProjectList([
    page(1, "SUPPLY DUCT UP TO ROOF" + TB + "FIRST FLOOR HVAC PLAN M-101"),
    page(2, "RETURN DUCT" + TB + "SECOND FLOOR HVAC PLAN M 102 SEE M-101 FOR CONTINUATION"),
    page(3, "A PLAN NOBODY LISTED" + TB + "THIRD FLOOR HVAC PLAN M-103"),
  ], KNOWN);
  assert.deepEqual(out.map((a) => [a.page, a.sheetNo]), [[1, "M-101"], [2, "M-102"]]);
  assert.equal(out[0].sheetTitle, "FIRST FLOOR HVAC PLAN");
});

test("the number alone, or the title alone, numbers nothing", () => {
  assert.deepEqual(assignSheetsFromProjectList([page(1, "SEE M-101 FOR DUCT SIZES" + TB + "ROOF PLAN")], KNOWN), []);
  assert.deepEqual(assignSheetsFromProjectList([page(1, "FIRST FLOOR HVAC PLAN" + TB + "M-201")], KNOWN), []);
});

test("a title two sheets share, a title that begins a longer one, and a one-word title are not used", () => {
  const titles = projectSheetIndex(KNOWN).map((r) => r.sheetNo + " " + r.title);
  assert.ok(!titles.some((t) => t.includes("PLUMBING DETAILS")));
  assert.ok(!titles.includes("E-001 ELECTRICAL NOTES"));
  assert.ok(titles.includes("E-002 ELECTRICAL NOTES AND SYMBOLS"), "the longer title still tells its sheet apart");
  assert.ok(!titles.some((t) => t.startsWith("G-001")));
  assert.deepEqual(assignSheetsFromProjectList([page(1, "PLUMBING DETAILS P-502 SEE P-501")], KNOWN), []);
});

test("a sheet with a part suffix is not taken for the sheet without one", () => {
  assert.deepEqual(assignSheetsFromProjectList([page(1, "BASEMENT FLOOR PLAN - FIRE ALARM FA1.1-IS")], KNOWN), []);
  assert.equal(assignSheetsFromProjectList([page(1, "BASEMENT FLOOR PLAN - FIRE ALARM FA1.1")], KNOWN)[0].sheetNo, "FA1.1");
});

test("a page that fits two sheets, and a sheet that fits two pages, settle nothing", () => {
  const cover = "DRAWING LIST M-101 FIRST FLOOR HVAC PLAN M-102 SECOND FLOOR HVAC PLAN";
  assert.deepEqual(assignSheetsFromProjectList([page(1, cover)], KNOWN), []);
  assert.deepEqual(assignSheetsFromProjectList([
    page(1, "FIRST FLOOR HVAC PLAN M-101"), page(2, "FIRST FLOOR HVAC PLAN M-101"),
  ], KNOWN), []);
});

test("nothing known, nothing numbered", () => {
  assert.deepEqual(assignSheetsFromProjectList([page(1, "FIRST FLOOR HVAC PLAN M-101")], []), []);
});

test("the connector runs the project pass after the book's own list, and only fills empty rows", () => {
  const shipped = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  assert.equal(PROJECT_LIST_LAYOUT, "project-list.2");
  assert.ok(shipped.includes("title_block_layout: PROJECT_LIST_LAYOUT,"), "rows it fills are stamped, so they can be found and undone");
  assert.ok(shipped.includes("{ sheets_rule: PROJECT_LIST_LAYOUT }"), "a file is marked done");
  assert.ok(shipped.includes('"pms_drawing_text?select=page,text&item_id=eq." + id + "&sheet_no=is.null&order=page.asc"'), "only unnumbered pages are read");
  assert.ok(shipped.includes("knownBy.set(prefix, Array.isArray(waiting) && waiting.length ? null : await projectKnownSheets(prefix))"),
    "a project waits until every file has had its own-list pass");
});

test("the transmittal register's sheets are known sheets, drawings with a number and a title only", () => {
  const known = registerKnownSheets([
    { sheetNo: "M-101", title: "FIRST FLOOR HVAC PLAN", kind: "drawing", source: "title-block" },
    { sheetNo: "", title: "Electrical drawing set", kind: "drawing", source: "filename" },
    { sheetNo: "23 09 00", title: "Instrumentation and Control", kind: "spec" },
    { sheetNo: "P-201", title: "", kind: "drawing" },
    null,
  ]);
  assert.deepEqual(known, [{ sheetNo: "M-101", sheetTitle: "FIRST FLOOR HVAC PLAN" }]);
  assert.deepEqual(registerKnownSheets(undefined), []);
});

test("a register sheet numbers a page only when the page carries its number and its title", () => {
  const known = registerKnownSheets([
    { sheetNo: "M-101", title: "FIRST FLOOR HVAC PLAN", kind: "drawing" },
    { sheetNo: "E-999", title: "ELECTRICAL RISER DIAGRAM", kind: "drawing" },
  ]);
  const got = assignSheetsFromProjectList([
    page(1, "KEY PLAN FIRST FLOOR HVAC PLAN SCALE 1/8 M-101"),
    page(2, "ELECTRICAL RISER DIAGRAM NOT TO SCALE E-401"),
  ], known);
  assert.deepEqual(got.map((g) => [g.page, g.sheetNo]), [[1, "M-101"]], "a wrong number in the register is never written");
});

test("files read under the old project rule take the project pass again, not the own-list pass", () => {
  const shipped = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  assert.deepEqual(PROJECT_LIST_LAYOUT_OLD, ["project-list.1"]);
  assert.ok(shipped.includes('PROJECT_LIST_LAYOUT_OLD.map((l) => ",sheets_rule.neq." + l)'), "not sent back through the first pass");
  assert.ok(shipped.includes('PROJECT_LIST_LAYOUT_OLD.map((l) => ",sheets_rule.eq." + l)'), "picked up by the second pass");
  assert.ok(shipped.includes("out.push(...await registerSheetsForPrefix(prefix));"), "the register feeds the known sheets");
});
