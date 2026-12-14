// Proposal-formatting contract for setty-docx.js.
//
// Run: node setty-docx.proposal.test.mjs
//
// setty-docx.test.mjs needs the real tokenized template and skips without it.
// This file needs nothing: the fixture below reproduces the template's actual
// paragraph and numbering structures (copied from a generated proposal), so
// the first generated proposal's formatting defects stay fixed:
//   - run-in bold leads became headings (Project Approach all bold, included
//     sub-lines stealing list numbers 8/9/10)
//   - included services printed "1. 1. Title" (literal + auto number) as a
//     heading over an indented paragraph
//   - the excluded list printed twice and indented a full inch
//   - assumptions continued the excluded list's numbering
//   - the A./B./C. section letters rendered 11pt over 10pt headings
//   - Attachment A's letters continued the body's counter instead of
//     restarting, at 11pt
//   - the Accepted By line said "212 ARCHITECTS" (the template example
//     client, uppercase, missed by the tokenizer's case-sensitive pass)

import * as sd from "./setty-docx.js";

let failures = 0;
const check = (ok, msg) => { if (!ok) { failures++; console.error("FAIL: " + msg); } };
const eq = (a, b, msg) => check(
  JSON.stringify(a) === JSON.stringify(b),
  `${msg}\n     expected ${JSON.stringify(b)}\n     actual   ${JSON.stringify(a)}`);

// ── 1. htmlToBlocks: run-in bold lead vs heading ────────────────────────────
{
  const one = (html) => sd.htmlToBlocks(html)[0];
  eq(one("<p><b>A. </b>SCOPE OF ENGINEERING SERVICES</p>").kind, "h",
     "bold list marker + short caps remainder is a heading");
  eq(one("<p><b>B. </b><b>Expectations:</b></p>").kind, "h",
     "fully bold paragraph is a heading");
  eq(one("<p><b>Scope Report Phase.</b> Setty will attend the SCA scope meeting, prepare mechanical, electrical and plumbing narratives, and support the scope report deliverable.</p>").kind, "p",
     "bold lead + sentence is a body paragraph (Project Approach case)");
  eq(one("<p><b>Design Development / Design Manual (DD/DM):</b> One (1) M/E/P/FP design manual submission at the scope stage, issued for owner review.</p>").kind, "p",
     "bold sub-item lead + sentence is a body paragraph (included item 7 case)");
  eq(one("<h3>Project Approach</h3>").kind, "h", "real h3 stays a heading");
}

// ── 1b. htmlToBlocks: unwrapped text must not vanish ────────────────────────
// Hand-typed box content often has no block wrapper at all (contenteditable
// emits bare text or <span>/<b> for short entries). Dropping it exported the
// Additional Services box as an empty section.
{
  eq(sd.htmlToBlocks("Additional services are available upon request."),
     [{ kind: "p", text: "Additional services are available upon request." }],
     "bare text with no tags becomes one paragraph");
  eq(sd.htmlToBlocks("<span>Available upon request.</span>"),
     [{ kind: "p", text: "Available upon request." }],
     "inline-only markup becomes one paragraph");
  eq(sd.htmlToBlocks("Available upon request:<ul><li>Energy modeling</li></ul>").map((b) => b.text),
     ["Available upon request:", "Energy modeling"],
     "lead-in before the first block tag is kept");
  eq(sd.htmlToBlocks("<p>First.</p>Trailing line typed after the list.").map((b) => b.text),
     ["First.", "Trailing line typed after the list."],
     "text after a closing tag is kept");
  eq(sd.htmlToBlocks("<p>a</p><p>b</p>").map((b) => b.text), ["a", "b"],
     "wrapped paragraphs are unchanged by the unwrapped-text handling");
}

// ── 2. block helpers ────────────────────────────────────────────────────────
{
  eq(sd.stripEnum("1. Predesign Site Visit"), "Predesign Site Visit", "stripEnum digits");
  eq(sd.stripEnum("b) Second item"), "Second item", "stripEnum letters");
  eq(sd.stripEnum("Two (2) site visits"), "Two (2) site visits", "stripEnum leaves prose");

  const dd = sd.dedupeBlocks([
    { kind: "p", text: "Electrical testing services" },
    { kind: "p", text: "Electrical  testing services " },
    { kind: "p", text: "" },
    { kind: "p", text: "" },
    { kind: "p", text: "Site lighting design" },
  ]);
  eq(dd.map((b) => b.text), ["Electrical testing services", "", "", "Site lighting design"],
     "dedupeBlocks drops text-identical repeats, keeps empty spacers");

  const merged = sd.mergeItemBlocks([
    { kind: "h", text: "1. Predesign Site Visit" },
    { kind: "p", text: "Two (2) predesign site observations." },
    { kind: "h", text: "2. Preparation of Deliverables" },
    { kind: "p", text: "Setty will prepare deliverables." },
    { kind: "p", text: "Design Development: One (1) submission." },
    { kind: "h", text: "3. Heading-only item" },
  ]);
  eq(merged.length, 4, "mergeItemBlocks: 3 items, one continuation line");
  eq(merged[0], { kind: "h", text: "Two (2) predesign site observations.", plain: true },
     "item 1: body text becomes the numbered paragraph, title and literal number dropped");
  eq(merged[1], { kind: "h", text: "Setty will prepare deliverables.", plain: true },
     "item 2: first body paragraph numbered");
  eq(merged[2], { kind: "p", text: "Design Development: One (1) submission.", bullet: true },
     "item 2: further body paragraphs become bulleted continuation lines");
  eq(merged[3], { kind: "h", text: "Heading-only item", plain: true },
     "a title with no body keeps its own text");

  eq(sd.mergeItemBlocks([{ kind: "p", text: "1. First item." }, { kind: "p", text: "2. Second item." }]),
     [{ kind: "h", text: "First item.", plain: true }, { kind: "h", text: "Second item.", plain: true }],
     "a box with no titles numbers every paragraph as an item");
}

// ── 3. buildDocx on a template-shaped fixture ───────────────────────────────

const P = (pPr, runs) => `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ""}${runs}</w:p>`;
const R = (t) => `<w:r><w:t xml:space="preserve">${t}</w:t></w:r>`;
const H1 = (numId) => `<w:pStyle w:val="Heading1"/>` +
  (numId != null ? `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${numId}"/></w:numPr>` : "");

const DOC = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>` +
  P("", R("Project Description: {{PROJECT_DESCRIPTION}}")) +
  P(H1(6), R("INCLUDED SERVICES:")) +
  P(H1(21), R("{{SCOPE_HEADING}}")) +
  P(H1(0) + `<w:ind w:left="720"/>`, R("{{SCOPE_BODY}}")) +
  P(H1(6), R("ADDITIONAL SERVICES:")) +
  P(H1(0), R("{{ADDITIONAL_HEADING}}")) +
  P(`<w:jc w:val="both"/>`, R("{{ADDITIONAL_BODY}}")) +
  P(H1(6), R("EXCLUDED SERVICES:")) +
  P(H1(0), R("{{EXCLUDED_HEADING}}")) +
  P(`<w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="28"/></w:numPr>`, R("{{EXCLUDED_BODY}}")) +
  P(`<w:pStyle w:val="Heading1"/><w:rPr><w:szCs w:val="20"/></w:rPr>`, R("ASSUMPTIONS")) +
  P(H1(0) + `<w:ind w:left="360"/>`, R("{{ASSUMPTIONS_HEADING}}")) +
  P(`<w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="28"/></w:numPr>`, R("{{ASSUMPTIONS_BODY}}")) +
  P(`<w:pStyle w:val="Heading2"/>`, R("{{PROVISIONS_HEADING}}")) +
  P(`<w:pStyle w:val="Heading2"/><w:ind w:left="720"/>`, R("{{PROVISIONS_BODY}}")) +
  P(`<w:ind w:left="720"/>`, `<w:r><w:t xml:space="preserve">{{RATE_ROLE_A}}</w:t><w:tab/><w:t>{{RATE_A}}</w:t><w:tab/><w:t>{{RATE_ROLE_B}}</w:t><w:tab/><w:t>{{RATE_B}}</w:t></w:r>`) +
  P(`<w:pStyle w:val="Heading1"/>`, R("FEES")) +
  // Basic Fee sentence and rows SPLIT across many runs, as the real
  // template has them (rsid fragmentation) — position-based run writing
  // interleaved new text with old remnants here.
  P(`<w:ind w:left="360"/><w:jc w:val="both"/>`,
    `<w:r><w:rPr><w:b/></w:rPr><w:t>Basic Fee:</w:t></w:r>` +
    `<w:r><w:t xml:space="preserve"> The fee for services will be </w:t></w:r>` +
    `<w:r><w:t xml:space="preserve">FORTY THOUSAND EIGHT HUNDRED DOLLARS </w:t></w:r>` +
    `<w:r><w:t xml:space="preserve">AND NO CENTS (</w:t></w:r>` +
    `<w:r><w:t>$</w:t></w:r>` +
    `<w:r><w:t xml:space="preserve">40,800.00). This project is to be invoiced lump sum, plus expenses based on the stages of completion listed below.  </w:t></w:r>`) +
  P(`<w:pStyle w:val="Default"/><w:ind w:left="1800"/>`,
    `<w:r><w:rPr><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr><w:t xml:space="preserve">Design </w:t></w:r>` +
    `<w:r><w:rPr><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr><w:t xml:space="preserve">Manual</w:t><w:tab/></w:r>` +
    `<w:r><w:rPr><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr><w:t>$</w:t></w:r>` +
    `<w:r><w:rPr><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr><w:t>12,2</w:t></w:r>` +
    `<w:r><w:rPr><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr><w:t>40.00</w:t></w:r>`) +
  P(`<w:pStyle w:val="Default"/><w:ind w:left="1800"/>`,
    `<w:r><w:rPr><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr><w:t xml:space="preserve">Construction Documents/Permit</w:t><w:tab/></w:r>` +
    `<w:r><w:rPr><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr><w:t>$</w:t></w:r>` +
    `<w:r><w:rPr><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr><w:t>16,320.00</w:t></w:r>`) +
  P(`<w:pStyle w:val="Default"/><w:ind w:left="1800"/>`, "") + // the rule/spacer line
  P(`<w:pStyle w:val="Default"/><w:ind w:left="1800"/>`,
    `<w:r><w:rPr><w:b/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr><w:t xml:space="preserve">Total </w:t><w:tab/></w:r>` +
    `<w:r><w:rPr><w:b/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr><w:t>$</w:t></w:r>` +
    `<w:r><w:rPr><w:b/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr><w:t>40,800.00</w:t></w:r>`) +
  P("", `<w:r><w:t xml:space="preserve">Setty &amp; Associates, Ltd. PC</w:t><w:tab/><w:t>212 ARCHITECTS</w:t></w:r>`) +
  P(`<w:pStyle w:val="Heading1"/>`, R("TERMS AND CONDITIONS")) +
  P(`<w:pStyle w:val="Heading1"/>`, R("{{TERMS_HEADING}}")) +
  P(`<w:ind w:left="360"/>`, R("{{TERMS_BODY}}")) +
  // the template's real tail: blanks, an explicit page break, a section
  // break, then a final EMPTY section — the source of the trailing blank pages
  P(`<w:ind w:left="360"/>`, "") +
  P("", "") +
  P("", `<w:r><w:br w:type="page"/></w:r>`) +
  P("", "") +
  `<w:p><w:pPr><w:sectPr><w:headerReference w:type="default" r:id="rId13"/><w:pgSz w:w="12240" w:h="15840"/></w:sectPr></w:pPr></w:p>` +
  P("", "") +
  P("", "") +
  `<w:sectPr><w:pgSz w:w="12240" w:h="15840"/></w:sectPr></w:body></w:document>`;

// The sent-proposal footer: Fairfax | New York columns, the NY street stale
// (and truncated at "21s" in the template itself), and a leftover FPID.
const FTR = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
  P("", `<w:r><w:t>3040 Williams Drive, Suite 600</w:t><w:tab/><w:t>535 8th Avenue, 21s</w:t></w:r>`) +
  P("", `<w:r><w:t>Fairfax, VA 22031</w:t><w:tab/><w:t>New York, NY 10018</w:t></w:r>`) +
  P("", `<w:r><w:t xml:space="preserve">F: [703-691-8084] FPID: ANY10233R00</w:t><w:tab/><w:t>F: [646-224-8497]</w:t></w:r>`) +
  `</w:ftr>`;

const HDR = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
  P(`<w:pStyle w:val="Header"/><w:jc w:val="center"/>`,
    `<w:r><w:rPr><w:color w:val="808080"/><w:sz w:val="16"/></w:rPr><w:t>FPID: ANY10233R00</w:t></w:r>`) +
  `</w:hdr>`;

const NUM = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:abstractNum w:abstractNumId="3"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr><w:rPr><w:b/><w:sz w:val="20"/></w:rPr></w:lvl></w:abstractNum>
<w:abstractNum w:abstractNumId="17"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="lowerLetter"/><w:lvlText w:val="%1."/><w:pPr><w:ind w:left="1440" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum>
<w:abstractNum w:abstractNumId="18"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="upperLetter"/><w:lvlText w:val="%1."/><w:pPr><w:ind w:left="360" w:hanging="360"/></w:pPr><w:rPr><w:b/><w:sz w:val="22"/></w:rPr></w:lvl></w:abstractNum>
<w:num w:numId="3"><w:abstractNumId w:val="18"/></w:num>
<w:num w:numId="6"><w:abstractNumId w:val="18"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num>
<w:num w:numId="21"><w:abstractNumId w:val="3"/></w:num>
<w:num w:numId="28"><w:abstractNumId w:val="17"/></w:num>
</w:numbering>`;

const CT = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

{
  const enc = new TextEncoder();
  const parts = new Map([
    ["[Content_Types].xml", enc.encode(CT)],
    ["word/document.xml", enc.encode(DOC)],
    ["word/numbering.xml", enc.encode(NUM)],
    ["word/header1.xml", enc.encode(HDR)],
    ["word/footer1.xml", enc.encode(FTR)],
  ]);
  const bytes = await sd.zip(parts);

  const logoBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
  const built = await sd.buildDocx(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), {
    fields: { CLIENT_FIRM: "Zambrano Architects", PROJECT_NAME: "Frank McCourt High School" },
    rates: [{ role: "Principal", rate: 336 }, { role: "Project Manager", rate: 205 }],
    fees: {
      totalWords: "FORTY THOUSAND SIX HUNDRED NINETY-EIGHT DOLLARS AND NO CENTS",
      totalAmount: "40,698.00",
      feeType: "lump sum",
      rows: [
        { label: "Conditions Assessment", amount: "14,244.30" },
        { label: "Design Development Documents", amount: "26,453.70" },
      ],
      alternates: [
        { name: "Standby Generator Design", scope: "Design of a standby generator and transfer switch", amount: "18,500.00", pricingNote: "" },
        { name: "Roof Replacement Engineering", scope: "Engineering for the low-slope roof replacement.", amount: "", pricingNote: "Priced after the assessment confirms extent" },
      ],
    },
    headerLogo: logoBytes,
    scopeSections: {
      included:
        "<h3>1. Predesign Site Visit</h3><div><p>Two (2) predesign site observations of the existing MEP systems.</p></div>" +
        "<h3>2. Preparation of Deliverables</h3><div><p>Setty will prepare mechanical, electrical and plumbing deliverables at each phase.</p>" +
        "<p><b>Design Development / Design Manual (DD/DM):</b> One (1) M/E/P/FP design manual submission at the scope stage, issued for owner review.</p></div>",
      additional: "<p>Value engineering or redesign efforts.</p>",
      excluded:
        "<div><p>Electrical testing services (load testing).</p></div>" +
        "<div><p>MEP/FP system testing (e.g., TAB).</p></div>" +
        "<div><p>Electrical testing services (load testing).</p></div>",
      assumptions: "<p>Access to all areas will be provided.</p><p>Architectural backgrounds will be furnished in CAD.</p>",
      provisions:
        "<p>This proposal, including the associated fee, is based on the following provisions.</p>" +
        "<p><strong>Fee Structure.</strong> This proposal is based on the assumption of a lump sum contract.</p>",
    },
    paragraphs: {
      // The leading "Project Understanding" heading must be dropped (it lands
      // inline after the label); the h3 later exercises the clone path.
      PROJECT_DESCRIPTION:
        "<h3>Project Understanding</h3>" +
        "<p>Zambrano Architects has requested a proposal for the library conversion.</p>" +
        "<h3>Project Approach</h3>" +
        "<p><b>Scope Report Phase.</b> Setty will attend the SCA scope meeting, prepare narratives, and support the scope report deliverable through the review cycle.</p>",
    },
    termsHtml:
      "<h1>STANDARD TERMS AND CONDITIONS</h1><p>These Standard Terms and Conditions are incorporated into the Proposal.</p>" +
      "<h2>1. Basis of Proposal</h2><p>Basis body.</p><h2>2. Compensation</h2><p>Compensation body.</p>",
  });

  const out = await sd.unzip(built.bytes.buffer.slice(built.bytes.byteOffset, built.bytes.byteOffset + built.bytes.byteLength));
  globalThis.__lastOut = out;
  const dec = new TextDecoder();
  const doc = dec.decode(out.get("word/document.xml"));
  const num = dec.decode(out.get("word/numbering.xml"));
  // paragraph containing `text`, matched per-paragraph so assertions cannot
  // bleed across paragraph boundaries
  const paraWith = (text) => {
    const m = [...doc.matchAll(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g)].find((p) => p[0].includes(text));
    return m ? m[0] : "";
  };

  eq(built.unfilled, [], "no tokens left unfilled");

  // included: one numbered paragraph per item, body text, no titles, unbolded
  check(!doc.includes("Predesign Site Visit"), "included: title line dropped");
  check(!doc.includes("1. Predesign"), "included: no literal number survives");
  const item1 = paraWith("Two (2) predesign");
  check(item1.includes('<w:numId w:val="21"/>'), "included: item is auto-numbered");
  check(item1.includes('<w:b w:val="0"/>'), "included: item text unbolded against Heading1");
  const sub = paraWith("Design Development / Design Manual");
  check(sub && !sub.includes('<w:numId w:val="21"/>'), "included: run-in sub-line is not a numbered item");
  check(sub.includes('<w:numId w:val="31"/>') && sub.includes('<w:ind w:left="1440" w:hanging="360"/>'),
        "included: sub-line is an indented bullet");
  check(num.includes('<w:numFmt w:val="bullet"/>') &&
        num.includes('<w:num w:numId="31">'),
        "numbering: bullet list defined for included sub-lines");

  // excluded: deduped, indent repaired
  eq((doc.match(/Electrical testing services/g) || []).length, 1, "excluded: duplicate item printed once");
  check(num.includes('<w:abstractNum w:abstractNumId="17"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="lowerLetter"/><w:lvlText w:val="%1."/><w:pPr><w:ind w:left="720" w:hanging="360"/>'),
        "numbering: excluded/assumptions list indents 720, not 1440");

  // assumptions: restart on a fresh num
  check(num.includes('<w:num w:numId="29"><w:abstractNumId w:val="17"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num>'),
        "numbering: assumptions restart definition added");
  const asm = paraWith("Access to all areas");
  check(asm.includes('<w:numId w:val="29"/>'), "assumptions: items repointed at the restart definition");

  // section letters at 10pt
  check(num.includes('<w:numFmt w:val="upperLetter"/><w:lvlText w:val="%1."/><w:pPr><w:ind w:left="360" w:hanging="360"/></w:pPr><w:rPr><w:b/><w:sz w:val="20"/></w:rPr>'),
        "numbering: A./B./C. letters are 10pt");

  // included item numbers not bold now that item text is body weight
  check(num.includes('<w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr><w:rPr><w:b w:val="0"/><w:sz w:val="20"/></w:rPr>'),
        "numbering: included item numbers unbolded");

  // Attachment A: letters restart, title unnumbered
  check(num.includes('<w:num w:numId="30"><w:abstractNumId w:val="18"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num>'),
        "numbering: Attachment A restart definition added");
  const basis = paraWith("Basis of Proposal");
  check(basis.includes('<w:numId w:val="30"/>'), "terms: headings repointed at the restart definition");
  check(/<w:pStyle w:val="Heading1"\/><w:keepNext\/>/.test(basis), "terms: a heading is kept with its paragraph (never alone at a page bottom)");
  const tTitle = paraWith(">TERMS AND CONDITIONS<");
  check(tTitle.includes('<w:numId w:val="0"/>'), "terms: attachment title carries no letter");

  // description: run-in bold lead renders as a plain paragraph
  const appr = paraWith("Setty will attend the SCA scope meeting");
  check(appr && !/<w:b\/>/.test(appr), "description: approach paragraph is not bolded");
  const apprH = paraWith(">Project Approach<");
  check(apprH && /<w:b\/>/.test(apprH), "description: real h3 heading still bolds");

  // Accepted By names the client, on ITS side of the column tab
  check(!doc.includes("212 ARCHITECTS"), "Accepted By: template example client removed");
  check(/PC<\/w:t><w:tab\/><w:t[^>]*>Zambrano Architects</.test(doc),
        "Accepted By: real client firm in place, right of the column tab");

  // description: leading heading gone; paragraphs are spaced by spacing-after
  // (one rule for the page, normalizeProposalSpacing), not blank paragraphs
  check(!doc.includes("Project Understanding"), "description: leading heading dropped");
  const introIdx = doc.indexOf("library conversion.");
  const apprHeadIdx = doc.indexOf(">Project Approach<");
  check(introIdx !== -1 && apprHeadIdx > introIdx &&
        !/<w:t xml:space="preserve"><\/w:t>/.test(doc.slice(doc.indexOf("</w:p>", introIdx), doc.lastIndexOf("<w:p", apprHeadIdx))),
        "description: no blank paragraph between blocks");
  check(/w:after="160"/.test(paraWith("library conversion.")), "description paragraph: 8pt after");
  check(/w:after="40"/.test(paraWith(">Project Approach<")), "description sub-heading: 2pt after, sits on its text");

  // no blank paragraph between the included list and ADDITIONAL SERVICES:
  // the section title's own spacing-before makes the gap
  {
    const lastItemEnd = doc.indexOf("</w:p>", doc.indexOf("Design Development / Design Manual"));
    const addIdx = doc.indexOf(">ADDITIONAL SERVICES:<");
    check(lastItemEnd !== -1 && addIdx > lastItemEnd &&
          !doc.slice(lastItemEnd, addIdx).includes('<w:t xml:space="preserve"></w:t>'),
          "included: no trailing blank before ADDITIONAL SERVICES");
  }

  // every section title: 6pt before and after, kept with its first line
  for (const t of ["INCLUDED SERVICES:", "ADDITIONAL SERVICES:", "EXCLUDED SERVICES:", "ASSUMPTIONS", "FEES"]) {
    const ph = paraWith(">" + t + "<") || "";
    check(/w:before="120"/.test(ph) && /w:after="120"/.test(ph) && ph.includes("<w:keepNext/>"),
          `section title "${t}": one spacing rule, keeps with next`);
  }
  // Word ignores pPr elements out of schema order (the first spacing fix
  // landed after the paragraph-mark rPr and did nothing). Check the order in
  // every paragraph of the document, not one heading.
  {
    const ORDER = ["pStyle", "keepNext", "keepLines", "pageBreakBefore", "framePr", "widowControl", "numPr",
      "suppressLineNumbers", "pBdr", "shd", "tabs", "suppressAutoHyphens", "kinsoku", "wordWrap", "overflowPunct",
      "topLinePunct", "autoSpaceDE", "autoSpaceDN", "bidi", "adjustRightInd", "snapToGrid", "spacing", "ind",
      "contextualSpacing", "mirrorIndents", "suppressOverlap", "jc", "textDirection", "textAlignment",
      "textboxTightWrap", "outlineLvl", "divId", "cnfStyle", "rPr", "sectPr", "pPrChange"];
    const bad = [];
    for (const m of doc.matchAll(/<w:pPr>([\s\S]*?)<\/w:pPr>/g)) {
      const top = m[1].replace(/<w:(rPr|numPr|tabs|pBdr|sectPr|pPrChange)\b[^>]*>[\s\S]*?<\/w:\1>/g, "<w:$1/>");
      const idx = [...top.matchAll(/<w:([A-Za-z]+)\b/g)].map((x) => ORDER.indexOf(x[1])).filter((n) => n >= 0);
      if (idx.some((n, i) => i && n < idx[i - 1])) bad.push(m[1].slice(0, 160));
    }
    check(!bad.length, "every <w:pPr> in schema order" + (bad.length ? ": " + bad[0] : ""));
  }

  // provisions: intro paragraph pulled back to the section margin, no gap
  const provIntro = paraWith("based on the following provisions");
  check(provIntro.includes('<w:ind w:left="360"/>'), "provisions: intro indent decreased to 360");
  check(provIntro.includes('w:before="0"'), "provisions: no gap under the E heading");

  // body text left-aligned, not justified
  check(!doc.includes('<w:jc w:val="both"/>'), "body: no justified paragraphs remain");
  check(doc.includes('<w:jc w:val="left"/>'), "body: justification flipped to left");

  // terms: one paragraph per section, tight heading, single spacer between
  check(basis.includes('<w:spacing w:after="0"'), "terms: heading clone tightened");
  check(paraWith("Basis body.") !== "", "terms: section body present");

  // hourly rates: own lettered section heading before the rate rows
  const ratesHead = paraWith(">SCHEDULE OF HOURLY RATES<");
  check(ratesHead.includes('<w:pStyle w:val="Heading1"/>'), "rates: SCHEDULE OF HOURLY RATES heading added");
  check(paraWith("Principal:").includes("$336.00/hr."), "rates: rows filled");

  // fee block: real figures over the template example, at 10pt, with no
  // remnants of the example text left beside them (the split-run trap)
  check(!doc.includes("FORTY THOUSAND EIGHT HUNDRED"), "fees: example sentence replaced");
  check(doc.includes("FORTY THOUSAND SIX HUNDRED NINETY-EIGHT DOLLARS AND NO CENTS"), "fees: real total in words");
  check(!doc.includes("40,800.00") && !doc.includes("16,320.00") &&
        !doc.includes("12,240.00") && !doc.includes("12,2</w:t>") && !doc.includes(">40.00<"),
        "fees: example amounts gone, including split-run fragments");
  eq((doc.match(/40,698\.00/g) || []).length, 2, "fees: real total in sentence and Total row");
  check((paraWith("Basic Fee:").match(/This project is to be invoiced/g) || []).length === 1,
        "fees: sentence appears once, no duplicated tail");
  const ddRow = paraWith("Conditions Assessment</w:t>");
  check(ddRow.includes("14,244.30"), "fees: phase row amount filled");
  check(!ddRow.includes("Manual") && !ddRow.includes("Design "),
        "fees: no example-label fragment beside the new label");
  check(ddRow.includes('<w:sz w:val="20"/>') && !ddRow.includes('<w:sz w:val="22"/>'),
        "fees: chart set to 10pt body size");
  check(paraWith("Design Development Documents").includes("26,453.70"), "fees: second phase row present");

  // alternates render after the Total line, priced or honestly unpriced
  {
    const totalAt = doc.indexOf("40,698.00", doc.indexOf("Total"));
    const a1 = doc.indexOf("Alternate No. 1 — Standby Generator Design:");
    const a2 = doc.indexOf("Alternate No. 2 — Roof Replacement Engineering:");
    check(a1 > totalAt && a2 > a1, "alternates: listed in order after the Total line");
    check(paraWith("Standby Generator Design").includes("Add $18,500.00 to the Basic Fee."),
          "alternates: priced alternate carries its amount");
    const a2p = paraWith("Roof Replacement Engineering");
    check(a2p.includes("Priced after the assessment confirms extent.") && !a2p.includes("$"),
          "alternates: unpriced alternate uses its pricing note, no dollar amount");
    check(doc.includes("offered as separately priced additions to the Basic Fee"),
          "alternates: intro sentence present");
  }

  // header: FPID gone, project name + logo in, package parts added
  const hdr = dec.decode(out.get("word/header1.xml"));
  check(!hdr.includes("FPID"), "header: FPID line removed");
  check(hdr.includes("Frank McCourt High School"), "header: project name present");
  check(hdr.includes('r:embed="rIdSettyLogo"'), "header: logo drawing embedded");
  check(!hdr.includes('<w:jc w:val="center"/>'), "header: paragraph left-aligned so the logo sits at the margin");
  check(/<\/w:drawing><\/w:r><w:r>[^]*?<w:tab\/><\/w:r><w:r>[^]*?Frank McCourt High School</.test(hdr),
        "header: name tabs to the center stop after the logo");
  check(!!out.get("word/media/settylogo.png"), "header: logo media part added");
  check(dec.decode(out.get("word/_rels/header1.xml.rels")).includes("media/settylogo.png"),
        "header: relationship written");
  check(dec.decode(out.get("[Content_Types].xml")).includes('Extension="png"'),
        "header: png content type declared");

  // tail: blanks, the page break and the final empty section's page are gone
  {
    const kids = sd.topLevelChildren(doc);
    const last = kids[kids.length - 1];
    check(last.kind === "sectPr" && doc.slice(last.start, last.end).includes('<w:type w:val="continuous"/>'),
          "tail: emptied final section joins the previous page");
    const prev = doc.slice(kids[kids.length - 2].start, kids[kids.length - 2].end);
    check(/<w:pPr>[\s\S]*?<w:sectPr\b/.test(prev) && prev.includes("headerReference"),
          "tail: the section-break paragraph (with its header refs) survives");
    check(!doc.includes('<w:br w:type="page"/>'), "tail: trailing page break removed");
    const between = doc.slice(doc.indexOf("Basis body."), kids[kids.length - 2].start);
    check(!/<w:p><w:pPr><w:ind w:left="360"\/><\/w:pPr><\/w:p>/.test(between.slice(between.indexOf("</w:p>"))),
          "tail: blank paragraphs before the section break removed");
  }

  // footer: current NY office in, old office and stale FPID out
  const ftr = dec.decode(out.get("word/footer1.xml"));
  check(ftr.includes("149 W 36th Street, 8th Floor"), "footer: current NY street in place");
  check(!ftr.includes("535 8th Avenue"), "footer: old NY street removed");
  check(!ftr.includes("FPID"), "footer: stale FPID removed");
  check(ftr.includes("3040 Williams Drive, Suite 600") && ftr.includes("Fairfax, VA 22031"),
        "footer: Fairfax column untouched");
  check(ftr.includes("F: [703-691-8084]") && ftr.includes("F: [646-224-8497]"),
        "footer: fax lines survive the FPID removal");

  // the full-length old street maps as one string (prefix key must not win)
  {
    const para = sd.replaceAll('<w:p><w:r><w:t>535 8th Avenue, 21st Floor</w:t></w:r></w:p>', sd.CHROME_FIX);
    check(para.includes(">149 W 36th Street, 8th Floor<"), "chrome map: full old street replaced cleanly");
    check(!para.includes("t Floor</w:t></w:r></w:p>") || para.includes("8th Floor</w:t>"),
          "chrome map: no stranded 't Floor'");
  }
}

// ── 4. omitting Attachment A also removes the body's reference to it ────────
{
  const sec = (inner) => inner + `<w:p><w:pPr><w:sectPr/></w:pPr></w:p>`;
  let body = "";
  for (let i = 0; i < 7; i++) {
    body += sec(i === 5
      ? P(`<w:pStyle w:val="Heading1"/>`, R("TERMS AND CONDITIONS AS OUTLINED IN ATTACHMENT A."))
      : P("", R("section " + i)));
  }
  body += sec(P("", R("attachment A terms content")));   // section 7 = terms
  body += P("", R("tail")) + `<w:sectPr/>`;
  const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>` + body + `</w:body></w:document>`;
  const enc = new TextEncoder();
  const parts = new Map([["[Content_Types].xml", enc.encode(CT)], ["word/document.xml", enc.encode(doc)]]);
  const bytes = await sd.zip(parts);
  const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);

  const cut = await sd.buildDocx(ab, { omit: ["terms"] });
  const cutDoc = new TextDecoder().decode((await sd.unzip(cut.bytes.buffer.slice(cut.bytes.byteOffset, cut.bytes.byteOffset + cut.bytes.byteLength))).get("word/document.xml"));
  check(!cutDoc.includes("attachment A terms content"), "omit terms: attachment section dropped");
  check(!cutDoc.includes("AS OUTLINED IN ATTACHMENT A"), "omit terms: body reference heading removed");

  const full = await sd.buildDocx(ab, {});
  const fullDoc = new TextDecoder().decode((await sd.unzip(full.bytes.buffer.slice(full.bytes.byteOffset, full.bytes.byteOffset + full.bytes.byteLength))).get("word/document.xml"));
  check(fullDoc.includes("AS OUTLINED IN ATTACHMENT A"), "with terms: the reference heading stays");
}

// ── 7. Additional / Excluded lead-ins, hidden prototype (2026-12-11) ──────
// The real template's {{ADDITIONAL_BODY}} prototype is HIDDEN text
// (<w:vanish/>), so every Additional Services line was written into the file
// and invisible in Word. And the exc-preamble lead-in ("… include, but are not
// limited to:") printed as excluded item "a.".
{
  eq(sd.htmlToBlocks("<p>Lead-in:</p><ul><li>One</li></ul>"),
     [{ kind: "p", text: "Lead-in:" }, { kind: "p", text: "One", li: true }],
     "htmlToBlocks marks list items");

  const hiddenProto = P(`<w:jc w:val="both"/><w:rPr><w:vanish/></w:rPr>`,
    `<w:r><w:rPr><w:vanish/></w:rPr><w:lastRenderedPageBreak/><w:t xml:space="preserve">{{ADDITIONAL_BODY}}</w:t></w:r>`);
  const DOC2 = DOC.replace(P(`<w:jc w:val="both"/>`, R("{{ADDITIONAL_BODY}}")), hiddenProto);
  check(DOC2 !== DOC, "fixture: Additional prototype swapped for the hidden one");
  const enc = new TextEncoder();
  const bytes = await sd.zip(new Map([
    ["[Content_Types].xml", enc.encode(CT)],
    ["word/document.xml", enc.encode(DOC2)],
    ["word/numbering.xml", enc.encode(NUM)],
  ]));
  const built = await sd.buildDocx(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), {
    scopeSections: {
      additional: `<div data-clause="add-preamble"><p>Additional services include work not in the base fee.</p></div><ul><li>Value engineering</li><li>Commissioning</li></ul>`,
      excluded: `<div data-clause="exc-preamble"><p>Services excluded include, but are not limited to:</p></div><ul><li>Electrical testing</li><li>MEP system testing</li></ul>`,
    },
  });
  const out = await sd.unzip(built.bytes.buffer.slice(built.bytes.byteOffset, built.bytes.byteOffset + built.bytes.byteLength));
  const doc = new TextDecoder().decode(out.get("word/document.xml"));
  const num = new TextDecoder().decode(out.get("word/numbering.xml"));
  const paraWith = (needle) => (doc.match(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g) || []).find((p) => p.includes(needle)) || "";
  const numIdOf = (p) => { const m = p.match(/<w:numId w:val="(\d+)"\/>/); return m ? +m[1] : null; };

  check(!/<w:vanish/.test(paraWith("Value engineering")), "additional: hidden-text flag stripped from the clones");
  check(!/<w:vanish/.test(paraWith("not in the base fee")), "additional lead-in: not hidden");
  check(!doc.includes("lastRenderedPageBreak"), "stale lastRenderedPageBreak dropped from clones");

  eq(numIdOf(paraWith("not in the base fee")), 0, "additional lead-in: unnumbered");
  const addItem = numIdOf(paraWith("Value engineering"));
  check(addItem > 0 && addItem === numIdOf(paraWith("Commissioning")), "additional items: lettered on one list");
  check(new RegExp('<w:num w:numId="' + addItem + '"><w:abstractNumId w:val="17"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/>').test(num),
        "additional items: Excluded's letter style, restarted at a.");

  eq(numIdOf(paraWith("not limited to:")), 0, "excluded lead-in: unnumbered, not item a.");
  check(/w:beforeAutospacing="0"/.test(paraWith("not limited to:")), "excluded lead-in: no auto gap above it");
  const excItem = numIdOf(paraWith("Electrical testing"));
  check(excItem > 0 && excItem !== addItem, "excluded items: own counter, not continuing Additional's c./d.");
  check(new RegExp('<w:num w:numId="' + excItem + '"><w:abstractNumId w:val="17"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/>').test(num),
        "excluded items: restart at a.");

  // An Excluded box with no list at all keeps every paragraph lettered.
  const plain = sd.expandBlocks(DOC, "{{EXCLUDED_HEADING}}", "{{EXCLUDED_BODY}}", [{ kind: "p", text: "Only item" }]);
  eq(numIdOf(plain.xml.match(/<w:p>(?:(?!<w:p>)[\s\S])*Only item[\s\S]*?<\/w:p>/)[0]), 28, "excluded without a list: unchanged");
}

// ── 8. omitted cover letter keeps the proposal page's letterhead ───────────
{
  const sp = (refs) => `<w:p><w:pPr><w:sectPr>${refs}<w:pgSz w:w="12240"/></w:sectPr></w:pPr></w:p>`;
  let body = "";
  for (let i = 0; i < 4; i++) body += P("", R("cover " + i)) + sp("");                         // 0-3 cover
  body += P("", R("letter")) + sp(`<w:headerReference w:type="default" r:id="rId21"/><w:footerReference w:type="default" r:id="rId22"/>`); // 4
  body += P("", R("proposal")) + sp(`<w:footerReference w:type="default" r:id="rId25"/>`);     // 5
  body += P("", R("tail")) + `<w:sectPr/>`;
  const doc = `<w:document><w:body>${body}</w:body></w:document>`;
  const kept = sd.dropParts(sd.keepInheritedHeaders(doc, ["cover_page", "cover_letter"]), ["cover_page", "cover_letter"]);
  check(!kept.includes(">letter<"), "cover letter dropped");
  const propSect = kept.slice(kept.indexOf(">proposal<")).match(/<w:sectPr>[\s\S]*?<\/w:sectPr>/)[0];
  check(propSect.includes('r:id="rId21"'), "proposal section now names the letterhead header itself");
  check(propSect.includes('r:id="rId25"') && !propSect.includes('r:id="rId22"'), "its own footer wins over the inherited one");
  check(/<w:sectPr><w:headerReference w:type="default" r:id="rId21"\/>/.test(kept.slice(kept.indexOf(">tail<"))),
        "a self-closing final sectPr gets the reference too");
  eq(sd.keepInheritedHeaders(doc, []), doc, "nothing omitted: untouched");
}

// ── 9. To:/Date: block ──────────────────────────────────────────────────────
{
  const tabs = `<w:tabs><w:tab w:val="left" w:pos="540"/><w:tab w:val="left" w:pos="5040"/><w:tab w:val="left" w:pos="6120"/></w:tabs>`;
  const block =
    P(tabs, R("To:") + `<w:r><w:tab/></w:r>` + R("{{CONTACT_HONORIFIC}} {{CONTACT_NAME}}") + `<w:r><w:tab/><w:t>Date:</w:t></w:r><w:r><w:tab/></w:r>` + R("{{DATE}}")) +
    P(tabs + `<w:ind w:left="540"/>`, R("{{CONTACT_POSITION}}") + `<w:r><w:tab/></w:r>` + R("Project:") + `<w:r><w:tab/></w:r>` + R("{{PROJECT_NAME}}")) +
    P(tabs + `<w:ind w:firstLine="540"/>`, R("{{CLIENT_FIRM}}") + `<w:r><w:tab/><w:t>Location:</w:t></w:r><w:r><w:tab/></w:r>` + R("{{PROJECT_LOCATION}}")) +
    `<w:p><w:pPr>${tabs}</w:pPr><w:r><w:tab/></w:r><w:bookmarkStart w:id="37" w:name="txtProjectCity"/></w:p>` +
    P(tabs, `<w:r><w:tab/></w:r>` + R("{{PROJECT_CITY}}") + `<w:bookmarkEnd w:id="37"/>` + R(", ") + R("{{PROJECT_STATE}}")) +
    P("", R("Email: {{CONTACT_EMAIL}}"));
  const wrap = (b) => `<w:document><w:body>${b}</w:body></w:document>`;

  const noAddr = sd.tidyAddressBlock(wrap(block), { PROJECT_LOCATION: "Brooklyn", PROJECT_CITY: "Brooklyn", PROJECT_STATE: "NY" });
  eq(noAddr.location, "Brooklyn, NY", "no street address: Location carries City, ST");
  check(!noAddr.xml.includes("{{PROJECT_CITY}}"), "no street address: the repeated city line goes");
  check(!noAddr.xml.includes("w:id=\"37\""), "dropped bookmark leaves no dangling end");
  check(/<w:ind w:left="6120" w:hanging="5580"\/>[\s\S]*?\{\{PROJECT_NAME\}\}/.test(noAddr.xml),
        "a long project name wraps inside its column");
  check(/<w:ind w:left="6120" w:hanging="6120"\/>[\s\S]*?\{\{DATE\}\}/.test(noAddr.xml), "Date line: same hanging indent");

  const addr = sd.tidyAddressBlock(wrap(block), { PROJECT_LOCATION: "123 Vandalia Ave", PROJECT_CITY: "Brooklyn", PROJECT_STATE: "NY" });
  eq(addr.location, "123 Vandalia Ave", "street address kept");
  check(addr.xml.includes("{{PROJECT_CITY}}"), "street address: the city line stays under it");
  check(!addr.xml.includes("txtProjectCity") && !addr.xml.includes('<w:bookmarkEnd w:id="37"/>'),
        "the blank line between them goes, bookmark pair with it");
}

// 10. A bullet with a bold run-in lead ("<strong>50% Design Submission:</strong>
// One (1) ...", the Deliverables table) printed all plain in Word: blocks
// carried plain text only. The lead now rides as `lead` and is written as its
// own bold run, keeping the prototype run's font.
{
  eq(sd.htmlToBlocks('<ul><li data-phase="SD"><strong>50% Design Submission:</strong> One (1) package.</li><li><b>Title only</b></li><li><strong>Bid Set:</strong> One.</li><li>Plain item.</li></ul>'),
     [{ kind: "p", text: "50% Design Submission: One (1) package.", li: true, lead: "50% Design Submission:" },
      { kind: "h", text: "Title only", li: true },
      { kind: "p", text: "Bid Set: One.", li: true, lead: "Bid Set:" },
      { kind: "p", text: "Plain item.", li: true }],
     "htmlToBlocks keeps a bold run-in lead; a short list item with one is still a bullet, not a heading");
  const body = `<w:r><w:rPr><w:rFonts w:ascii="Calibri"/><w:sz w:val="20"/></w:rPr><w:t xml:space="preserve">{{SCOPE_BODY}}</w:t></w:r>`;
  const xml = P("", R("{{SCOPE_HEADING}}")) + P("", body);
  const out = sd.expandBlocks(xml, "{{SCOPE_HEADING}}", "{{SCOPE_BODY}}", [
    { kind: "p", text: "50% Design Submission: One (1) package.", lead: "50% Design Submission:", bullet: true },
    { kind: "p", text: "Plain & simple.", lead: "Other:" },
  ]).xml;
  check(out.includes('<w:r><w:rPr><w:rFonts w:ascii="Calibri"/><w:b/><w:sz w:val="20"/></w:rPr><w:t xml:space="preserve">50% Design Submission:</w:t></w:r>' +
    '<w:r><w:rPr><w:rFonts w:ascii="Calibri"/><w:sz w:val="20"/></w:rPr><w:t xml:space="preserve"> One (1) package.</w:t></w:r>'),
    "lead: a bold copy of the run in front, the rest plain with a leading space");
  check(out.includes(">Plain &amp; simple.</w:t>") && (out.match(/<w:b\/>/g) || []).length === 1,
    "a lead the text does not start with is ignored");
}

// 11. "A. INCLUDED SERVICES:" sat alone at the foot of the cover page: section
// titles now keep with the next paragraph. And the Assumptions box's own
// sub-heading ("Open items requiring owner direction") printed plain, its
// items lettering on from the assumptions above (g., h., i.): it is bold now,
// keeps with its first item, and its items restart at a.
{
  const enc = new TextEncoder();
  const bytes = await sd.zip(new Map([
    ["[Content_Types].xml", enc.encode(CT)],
    ["word/document.xml", enc.encode(DOC)],
    ["word/numbering.xml", enc.encode(NUM)],
  ]));
  const built = await sd.buildDocx(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), {
    scopeSections: {
      included: "<h3>1. Visit</h3><p>One visit.</p>",
      assumptions: "<p>Access is provided.</p><p>No testing.</p><h3>Open items requiring owner direction</h3><ul><li>Confirm gas.</li><li>Confirm FP.</li></ul>",
    },
  });
  const out = await sd.unzip(built.bytes.buffer.slice(built.bytes.byteOffset, built.bytes.byteOffset + built.bytes.byteLength));
  const doc = new TextDecoder().decode(out.get("word/document.xml"));
  const paraWith = (needle) => (doc.match(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g) || []).find((p) => p.includes(needle)) || "";
  const numIdOf = (p) => { const m = p.match(/<w:numId w:val="(\d+)"\/>/); return m ? +m[1] : null; };
  check(/<w:pPr><w:pStyle w:val="Heading1"\/><w:keepNext\/>/.test(paraWith(">INCLUDED SERVICES:<")), "section title keeps with next (right after pStyle)");
  const open = paraWith("Open items requiring owner direction");
  check(/<w:keepNext\/>/.test(open) && /<w:b\/>/.test(open) && !/<w:b w:val="0"\/>/.test(open), "assumptions sub-heading: bold, keeps with next");
  const first = numIdOf(paraWith("Access is provided")), gas = numIdOf(paraWith("Confirm gas")), fp = numIdOf(paraWith("Confirm FP"));
  check(gas > 0 && gas === fp && gas !== first, "items under the sub-heading letter on their own list");
  const num = new TextDecoder().decode(out.get("word/numbering.xml"));
  check(new RegExp('<w:num w:numId="' + gas + '"><w:abstractNumId w:val="\\d+"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/>').test(num), "and restart at a.");
}

// 12. normalizeProposalSpacing: list lines 3pt apart, the last one 8pt (like
// a paragraph); contextualSpacing removed so the gap shows; blank paragraphs dropped; nothing before "Project Description:"
// touched.
{
  const LP = (num, t) => P(`<w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="${num}"/></w:numPr><w:spacing w:before="100" w:beforeAutospacing="1" w:after="100" w:afterAutospacing="1"/>`, R(t));
  const xml = P("", R("Dear Client,")) + P("", R("")) + P("", R("Project Description: text")) + P("", R("")) +
    LP(45, "one") + LP(45, "two") + P("", R("after list"));
  const out = sd.normalizeProposalSpacing(xml, 0);
  const ps = out.match(/<w:p>[\s\S]*?<\/w:p>/g);
  eq(ps.length, 6, "the blank paragraph after the description goes, the one before it stays");
  check(/w:after="60"/.test(ps[3]) && /w:after="160"/.test(ps[4]), "list: 3pt between lines, 8pt after the last");
  check(!ps[3].includes('contextualSpacing') && /w:beforeAutospacing="0"/.test(ps[3]) && /w:afterAutospacing="0"/.test(ps[3]),
        "list line: contextual spacing and HTML auto-spacing off");
  eq(ps[0], P("", R("Dear Client,")), "letter text before the proposal page is untouched");
  const H = (t) => P('<w:pStyle w:val="Heading1"/>', R(t));
  const xml3 = P("", R("Project Description: x")) + H("SCHEDULE OF HOURLY RATES") + P("", R("rates")) +
    "<w:tbl><w:tr><w:tc>" + P("", R("")) + "</w:tc></w:tr></w:tbl>" + P("", R("")) + P("", R("")) + H("FEES");
  const out3 = sd.normalizeProposalSpacing(xml3, 0);
  eq((out3.match(/<w:p>/g) || []).length, 5, "blank lines above a section title go; a table cell's paragraph stays");
  const sty = '<w:style w:type="paragraph" w:styleId="ListParagraph"><w:pPr><w:contextualSpacing/></w:pPr></w:style><w:style w:type="paragraph" w:styleId="Other"><w:pPr><w:contextualSpacing/></w:pPr></w:style>';
  const out2 = sd.dropListContextualSpacing(sty);
  check(!/ListParagraph"><w:pPr><w:contextualSpacing/.test(out2) && /Other"><w:pPr><w:contextualSpacing\/>/.test(out2),
        "ListParagraph style loses contextualSpacing; other styles keep theirs");
}

// 13. A manual page break that runs (through blank paragraphs) into a
// new-page section break made an empty page after Attachment A: the break
// and the blanks go; a break before a continuous section stays.
{
  const wrap = (b) => `<w:document><w:body>${b}</w:body></w:document>`;
  const BR = '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
  const SECT = (t) => `<w:p><w:pPr><w:sectPr>${t ? `<w:type w:val="${t}"/>` : ""}</w:sectPr></w:pPr></w:p>`;
  const doc = wrap(P("", R("END OF ATTACHMENT A")) + P("", "") + BR + P("", "") + SECT("") + P("", R("Firm page")) + "<w:sectPr/>");
  const out = sd.dropPageBreakBeforeSectionBreak(doc);
  check(!out.includes('w:type="page"'), "page break before a new-page section break is removed");
  eq((out.match(/<w:p>/g) || []).length, 4, "the blank after the break goes; the one before it stays");
  const doc2 = wrap(P("", R("x")) + BR + SECT("") + P("", R("y")) + '<w:sectPr><w:type w:val="continuous"/></w:sectPr>');
  eq(sd.dropPageBreakBeforeSectionBreak(doc2), doc2, "kept when the next section starts continuous");
  const doc3 = wrap(P("", R("x")) + BR + P("", R("text")) + SECT("") + "<w:sectPr/>");
  eq(sd.dropPageBreakBeforeSectionBreak(doc3), doc3, "kept when text sits between the break and the section break");
}

// 14. Signature block: the blank line above "(Title)" had four plain tabs
// before its underlined tab, so the underline wrapped past the margin as a
// stray dash. It keeps one plain tab and the underlined tab.
{
  const TAB = '<w:r><w:tab/></w:r>';
  const UTAB = '<w:r><w:rPr><w:u w:val="single"/></w:rPr><w:tab/></w:r>';
  const line = (runs) => `<w:p><w:pPr><w:jc w:val="left"/></w:pPr>${runs}</w:p>`;
  const title = P("", '<w:r><w:tab/><w:t>(Title)</w:t></w:r>');
  const xml = line(TAB + UTAB) + P("", '<w:r><w:tab/><w:t>(Printed Name)</w:t></w:r>') + line(TAB + TAB + TAB + TAB + UTAB) + title;
  const out = sd.fixSignatureTitleLine(xml);
  eq(out, line(TAB + UTAB) + P("", '<w:r><w:tab/><w:t>(Printed Name)</w:t></w:r>') + line(TAB + UTAB) + title,
     "the Title line keeps one plain tab and its underlined tab; the Printed Name line is untouched");
  eq(sd.fixSignatureTitleLine(out), out, "running it again changes nothing");
}

// 15. Cover title/date styles colour their text only through w14:textFill
// (white): a plain <w:color> copy is added, in rPr schema order, so viewers
// without w14 do not print black text on the photo. Styles that already
// carry <w:color>, or have no textFill, are untouched.
{
  const fill = '<w14:textFill><w14:solidFill><w14:srgbClr w14:val="ffffff"/></w14:solidFill></w14:textFill>';
  const st = (id, rpr) => `<w:style w:type="paragraph" w:styleId="${id}"><w:pPr><w:ind w:left="220"/></w:pPr><w:rPr>${rpr}</w:rPr></w:style>`;
  const src = st("Cover1", '<w:b/><w:spacing w:val="-2"/><w:sz w:val="56"/>' + fill) +
    st("Kept", '<w:color w:val="000000"/>' + fill) + st("Plain", '<w:b/><w:sz w:val="20"/>');
  const out = sd.addTextFillColorFallback(src);
  check(out.includes('<w:rPr><w:b/><w:color w:val="FFFFFF"/><w:spacing w:val="-2"/>'), "Cover1 gets white <w:color> after <w:b/>, before <w:spacing>");
  check(out.includes(st("Kept", '<w:color w:val="000000"/>' + fill)) && out.includes(st("Plain", '<w:b/><w:sz w:val="20"/>')),
        "a style with its own colour, or without textFill, is unchanged");
}

// 16. Cover letter: replaceLetterBody swaps the boilerplate between
// "Dear …:" and "Sincerely," for the PM's own paragraphs (escaped, keeping
// the first body paragraph's pPr, one blank paragraph between each), and
// dropSignaturePlaceholder removes the picture control still showing its
// placeholder under "Sincerely,".
{
  const jc = '<w:pPr><w:jc w:val="both"/></w:pPr>';
  const blankP = "<w:p>" + jc + "</w:p>";
  const body = (t) => "<w:p>" + jc + "<w:r><w:t>" + t + "</w:t></w:r></w:p>";
  const newP = (t) => "<w:p>" + jc + '<w:r><w:t xml:space="preserve">' + t + "</w:t></w:r></w:p>";
  const sdt = '<w:sdt><w:sdtPr><w:alias w:val="signImage"/><w:showingPlcHdr/><w:picture/></w:sdtPr><w:sdtContent><w:r><w:drawing>pic</w:drawing></w:r></w:sdtContent></w:sdt>';
  const src = body("Dear Mr. Lee:") + blankP + body("SETTY is pleased") + blankP + body("SETTY consistently") + blankP +
    body("I appreciate") + blankP + body("Sincerely,") + "<w:p><w:pPr><w:spacing w:after=\"0\"/></w:pPr>" + sdt + "</w:p>" + body("Name");
  const out = sd.replaceLetterBody(src, ["First & best.", "", "  Second <para>.  "]);
  check(out.includes(body("Dear Mr. Lee:") + blankP + newP("First &amp; best.") + blankP + newP("Second &lt;para&gt;.") + blankP + body("Sincerely,")),
        "letter body replaced, escaped, blank paragraphs between, empty entries dropped");
  check(!out.includes("SETTY is pleased") && !out.includes("I appreciate"), "all boilerplate paragraphs removed");
  eq(sd.replaceLetterBody(src, []), src, "no custom letter → template text kept");
  eq(sd.replaceLetterBody(body("No salutation"), ["x"]), body("No salutation"), "no salutation → untouched");
  const dropped = sd.dropSignaturePlaceholder(src);
  check(!dropped.includes("<w:drawing>") && !dropped.includes("<w:sdt>"), "signature placeholder removed");
  check(/<w:spacing w:after="0"[^>]*w:line="720"[^>]*w:lineRule="exact"|<w:spacing[^>]*w:line="720"/.test(dropped), "its paragraph keeps half an inch for a wet signature");
  const real = src.replace("<w:showingPlcHdr/>", "");
  eq(sd.dropSignaturePlaceholder(real), real, "a picture control holding a real signature is kept");
}

// 17. Presented By: the CEO's typed-in name and title become the proposal's
// signer; text before "Presented By" (the letter) is not touched.
{
  const src = P("", R("Boggarm S. Setty, P.E., ASHRAE Fellow, AEE Fellow")) + P("", R("Presented By:")) +
    P("", '<w:r><w:t>Boggarm S. Setty, P.E., ASHRAE Fellow, AEE Fellow</w:t></w:r><w:r><w:tab/><w:t>(</w:t></w:r>') + P("", '<w:r><w:t>CEO &amp; Founder</w:t></w:r>');
  const out = sd.replacePresentedBySigner(src, "Pat Example, P.E.", "Director & Principal");
  check(out.startsWith(P("", R("Boggarm S. Setty, P.E., ASHRAE Fellow, AEE Fellow"))), "letter part before Presented By untouched");
  check(out.includes("<w:t>Pat Example, P.E.</w:t></w:r><w:r><w:tab/><w:t>(</w:t>") && out.includes("<w:t>Director &amp; Principal</w:t>"),
        "Presented By name and title replaced, escaped, signature caption kept");
  eq(sd.replacePresentedBySigner(src, "", ""), src, "no signer → unchanged");
}

// DUMP_DIR=<dir> writes the rendered parts out for external well-formedness
// checks (see the python xml.dom.minidom pass in the PR notes).
if (process.env.DUMP_DIR) {
  const { writeFileSync } = await import("node:fs");
  const dec2 = new TextDecoder();
  for (const n of ["word/document.xml", "word/numbering.xml", "word/header1.xml", "word/_rels/header1.xml.rels", "[Content_Types].xml"]) {
    writeFileSync(process.env.DUMP_DIR + "/" + n.replace(/[\/\[\]]/g, "_"), dec2.decode(globalThis.__lastOut.get(n)));
  }
}

console.log(failures ? `\n${failures} FAILURE(S)` : "\nall setty-docx proposal tests passed");
process.exit(failures ? 1 : 0);
