// Behavioural contract for workbookText.ts (what read_document returns for an
// Excel workbook).
//
// Run: node --test supabase/functions/pms-mcp/workbookText.test.mjs
//
// The case that started it: a 226-row agency comment matrix came back as its
// first 20 rows, cut mid-row at a character count, with no way to ask for the
// rest. Every row has to be reachable, and a partial read has to say so.

import test from "node:test";
import assert from "node:assert/strict";
import { parseRowRanges, workbookReadResult } from "./workbookText.ts";

// A matrix shaped like the real one: two title lines, a headings row, then
// `n` comments of about `len` characters each. Row numbers are Excel's.
function matrix(n, len = 400) {
  const rows = [
    ["Agency Technical Review Comment Matrix"],
    [],
    ["Comment No.", "Open/Closed", "Mandatory / Optional", "Responsible Party", "Comment"],
  ];
  for (let i = 1; i <= n; i++) {
    rows.push([String(i), i % 2 ? "Open" : "Closed", i % 17 === 0 ? "Mandatory" : "Optional", "Setty", `Comment ${i}: ` + "x".repeat(len), "", "", ""]);
  }
  return [{ name: "Review", rows }];
}

// Follow nextRead until the workbook is exhausted, as the tool tells a caller to.
function readAll(sheets, maxChars) {
  const seen = [];
  let opts = { maxChars };
  for (let calls = 1; ; calls++) {
    assert.ok(calls < 200, "reading never finished");
    const r = workbookReadResult(sheets, opts);
    assert.ok(r.chars <= maxChars, `one read returned ${r.chars} chars, over the ${maxChars} cap`);
    for (const m of r.text.matchAll(/^r(\d+)\| /gm)) seen.push(Number(m[1]));
    if (!r.nextRead) return { seen, calls, last: r };
    assert.equal(r.truncated, true);
    assert.match(r.note, /PARTIAL READ/);
    opts = { maxChars, ...r.nextRead };
  }
}

test("a matrix longer than one read is reachable in full, row by row", () => {
  const sheets = matrix(226);
  const first = workbookReadResult(sheets, { maxChars: 10000 });
  assert.equal(first.truncated, true);
  assert.equal(first.sheets[0].rows, 228); // title + headings + 226 comments
  assert.equal(first.sheets[0].lastRow, 229);
  assert.equal(first.nextRead.sheet, "Review");

  const { seen, calls, last } = readAll(sheets, 10000);
  assert.ok(calls > 5);
  assert.equal(last.truncated, false);
  // Every row with data exactly once (row 2 is blank and is skipped).
  assert.deepEqual(seen, [1, ...Array.from({ length: 227 }, (_, i) => i + 3)]);
});

test("a read never ends in the middle of a row", () => {
  const r = workbookReadResult(matrix(226), { maxChars: 10000 });
  const lastLine = r.text.split("\n").pop();
  assert.match(lastLine, /^r\d+\| \d+,(Open|Closed),(Mandatory|Optional),Setty,Comment \d+: x{400}$/);
});

test("a continued read repeats the headings row", () => {
  const r = workbookReadResult(matrix(226), { maxChars: 10000, sheet: "Review", rows: "100-104" });
  const lines = r.text.split("\n");
  assert.match(lines[0], /^# Sheet: Review \(rows 100-104;/);
  assert.equal(lines[1], "r3(headings)| Comment No.,Open/Closed,Mandatory / Optional,Responsible Party,Comment");
  assert.equal(lines.length, 7);
  assert.equal(r.truncated, false);
  assert.equal(r.sheets[0].shownRows, "100-104");
});

test("find returns only the rows that hold the word, with the headings", () => {
  const r = workbookReadResult(matrix(226), { maxChars: 50000, find: "mandatory" });
  const nums = [...r.text.matchAll(/^r(\d+)\| /gm)].map((m) => Number(m[1]));
  // Row 3 is the headings ("Mandatory / Optional"); comment i sits on row i+3.
  assert.deepEqual(nums, [3, ...[17, 34, 51, 68, 85, 102, 119, 136, 153, 170, 187, 204, 221].map((i) => i + 3)]);
  assert.equal(r.truncated, false);
  const none = workbookReadResult(matrix(10), { maxChars: 50000, find: "zebra" });
  assert.equal(none.text, "");
  assert.match(none.note, /No row contains "zebra"/);
});

test("the trailing empty cells of a wide sheet are not sent", () => {
  const r = workbookReadResult([{ name: "S", rows: [["a", "b", "", "", ""], ["c", "", "d", "", ""]] }], { maxChars: 5000 });
  assert.equal(r.text.split("\n").slice(1).join("\n"), "r1| a,b\nr2| c,,d");
});

test("cells with commas, quotes and line breaks are quoted", () => {
  const r = workbookReadResult([{ name: "S", rows: [["h1", "h2"], ['say "hi", then go', "two\nlines"]] }], { maxChars: 5000 });
  assert.ok(r.text.includes('r2| "say ""hi"", then go","two\nlines"'));
});

test("row numbers are Excel's when the used range starts below row 1", () => {
  const r = workbookReadResult([{ name: "S", firstRow: 5, rows: [["No.", "Comment"], ["1", "first"], [], ["2", "second"]] }], { maxChars: 5000 });
  assert.deepEqual([...r.text.matchAll(/^r(\d+)\| /gm)].map((m) => Number(m[1])), [5, 6, 8]);
  assert.equal(r.sheets[0].lastRow, 8);
});

test("sheets that did not fit are named, and each can be asked for", () => {
  const sheets = [...matrix(40), { name: "Legend", rows: [["Colour", "Meaning"], ["Green", "Closed"]] }, { name: "Empty", rows: [] }];
  const r = workbookReadResult(sheets, { maxChars: 3000 });
  assert.equal(r.truncated, true);
  assert.match(r.note, /Sheets not shown yet: "Legend"/);
  assert.deepEqual(r.sheets.map((s) => s.name), ["Review", "Legend", "Empty"]);
  const legend = workbookReadResult(sheets, { maxChars: 3000, sheet: "legend" });
  assert.equal(legend.truncated, false);
  assert.ok(legend.text.includes("r2| Green,Closed"));
  const { seen } = readAll([sheets[1], sheets[0]], 3000); // small sheet first, long one after
  assert.equal(seen.length, 2 + 42);
});

test("a small workbook is returned whole and not marked truncated", () => {
  const sheets = [...matrix(5), { name: "Legend", rows: [["Colour", "Meaning"], ["Green", "Closed"]] }];
  const r = workbookReadResult(sheets, { maxChars: 50000 });
  assert.equal(r.truncated, false);
  assert.equal(r.nextRead, undefined);
  assert.equal(r.note, undefined);
  assert.ok(r.text.includes("# Sheet: Legend"));
});

test("a single row larger than a read is cut and reported, and the read moves on", () => {
  const sheets = [{ name: "S", rows: [["No.", "Comment"], ["1", "y".repeat(5000)], ["2", "short"]] }];
  const { seen, last } = readAll(sheets, 1000);
  assert.deepEqual(seen, [1, 2, 3]);
  const cut = workbookReadResult(sheets, { maxChars: 1000, rows: "2-" });
  assert.match(cut.note, /Row 2 is longer than one read holds/);
  assert.equal(last.sheets[0].rows, 3);
});

test("a wrong sheet name or a bad range is an error that says what to pass", () => {
  const bad = workbookReadResult(matrix(3), { maxChars: 5000, sheet: "Nope" });
  assert.match(bad.error, /No sheet named "Nope"/);
  assert.equal(bad.sheets[0].name, "Review");
  assert.match(workbookReadResult(matrix(3), { maxChars: 5000, rows: "abc" }).error, /not a row range/);
  assert.match(workbookReadResult(matrix(3), { maxChars: 5000, rows: "900-" }).note, /No rows with data/);
});

test("parseRowRanges", () => {
  assert.deepEqual(parseRowRanges("28-"), [[28, Infinity]]);
  assert.deepEqual(parseRowRanges("1-7, 120-150,9"), [[1, 7], [120, 150], [9, 9]]);
  assert.deepEqual(parseRowRanges("80-28"), [[28, 80]]);
  assert.deepEqual(parseRowRanges("x"), []);
});

test("following nextRead reaches the sheets after a long one", () => {
  const second = { name: "More comments", rows: [["No.", "Comment"], ...Array.from({ length: 30 }, (_, i) => [String(i + 1), "z".repeat(300)])] };
  const sheets = [...matrix(131, 500), second, { name: "Legend", rows: [["Colour", "Meaning"], ["Green", "Closed"]] }];
  const { seen, last } = readAll(sheets, 50000);
  assert.equal(seen.length, 133 + 31 + 2, "every row of all three sheets");
  assert.equal(last.truncated, false);
  // The same with find: the later sheets are searched too.
  let opts = { maxChars: 3000, find: "comment" }, text = "";
  for (let i = 0; i < 200; i++) {
    const r = workbookReadResult(sheets, opts); text += r.text + "\n";
    if (!r.nextRead) break;
    opts = { maxChars: 3000, find: "comment", ...r.nextRead };
  }
  assert.ok(text.includes("# Sheet: More comments"), "find carried on into the second sheet");
});

test("a continued read keeps the rows that were asked for", () => {
  const r = workbookReadResult(matrix(226, 900), { maxChars: 1500, sheet: "Review", rows: "20-22,50-51" });
  assert.equal(r.sheets[0].shownRows, "20");
  assert.deepEqual(r.nextRead, { sheet: "Review", rows: "21-22,50-51" });
  const seen = [];
  let opts = { maxChars: 1500, sheet: "Review", rows: "20-22,50-51" };
  for (let i = 0; i < 20; i++) {
    const x = workbookReadResult(matrix(226, 900), opts);
    for (const m of x.text.matchAll(/^r(\d+)\| /gm)) seen.push(Number(m[1]));
    if (!x.nextRead) { assert.equal(x.truncated, false); break; }
    opts = { maxChars: 1500, ...x.nextRead };
  }
  assert.deepEqual(seen, [20, 21, 22, 50, 51]);
});
