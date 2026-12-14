// proposalDeliverables.js: the Deliverables table on the Scope tab.
//
// RFPs name their own submission milestones ("50% Design Submission",
// "80% Design Submission and Permit Filings"). The library's deliverables
// clauses (inc-deliverables and the one-phase inc-deliv-* clauses) can only be
// kept or dropped, so PMs pasted the RFP's milestones into the boilerplate by
// hand. The table edits them as rows instead: phase, title, description.
//
// The Included box stays the single source of truth. The table is read OUT of
// the box's deliverables block and written back INTO it as ordinary HTML:
//
//   <div data-deliverables="1"><p>intro</p><ul>
//     <li data-phase="SD"><strong>Title:</strong> description</li> ...
//   </ul></div>
//
// so Print, the Word export, Send Proposal, the connector and the phase filter
// (data-phase) read it the way they already read the library clause. It
// carries no data-clause: it is the PM's text, not a governed clause, and the
// finalize snapshot lists governed clauses only.
//
// A plain browser script (like greetingName.js): string work only, no DOM, so
// proposalDeliverables.test.mjs runs it in node as is.
(function (root) {
  "use strict";

  var DEFAULT_TITLE = "Preparation of Deliverables";
  var DEFAULT_INTRO = "Setty will prepare design documentation in electronic format for the following project phases:";

  // One-phase library clauses: which schedule phase each describes. Phases
  // with no code in the standard schedule (feasibility, programming, concept,
  // pre-schematic) map to "" (prints whatever phases the project carries).
  var PHASE_OF_KEY = {
    "inc-deliv-sd": "SD",
    "inc-deliv-dd": "DD",
    "inc-deliv-cd": "CD",
    "inc-deliv-bid": "BS",
    "inc-deliv-ca": "CA",
  };

  function isDeliverablesClauseKey(key) {
    return key === "inc-deliverables" || /^inc-deliv-/.test(String(key || ""));
  }

  var ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", ndash: "–", mdash: "—" };
  function decode(s) {
    return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, function (m, e) {
      if (e[0] === "#") {
        var n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return isFinite(n) ? String.fromCharCode(n) : m;
      }
      var v = ENTITIES[e.toLowerCase()];
      return v == null ? m : v;
    });
  }
  function textOf(html) {
    return decode(String(html || "")
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<br\s*\/?>/gi, " ")
      .replace(/<[^>]+>/g, " "))
      .replace(/\s+/g, " ").trim();
  }
  function esc(s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }
  function attr(tag, name) {
    var m = String(tag).match(new RegExp("\\s" + name + '\\s*=\\s*"([^"]*)"', "i"))
      || String(tag).match(new RegExp("\\s" + name + "\\s*=\\s*'([^']*)'", "i"));
    return m ? decode(m[1]) : null;
  }

  // End of the element whose open tag starts at `start` (balanced on the same
  // tag name). Returns the index just past its close tag, or html.length.
  function elementEnd(html, start, tag) {
    var re = new RegExp("<(/?)" + tag + "\\b[^>]*>", "gi");
    re.lastIndex = start;
    var depth = 0, m;
    while ((m = re.exec(html))) {
      if (/\/>$/.test(m[0]) && !m[1]) continue;     // <div/> self-closes
      depth += m[1] ? -1 : 1;
      if (depth === 0) return m.index + m[0].length;
    }
    return html.length;
  }

  /**
   * The deliverables blocks in a box's HTML, in document order: our own table
   * block and any library deliverables clause. A block nested inside another
   * is skipped (its parent is the block). Each carries the h3 title directly
   * in front of it, if there is one, so callers can drop or keep it too.
   */
  function findDeliverablesBlocks(html) {
    html = String(html || "");
    var out = [];
    var re = /<div\b[^>]*>/gi, m;
    while ((m = re.exec(html))) {
      var tag = m[0];
      var key = attr(tag, "data-clause");
      var own = attr(tag, "data-deliverables") != null;
      if (!own && !isDeliverablesClauseKey(key)) continue;
      var start = m.index;
      if (out.length && start < out[out.length - 1].end) continue;
      var end = elementEnd(html, start, "div");
      var before = html.slice(0, start);
      var hm = before.match(/<h3\b[^>]*>((?:(?!<h3\b)[\s\S])*?)<\/h3>\s*$/i);
      out.push({
        start: start, end: end, key: own ? "" : key, own: own,
        html: html.slice(start, end),
        headingStart: hm ? start - hm[0].length : start,
        heading: hm ? textOf(hm[1]) : "",
      });
      re.lastIndex = end;
    }
    return out;
  }

  // "7. Preparation of Deliverables" -> "Preparation of Deliverables".
  function stripNumber(t) { return String(t || "").replace(/^\s*\d{1,2}[.)]\s*/, "").trim(); }

  // A list item -> {phase, title, body}. The title is a bold lead
  // ("<strong>Bid Phase:</strong> …"); without one the whole item is the body.
  function rowFromItem(openTag, inner) {
    var phase = attr(openTag, "data-phase") || "";
    var body = String(inner || "").replace(/<!--[\s\S]*?-->/g, "");
    var title = "";
    var lead = body.match(/^\s*(?:<(?:span|font)\b[^>]*>\s*)*<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/i);
    if (lead) {
      title = textOf(lead[2]).replace(/[:.\s]+$/, "");
      body = body.slice(lead.index + lead[0].length);
    }
    body = textOf(body).replace(/^[:.\-\s]+/, "");
    if (!title) {
      // Pasted text often carries the name in plain type:
      // "50% Design Submission: One (1) package…". A short lead before the
      // first colon, with no sentence break in it, is the title.
      var plain = body.match(/^([^:.]{2,70}?)\s*:\s+(\S[\s\S]*)$/);
      if (plain) { title = plain[1].trim(); body = plain[2]; }
    }
    return { phase: phase.split(/[\s,]+/)[0] || "", title: title, body: body };
  }

  // The phase a submission's own name points to, or "" (prints in every
  // phase). Used for phaseless items of a LIBRARY clause, which are text a
  // PM pasted into it; in our own block no phase means "every phase".
  function guessPhase(title) {
    var t = String(title || "");
    if (/\bschematic\b|\bSD\b/i.test(t)) return "SD";
    if (/design\s+development|\bDD\b/i.test(t)) return "DD";
    if (/construction\s+documents?|\bCDs?\b/i.test(t)) return "CD";
    if (/\bbid(ding)?\b/i.test(t)) return "BS";
    if (/construction\s+administration|\bCA\b/i.test(t)) return "CA";
    return "";
  }

  // List items of a block, nested ones included: a list pasted INSIDE a
  // library item leaves an outer item with no text of its own (skipped) and
  // inner items with no data-phase of their own. (In the page the browser
  // has already un-nested them: an <li> directly inside an <li> closes it.)
  // Items keep document order.
  function itemsOf(html) {
    var src = String(html).replace(/<!--[\s\S]*?-->/g, "");
    var re = /<(\/?)li\b[^>]*>/gi, m, last = 0;
    var stack = [], slots = [];
    var feed = function (chunk) { if (stack.length) stack[stack.length - 1].buf += chunk; };
    var close = function () {
      var it = stack.pop();
      var row = rowFromItem(it.tag, it.buf);
      slots[it.slot] = (row.title || row.body) ? row : null;
    };
    while ((m = re.exec(src))) {
      feed(src.slice(last, m.index));
      last = m.index + m[0].length;
      if (m[1]) { if (stack.length) close(); continue; }
      var own = (attr(m[0], "data-phase") || "").split(/[\s,]+/)[0] || "";
      stack.push({ tag: m[0], buf: "", slot: slots.length, phase: own });
      slots.push(null);
    }
    feed(src.slice(last).replace(/<\/(ul|ol)>[\s\S]*$/i, ""));
    while (stack.length) close();
    return slots.filter(Boolean);
  }

  // Paragraphs of a block, outside any list.
  function paragraphsOf(html) {
    var noLists = String(html).replace(/<(ul|ol)\b[\s\S]*?<\/\1>/gi, "");
    var out = [];
    noLists.replace(/<p\b[^>]*>([\s\S]*?)<\/p>/gi, function (m, inner) {
      var t = textOf(inner);
      if (t) out.push(t);
      return m;
    });
    return out;
  }

  /**
   * Read the table out of the Included box: { intro, title, rows, found }.
   * Our own block reads back as itself. Library clauses convert: the first
   * paragraph of a listed clause is the intro, each list item a row; a
   * one-phase clause with no list is one row titled by its heading.
   */
  function readDeliverables(html) {
    var blocks = findDeliverablesBlocks(html);
    var res = { intro: "", title: "", rows: [], found: blocks.length > 0 };
    blocks.forEach(function (b) {
      // The item's title comes from the general block (ours or the library's
      // inc-deliverables), never from a one-phase clause's own heading.
      if (!res.title && b.heading && (b.own || b.key === "inc-deliverables")) res.title = stripNumber(b.heading);
      var items = itemsOf(b.html);
      var paras = paragraphsOf(b.html);
      if (items.length) {
        if (!res.intro && paras.length) res.intro = paras[0];
        items.forEach(function (r) {
          if (!b.own && !r.phase) r.phase = guessPhase(r.title);
          res.rows.push(r);
        });
      } else if (paras.length) {
        res.rows.push({
          phase: PHASE_OF_KEY[b.key] || "",
          title: stripNumber(b.heading).replace(/\s+Deliverables$/i, ""),
          body: paras.join(" "),
        });
      }
    });
    return res;
  }

  function cleanRows(rows) {
    return (rows || []).map(function (r) {
      return {
        phase: String((r && r.phase) || "").trim(),
        title: String((r && r.title) || "").replace(/\s+/g, " ").trim().replace(/[:.\s]+$/, ""),
        body: String((r && r.body) || "").replace(/\s+/g, " ").trim(),
      };
    }).filter(function (r) { return r.title || r.body; });
  }

  /** The block's HTML. Rows with a phase carry data-phase for the export filter. */
  function renderDeliverablesBlock(table) {
    var rows = cleanRows(table && table.rows);
    var intro = String((table && table.intro) || "").trim();
    var h = '<div data-deliverables="1">';
    if (intro) h += "<p>" + esc(intro) + "</p>";
    if (rows.length) {
      h += "<ul>" + rows.map(function (r) {
        return "<li" + (r.phase ? ' data-phase="' + esc(r.phase) + '"' : "") + ">"
          + (r.title ? "<strong>" + esc(r.title) + ":</strong> " : "")
          + esc(r.body) + "</li>";
      }).join("") + "</ul>";
    }
    return h + "</div>";
  }

  // Renumber the "N. Title" h3 items of the Included box in order, so
  // dropping or adding an item leaves no gap (Print shows these numbers).
  function renumberItems(html) {
    var n = 0;
    return String(html).replace(/(<h3\b[^>]*>)(\s*)(\d{1,2})([.)]\s*)/gi, function (m, open, sp, _num, sep) {
      n += 1;
      return open + sp + n + sep;
    });
  }

  /**
   * Write the table into the Included box. The first deliverables block is
   * replaced in place (its heading kept, retitled when a title is given);
   * every further deliverables block goes, with its own heading, since the
   * table now holds those rows. With no block yet, a new numbered item goes
   * before the construction-phase item, or at the end. An empty table removes the item altogether.
   */
  function writeDeliverables(html, table) {
    html = String(html || "");
    var rows = cleanRows(table && table.rows);
    var title = String((table && table.title) || "").trim() || DEFAULT_TITLE;
    var blocks = findDeliverablesBlocks(html);
    var block = rows.length ? renderDeliverablesBlock({ intro: table.intro, rows: rows }) : "";
    var out;
    if (!blocks.length) {
      if (!block) return html;
      // Deliverables come before construction-phase services when the
      // scope has them (that is the order of the firm's proposals), else
      // at the end. renumberItems fixes the numbers either way.
      var item = "<h3>0. " + esc(title) + "</h3>" + block;
      var ca = /<h3\b[^>]*>(?:(?!<\/h3>)[\s\S])*construction\s+(?:administration|phase)(?:(?!<\/h3>)[\s\S])*<\/h3>/i.exec(html);
      out = ca ? html.slice(0, ca.index) + item + html.slice(ca.index) : html + item;
    } else {
      out = "";
      var cursor = 0;
      blocks.forEach(function (b, i) {
        if (i === 0 && block) {
          out += html.slice(cursor, b.headingStart);
          if (b.headingStart < b.start) {
            var head = html.slice(b.headingStart, b.start);
            var hm = head.match(/^(<h3\b[^>]*>)([\s\S]*?)(<\/h3>)([\s\S]*)$/i);
            var num = hm ? (textOf(hm[2]).match(/^\s*(\d{1,2}[.)])\s*/) || [])[1] : "";
            out += hm ? hm[1] + (num ? num + " " : "") + esc(title) + hm[3] + hm[4] : head;
          } else {
            out += "<h3>" + esc(title) + "</h3>";
          }
          out += block;
        } else {
          out += html.slice(cursor, b.headingStart);
        }
        cursor = b.end;
      });
      out += html.slice(cursor);
    }
    return renumberItems(out);
  }

  /**
   * Standard rows from the library for the phases this proposal carries.
   * `fill(clause)` returns the clause's body with tokens filled (the page's
   * substituteClauseTokens). inc-deliverables gives one row per list item;
   * a one-phase clause gives one row when its phase is carried.
   */
  function libraryRows(lib, phaseCodes, fill) {
    var has = function (code) { return !code || !phaseCodes || phaseCodes.has(code); };
    var rows = [], intro = "";
    (lib || []).filter(function (c) { return c && isDeliverablesClauseKey(c.clause_key); })
      .sort(function (a, b) { return (a.sort || 0) - (b.sort || 0); })
      .forEach(function (c) {
        var body = fill ? fill(c) : String(c.body_html || "");
        var items = itemsOf(body);
        if (items.length) {
          if (!intro) intro = paragraphsOf(body)[0] || "";
          items.forEach(function (r) { if (has(r.phase)) rows.push(r); });
          return;
        }
        var phase = PHASE_OF_KEY[c.clause_key];
        if (!phase || !has(phase)) return;               // early-phase studies are picked by hand
        rows.push({ phase: phase, title: String(c.title || "").replace(/\s+Deliverables$/i, ""), body: paragraphsOf(body).join(" ") });
      });
    // Schedule order (the project's phase list), rows with no phase first.
    var order = phaseCodes ? Array.from(phaseCodes) : [];
    var rank = function (r) { var i = order.indexOf(r.phase); return r.phase ? (i === -1 ? order.length : i) : -1; };
    rows = rows.map(function (r, i) { return { r: r, i: i }; })
      .sort(function (a, b) { return rank(a.r) - rank(b.r) || a.i - b.i; })
      .map(function (x) { return x.r; });
    return { intro: intro, rows: rows };
  }

  root.ProposalDeliverables = {
    DEFAULT_TITLE: DEFAULT_TITLE,
    DEFAULT_INTRO: DEFAULT_INTRO,
    isDeliverablesClauseKey: isDeliverablesClauseKey,
    findDeliverablesBlocks: findDeliverablesBlocks,
    readDeliverables: readDeliverables,
    renderDeliverablesBlock: renderDeliverablesBlock,
    writeDeliverables: writeDeliverables,
    libraryRows: libraryRows,
    cleanRows: cleanRows,
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
