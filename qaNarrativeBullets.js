/* qaNarrativeBullets.js — a QA review's "Design as read" narrative as a few
   short bullets, for the top of the "Send to team" punch list email.

   The narrative (record_qa_findings designNarrative) is about a page of
   paragraphs, each led by a label: "Scope: ...", "Codes and criteria: ...",
   "Electrical: ...", "Plumbing: ...". The team reads the punch list faster
   when it first sees, in a few lines, what the review understood the design
   to be. This turns each paragraph into one bullet: its label, and its
   opening sentence or two up to `maxChars`, so a value or a #finding id is
   never cut mid-way. The full text stays in the QA Reviews tab.

   qaNarrativeBullets(text, { maxBullets = 8, maxChars = 260 })
   returns [{ label, text }]; label is "" when a paragraph has none.

   A plain script, not an ES module, so it is defined before page code runs:
   SettyPMS.html loads it with <script src="qaNarrativeBullets.js"></script>.
   Tests: qaNarrativeBullets.test.mjs. */
(function (root) {
  "use strict";

  // Words that end in a period without ending a sentence ("3/4 in. branch").
  var ABBREV = /(?:^|[\s(])(?:in|ft|lb|lbs|no|nos|approx|e\.g|i\.e|vs|min|max|dia|typ|ea|sq|incl|ref|fig|st|ave|dr|mr|ms|co|inc|corp)\.$/i;

  function sentences(body) {
    var parts = String(body).split(/(?<=[.;])\s+(?=[A-Z0-9("#])/);
    var out = [];
    parts.forEach(function (p) {
      if (out.length && ABBREV.test(out[out.length - 1])) out[out.length - 1] += " " + p;
      else out.push(p);
    });
    return out;
  }

  function clipWords(s, n) {
    if (s.length <= n) return s;
    var cut = s.slice(0, n);
    var sp = cut.lastIndexOf(" ");
    return (sp > n * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,;:]+$/, "") + "…";
  }

  function qaNarrativeBullets(text, opts) {
    opts = opts || {};
    var maxBullets = opts.maxBullets || 8;
    var maxChars = opts.maxChars || 260;
    var paras = String(text == null ? "" : text).replace(/\r\n?/g, "\n")
      .split(/\n\s*\n|\n(?=[A-Z][A-Za-z ,/&()-]{1,40}:\s)/)
      .map(function (p) { return p.replace(/\s+/g, " ").trim(); })
      .filter(Boolean);
    var out = [];
    paras.forEach(function (p) {
      if (out.length >= maxBullets) return;
      var label = "", body = p;
      var m = /^([A-Z][A-Za-z ,/&()-]{1,40}):\s+(.+)$/.exec(p);
      if (m && m[1].indexOf(".") < 0) { label = m[1].trim(); body = m[2]; }
      body = body.replace(/^[-*•]\s*/, "");
      var ss = sentences(body);
      var acc = ss[0] || "";
      for (var i = 1; i < ss.length && (acc + " " + ss[i]).length <= maxChars; i++) acc += " " + ss[i];
      out.push({ label: label, text: clipWords(acc, maxChars) });
    });
    return out;
  }

  root.qaNarrativeBullets = qaNarrativeBullets;
  if (typeof module !== "undefined" && module.exports) module.exports = { qaNarrativeBullets: qaNarrativeBullets };
})(typeof window !== "undefined" ? window : this);
