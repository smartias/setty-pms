// Comments & Responses register: the client-facing file that goes back to a
// reviewer (owner, agency, architect) with Setty's accepted responses.
//
// Two outputs from the same rows:
//   registerXlsx(...)  a formatted Excel workbook (.xlsx bytes): letterhead
//                      rows, a project block, a navy header row that repeats
//                      on every printed page, wrapped text, frozen panes,
//                      landscape fit-to-width print setup.
//   registerHtml(...)  a print-ready page for "Save as PDF" in the browser.
//
// The rows are built in SettyPMS.html (qaResponseRegisterRows): the final
// register from the ACCEPTED responses only; with draft: true, an internal
// copy for the team (Claude's drafts where nothing is accepted yet, a Status
// and a "Verify before it goes back" column, DRAFT marked on every page).
// Nothing here reads the database. Tests: responseRegister.test.mjs.
//
// Loaded as a module and hung on window.ResponseRegister by SettyPMS.html.
// The zip writer is passed in (SettyDocx.zip) so this file has no imports.

export const FIRM = "Setty & Associates";
const NAVY = "1F3864";
const ZEBRA = "F2F5F9";
const GRID = "BFBFBF";

// Column widths (Excel character units) and PDF widths (percent), by header.
// An unknown header gets a middling width.
const COLS = {
  "Comment #":       { xl: 11, pct: 9,  center: true },
  "Reviewer":        { xl: 14, pct: 9,  center: true },
  "Sheet / Section": { xl: 18, pct: 11 },
  "Comment":         { xl: 58, pct: 30 },
  "Disposition":     { xl: 17, pct: 11, center: true },
  "Setty Response":  { xl: 66, pct: 30 },
  // Internal draft register only (draft: true).
  "Response":        { xl: 60, pct: 26 },
  "Status":          { xl: 13, pct: 9,  center: true },
  "Verify before it goes back": { xl: 40, pct: 17 },
};
const colOf = (h) => COLS[h] || { xl: 20, pct: 12 };
// PDF widths scaled so the chosen columns always add up to 100%.
const pctOf = (headers) => {
  const total = headers.reduce((n, h) => n + colOf(h).pct, 0) || 1;
  return headers.map((h) => Math.round((colOf(h).pct / total) * 1000) / 10);
};
export const DRAFT_NOTE = "DRAFT for internal review. Not for the reviewer: responses marked \"Claude draft\" have not been accepted.";

const xmlEsc = (v) => String(v == null ? "" : v)
  // Characters XML 1.0 cannot carry at all (pasted control codes) are dropped.
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const htmlEsc = (v) => String(v == null ? "" : v)
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function colLetter(i) {
  let s = "", n = i + 1;
  while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

// Excel does not grow a row for wrapped text when the file is opened, so the
// height is estimated: lines needed in the most crowded cell × line height.
export function estimateRowHeight(cells, widths) {
  let lines = 1;
  cells.forEach((v, i) => {
    const w = Math.max(4, (widths[i] || 20) * 1.15);
    const n = String(v == null ? "" : v).split(/\r?\n/)
      .reduce((sum, para) => sum + Math.max(1, Math.ceil(para.length / w)), 0);
    if (n > lines) lines = n;
  });
  return Math.min(409, Math.max(18, lines * 13 + 5));
}

// Meta block: [label, value] pairs shown above the table.
export function registerMeta({ projectLabel, logName, received, setName, issued, count }) {
  const out = [["Project", projectLabel || ""]];
  out.push(["Responses to", logName || ""]);
  if (received) out.push(["Comments received", received]);
  if (setName) out.push(["Drawing set", setName]);
  out.push(["Date issued", issued || ""]);
  out.push(["Comments", String(count == null ? "" : count)]);
  return out;
}

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="8">
<font><sz val="10"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="16"/><color rgb="FF${NAVY}"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="13"/><color rgb="FF44546A"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="10"/><color rgb="FF595959"/><name val="Calibri"/><family val="2"/></font>
<font><sz val="10"/><color rgb="FF000000"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font>
<font><i/><sz val="9"/><color rgb="FF7F7F7F"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="10"/><color rgb="FFC00000"/><name val="Calibri"/><family val="2"/></font>
</fonts>
<fills count="4">
<fill><patternFill patternType="none"/></fill>
<fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF${NAVY}"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF${ZEBRA}"/><bgColor indexed="64"/></patternFill></fill>
</fills>
<borders count="3">
<border><left/><right/><top/><bottom/><diagonal/></border>
<border><left style="thin"><color rgb="FF${GRID}"/></left><right style="thin"><color rgb="FF${GRID}"/></right><top style="thin"><color rgb="FF${GRID}"/></top><bottom style="thin"><color rgb="FF${GRID}"/></bottom><diagonal/></border>
<border><left/><right/><top/><bottom style="medium"><color rgb="FF${NAVY}"/></bottom><diagonal/></border>
</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="13">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="2" fillId="0" borderId="2" xfId="0" applyFont="1" applyBorder="1"/>
<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="top"/></xf>
<xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
<xf numFmtId="0" fontId="5" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="4" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
<xf numFmtId="0" fontId="4" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="top" wrapText="1"/></xf>
<xf numFmtId="0" fontId="4" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
<xf numFmtId="0" fontId="4" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="top" wrapText="1"/></xf>
<xf numFmtId="0" fontId="6" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="7" fillId="0" borderId="0" xfId="0" applyFont="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;
// Style ids used below.
const S = { firm: 1, title: 2, label: 3, value: 4, head: 5, body: 6, bodyC: 7, zebra: 8, zebraC: 9, note: 10, warn: 12 };

/**
 * The worksheet XML. Exported for the tests; registerXlsx zips it.
 * meta: [label, value] pairs (registerMeta). headers / rows: the table.
 */
export function registerSheetXml({ meta, headers, rows, title, draft }) {
  const n = headers.length;
  const last = colLetter(n - 1);
  const widths = headers.map((h) => colOf(h).xl);
  const out = [];
  let r = 0;
  const cell = (c, v, s) => {
    const ref = colLetter(c) + r;
    const t = String(v == null ? "" : v);
    return t === "" ? `<c r="${ref}" s="${s}"/>` : `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${xmlEsc(t)}</t></is></c>`;
  };
  const merges = [];

  r = 1; out.push(`<row r="1" ht="24" customHeight="1">${cell(0, FIRM, S.firm)}</row>`);
  r = 2;
  out.push(`<row r="2" ht="22" customHeight="1">${headers.map((_, c) => cell(c, c === 0 ? (title || "Comments & Responses") : "", S.title)).join("")}</row>`);
  merges.push(`A2:${last}2`);
  r = 3;
  if (draft) {
    out.push(`<row r="3" ht="18" customHeight="1">${cell(0, DRAFT_NOTE, S.warn)}</row>`);
    merges.push(`A3:${last}3`);
  } else {
    out.push(`<row r="3" ht="6" customHeight="1"/>`);
  }
  meta.forEach(([label, value]) => {
    r += 1;
    // The label spans A:B (column A alone is the narrow Comment # column) and
    // the value runs from C to the last column so a long log name fits.
    if (n > 3) {
      out.push(`<row r="${r}">${cell(0, label, S.label)}${cell(1, "", S.label)}${cell(2, value, S.value)}</row>`);
      merges.push(`A${r}:B${r}`, `C${r}:${last}${r}`);
    } else {
      out.push(`<row r="${r}">${cell(0, label, S.label)}${cell(1, value, S.value)}</row>`);
    }
  });
  r += 1; out.push(`<row r="${r}" ht="8" customHeight="1"/>`);
  r += 1;
  const headRow = r;
  out.push(`<row r="${r}" ht="22" customHeight="1">${headers.map((h, c) => cell(c, h, S.head)).join("")}</row>`);
  rows.forEach((row, i) => {
    r += 1;
    const zebra = i % 2 === 1;
    const ht = estimateRowHeight(row, widths);
    out.push(`<row r="${r}" ht="${ht}" customHeight="1">${headers.map((h, c) => {
      const centered = !!colOf(h).center;
      return cell(c, row[c], zebra ? (centered ? S.zebraC : S.zebra) : (centered ? S.bodyC : S.body));
    }).join("")}</row>`);
  });
  const lastData = r;

  const cols = widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("");
  return {
    headRow, lastData, lastCol: last,
    xml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>
<dimension ref="A1:${last}${r}"/>
<sheetViews><sheetView workbookViewId="0" showGridLines="0"><pane ySplit="${headRow}" topLeftCell="A${headRow + 1}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${headRow + 1}" sqref="A${headRow + 1}"/></sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="15"/>
<cols>${cols}</cols>
<sheetData>${out.join("")}</sheetData>
${rows.length ? `<autoFilter ref="A${headRow}:${last}${lastData}"/>` : ""}
<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join("")}</mergeCells>
<printOptions horizontalCentered="1"/>
<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.6" header="0.25" footer="0.3"/>
<pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0" paperSize="1"/>
<headerFooter><oddFooter>&amp;L&amp;8${xmlEsc(FIRM)}&amp;R&amp;8Page &amp;P of &amp;N</oddFooter></headerFooter>
</worksheet>`,
  };
}

/**
 * The .xlsx file bytes. `zip` is SettyDocx.zip (Map of name -> bytes).
 */
export async function registerXlsx({ meta, headers, rows, title, sheetName, zip, draft }) {
  if (typeof zip !== "function") throw new Error("registerXlsx needs the zip writer (SettyDocx.zip)");
  const sheet = registerSheetXml({ meta, headers, rows, title, draft });
  // Sheet names: 31 characters, none of []:*?/\
  const name = String(sheetName || "Comments & Responses").replace(/[\[\]:*?\/\\]/g, " ").slice(0, 31);
  const enc = new TextEncoder();
  const files = new Map();
  files.set("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`);
  files.set("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`);
  files.set("xl/workbook.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets><sheet name="${xmlEsc(name)}" sheetId="1" r:id="rId1"/></sheets>
<definedNames>${rows.length ? `<definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">'${xmlEsc(name.replace(/'/g, "''"))}'!$A$${sheet.headRow}:$${sheet.lastCol}$${sheet.lastData}</definedName>` : ""}<definedName name="_xlnm.Print_Titles" localSheetId="0">'${xmlEsc(name.replace(/'/g, "''"))}'!$${sheet.headRow}:$${sheet.headRow}</definedName></definedNames>
</workbook>`);
  files.set("xl/_rels/workbook.xml.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`);
  files.set("xl/styles.xml", STYLES);
  files.set("xl/worksheets/sheet1.xml", sheet.xml);
  const bytes = new Map();
  for (const [k, v] of files) bytes.set(k, enc.encode(v));
  return zip(bytes);
}

// Subtle colour per disposition for the PDF (text colour, light tint).
const DISP_TONE = {
  "Comply": ["#1E6B34", "#E6F4EA"], "Partial": ["#7A5A00", "#FFF4D6"], "Clarify": ["#1F4E8C", "#E7EFFA"],
  "No change": ["#444", "#EEEEEE"], "Already addressed": ["#1E6B34", "#E6F4EA"],
  "Not in scope": ["#444", "#EEEEEE"], "Defer": ["#7A5A00", "#FFF4D6"],
  // Status column of the draft register.
  "Accepted": ["#1E6B34", "#E6F4EA"], "Claude draft": ["#7A5A00", "#FFF4D6"], "No response yet": ["#A61B1B", "#FBE9E9"],
};

/**
 * The print-ready page (Save as PDF). logoUrl is an absolute URL: the page is
 * written into a blank window, where a relative path resolves to nothing.
 */
export function registerHtml({ meta, headers, rows, title, logoUrl, docTitle, draft }) {
  const ttl = title || "Comments & Responses";
  const pct = pctOf(headers);
  const colgroup = headers.map((h, i) => `<col style="width:${pct[i]}%">`).join("");
  const pillIdx = new Set([headers.indexOf("Disposition"), headers.indexOf("Status")].filter((i) => i >= 0));
  const td = (h, v, i) => {
    const c = colOf(h);
    if (pillIdx.has(i) && v) {
      const [fg, bg] = DISP_TONE[v] || ["#333", "#EEE"];
      return `<td class="c"><span class="pill" style="color:${fg};background:${bg}">${htmlEsc(v)}</span></td>`;
    }
    return `<td${c.center ? ' class="c"' : ""}>${htmlEsc(v)}</td>`;
  };
  return `<!doctype html><html><head><meta charset="utf-8"><title>${htmlEsc(docTitle || ttl)}</title><style>
@page{size:letter landscape;margin:0.45in 0.45in 0.6in}
@page{@bottom-left{content:"${FIRM.replace(/"/g, "")}";font:8pt 'Segoe UI',Arial,sans-serif;color:#7f7f7f}@bottom-right{content:"Page " counter(page) " of " counter(pages);font:8pt 'Segoe UI',Arial,sans-serif;color:#7f7f7f}}
*{box-sizing:border-box}
body{font-family:'Segoe UI',Calibri,Arial,sans-serif;font-size:9pt;color:#1a1a1a;margin:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.top{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2.5px solid #${NAVY};padding-bottom:8px;margin-bottom:12px}
.top img{height:34px;display:block}
.firm{font-size:15pt;font-weight:700;color:#${NAVY};letter-spacing:.5px}
.doc{text-align:right}.doc h1{font-size:16pt;color:#${NAVY};margin:0;font-weight:700}
.doc div{color:#595959;font-size:9pt;margin-top:2px}
.meta{display:grid;grid-template-columns:max-content 1fr max-content 1fr;gap:3px 14px;margin:0 0 14px;font-size:9pt}
.meta b{color:#595959;font-weight:600}
table{border-collapse:collapse;width:100%;table-layout:fixed}
thead{display:table-header-group}
th{background:#${NAVY};color:#fff;font-size:8.5pt;font-weight:600;text-align:left;padding:6px 7px;border:1px solid #${NAVY}}
td{border:1px solid #d0d5dd;padding:6px 7px;vertical-align:top;white-space:pre-wrap;word-wrap:break-word;line-height:1.35}
tbody tr:nth-child(even) td{background:#${ZEBRA}}
tr{page-break-inside:avoid;break-inside:avoid}
.c{text-align:center}
th.c{text-align:center}
.draft{border:1.5px solid #C00000;color:#C00000;font-weight:700;padding:5px 9px;margin:-4px 0 12px;border-radius:4px;font-size:9pt}
.wm{position:fixed;top:42%;left:0;right:0;text-align:center;font-size:120pt;font-weight:800;color:rgba(192,0,0,.07);transform:rotate(-24deg);z-index:-1;pointer-events:none}
.pill{display:inline-block;padding:1px 7px;border-radius:9px;font-size:8pt;font-weight:600;line-height:1.3}
</style></head><body>
<div class="top">${logoUrl ? `<img src="${htmlEsc(logoUrl)}" alt="" onerror="this.style.display='none';this.nextElementSibling.style.display='block'"><div class="firm" style="display:none">${htmlEsc(FIRM)}</div>` : `<div class="firm">${htmlEsc(FIRM)}</div>`}
<div class="doc"><h1>${htmlEsc(ttl)}</h1><div>${htmlEsc(FIRM)}</div></div></div>
${draft ? `<div class="wm">DRAFT</div><div class="draft">${htmlEsc(DRAFT_NOTE)}</div>` : ""}
<div class="meta">${meta.map(([k, v]) => `<b>${htmlEsc(k)}</b><span>${htmlEsc(v)}</span>`).join("")}</div>
<table><colgroup>${colgroup}</colgroup><thead><tr>${headers.map((h) => `<th${colOf(h).center ? ' class="c"' : ""}>${htmlEsc(h)}</th>`).join("")}</tr></thead>
<tbody>${rows.map((row) => `<tr>${headers.map((h, i) => td(h, row[i], i)).join("")}</tr>`).join("")}</tbody></table>
</body></html>`;
}
