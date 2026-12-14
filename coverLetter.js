// coverLetter.js: the proposal's own cover letter (Scope tab, "Cover Letter").
//
// The Word template's letter was four fixed paragraphs signed by the CEO on
// every proposal. A proposal can now carry its own letter and signer:
//
//   project.coverLetter = { fromEmail, signerName, signerTitle, text }
//
// `text` is plain paragraphs separated by a blank line. The Word export puts
// them in place of the template's paragraphs (setty-docx.js
// replaceLetterBody); signerName/signerTitle sign the letter AND the
// "Presented By" block. Nothing set = the template's text and the entity's
// signer, as before.
//
// The letter is drafted in Claude (claude.ai, with the PMS connector reading
// the RFP and the teaming email) from buildLetterPrompt, then pasted back:
// cleanLetterText strips what a pasted draft brings along (salutation, sign
// off, markdown, code fences).
//
// A plain browser script (like greetingName.js): string work only, no DOM, so
// coverLetter.test.mjs runs it in node as is.
(function (root) {
  "use strict";

  function str(v) { return v == null ? "" : String(v); }

  // The staff directory entry for an email: the letter's default signer.
  // A directory row has a name and a role ("Director"); the role is the
  // closest thing to a title it holds, so it fills Title until edited.
  function defaultSigner(staff, email) {
    var mail = str(email).trim().toLowerCase();
    var row = null;
    (staff || []).forEach(function (s) {
      if (!row && s && !s.inactive && str(s.email).trim().toLowerCase() === mail && mail) row = s;
    });
    if (!row) return { fromEmail: mail, signerName: "", signerTitle: "" };
    return { fromEmail: mail, signerName: str(row.name).trim(), signerTitle: str(row.role).trim() };
  }

  // Who signs: the proposal's own signer when it has one, else the entity's.
  function letterSigner(project, entity) {
    var cl = (project && project.coverLetter) || {};
    var ent = entity || {};
    if (str(cl.signerName).trim()) {
      return { name: str(cl.signerName).trim(), title: str(cl.signerTitle).trim() };
    }
    return { name: str(ent.signerName), title: str(ent.signerTitle) };
  }

  var SALUTATION_RE = /^(dear|to whom|hello|hi)\b/i;
  var SIGNOFF_RE = /^(sincerely|best regards|kind regards|regards|respectfully|thank you,?$|warm regards|yours truly|very truly yours)\b/i;

  // Pasted draft -> paragraphs. Blank lines separate paragraphs; single line
  // breaks inside one are joined. Drops a code fence, markdown emphasis and
  // headings, a salutation line at the top, and everything from the sign-off
  // down (the template prints its own "Dear …:", "Sincerely," and signature).
  function letterParagraphs(text) {
    var t = str(text).replace(/\r\n?/g, "\n").replace(/^\s*```[^\n]*\n?/gm, "");
    var paras = t.split(/\n\s*\n/).map(function (p) {
      return p.split("\n").map(function (l) {
        return l.replace(/^\s*#{1,6}\s+/, "").replace(/\*\*([^*]+)\*\*/g, "$1").replace(/__([^_]+)__/g, "$1").trim();
      }).filter(Boolean).join(" ").replace(/\s{2,}/g, " ").trim();
    }).filter(Boolean);
    if (paras.length && SALUTATION_RE.test(paras[0]) && /^.{0,80}[:,]$/.test(paras[0])) paras.shift();
    // A salutation fused onto the first paragraph by a single line break.
    if (paras.length) paras[0] = paras[0].replace(/^(dear|hello|hi)\b[^:,]{0,60}[:,]\s+/i, "");
    for (var i = 0; i < paras.length; i++) {
      if (SIGNOFF_RE.test(paras[i])) { paras = paras.slice(0, i); break; }
    }
    return paras.filter(Boolean);
  }

  function cleanLetterText(text) { return letterParagraphs(text).join("\n\n"); }

  // The prompt handed to claude.ai. `f` = { label, searchHint, client, contact,
  // prime, owner, location, role, disciplines, phases, description,
  // signerName, signerTitle, current }.
  function buildLetterPrompt(f) {
    f = f || {};
    var facts = [];
    facts.push("- Project: " + (str(f.label) || "this project"));
    if (f.client) facts.push("- Client (the letter is addressed to them): " + f.client + (f.contact ? ", attention " + f.contact : ""));
    if (f.prime && f.prime !== f.client) facts.push("- Prime / architect: " + f.prime);
    if (f.owner) facts.push("- Owner / agency: " + f.owner);
    if (f.location) facts.push("- Location: " + f.location);
    if (f.role) facts.push("- Setty's role: " + f.role);
    if (f.disciplines) facts.push("- Disciplines in this proposal: " + f.disciplines);
    if (f.phases) facts.push("- Design phases in this proposal: " + f.phases);
    if (f.description) facts.push("- Project description from the proposal: " + f.description);
    var signer = str(f.signerName) + (f.signerTitle ? ", " + f.signerTitle : "");
    var hint = str(f.searchHint) || str(f.label);
    var out = [
      "Write the cover letter for Setty's MEP/FP fee proposal for " + (str(f.label) || "this project") + ". It is signed by " + (signer || "me") + " and written in my voice.",
      "",
      "Use the Setty PMS connector, and tell me which documents and emails you relied on:",
      "1. Read the RFP in this project's Proposals folder (list_project_documents or find_document for \"" + hint + "\"; read_document). Note what the client says matters: goals, constraints, schedule, phasing, occupied building, agency requirements, evaluation criteria.",
      "2. Read the teaming email and any scope thread (search_emails for \"" + hint + "\", then read_email). Note what the prime asked of us and anything personal to the relationship (prior jobs together, who reached out).",
      "3. Find our relevant experience: search_projects for prior work with this client, prime or owner, and for similar building types; project_briefing on the one or two that fit best. Use only projects you actually found.",
      "",
      "Project facts from the PMS (the documents win if they disagree):",
    ].concat(facts).concat([
      "",
      "Rules for the letter:",
      "- Three or four short paragraphs, 180 to 280 words in all. Business letter, first person singular (\"I\", \"our team\").",
      "- Open with this project, not with Setty: show we read the RFP by naming the one or two things that matter most to this client and how we will handle them.",
      "- Name one or two specific, relevant Setty projects you found (name, owner, what carried over). If none fit, say what our experience with this building type or agency is in general terms; never invent a project, a client, a number or an award.",
      "- Mention only the disciplines and phases in the facts above.",
      "- Close by saying I will be the point of contact and inviting them to reach me with questions. No phone number or email: the letterhead carries them.",
      "- Refer to the firm as \"Setty\". No legal entity names, no em dashes, no superlatives or marketing phrases (\"world-class\", \"cutting-edge\", \"proud to\", \"leverage\", \"synergy\"), no fee amounts.",
      "- Do NOT write the date, address block, \"Dear …\" line, \"Sincerely\" or signature: the proposal template prints those.",
      "",
      "Show me the draft and take my edits. When I say \"final\", give ONLY the letter's paragraphs in one code block, separated by blank lines, so I can paste it into the PMS (Scope tab, Cover Letter).",
    ]);
    if (str(f.current).trim()) {
      out.push("", "My current draft, to improve rather than replace:", str(f.current).trim());
    }
    return out.join("\n");
  }

  // The proposal's description, for the prompt: plain text without its
  // headings ("Project Understanding") or bold run-in titles, cut at the last
  // whole sentence before `max` characters. No DOM: tags are stripped by
  // pattern, so this also runs in node.
  function briefDescription(html, max) {
    max = max || 600;
    var t = str(html)
      .replace(/<h[1-6][^>]*>[\s\S]*?<\/h[1-6]>/gi, " ")
      .replace(/<p[^>]*>\s*<(strong|b)>[^<]*<\/\1>\s*<\/p>/gi, " ")
      .replace(/<br\s*\/?>|<\/(p|div|li)>/gi, " ")
      .replace(/<[^>]+>/g, "")
      .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"').replace(/&#39;|&rsquo;/g, "'")
      .replace(/\s+/g, " ").trim();
    if (t.length <= max) return t;
    var cut = t.slice(0, max);
    var end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("? "), cut.lastIndexOf("! "));
    if (end >= max * 0.4) return cut.slice(0, end + 1);
    var sp = cut.lastIndexOf(" ");
    return (sp > 0 ? cut.slice(0, sp) : cut) + "\u2026";
  }

  // The name and title someone last signed with, remembered per person in
  // this browser (`storage` = localStorage), so a title typed once ("Director
  // of New York Operations") is offered on the next proposal.
  var SIGNER_KEY = "pms.coverLetter.signer:";
  function rememberSigner(storage, signer) {
    var mail = str(signer && signer.fromEmail).trim().toLowerCase();
    if (!storage || !mail || !str(signer.signerName).trim()) return;
    try {
      storage.setItem(SIGNER_KEY + mail, JSON.stringify({ signerName: str(signer.signerName).trim(), signerTitle: str(signer.signerTitle).trim() }));
    } catch (e) { /* storage full or blocked: just not remembered */ }
  }
  // `signer` as defaultSigner returns it, with the remembered name and title
  // laid over the directory's when there are any.
  function recallSigner(storage, signer) {
    var out = { fromEmail: str(signer && signer.fromEmail), signerName: str(signer && signer.signerName), signerTitle: str(signer && signer.signerTitle) };
    var mail = out.fromEmail.trim().toLowerCase();
    if (!storage || !mail) return out;
    try {
      var saved = JSON.parse(storage.getItem(SIGNER_KEY + mail) || "null");
      if (saved && str(saved.signerName).trim()) {
        out.signerName = str(saved.signerName);
        out.signerTitle = str(saved.signerTitle);
      }
    } catch (e) { /* unreadable entry: use the directory's */ }
    return out;
  }

  root.CoverLetter = {
    briefDescription: briefDescription,
    rememberSigner: rememberSigner,
    recallSigner: recallSigner,
    defaultSigner: defaultSigner,
    letterSigner: letterSigner,
    letterParagraphs: letterParagraphs,
    cleanLetterText: cleanLetterText,
    buildLetterPrompt: buildLetterPrompt,
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
