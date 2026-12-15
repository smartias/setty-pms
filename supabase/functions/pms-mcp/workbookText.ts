// What read_document returns for an Excel workbook.
//
// The old reader turned every sheet into CSV, joined them and cut the result
// at a character count. A 226-row agency comment matrix with long comments
// came back as its first 20 rows and no way to ask for the rest, so a review
// recorded 13 mandatory comments as "not covered". This reader is bounded by
// ROWS instead: it never cuts inside a row, it says which rows it showed, and
// `rows` / `sheet` / `find` reach everything else.
//
// Import-free and erasable-syntax TS so the test runs it with plain Node.

export type WbSheet = {
  name: string;
  // Rows of the sheet's used range, top to bottom, blank rows included.
  rows: unknown[][];
  // Excel row number of rows[0] (a sheet's used range need not start at row 1).
  firstRow?: number;
};

export type WbReadOpts = { sheet?: string; rows?: string; find?: string; maxChars: number };

const cellText = (v: unknown): string => (v === null || v === undefined ? "" : String(v)).trim();

function csvCell(v: unknown): string {
  const s = cellText(v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

// One row as CSV, without the run of empty cells a wide sheet ends each row with.
function rowCsv(row: unknown[]): string {
  let end = row.length;
  while (end > 0 && cellText(row[end - 1]) === "") end--;
  return row.slice(0, end).map(csvCell).join(",");
}

const filled = (row: unknown[]): number => row.reduce((n: number, c) => n + (cellText(c) ? 1 : 0), 0);

// "21-80", "21-" (to the end), "5", "1-3,40-60" -> inclusive ranges.
export function parseRowRanges(spec: string): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const part of String(spec || "").split(",")) {
    const m = part.trim().match(/^(\d+)\s*(-\s*(\d+)?)?$/);
    if (!m) continue;
    const a = Number(m[1]);
    const b = m[2] ? (m[3] ? Number(m[3]) : Infinity) : a;
    out.push([Math.max(1, Math.min(a, b)), Math.max(a, b)]);
  }
  return out;
}

// The column-heading row: of the first 15 rows that hold anything, the one
// with the most filled cells (the earliest on a tie, so a title line above the
// table loses to the headings and a data row below them does not win).
function headerIndex(rows: unknown[][]): number {
  let best = -1, bestN = 0, seen = 0;
  for (let i = 0; i < rows.length && seen < 15; i++) {
    const n = filled(rows[i] || []);
    if (!n) continue;
    seen++;
    if (n > bestN) { best = i; bestN = n; }
  }
  return bestN >= 2 ? best : -1;
}

// What is left of the requested rows from row `n` on: "20-22,50-51" stopped
// before row 21 continues as "21-22,50-51", not as everything from 21.
function restFrom(ranges: Array<[number, number]>, n: number): string {
  if (!ranges.length) return `${n}-`;
  return ranges.filter(([, b]) => b >= n)
    .map(([a, b]) => { const lo = Math.max(a, n); return b === Infinity ? `${lo}-` : lo === b ? String(lo) : `${lo}-${b}`; })
    .join(",");
}

// 1,2,3,7,8 -> "1-3,7-8"
function spans(nums: number[]): string {
  const out: string[] = [];
  for (let i = 0; i < nums.length; i++) {
    let j = i;
    while (j + 1 < nums.length && nums[j + 1] === nums[j] + 1) j++;
    out.push(i === j ? String(nums[i]) : `${nums[i]}-${nums[j]}`);
    i = j;
  }
  return out.join(",");
}

export function workbookReadResult(sheets: WbSheet[], opts: WbReadOpts): Record<string, unknown> {
  const maxChars = Math.max(1000, opts.maxChars);
  const ranges = opts.rows ? parseRowRanges(opts.rows) : [];
  if (opts.rows && !ranges.length) {
    return { error: `rows:'${opts.rows}' is not a row range.`, nextStep: "Use rows:'21-80', rows:'21-' (to the end) or rows:'1-3,40-60'." };
  }
  const needle = String(opts.find || "").trim().toLowerCase();

  const info = sheets.map((s) => {
    const first = s.firstRow && s.firstRow > 0 ? s.firstRow : 1;
    let count = 0, last = 0;
    s.rows.forEach((r, i) => { if (filled(r || [])) { count++; last = first + i; } });
    return { sheet: s, first, count, last };
  });
  const sheetIndex = info.map((x) => ({ name: x.sheet.name, rows: x.count, lastRow: x.last, shownRows: null as string | null }));

  let chosen = info.filter((x) => x.count > 0);
  if (opts.sheet) {
    const want = opts.sheet.trim().toLowerCase();
    const hit = info.filter((x) => x.sheet.name.trim().toLowerCase() === want);
    const loose = hit.length ? hit : info.filter((x) => x.sheet.name.toLowerCase().includes(want));
    if (!loose.length) {
      return { error: `No sheet named "${opts.sheet}" in this workbook.`, sheets: sheetIndex, nextStep: "Pass one of the sheet names listed in `sheets`." };
    }
    chosen = loose.filter((x) => x.count > 0);
  } else if (ranges.length && chosen.length > 1) {
    // Row numbers mean one sheet. Without a name, that is the first with data.
    chosen = chosen.slice(0, 1);
  }

  const parts: string[] = [];
  let used = 0;
  let next: { sheet: string; rows: string } | null = null;
  const cutRows: number[] = [];
  let matches = 0;

  for (const x of chosen) {
    if (next) break;
    const { sheet, first } = x;
    const hIdx = headerIndex(sheet.rows);
    const wanted: number[] = []; // indexes into sheet.rows
    for (let i = 0; i < sheet.rows.length; i++) {
      const row = sheet.rows[i] || [];
      if (!filled(row)) continue;
      const n = first + i;
      if (ranges.length && !ranges.some(([a, b]) => n >= a && n <= b)) continue;
      if (needle && !row.some((c) => cellText(c).toLowerCase().includes(needle))) continue;
      wanted.push(i);
    }
    if (!wanted.length) continue;
    matches += wanted.length;

    const lines: string[] = [];
    const shown: number[] = [];
    // Room for the "# Sheet: ..." line written once the rows shown are known.
    const headRoom = sheet.name.length + 120;
    if (parts.length && used + headRoom >= maxChars) { next = { sheet: sheet.name, rows: restFrom(ranges, first + wanted[0]) }; break; }
    used += headRoom;
    // A read that starts below the headings still needs them to be read.
    if (hIdx >= 0 && !wanted.includes(hIdx) && wanted[0] > hIdx) {
      const h = `r${first + hIdx}(headings)| ${rowCsv(sheet.rows[hIdx])}`;
      lines.push(h.length > maxChars / 4 ? h.slice(0, Math.floor(maxChars / 4)) + "…" : h);
      used += lines[0].length + 1;
    }
    for (const i of wanted) {
      const n = first + i;
      let line = `r${n}| ${rowCsv(sheet.rows[i])}`;
      if (used + line.length + 1 > maxChars) {
        if (shown.length || parts.length) { next = { sheet: sheet.name, rows: restFrom(ranges, n) }; break; }
        // One row larger than a whole read: show what fits and say so.
        line = line.slice(0, Math.max(40, maxChars - used - 12)) + "…[row cut]";
        cutRows.push(n);
      }
      lines.push(line);
      shown.push(n);
      used += line.length + 1;
    }
    if (shown.length) {
      const idx = sheetIndex.find((s) => s.name === sheet.name);
      if (idx) idx.shownRows = spans(shown);
      parts.push(`# Sheet: ${sheet.name} (rows ${spans(shown)}; ${x.count} rows with data, last is row ${x.last})\n` + lines.join("\n"));
    }
  }

  const text = parts.join("\n\n");
  // A read pinned to one sheet (which is what following nextRead is) that
  // ran to the end of it carries on to the next sheet with data, so
  // "follow nextRead until it is gone" covers the whole workbook. Not when
  // the caller asked for a closed set of rows: that is a targeted read.
  const midSheet = !!next;
  const openEnded = !ranges.length || ranges[ranges.length - 1][1] === Infinity;
  if (!next && opts.sheet && openEnded && chosen.length) {
    const at = info.indexOf(chosen[chosen.length - 1]);
    const later = info.slice(at + 1).find((x) => x.count > 0);
    if (later) next = { sheet: later.sheet.name, rows: "1-" };
  }
  const unread = !opts.sheet && !ranges.length && !needle
    ? sheetIndex.filter((s) => s.rows > 0 && !s.shownRows && (!next || s.name !== next.sheet)).map((s) => s.name)
    : [];
  const notes: string[] = [];
  if (next) {
    notes.push((midSheet
      ? `PARTIAL READ: this call stopped before row ${parseInt(next.rows, 10)} of "${next.sheet}". `
      : `PARTIAL READ: the next sheet, "${next.sheet}", has not been read. `) +
      `Call read_document again with sheet:'${next.sheet}', rows:'${next.rows}'${needle ? `, find:'${opts.find}'` : ""} and repeat until no nextRead comes back. ` +
      "Do not report on this workbook as if it were read in full before then.");
  }
  if (unread.length) notes.push(`Sheets not shown yet: ${unread.map((n) => `"${n}"`).join(", ")}. Read each with sheet:'<name>'.`);
  if (cutRows.length) notes.push(`Row ${cutRows.join(", ")} is longer than one read holds and was cut; download_document gets the file itself.`);
  if (needle && !matches) notes.push(`No row contains "${opts.find}"${ranges.length ? " in those rows" : ""}.`);
  if (!needle && ranges.length && !matches) notes.push("No rows with data in that range; `sheets` gives each sheet's last row.");

  return {
    sheets: sheetIndex,
    rowFormat: "Each line is 'r<Excel row number>| <cells as CSV>'. Blank rows are skipped.",
    chars: text.length,
    truncated: !!next || unread.length > 0 || cutRows.length > 0,
    ...(next ? { nextRead: next } : {}),
    ...(notes.length ? { note: notes.join(" ") } : {}),
    text,
  };
}
