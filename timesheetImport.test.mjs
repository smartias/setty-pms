// timesheetImport.js: read a timesheet-hours export into rows.
//
//   node --test timesheetImport.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

// A plain browser script: run it the way a page does and read the globals.
const SRC = readFileSync(new URL("./timesheetImport.js", import.meta.url), "utf8");
const T = {};
vm.runInNewContext(SRC, T);
// Objects made inside the vm have another realm's prototypes; compare by value.
const plain = (v) => JSON.parse(JSON.stringify(v));

test("headers are found by name, in any order and spelling", () => {
  const m = T.tsHeaderMap(["Employee Name", "Hrs", "Project No.", "Week Ending", "E-mail", "Task", "Comments"]);
  assert.deepEqual(plain(m), { project_number: 2, work_date: 3, hours: 1, employee: 0, employee_email: 4, sov_line: 5, note: 6 });
});

test("a header is used for one field only", () => {
  // "Project" is the project number; it must not also be taken as anything else.
  const m = T.tsHeaderMap(["Project", "Date", "Hours", "Name"]);
  assert.deepEqual(plain(m), { project_number: 0, work_date: 1, hours: 2, employee: 3 });
});

test("CSV: quotes, doubled quotes, a line break in a cell, a BOM, CRLF", () => {
  const rows = T.tsCsvToMatrix('\uFEFFa,b\r\n"x, y","say ""hi"""\r\n"two\nlines",z\r\n');
  assert.deepEqual(plain(rows), [["a", "b"], ["x, y", 'say "hi"'], ["two\nlines", "z"]]);
});

test("CSV: semicolons and tabs are detected from the first line", () => {
  assert.deepEqual(plain(T.tsCsvToMatrix("a;b;c\n1;2;3")), [["a", "b", "c"], ["1", "2", "3"]]);
  assert.deepEqual(plain(T.tsCsvToMatrix("a\tb\n1\t2")), [["a", "b"], ["1", "2"]]);
});

test("dates: ISO, Excel serial, Date, month names", () => {
  assert.equal(T.tsParseDate("2026-03-04"), "2026-03-04");
  assert.equal(T.tsParseDate("2026-03-04T00:00:00Z"), "2026-03-04");
  assert.equal(T.tsParseDate(46085), "2026-03-04"); // Excel serial
  assert.equal(T.tsParseDate(new Date(2026, 2, 4)), "2026-03-04");
  assert.equal(T.tsParseDate(new Date(2026, 2, 3, 23, 59, 50)), "2026-03-04", "a cell date a few seconds short of midnight");
  assert.equal(T.tsParseDate("4-Mar-2026"), "2026-03-04");
  assert.equal(T.tsParseDate("March 4, 2026"), "2026-03-04");
  assert.equal(T.tsParseDate("31/06/2026", "dmy"), null, "31 June is not a date");
  assert.equal(T.tsParseDate("Total"), null);
  assert.equal(T.tsParseDate(7.5), null, "a small number is hours, not a date");
});

test("slashed dates follow the order the file shows", () => {
  assert.equal(T.tsDateOrder(["03/04/2026", "25/04/2026"]), "dmy");
  assert.equal(T.tsDateOrder(["03/04/2026", "04/25/2026"]), "mdy");
  assert.equal(T.tsDateOrder(["03/04/2026", "05/06/2026"]), "ambiguous");
  assert.equal(T.tsDateOrder(["25/04/2026", "04/25/2026"]), "conflict");
  assert.equal(T.tsDateOrder(["2026-04-25", 46085, new Date()]), "none", "nothing to be unsure about");
  assert.equal(T.tsParseDate("03/04/2026", "dmy"), "2026-04-03");
  assert.equal(T.tsParseDate("03/04/2026", "mdy"), "2026-03-04");
  assert.equal(T.tsParseDate("03/04/26", "ambiguous"), "2026-03-04", "month-first when nothing settles it");
});

test("hours: decimals, comma decimals, h:mm, units, junk", () => {
  assert.equal(T.tsParseHours(7.5), 7.5);
  assert.equal(T.tsParseHours("7.5"), 7.5);
  assert.equal(T.tsParseHours("7,5"), 7.5);
  assert.equal(T.tsParseHours("7:30"), 7.5);
  assert.equal(T.tsParseHours("8 hrs"), 8);
  assert.equal(T.tsParseHours("-2"), -2, "a correction entry");
  assert.equal(T.tsParseHours("1.005"), 1, "rounded to 2 places");
  assert.equal(T.tsParseHours("n/a"), null);
  assert.equal(T.tsParseHours(""), null);
  assert.equal(T.tsParseHours(5000), null, "not a plausible number of hours");
});

test("project numbers are stored the way the PMS stores them", () => {
  assert.equal(T.tsNormProjectNumber("  sapx256001.00 "), "SAPX256001.00");
  assert.equal(T.tsNormProjectNumber("#56252"), "56252");
});

const FILE = [
  ["SETTYfy timesheet export"],
  [],
  ["Project Number", "Date", "Employee", "Email", "SOV Line", "Hours", "Notes"],
  ["SAPX256001.00", "2026-12-01", "Ana Diaz", "Ana.Diaz@setty.com", "DD", 4, "coordination"],
  ["sapx256001.00", "2026-12-01", "Ana Diaz", "ana.diaz@setty.com", "DD", "2.5", "markups"],
  ["SAPX256001.00", "2026-12-01", "Ana Diaz", "ana.diaz@setty.com", "CD", 1, ""],
  ["SAPX266030.00", "2026-12-02", "Bo Lee", "bo.lee@setty.com", "", "7:30", ""],
  ["SAPX266030.00", "2026-12-02", "Bo Lee", "bo.lee@setty.com", "", 0, ""],
  ["SAPX266030.00", "not a date", "Bo Lee", "bo.lee@setty.com", "", 3, ""],
  ["", "2026-12-02", "Bo Lee", "bo.lee@setty.com", "", 3, ""],
  ["SAPX266030.00", "2026-12-03", "Bo Lee", "bo.lee@setty.com", "", "lots", ""],
  [],
  ["", "", "Total", "", "", 21.5, ""],
];

test("a file: header below a title, duplicates added, bad lines reported", () => {
  const r = T.tsParseRows(FILE);
  assert.equal(r.ok, true, r.error);
  assert.equal(r.headerRow, 3);
  assert.deepEqual(plain(r.rows), [
    { project_number: "SAPX256001.00", work_date: "2026-12-01", employee: "Ana Diaz", employee_email: "ana.diaz@setty.com", sov_line: "DD", hours: 6.5, note: "coordination; markups" },
    { project_number: "SAPX256001.00", work_date: "2026-12-01", employee: "Ana Diaz", employee_email: "ana.diaz@setty.com", sov_line: "CD", hours: 1, note: "" },
    { project_number: "SAPX266030.00", work_date: "2026-12-02", employee: "Bo Lee", employee_email: "bo.lee@setty.com", sov_line: "", hours: 7.5, note: "" },
  ]);
  assert.equal(r.zeroHours, 1);
  assert.deepEqual(plain(r.skipped), [
    { line: 9, reason: "date not understood: not a date" },
    { line: 10, reason: "no project number" },
    { line: 11, reason: "hours not understood: lots" },
    { line: 13, reason: "no project number or date (a total line?)" },
  ]);
});

test("a file with only the three required columns loads", () => {
  const r = T.tsParseRows([["Job", "Week Ending", "Hrs"], ["SAPX256001.00", "12/05/2026", "40"]]);
  assert.equal(r.ok, true, r.error);
  assert.equal(r.dateOrder, "ambiguous");
  assert.deepEqual(plain(r.rows), [
    { project_number: "SAPX256001.00", work_date: "2026-12-05", employee: "", employee_email: "", sov_line: "", hours: 40, note: "" },
  ]);
});

test("day-first dates are read day-first once one row proves it", () => {
  const r = T.tsParseRows([["Project", "Date", "Hours"], ["A1", "03/12/2026", 1], ["A1", "25/12/2026", 1]]);
  assert.equal(r.dateOrder, "dmy");
  assert.deepEqual(plain(r.rows.map((x) => x.work_date)), ["2026-12-03", "2026-12-25"]);
});

test("a file that mixes day-first and month-first dates is refused", () => {
  const r = T.tsParseRows([["Project", "Date", "Hours"], ["A1", "25/12/2026", 1], ["A1", "12/25/2026", 1]]);
  assert.equal(r.ok, false);
  assert.match(r.error, /two ways/);
});

test("a file without the needed columns says which are missing", () => {
  const r = T.tsParseRows([["Project", "Employee", "Amount"], ["A1", "x", 1]]);
  assert.equal(r.ok, false);
  assert.match(r.error, /date and hours/);
  assert.equal(T.tsParseRows([]).error, "The file is empty.");
});

test("a name column that holds email addresses fills the email", () => {
  const r = T.tsParseRows([["Project", "Date", "Hours", "User"], ["A1", "2026-12-01", 2, "Ana.Diaz@setty.com"]]);
  assert.equal(r.rows[0].employee_email, "ana.diaz@setty.com");
});

test("the summary counts projects the PMS knows and lists the ones it does not", () => {
  const r = T.tsParseRows(FILE);
  const s = T.tsSummarize(r.rows, ["sapx256001.00", "SAPX111111.00"]);
  assert.equal(s.rows, 3);
  assert.equal(s.hours, 15);
  assert.equal(s.from, "2026-12-01");
  assert.equal(s.to, "2026-12-02");
  assert.equal(s.people, 2);
  assert.equal(s.matched, 1);
  assert.deepEqual(plain(s.unmatched), [{ project_number: "SAPX266030.00", hours: 7.5, rows: 1, known: false }]);
});
