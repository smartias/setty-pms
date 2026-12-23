// portalReturnDoc.js — the cover document Setty returns with an RFI response
// or a reviewed submittal: the office's own two forms, written as a .docx.
//
//   RFI:        letterhead, a bordered table (project name / no., RFI subject /
//               no. / date) and, in the same frame, "General Notations" and
//               "Response".
//   Submittal:  the SUBMITTAL PROCESSING FORM: letterhead, the standing
//               "Submittal Review Comments" paragraph, a bordered table
//               (project, submittal, spec section, reviewer, ACTION, date) and
//               the notes.
//   Both close with "Please call ... if you have any questions." and
//   "COPIES TO: File | By:".
//
// The layout follows the forms filed on the office drive (SAPX196006.00,
// December 2026: RFI-330, RFI-311, submittals 221316-009-2 and 265119-006-0).
// The two standing paragraphs are word for word from those forms. The footer
// carries the office of the project's own Setty entity, not a fixed pair of
// offices.
//
// Used by "Generate Response / Return" (the PDF a person uploads on someone
// else's platform; the page converts this .docx with Word and puts the
// contractor's PDF behind it) and by "Return via portal" on a Setty-prime job.
// There is no Word template on SharePoint to fill, so the document is written
// from scratch with the zip writer from setty-docx.js (a .docx IS a zip): no
// dependencies, the same in the browser (window.PortalReturnDoc) and in node
// (portalReturnDoc.test.mjs). Pure.

import { zip } from "./setty-docx.js";

export const xmlEsc = (s) => String(s == null ? "" : s)
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const RED = "C1272D";          // the logo's red
const PAGE_W = 10080;          // twips between 0.75" margins on Letter
const W_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"';

// ── paragraph helpers (WordprocessingML) ─────────────────────────────────────
// Run opts: { bold, underline, size (half-points), color (hex) }. Paragraph
// opts add { align, spacingAfter (twips), indent (twips), keepNext }. Text is
// escaped here; callers pass plain strings.
function run(text, o = {}) {
  const rPr = [
    o.bold ? "<w:b/>" : "",
    o.color ? `<w:color w:val="${o.color}"/>` : "",
    o.size ? `<w:sz w:val="${o.size}"/><w:szCs w:val="${o.size}"/>` : "",
    o.underline ? `<w:u w:val="single"/>` : "",
  ].join("");
  return `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ""}<w:t xml:space="preserve">${xmlEsc(text)}</w:t></w:r>`;
}
// `content` is a string (one run with the paragraph's opts) or ready run XML
// in { runs }.
function para(content, o = {}) {
  const pPr = [
    o.keepNext ? "<w:keepNext/>" : "",
    o.ruleBelow ? `<w:pBdr><w:bottom w:val="single" w:sz="36" w:space="0" w:color="${o.ruleBelow}"/></w:pBdr>` : "",
    `<w:spacing w:before="0" w:after="${o.spacingAfter == null ? 120 : o.spacingAfter}"/>`,
    o.indent ? `<w:ind w:left="${o.indent}"/>` : "",
    o.align ? `<w:jc w:val="${o.align}"/>` : "",
  ].join("");
  const runs = content && typeof content === "object" ? content.runs : (content === "" ? "" : run(content, o));
  return `<w:p><w:pPr>${pPr}</w:pPr>${runs}</w:p>`;
}
// A block of free text: one paragraph per line, blank lines kept as spacing.
export function textParas(text, o = {}) {
  const lines = String(text == null ? "" : text).replace(/\r\n?/g, "\n").split("\n");
  return lines.map((l) => para(l.replace(/\t/g, "    "), { ...o, spacingAfter: l.trim() ? 80 : 160 })).join("");
}
// Rich text from the PMS response field (it is HTML in the modal) → plain lines.
export function htmlToText(html) {
  return String(html == null ? "" : html)
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<br\s*\/?>|<\/(p|div|li|tr|h[1-6])\s*>/gi, "\n")
    .replace(/<li[^>]*>/gi, "• ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&")
    .replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

// ── tables ───────────────────────────────────────────────────────────────────
const edge = (side, o = {}) => `<w:${side} w:val="${o.val || "single"}" w:sz="${o.sz || 6}" w:space="0" w:color="${o.color || "000000"}"/>`;
const NO_BORDERS = ["top", "left", "bottom", "right", "insideH", "insideV"].map((s) => edge(s, { val: "nil", sz: 0 })).join("");
const BOX_BORDERS = ["top", "left", "bottom", "right", "insideH", "insideV"].map((s) => edge(s)).join("");
// cells: [{ xml, w, span, borders, vAlign }]
function row(cells) {
  return `<w:tr><w:trPr><w:cantSplit w:val="0"/></w:trPr>${cells.map((c) =>
    `<w:tc><w:tcPr><w:tcW w:w="${c.w}" w:type="dxa"/>${c.span ? `<w:gridSpan w:val="${c.span}"/>` : ""}${c.borders ? `<w:tcBorders>${c.borders}</w:tcBorders>` : ""}${c.vAlign ? `<w:vAlign w:val="${c.vAlign}"/>` : ""}</w:tcPr>${c.xml}</w:tc>`).join("")}</w:tr>`;
}
function table(grid, rows, borders, margins = [100, 115]) {
  return `<w:tbl><w:tblPr><w:tblW w:w="${grid.reduce((a, b) => a + b, 0)}" w:type="dxa"/><w:tblBorders>${borders}</w:tblBorders><w:tblLayout w:type="fixed"/>` +
    `<w:tblCellMar><w:top w:w="${margins[0]}" w:type="dxa"/><w:left w:w="${margins[1]}" w:type="dxa"/><w:bottom w:w="${margins[0]}" w:type="dxa"/><w:right w:w="${margins[1]}" w:type="dxa"/></w:tblCellMar></w:tblPr>` +
    `<w:tblGrid>${grid.map((g) => `<w:gridCol w:w="${g}"/>`).join("")}</w:tblGrid>${rows.join("")}</w:tbl>`;
}
// "LABEL: value" in one cell, the way the forms write it.
const field = (label, value, o = {}) => para({ runs: run(label + " ", { bold: o.bold }) + run(value == null ? "" : String(value), { bold: o.bold }) }, { spacingAfter: 0 });

const usDate = (iso) => {
  const m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? m[2] + "/" + m[3] + "/" + m[1] : String(iso || "");
};

// ── the two standing paragraphs ──────────────────────────────────────────────
// The standing paragraph on every RFI response Setty issues, word for word as
// on the responses filed on the office drive (SAPX196006.00, December 2026).
// Contract protection: do not reword it without the firm's say-so.
export const RFI_GENERAL_NOTATIONS = "This RFI, RFI response, and related correspondence, written, verbal, or other; is not an authorization to proceed with work which requires additional costs. If any RFI reply requires a change to the contract documents, the contractor shall issue for review, a Proposed Change Order (PCO). Additional costs are authorized only after a PCO has been reviewed, and formally issued as an Accepted Change Order (ACO). If the contractor believes an RFI response has materially changed the contract documents, or would subsequently create conflicts in work, or conflicts in coordination with their own or an associated trade; the contractor must state such concerns formally and promptly, prior to acting upon the RFI response. Prior to submission, the contractor shall verify that each RFI is grounded in an identifiable condition within the contract documents. RFIs citing codes, standards, or technical references that do not exist, are inapplicable to this project, or are materially inaccurate may receive no response, and no obligation to respond shall arise. If the contractor utilizes artificial intelligence tools in the formulation of any RFI, the contractor shall independently verify and validate the accuracy and integrity of all content, citations, and references prior to submission. The contractor bears full responsibility for the accuracy of all information and references included in any RFI submission, regardless of the method by which the RFI was prepared. Time expended by SETTY & Associates in reviewing, evaluating, or responding to RFIs for information that is available through careful review of the contract documents, or that is otherwise without a grounded basis in the contract documents, constitutes additional services compensable at SETTY's standard hourly rates.";

// The standing text at the top of every Submittal Processing Form, word for
// word from the forms filed on the office drive (SAPX196006.00, December
// 2026). Same rule: do not reword it. Its second paragraph names the firm's
// review categories as the form prints them; the ACTION cell carries the stamp
// picked in the PMS, whose wording ("Approved as Noted") can differ.
export const SUBMITTAL_REVIEW_COMMENTS = [
  "Corrections or comments made of the shop drawings during this review do not relieve contractor from compliance with the requirements of the drawings and specifications. This check is only for review of general compliance with the design concept of the project and general compliance with the information given in the Contract Documents. The contractor is responsible for confirming and correlating all quantities and dimensions; selecting fabrication process and techniques of construction; coordinating his work with that of all other trades and performing his work in a safe and satisfactory manner. Contractor shall provide coordinated submittals for each type of equipment, fixture, work, item, or process. Coordinated submittals shall be complete, separate from non-associated submittals, and with individual submittal numbers.",
  "Review is categorized as: Accepted, Accepted as Noted, Partial Resubmittal, Revise and Resubmit, & Rejected. Where the submittal is marked \u201cRejected\u201d, do not proceed with the work covered by the submittal. Prepare a complete new submittal for a product that complies with the Contract Documents.",
];
// The services line of the letterhead, as printed on the forms.
export const LETTERHEAD_SERVICES = ["Mechanical", "Electrical", "Plumbing", "Fire Protection Engineering", "LEED Modeling", "Commissioning", "Master Controls Integration", "Sustainable Design", "Forensic Engineering", "Project Management", "Building Sciences", "Design-Build"];

// ── letterhead (the page header and footer, so every page carries them) ──────
const LOGO_PX = [2716, 463];   // setty-logo.png
const LOGO_EMU = [1737360, Math.round(1737360 * LOGO_PX[1] / LOGO_PX[0])]; // 1.9" wide
function logoRun() {
  const [cx, cy] = LOGO_EMU;
  return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="1" name="Setty logo"/>` +
    `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="1" name="setty-logo.png"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
}
/** word/header1.xml: services line with red bars on the left over a red rule, the logo on the right. */
export function headerXml({ hasLogo }) {
  const services = LETTERHEAD_SERVICES.map((s, i) => (i ? run(" | ", { bold: true, color: RED, size: 20 }) : "") + run(s, { size: 20 })).join("");
  const left = { w: 7200, vAlign: "bottom", borders: edge("bottom", { sz: 36, color: RED }), xml: para({ runs: services }, { spacingAfter: 60 }) };
  const right = { w: PAGE_W - 7200, vAlign: "bottom", xml: para({ runs: hasLogo ? logoRun() : run("SETTY", { bold: true, color: RED, size: 56 }) }, { align: "right", spacingAfter: 0 }) };
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:hdr ${W_NS}>${table([7200, PAGE_W - 7200], [row([left, right])], NO_BORDERS, [0, 0])}${para("", { spacingAfter: 120 })}</w:hdr>`;
}
/** word/footer1.xml: red rules either side of www.setty.com, then the entity's office. */
export function footerXml({ entity }) {
  const e = entity || {};
  // A thin paragraph with a red rule under it, centred in its cell, so the
  // rule sits level with the web address between the two.
  const side = (PAGE_W - 1800) / 2;
  const rule = () => ({ w: side, vAlign: "center", xml: `<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="36" w:space="0" w:color="${RED}"/></w:pBdr><w:spacing w:before="0" w:after="0" w:line="80" w:lineRule="exact"/></w:pPr></w:p>` });
  const web = { w: 1800, xml: para("www.setty.com", { bold: true, color: RED, size: 18, align: "center", spacingAfter: 0 }) };
  const ruleRow = table([side, 1800, side], [row([rule(), web, rule()])], NO_BORDERS, [0, 0]);
  const small = (t, align) => para(t, { bold: true, size: 17, spacingAfter: 0, align });
  const address = (e.addressLines || []).map((l) => small(l)).join("") || small("");
  const phones = [e.phone ? "T: " + e.phone : "", e.fax ? "F: " + e.fax : ""].filter(Boolean).map((l) => small(l, "right")).join("") || small("");
  const office = table([PAGE_W / 2, PAGE_W / 2], [row([{ w: PAGE_W / 2, xml: address }, { w: PAGE_W / 2, xml: phones }])], NO_BORDERS, [0, 0]);
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:ftr ${W_NS}>${ruleRow}${para("", { spacingAfter: 60 })}${office}</w:ftr>`;
}

/**
 * The document body. `entity` is one of the PMS proposal entities
 * ({ legalName, addressLines, phone, fax }); `item` is the RFI or submittal
 * record; `type` is "rfi" | "submittal"; `date` YYYY-MM-DD; `reviewer` the
 * engineer named in the REVIEWER cell; `by` the person issuing it (defaults to
 * the reviewer) and `byTitle` their job title. `includeQuestion` prints the contractor's question above the
 * response: for a return that does not carry the original RFI behind it.
 * Returns the XML of word/document.xml.
 */
export function documentXml({ entity, project, item, type, date, reviewer, by, byTitle, includeQuestion }) {
  const isRFI = type === "rfi";
  const e = entity || {};
  const p = project || {};
  const firm = e.legalName || "Setty & Associates, Ltd. PC";
  const heading = (t) => para(t, { bold: true, underline: true, size: 22, spacingAfter: 200, keepNext: true });
  const bodyText = htmlToText(isRFI ? item.response : item.comments);
  const body = bodyText ? textParas(bodyText, { align: "both" }) : para("(no response text entered)", { color: "888888" });
  let top = "", form;
  if (isRFI) {
    const grid = [5040, 2520, 2520];
    const [n1, n2] = RFI_GENERAL_NOTATIONS.split(/(?<=\(ACO\)\.) /);
    const question = includeQuestion && item.description ? heading("Question:") + textParas(htmlToText(item.description), { align: "both" }) + para("", { spacingAfter: 120 }) : "";
    form = table(grid, [
      row([{ w: grid[0], xml: field("PROJECT NAME:", p.name) }, { w: grid[1] + grid[2], span: 2, xml: field("PROJECT NO:", p.projectNumber) }]),
      row([{ w: grid[0], xml: field("RFI Subject:", item.title) }, { w: grid[1], xml: field("RFI NO:", item.number) }, { w: grid[2], xml: field("Date:", usDate(date)) }]),
      row([{ w: PAGE_W, span: 3, xml: heading("General Notations:") + para(n1, { align: "both", spacingAfter: 0 }) + para(n2 || "", { align: "both", spacingAfter: 240 }) + question + heading("Response:") + body + para("", { spacingAfter: 120 }) }]),
    ], BOX_BORDERS);
  } else {
    const grid = [PAGE_W / 2, PAGE_W / 2];
    const stamp = item.stamp && item.stamp !== "\u2014" ? item.stamp : "";
    const number = (item.number || "") + (item.extNumber && item.extNumber !== item.number ? " (" + item.extNumber + ")" : "");
    top = para("SUBMITTAL PROCESSING FORM", { bold: true, size: 28, align: "center", spacingAfter: 240 }) +
      para("SUBMITTAL REVIEW COMMENTS:", { underline: true, size: 16, spacingAfter: 0 }) +
      SUBMITTAL_REVIEW_COMMENTS.map((t, i) => para(t, { size: 16, align: "both", spacingAfter: i ? 240 : 160 })).join("");
    form = table(grid, [
      row([{ w: grid[0], xml: field("PROJECT NAME:", p.name) }, { w: grid[1], xml: field("PROJECT NO:", p.projectNumber) }]),
      row([{ w: grid[0], xml: field("SUBMITTAL NAME:", item.description || item.title) }, { w: grid[1], xml: field("SUBMITTAL NO:", number) }]),
      row([{ w: grid[0], xml: field("SPECIFICATION SECTION:", item.specSection) }, { w: grid[1], xml: field("REVIEWER:", reviewer) }]),
      row([{ w: grid[0], xml: field("ACTION:", stamp, { bold: true }) }, { w: grid[1], xml: field("DATE:", usDate(date)) }]),
      row([{ w: PAGE_W, span: 2, xml: heading("NOTES:") + body + para("", { spacingAfter: 120 }) }]),
    ], BOX_BORDERS);
  }
  const call = para({ runs: run("Please call ", { size: 18 }) + run(firm + (e.phone ? " at " + e.phone : ""), { size: 18, bold: true }) + run(" if you have any questions.", { size: 18 }) }, { spacingAfter: 200 });
  // "By: name, title", as on the filed forms ("..., CA Coordinator"). The
  // title is the issuing person's own, from the staff directory; none on
  // record prints the name alone.
  const signer = String(by || reviewer || "").trim();
  const title = String(byTitle || "").trim();
  const issuedBy = signer && title ? signer + ", " + title : signer;
  const thick = edge("top", { sz: 18 }) + edge("bottom", { sz: 18 }) + edge("left", { val: "nil", sz: 0 }) + edge("right", { val: "nil", sz: 0 }) + edge("insideH", { val: "nil", sz: 0 }) + edge("insideV", { sz: 6 });
  const copies = table([PAGE_W / 2, PAGE_W / 2], [row([
    { w: PAGE_W / 2, xml: para("COPIES TO:        File", { size: 20, spacingAfter: 0 }) },
    { w: PAGE_W / 2, xml: para("By:    " + issuedBy, { size: 20, spacingAfter: 0 }) },
  ])], thick, [160, 60]);
  const sect = `<w:sectPr><w:headerReference w:type="default" r:id="rId2"/><w:footerReference w:type="default" r:id="rId3"/><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1900" w:right="1080" w:bottom="1700" w:left="1080" w:header="620" w:footer="560" w:gutter="0"/></w:sectPr>`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document ${W_NS}><w:body>${top}${form}${para("", { spacingAfter: 160 })}${call}${copies}${para("", { spacingAfter: 0 })}${sect}</w:body></w:document>`;
}

const contentTypes = (hasLogo) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>${hasLogo ? `
<Default Extension="png" ContentType="image/png"/>` : ""}
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>
<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>
</Types>`;
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const rels = (list) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${list.map(([id, kind, target]) => `<Relationship Id="${id}" Type="${REL}/${kind}" Target="${target}"/>`).join("\n")}
</Relationships>`;
const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="252" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:tblPr><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>
</w:styles>`;

/**
 * The .docx parts: [[path, bytes], ...] in zip order. `input.logo` is the
 * bytes of setty-logo.png (the page fetches it); without it the letterhead
 * prints the name in red type.
 */
export function buildReturnDocxParts(input) {
  const enc = new TextEncoder();
  const logo = input && input.logo && input.logo.length ? input.logo : null;
  const parts = [
    ["[Content_Types].xml", enc.encode(contentTypes(!!logo))],
    ["_rels/.rels", enc.encode(rels([["rId1", "officeDocument", "word/document.xml"]]))],
    ["word/document.xml", enc.encode(documentXml(input))],
    ["word/_rels/document.xml.rels", enc.encode(rels([["rId1", "styles", "styles.xml"], ["rId2", "header", "header1.xml"], ["rId3", "footer", "footer1.xml"]]))],
    ["word/styles.xml", enc.encode(STYLES_XML)],
    ["word/header1.xml", enc.encode(headerXml({ hasLogo: !!logo }))],
    ["word/footer1.xml", enc.encode(footerXml(input))],
  ];
  if (logo) {
    parts.push(["word/_rels/header1.xml.rels", enc.encode(rels([["rId1", "image", "media/logo.png"]]))]);
    parts.push(["word/media/logo.png", logo]);
  }
  return parts;
}

/** The .docx as bytes. */
export async function buildReturnDocx(input) {
  return zip(buildReturnDocxParts(input));
}

/**
 * File name for the document. With its date (YYYY-MM-DD) it is named the way
 * the office files both kinds: "RFI-330 Response 12172026.docx",
 * "221316-009-2 Response 12022026.docx".
 */
export function returnFileName(item, type, revision, date) {
  const m = String(date || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  const base = m
    ? (item.number || (type === "rfi" ? "RFI" : "Submittal")) + " Response " + m[2] + m[3] + m[1]
    : (item.number || "item") + " - " + (type === "rfi" ? "RFI Response" : "Submittal Return");
  return base.replace(/[\\/:*?"<>|#%]/g, "-") + (revision > 1 ? " -r" + revision : "") + ".docx";
}

/** Folder names under the portal Deliverables folder. */
export const RETURN_FOLDER = { rfi: "RFI Responses", submittal: "Submittal Returns" };
export function returnItemFolderName(item, type) {
  const subject = (type === "rfi" ? item.title : item.description) || "";
  return ((item.number || "") + " - " + subject).replace(/[\\/:*?"<>|#%]/g, "-").replace(/\s+/g, " ").trim().slice(0, 80);
}
