// The reviewer's assignment email and the formatting of a Claude review's long
// texts, shared by SettyPMS.html and the Tracker (RFISubmittalSync_Preview.html)
// so the two pages make the SAME email and show the same layout. A plain
// <script src> (not a module): it sets window.CaReviewEmail. Tests:
// caReviewEmail.test.mjs. Bump CA_REVIEW_EMAIL_VERSION and the ?v= in both
// pages together.
//
// Everything here returns HTML built from escaped text. Outlook's renderer
// ignores most CSS, so the email parts use tables and inline styles only.
(function (root) {
  "use strict";
  var CA_REVIEW_EMAIL_VERSION = "2026-12-31b";

  function esc(v) {
    return String(v == null ? "" : v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }
  // Escaped, with line breaks kept.
  function nl(t) { return esc(t).replace(/\n/g, "<br>"); }
  function attr(u) { return String(u == null ? "" : u).replace(/&/g, "&amp;").replace(/'/g, "%27").replace(/"/g, "%22").replace(/</g, "%3C").replace(/>/g, "%3E"); }

  // ── Long text → blocks ─────────────────────────────────────────────────────
  // A review's suggested response and internal notes are plain text that
  // already has a shape: numbered items, "- " bullets, a short heading line
  // ("DECISIONS FOR YOU", "Action Notes:"), and a lead-in at the start of an
  // item ("Roof stands (260529-02): ...", "SPEC VERSION. ..."). Shown as one
  // run of text that shape is lost. This reads it back; it never changes,
  // drops or reorders a word.
  var NUM_RE = /^\s*(\d{1,2})[.)]\s+(\S.*)$/;
  var BUL_RE = /^\s*[-\u2022\u2013*]\s+(\S.*)$/;
  function isHeading(line) {
    var t = line.trim();
    if (!t || t.length > 60 || NUM_RE.test(t) || BUL_RE.test(t)) return false;
    var letters = t.replace(/[^A-Za-z]/g, "");
    if (letters.length >= 3 && letters === letters.toUpperCase() && !/[.!?]$/.test(t)) return true; // DECISIONS FOR YOU
    return /^[A-Z][A-Za-z0-9 ,&\/'()-]{2,40}:$/.test(t);                                           // Action Notes:
  }
  // "Roof stands (260529-02): text" or "SPEC VERSION. text" → [lead, rest].
  function splitLead(text) {
    var m = /^([A-Z][^.:\n]{1,70}:)\s+(\S[\s\S]*)$/.exec(text);
    if (!m) m = /^([A-Z][A-Z0-9 ,&\/'()-]{3,50}[.])\s+(\S[\s\S]*)$/.exec(text);
    // A lead-in is a short label, not a clause that happens to end in a colon.
    if (m && m[1].trim().split(/\s+/).length > 7) m = null;
    return m ? [m[1], m[2]] : ["", text];
  }
  function textBlocks(text) {
    var lines = String(text == null ? "" : text).replace(/\r\n?/g, "\n").split("\n");
    var blocks = [], cur = null;
    function push(b) { blocks.push(b); cur = b; }
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      if (!line.trim()) { cur = null; continue; }
      var m;
      if (isHeading(line)) { push({ type: "h", text: line.trim() }); cur = null; }
      else if ((m = NUM_RE.exec(line))) push({ type: "li", marker: m[1] + ".", text: m[2].trim() });
      else if ((m = BUL_RE.exec(line))) push({ type: "li", marker: "\u2022", text: m[1].trim() });
      else if (cur && cur.type !== "h") cur.text += "\n" + line.trim(); // a wrapped line stays with its item
      else push({ type: "p", text: line.trim() });
    }
    for (var j = 0; j < blocks.length; j++) {
      if (blocks[j].type === "h") continue;
      var parts = splitLead(blocks[j].text);
      blocks[j].lead = parts[0]; blocks[j].text = parts[1];
    }
    return blocks;
  }
  // Blocks → HTML. opts.head: CSS for a heading line (the pages pass their own
  // colours; the email passes none and gets the grey caption).
  function textHtml(text, opts) {
    opts = opts || {};
    var head = opts.head || "font-size:12px;font-weight:700;color:#111827;margin:12px 0 4px";
    var gap = opts.gap == null ? 7 : opts.gap;
    // A table does not take the font size of what it sits in (Outlook, and a
    // page without a doctype), so the size is said on the cells.
    var cellFont = "font-family:inherit;font-size:" + (opts.size || "13px") + ";line-height:1.5;color:inherit";
    var out = "", blocks = textBlocks(text);
    for (var i = 0; i < blocks.length; i++) {
      var b = blocks[i];
      var body = (b.lead ? "<b>" + esc(b.lead) + "</b> " : "") + nl(b.text);
      if (b.type === "h") out += "<div style='" + head + "'>" + esc(b.text) + "</div>";
      else if (b.type === "li") out += "<table cellspacing='0' cellpadding='0' border='0' style='border-collapse:collapse;margin:0 0 " + gap + "px'><tr>"
        + "<td valign='top' style='vertical-align:top;width:22px;padding:0 6px 0 0;white-space:nowrap;" + cellFont + "'>" + esc(b.marker) + "</td>"
        + "<td valign='top' style='vertical-align:top;padding:0;" + cellFont + "'>" + body + "</td></tr></table>";
      else out += "<div style='margin:0 0 " + gap + "px'>" + body + "</div>";
    }
    return out;
  }

  function reviewerQuestions(ai) {
    return (ai && Array.isArray(ai.reviewerQuestions) ? ai.reviewerQuestions : []).map(function (q) { return String(q || "").trim(); }).filter(Boolean);
  }

  // ── The requirement-by-requirement check (aiReview.compliance) ─────────────
  // Saved by save_ca_review (supabase/functions/pms-mcp/caCompliance.ts, whose
  // test fails if these four keys differ). Internal: shown in the PMS and the
  // Tracker, one summary line in the INTERNAL assignment email, never in a
  // forward to an outside firm.
  var COMPLIANCE_STATUS = { "complies": ["Complies", "#16A34A"], "does-not-comply": ["Does not comply", "#DC2626"], "cannot-verify": ["Cannot verify", "#D97706"], "not-submitted": ["Not submitted", "#D97706"] };
  function complianceRows(ai) {
    return (ai && Array.isArray(ai.compliance) ? ai.compliance : []).filter(function (r) { return r && r.requirement && COMPLIANCE_STATUS[r.status]; });
  }
  // "20 requirements checked: 3 do not comply, 2 could not be verified, 1 not submitted, 14 comply".
  function complianceSummary(ai) {
    var rows = complianceRows(ai);
    if (!rows.length) return "";
    var n = function (s) { return rows.filter(function (r) { return r.status === s; }).length; };
    var bad = n("does-not-comply"), cv = n("cannot-verify"), ns = n("not-submitted"), ok = n("complies");
    var parts = [bad ? bad + (bad === 1 ? " does not comply" : " do not comply") : "", cv ? cv + " could not be verified" : "", ns ? ns + " not submitted" : "", ok ? ok + (ok === 1 ? " complies" : " comply") : ""].filter(Boolean);
    return rows.length + (rows.length === 1 ? " requirement checked: " : " requirements checked: ") + parts.join(", ");
  }
  function complianceTable(rows) {
    var cell = "padding:5px 8px;vertical-align:top;border-top:1px solid rgba(128,128,128,.25)";
    return "<div style='overflow-x:auto'><table style='border-collapse:collapse;width:100%;font-size:12px;line-height:1.4'>"
      + "<tr style='text-align:left;font-size:10.5px;text-transform:uppercase;letter-spacing:.05em;opacity:.7'><th style='padding:3px 8px;font-weight:700'>Requirement</th><th style='padding:3px 8px;font-weight:700'>Submitted</th><th style='padding:3px 8px;font-weight:700'>Result</th></tr>"
      + rows.map(function (r) {
        var s = COMPLIANCE_STATUS[r.status];
        var was = r.earlier === "resolved" ? "Open last round, resolved" : r.earlier === "still-open" ? "Open last round, still open" : "";
        return "<tr><td style='" + cell + "'>" + esc(r.requirement) + (r.specRef ? "<div style='opacity:.65;font-size:11px'>" + esc(r.specRef) + "</div>" : "") + "</td>"
          + "<td style='" + cell + "'>" + (r.submitted ? esc(r.submitted) : "<span style='opacity:.5'>&ndash;</span>") + "</td>"
          + "<td style='" + cell + ";white-space:nowrap'><span style='color:" + s[1] + ";font-weight:700'>" + s[0] + "</span>"
          + (was ? "<div style='font-size:11px;opacity:.75;white-space:normal'>" + was + "</div>" : "")
          + (r.note ? "<div style='font-size:11px;opacity:.75;white-space:normal'>" + esc(r.note) + "</div>" : "") + "</td></tr>";
      }).join("") + "</table></div>";
  }
  // The panel for the PMS item window and the Tracker: the rows that need the
  // reviewer first, the ones that comply folded away. Order within each group
  // is the order saved (the order of the spec section).
  function complianceHtml(ai) {
    var rows = complianceRows(ai);
    if (!rows.length) return "";
    var open = rows.filter(function (r) { return r.status !== "complies"; }), ok = rows.filter(function (r) { return r.status === "complies"; });
    return "<div style='font-size:12.5px;margin-bottom:6px'>" + esc(complianceSummary(ai)) + "</div>"
      + (open.length ? complianceTable(open) : "")
      + (ok.length ? "<details style='margin-top:6px'" + (open.length ? "" : " open") + "><summary style='cursor:pointer;font-size:12px;opacity:.8'>" + (open.length ? "Show the " + ok.length + " that " + (ok.length === 1 ? "complies" : "comply") : "All " + ok.length + " comply") + "</summary>" + complianceTable(ok) + "</details>" : "")
      + "<div style='font-size:11px;opacity:.65;margin-top:6px'>Internal. Claude's reading of the spec section against the package: check the rows that matter before relying on it.</div>";
  }

  // ── The hardest call, argued the other way (aiReview.hardestCall) ──────────
  // The same model checking itself (caHardestCall.ts), and labelled so: never
  // call it a second opinion. Internal only.
  function hardestCall(ai) {
    var h = ai && ai.hardestCall;
    return h && h.call && h.counter && typeof h.held === "boolean" ? h : null;
  }
  var HARDEST_CALL_LABEL = "Hardest call, argued the other way";
  var HARDEST_CALL_NOTE = "Claude checking its own review, not a second reviewer.";
  function hardestCallHtml(ai) {
    var h = hardestCall(ai);
    if (!h) return "";
    var row = function (k, v) { return "<div style='margin:0 0 4px'><b>" + k + "</b> " + esc(v) + "</div>"; };
    return "<div style='font-size:12.5px;line-height:1.5'>" + row("The call:", h.call) + row("The case against it:", h.counter)
      + row("After that:", h.held ? "the call stood." : "the review was changed." + (h.change ? " " + h.change : ""))
      + "<div style='font-size:11px;opacity:.65;margin-top:4px'>" + HARDEST_CALL_NOTE + "</div></div>";
  }

  // ── Email parts ────────────────────────────────────────────────────────────
  // Small grey caption used above each block of an email.
  function label(t) { return "<div style='font-size:11px;color:#6B7280;letter-spacing:.6px;text-transform:uppercase;margin-bottom:6px'>" + t + "</div>"; }
  // Questions pasted from Newforma or Procore arrive as one run of text with
  // the list items glued on ("…shown for it.- T701 Det. 1…"). Give each item
  // its own line; text that already has line breaks is left as typed.
  function questionHtml(text) {
    return nl(String(text || "").trim()).replace(/([.;:])[ \t]?[-\u2013\u2022][ \t]+(?=[A-Z0-9])/g, "$1<br>&bull; ");
  }
  function questionBlock(text) {
    if (!text) return "";
    return "<div style='margin:18px 0;background:#F6F7F9;padding:14px 16px'>"
      + label("Contractor's question")
      + "<div style='font-size:14px;line-height:1.55;color:#111827'>" + questionHtml(text) + "</div></div>";
  }
  // Where the files are on the office drive. A browser cannot open a drive,
  // but desktop Outlook follows a file: link on the office network or VPN, so
  // a drive-letter path is one. The path is also plain text, for Outlook on
  // the web and for a share that has a name and no letter (Baltimore SAOP).
  function driveBlock(rows, underButtons, deepLink) {
    return "<div style='margin:" + (underButtons ? "0 0 18px" : "18px 0") + ";font-size:12px;color:#6B7280;line-height:1.5'>"
      + rows.map(function (r) {
          var path = root.caDrivePath(r);
          var n = Number(r.files) || 0;
          var href = /^[A-Za-z]:\\/.test(path)
            ? "file:///" + encodeURI(path.replace(/\\/g, "/")).replace(/#/g, "%23").replace(/\?/g, "%3F").replace(/'/g, "%27")
            : "";
          var shown = "<span style='font-family:Consolas,monospace;color:#111827'>" + nl(path) + "</span>";
          return "<div style='margin-bottom:4px'>The files are on the " + nl(root.caDriveName(r)) + (n ? " (" + n + " file" + (n === 1 ? "" : "s") + ")" : "") + ", not in SharePoint:<br>"
            + (href ? "<a href='" + href + "' style='color:#111827'>" + shown + "</a>" : shown) + "</div>";
        }).join("")
      + "<div>Paste the path into File Explorer on the office network or VPN" + (deepLink ? ", or press Show files on the item in the PMS, which needs no VPN" : "") + ".</div></div>";
  }
  // Two buttons that survive Outlook: it ignores padding on a link, so the
  // colour and padding sit on a table cell. When the files are on the office
  // drive the SharePoint folder is the empty one, so its button is left out;
  // an outside firm cannot reach the drive, so it gets no path either.
  function buttons(o) {
    var rows = Array.isArray(o.driveRows) ? o.driveRows : [];
    var onDrive = rows.length > 0;
    function cell(href, primary, text) {
      return "<td" + (primary ? " bgcolor='#111827'" : "") + " style='" + (primary ? "background:#111827;border:1px solid #111827" : "border:1px solid #D1D5DB") + ";padding:8px 16px'>"
        + "<a href='" + String(href).replace(/'/g, "%27") + "' style='color:" + (primary ? "#ffffff" : "#111827") + ";text-decoration:none;font-size:13px'><span style='color:" + (primary ? "#ffffff" : "#111827") + "'>" + text + "</span></a></td>";
    }
    var cells = [];
    if (o.deepLink) cells.push(cell(o.deepLink, true, "Open in the PMS"));
    if (o.spFolderUrl && !onDrive) cells.push(cell(o.spFolderUrl, !o.deepLink, "SharePoint folder"));
    var html = cells.length
      ? "<table cellspacing='0' cellpadding='0' border='0' style='border-collapse:separate;margin:18px 0'><tr>" + cells.join("<td width='8' style='width:8px'>&nbsp;</td>") + "</tr></table>"
      : "";
    return html + (onDrive && !o.outside ? driveBlock(rows, !!html, o.deepLink) : "");
  }
  // Claude's review inside an email. o.links: the review's reference links
  // ({label, kind, url} or, for a file on the office drive, {label, kind, path}).
  // o.internal: the email stays inside Setty, so it also carries the questions
  // for the reviewer and the internal notes; a forward to an outside firm
  // carries neither.
  function aiSection(o) {
    var ai = o.ai;
    if (!ai) return "";
    var sub = function (t) { return "<div style='font-size:11px;color:#6B7280;letter-spacing:.6px;text-transform:uppercase;margin:16px 0 6px;padding-top:12px;border-top:1px solid #E5E7EB'>" + t + "</div>"; };
    var h = "<div style='margin:18px 0;border:1px solid #E5E7EB;padding:14px 16px;font-size:13px;line-height:1.5;color:#111827'>"
      + label("Claude's review &middot; a suggestion to check, not an answer");
    if (ai.reviewedAgainstSet) h += "<div style='font-size:12px;color:#6B7280'>Checked against " + nl(ai.reviewedAgainstSet) + "</div>";
    if (!o.isRFI && ai.suggestedStamp) h += "<div style='font-size:14px;margin-top:8px'>Suggested stamp: <b>" + esc(ai.suggestedStamp) + "</b></div>";
    var qs = o.internal ? reviewerQuestions(ai) : [];
    if (qs.length) h += "<div style='margin:12px 0 0;padding:10px 12px;background:#FEF9C3;border:1px solid #EAB308'>"
      + "<div style='font-size:12px;font-weight:700;color:#111827;margin-bottom:6px'>Questions for you &middot; please answer before this goes back</div>"
      + textHtml(qs.map(function (q, i) { return (i + 1) + ". " + q.replace(/\s*\n\s*/g, " "); }).join("\n"), { gap: 5 }) + "</div>";
    var spec = o.internal && !o.isRFI ? complianceSummary(ai) : "";
    if (spec) h += "<div style='font-size:12px;color:#374151;margin-top:10px'>Spec check: " + esc(spec) + ". The table is on the item in the PMS.</div>";
    if (ai.suggestedResponse) h += sub("Suggested " + (o.isRFI ? "response" : "review comments")) + textHtml(ai.suggestedResponse);
    if (o.internal && hardestCall(ai)) h += sub(HARDEST_CALL_LABEL) + hardestCallHtml(ai);
    if (o.internal && ai.internalNotes) h += sub("Internal notes &middot; verify before returning") + textHtml(ai.internalNotes);
    var links = Array.isArray(o.links) ? o.links : [];
    if (links.length) h += sub("References") + "<div style='font-size:12px'>" + links.map(function (l) {
      var text = (l.kind === "spec" ? "Spec " : "") + l.label;
      return l.url ? "<a href='" + attr(l.url) + "' style='color:#1D4ED8'>" + nl(text) + "</a>" : nl(text + " (office drive: " + (l.path || "") + ")");
    }).join(" &middot; ") + "</div>";
    return h + "</div>";
  }

  // ── The assignment email to Setty's own reviewer ───────────────────────────
  // o: { isRFI, number, subject (the title, or a submittal's description),
  //      question (RFI: the contractor's text), projectName, projectNumber,
  //      discipline, from, fromGc, fromSub, dueText, receivedText (already
  //      formatted dates), deepLink, spFolderUrl, driveRows, driveNames,
  //      ai, links, pmName, issueWhere }
  // Order: what it is and when it is due, the two links, the contractor's
  // question, Claude's review, and only then the how-to (three short steps).
  function assignEmail(o) {
    var isRFI = !!o.isRFI, ai = o.ai || null, typLabel = isRFI ? "RFI" : "Submittal";
    var driveRows = Array.isArray(o.driveRows) ? o.driveRows : [];
    var who = esc(o.pmName) || "the project manager";
    var li = function (t) { return "<li style='margin:0 0 4px'>" + t + "</li>"; };
    // "RFI-331" already says what it is; a bare "331" gets the word in front.
    var itemLabel = new RegExp("^" + typLabel, "i").test(String(o.number || "")) ? esc(o.number) : typLabel + " " + esc(o.number);
    var dot = " &middot; ";
    var fromBits = [o.from && "from " + esc(o.from), o.fromGc && "GC " + esc(o.fromGc), o.fromSub && "sub " + esc(o.fromSub)].filter(Boolean).join(dot);
    var metaLine = [esc(o.projectName || "") + (o.projectNumber ? " (" + esc(o.projectNumber) + ")" : ""), esc(o.discipline || ""), fromBits].filter(Boolean).join(dot);
    var dateLine = [o.dueText ? "Due back to the contractor " + esc(o.dueText) : "", o.receivedText ? "received " + esc(o.receivedText) : ""].filter(Boolean).join(dot);
    var stepsHtml = "<div style='margin-top:20px;padding-top:14px;border-top:1px solid #E5E7EB;font-size:12px;color:#6B7280;line-height:1.5'>"
      + label("How to answer")
      + "<ol style='margin:0 0 8px 18px;padding:0'>"
      + li(ai ? "Check Claude's suggestion against the current set, red flags first."
              : driveRows.length
                ? "Read the " + (isRFI ? "question" : "submittal") + " and its attachments in the folder on the " + esc(o.driveNames || "office drive") + " (path above)."
                : "Read the " + (isRFI ? "question" : "submittal") + " and its attachments in the SharePoint folder" + (o.spFolderUrl ? "" : " (no link on the item yet; ask " + who + ")") + ".")
      + li(isRFI ? "Write your answer in the Response field in the PMS" + (ai ? "; Copy into Response starts it from Claude's suggestion" : "") + ". Internal notes never leave the office."
                 : "Pick the stamp and write the review comments in the PMS. Internal notes never leave the office.")
      + li("When it is final, issue it yourself (the Issue it panel shows how; this job uses " + esc(o.issueWhere || "email") + "), or press Answer ready and " + (esc(o.pmName) || "the CA coordinator") + " issues it.")
      + "</ol>"
      + "Not yours, or the date will not work? Tell " + who + " today.</div>";
    var html = "<div style='font-family:Segoe UI,Arial,sans-serif;font-size:13px;color:#111827;max-width:680px'>"
      + "<div style='font-size:12px;color:#6B7280;margin-bottom:4px'>Assigned to you for review</div>"
      + "<div style='font-size:20px;font-weight:600;color:#111827;line-height:1.3'>" + itemLabel + " &middot; " + esc(o.subject) + "</div>"
      + (dateLine ? "<div style='font-size:14px;color:#111827;margin:8px 0 2px'>" + dateLine + "</div>" : "")
      + "<div style='font-size:12px;color:#6B7280'>" + metaLine + "</div>"
      + buttons({ deepLink: o.deepLink, spFolderUrl: o.spFolderUrl, driveRows: driveRows })
      + (isRFI ? questionBlock(o.question) : "")
      + aiSection({ ai: ai, isRFI: isRFI, links: o.links, internal: true })
      + stepsHtml
      + "<div style='margin-top:16px;font-size:11px;color:#9CA3AF'>Setty &amp; Associates &middot; sent from the PMS</div>"
      + "</div>";
    var subject = typLabel + " Assignment: " + (o.number || "") + " \u2014 " + (o.subject || "") + " \u00b7 " + (o.projectName || "Project");
    return { subject: subject, html: html };
  }

  root.CaReviewEmail = {
    VERSION: CA_REVIEW_EMAIL_VERSION,
    esc: esc, nl: nl, textBlocks: textBlocks, textHtml: textHtml, reviewerQuestions: reviewerQuestions,
    complianceRows: complianceRows, complianceSummary: complianceSummary, complianceHtml: complianceHtml,
    hardestCall: hardestCall, hardestCallHtml: hardestCallHtml, HARDEST_CALL_LABEL: HARDEST_CALL_LABEL,
    label: label, questionHtml: questionHtml, questionBlock: questionBlock, driveBlock: driveBlock, buttons: buttons,
    aiSection: aiSection, assignEmail: assignEmail,
  };
})(typeof window !== "undefined" ? window : globalThis);
