// contractReview.js: the contract extractor's reading of a contract, kept on
// the record and shown in a pop-up, and the hourly rates it finds in the PDF.
//
// Two pages load it (plain <script src>, not a module; bump
// CONTRACT_REVIEW_VERSION and both ?v= together):
//   ContractExtractor.html  findRates(pages): reads rate tables from the text.
//   SettyPMS.html           add / list: where a review is stored.
//
// findRates only OFFERS what it read. Nothing here writes a rate to a contract
// or a project: a person looks at the table and presses the button.
//
// Storage, the same on a project and on a Term Contracts entry:
//   contractExtraction        the newest review, whole
//   contractAnalysisHistory   one row per review; an older one carries its
//                             reading in `review`. Rows made before 2026-12-29
//                             have only `url`, the OneNote page of that time.
// Tests: contractReview.test.mjs.
var CONTRACT_REVIEW_VERSION = "2026-12-29a";

// Words that make a line a job title rather than any other priced line.
var CR_ROLE = /\b(principal|partner|manager|engineer|designer|draft\w*|cad|bim|revit|agent|authority|reviewer|commissioning|admin\w*|clerical|secretary|director|architect|technician|inspector|specialist|associate|lead|superintendent|estimator|scheduler|planner|intern|coordinator|consultant|analyst|surveyor|expert|executive|officer|operator|supervisor)\b/i;
var CR_CONTEXT = /\b(hourly|per\s+hour|billing\s+rates?|rate\s+(schedule|card|table)|schedule\s+of\s+rates|labor\s+rates?|salary\s+rates?|cost\s+schedule|rates?)\b|\/\s*h(ou)?r\b/i;
var CR_AMOUNT = "\\$?\\s?\\d{1,3}(?:,\\d{3})*(?:\\.\\d{1,2})?(?:\\s*(?:\\/|per)\\s*h(?:ou)?r\\.?)?";
var CR_LINE = new RegExp("^(.*?[A-Za-z).])[\\s:|._\\-\\u2013\\u2014\\u2026]*((?:\\s" + CR_AMOUNT + ")+)$", "i");
var CR_ONLY_AMOUNT = new RegExp("^" + CR_AMOUNT + "$", "i");
var CR_MIN = 15, CR_MAX = 1000;   // an hourly rate, not a fee or a page number

function crTidy(s) {
  return String(s == null ? "" : s).replace(/\s+/g, " ").replace(/\$\s+(?=\d)/g, "$").trim();
}

// One line of text -> { role, amounts, marked } or null. `marked` = the line
// itself says it is money or per hour.
function crRow(line) {
  var m = CR_LINE.exec(" " + line);
  if (!m) return null;
  var role = crTidy(m[1]).replace(/^(?:\d{1,2}[.)]|[a-z][.)]|[•·*-])\s+/i, "").replace(/[\s:.|_\-–—…]+$/, "");
  var amounts = (m[2].match(/\d[\d,]*(?:\.\d{1,2})?/g) || []).map(function (a) { return Number(a.replace(/,/g, "")); });
  if (role.length < 3 || role.length > 70 || !amounts.length) return null;
  if (!amounts.every(function (n) { return n >= CR_MIN && n <= CR_MAX; })) return null;
  return { role: role, amounts: amounts, marked: /\$|h(ou)?r\b|\.\d\d\b/i.test(m[2]) };
}

// A title on one line and its amount alone on the next is one row.
function crLines(page) {
  var raw = String(page || "").split(/\r?\n/).map(crTidy).filter(Boolean), out = [];
  for (var i = 0; i < raw.length; i++) {
    if (raw[i + 1] && CR_ONLY_AMOUNT.test(raw[i + 1]) && raw[i].length <= 70 && CR_ROLE.test(raw[i]) && !/\d$/.test(raw[i])) {
      out.push(raw[i] + " " + raw[i + 1]); i++;
    } else out.push(raw[i]);
  }
  return out;
}

function crDistinct(list) { return list.filter(function (n, i) { return list.indexOf(n) === i; }); }

// The rate tables on one page. A table is two or more rows close together,
// at least half of them job titles, under a heading that speaks of rates.
function crPageTables(page, pageNumber) {
  var lines = crLines(page), tables = [], cur = null;
  function close() {
    if (cur) {
      var titled = cur.rows.filter(function (r) { return CR_ROLE.test(r.role); }).length;
      var before = lines.slice(Math.max(0, cur.start - 12), cur.end + 1).join("\n");
      if (cur.rows.length >= 2 && titled * 2 >= cur.rows.length && CR_CONTEXT.test(before)) {
        var rates = [], unclear = [];
        cur.rows.forEach(function (r) {
          var a = crDistinct(r.amounts);
          // Two different amounts on a line (two years, or pay and billed):
          // which one applies is for a person to say.
          if (a.length === 1) rates.push({ role: r.role, rate: a[0] });
          else unclear.push(r.role + ": " + a.map(function (n) { return "$" + n.toFixed(2); }).join(" / "));
        });
        tables.push({ page: pageNumber, pages: [pageNumber], rates: rates, unclear: unclear,
          maximum: /\bmaximum\b|not[\s-]+to[\s-]+exceed|\bceiling\b/i.test(before) });
      }
    }
    cur = null;
  }
  lines.forEach(function (line, i) {
    var r = crRow(line);
    if (r && (r.marked || CR_ROLE.test(r.role))) {
      if (cur && i - cur.end > 3) close();
      if (!cur) cur = { rows: [], start: i, end: i };
      cur.rows.push(r); cur.end = i;
    }
  });
  close();
  return tables;
}

// Figures the contract gives for turning pay into a billed rate. Leads for the
// person, never applied: a contract often has a second one for principals.
function crFigures(pages) {
  var out = [], seen = {};
  function take(kind, re, lo, hi) {
    pages.forEach(function (p, i) {
      var m, g = new RegExp(re, "gi"), text = String(p || "").replace(/\s+/g, " ");
      while ((m = g.exec(text))) {
        var n = Number(m[1]), k = kind + n;
        if (n >= lo && n <= hi && !seen[k]) { seen[k] = true; out.push({ kind: kind, value: n, page: i + 1 }); }
      }
    });
  }
  take("multiplier", "multiplier\\b[^.;$]{0,30}?\\b([1-4]\\.\\d{1,4})\\b(?!\\.)", 1.05, 5);
  take("overhead", "overhead[^.;$]{0,40}?\\b(\\d{2,3}(?:\\.\\d+)?) ?%", 50, 300);
  take("profit", "profit[^.;$]{0,40}?\\b(\\d{1,2}(?:\\.\\d+)?) ?%", 3, 25);
  return out.slice(0, 8);
}

function crKey(r) { return r.role + "|" + r.rate; }

// pages: the PDF's text, one string per page. proposalPage: where Setty's own
// attached proposal starts (1-based) or null; its rates are ours, not the
// client's, and are labelled so.
// { tables: [{ pages, rates, unclear, maximum, proposal }], figures, look }
// `look`: pages that speak of hourly rates and list amounts no table was read
// from, for a person to open.
function crFindRates(pages, proposalPage) {
  var tables = [], look = [];
  (pages || []).forEach(function (p, i) {
    var n = i + 1, got = crPageTables(p, n);
    got.forEach(function (t) {
      t.proposal = !!(proposalPage && n >= proposalPage);
      // The same rows again (a table printed twice) add nothing.
      if (tables.some(function (o) {
        var have = o.unclear.concat(o.rates.map(crKey));
        return t.unclear.concat(t.rates.map(crKey)).every(function (k) { return have.indexOf(k) !== -1; });
      })) return;
      // A table that runs on to the next page is one table.
      var last = tables[tables.length - 1], roles = last ? last.rates.map(function (r) { return r.role; }) : [];
      if (last && last.pages[last.pages.length - 1] === n - 1 && last.proposal === t.proposal && got.length === 1 &&
          !t.rates.some(function (r) { return roles.indexOf(r.role) !== -1; })) {
        last.pages.push(n); last.rates = last.rates.concat(t.rates); last.unclear = last.unclear.concat(t.unclear);
        last.maximum = last.maximum || t.maximum;
      } else tables.push(t);
    });
    var text = String(p || "");
    if (!got.length && /hourly\s+(billing\s+)?rates?|rate\s+(schedule|card)|rates?\s+per\s+hour|salary\s+rates/i.test(text) &&
        (text.match(/\$\s?\d{2,3}(?:\.\d\d)?(?![\d,])/g) || []).length >= 3) look.push(n);
  });
  tables.forEach(function (t) { delete t.page; });
  return { tables: tables, figures: crFigures(pages || []), look: look };
}

function crRound(n) { return Math.round((n + 1e-9) * 100) / 100; }

// Rows times a multiplier. A row with no rate stays empty.
function crTimes(rows, k) {
  return (rows || []).map(function (r) {
    var n = Number(r.rate);
    return Object.assign({}, r, n > 0 && Number(k) > 0 ? { rate: crRound(n * Number(k)) } : {});
  });
}

// Where the saved rates came from.
function crNote(table, multiplier, fileName) {
  return [
    "From " + (fileName || "the contract") + ", p. " + table.pages.join(", "),
    table.maximum ? "Maximum rates" : "",
    Number(multiplier) > 0 ? "Printed rates x " + Number(multiplier) : "",
  ].filter(Boolean).join(". ");
}

// The review as stored: the log's full paragraphs are already in the flags.
function crSlim(payload) {
  var out = Object.assign({}, payload);
  if (Array.isArray(out.log)) out.log = out.log.filter(function (l) { return l && l.type !== "section"; });
  return out;
}

// Every review of a record, newest first:
// [{ id, savedAt, fileName, contractDate, url, extraction }]. `extraction` is
// null for an old review that exists only as a OneNote page (`url`).
function crList(record) {
  var rec = record || {}, ext = rec.contractExtraction || null;
  var rows = (Array.isArray(rec.contractAnalysisHistory) ? rec.contractAnalysisHistory : []).map(function (h, i) {
    return { id: h.id || "h" + i, savedAt: h.savedAt || "", fileName: h.fileName || "", contractDate: h.contractDate || "",
      url: h.url || "", extraction: h.review || null };
  });
  var url = (ext && ext.contractAnalysisUrl) || (rows.length ? "" : rec.contractAnalysisUrl) || "";
  if (ext) {
    var hit = rows.filter(function (r) { return ext.reviewId ? r.id === ext.reviewId : url && r.url === url; })[0];
    if (hit) hit.extraction = ext;
    else rows.push({ id: ext.reviewId || "latest", savedAt: ext.savedAt || "", fileName: ext.fileName || "", contractDate: ext.contractDate || "", url: url, extraction: ext });
  } else if (url) {
    rows.push({ id: "latest", savedAt: "", fileName: "", contractDate: "", url: url, extraction: null });
  }
  return rows.map(function (r, i) { return { r: r, i: i }; })
    .sort(function (a, b) { return a.r.savedAt < b.r.savedAt ? 1 : a.r.savedAt > b.r.savedAt ? -1 : b.i - a.i; })
    .map(function (x) { return x.r; });
}

// The fields to put on the record for a new review. Earlier ones stay
// readable: the one that was newest keeps its reading in its history row.
function crAdd(record, payload, id, now) {
  var history = crList(record).reverse().map(function (r) {
    var row = { id: r.id, savedAt: r.savedAt, fileName: r.fileName, contractDate: r.contractDate, url: r.url };
    if (r.extraction) row.review = crSlim(r.extraction);
    return row;
  });
  history.push({ id: id, savedAt: now, fileName: payload.fileName || "Contract.pdf", contractDate: payload.contractDate || "", url: "" });
  return {
    contractExtraction: Object.assign(crSlim(payload), { savedAt: now, reviewId: id }),
    contractAnalysisHistory: history,
  };
}

var ContractReview = { VERSION: CONTRACT_REVIEW_VERSION, findRates: crFindRates, times: crTimes, note: crNote, slim: crSlim, list: crList, add: crAdd };
if (typeof window !== "undefined") window.ContractReview = ContractReview;
if (typeof module !== "undefined" && module.exports) module.exports = ContractReview;
