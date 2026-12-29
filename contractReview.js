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
// Several files dropped together (a contract and its attachments) become ONE
// review: merge() fills the contract's blanks from the attachments, and
// indexText() writes the metadata file saved next to them.
//
// Storage, the same on a project and on a Term Contracts entry:
//   contractExtraction        the newest review, whole
//   contractAnalysisHistory   one row per review; an older one carries its
//                             reading in `review`. Rows made before 2026-12-29
//                             have only `url`, the OneNote page of that time.
// Tests: contractReview.test.mjs.
var CONTRACT_REVIEW_VERSION = "2026-12-29b";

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

// Rates printed in columns, "Principal: $210.00/hr. Project Manager: $191.00/hr."
// on one line -> one line each. Only when every part is a job title with its
// own amount; anything else is left whole.
function crSplit(line) {
  var parts = line.replace(/(\$\d[\d,]*(?:\.\d{1,2})?(?:\s*(?:\/|per)\s*h(?:ou)?r\.?)?)\s+(?=[A-Za-z][^$]*\$\d)/gi, "$1\n").split("\n");
  return parts.length > 1 && parts.every(function (p) { var r = crRow(p); return r && CR_ROLE.test(r.role); }) ? parts : [line];
}

// A title on one line and its amount alone on the next is one row.
function crLines(page) {
  var raw = String(page || "").split(/\r?\n/).map(crTidy).filter(Boolean), out = [];
  for (var i = 0; i < raw.length; i++) {
    if (raw[i + 1] && CR_ONLY_AMOUNT.test(raw[i + 1]) && raw[i].length <= 70 && CR_ROLE.test(raw[i]) && !/\d$/.test(raw[i])) {
      out.push(raw[i] + " " + raw[i + 1]); i++;
    } else out = out.concat(crSplit(raw[i]));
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
          // So is a title with an amount still inside it (columns not split).
          if (a.length === 1 && !/\$\d/.test(r.role)) rates.push({ role: r.role, rate: a[0] });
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
    "From " + (table.file || fileName || "the contract") + ", p. " + table.pages.join(", "),
    table.maximum ? "Maximum rates" : "",
    Number(multiplier) > 0 ? "Printed rates x " + Number(multiplier) : "",
  ].filter(Boolean).join(". ");
}

// ── People named in a contract ──────────────────────────────────────────────
var CR_JOB = /\b(president|vp|vice|chief|officer|ceo|cfo|coo|founder|owner|partner|principal|director|manager|commissioner|administrator|counsel|attorney|professional|representative|engineer|architect|specialist|analyst|coordinator|superintendent|secretary|treasurer|buyer|agent|associate|executive|supervisor)\b/i;
var CR_NOT_NAME = /\b(inc|llc|llp|ltd|pc|dpc|corp|company|department|dept|bureau|office|division|agency|authority|university|college|school|city|county|state|street|avenue|ave|blvd|boulevard|road|floor|suite|new york|building|services?|project|contract|agreement|security|level|account|events?|electronic|record|status|email|telephone|phone|fax|attention|address|notice|invoices?|signature|document|date|the|and|of|for|to|by|with|any|all|not|via)\b/i;
var CR_NAME = /^(?:(?:Mr|Ms|Mrs|Dr)\.? )?[A-Z][A-Za-z'\u2019-]+(?: [A-Z]\.?)?(?: [A-Z][A-Za-z'\u2019-]+){1,2}(?:, ?(?:PE|P\.E\.|RA|AIA|FAIA|Esq\.?|Jr\.?|LEED[ A-Z+]*))*$/;
var CR_PHONE = /(?:\+?1[ .-]?)?\(?\d{3}\)?[ .-]{1,2}\d{3}[ .-]\d{4}(?:\s*(?:x|ext\.?)\s*\d+)?/gi;
var CR_LABEL = /\s*\b(?:Attn|Attention|Name|Contact|Title|Email|E-mail|Telephone|Tel|Phone|By|Holder|Fax|Address|Printed Name)\s*:\s*/i;

function crIsName(s) {
  // "JOHN TOBIA" is a name too, "COMPLAINT BUREAU" and "Chief Financial Officer" are not.
  return s.length <= 50 && CR_NAME.test(s) && !CR_NOT_NAME.test(s) && !CR_JOB.test(s);
}
function crPlain(s) { return String(s || "").toLowerCase().replace(/[^a-z]/g, ""); }
// "John Q. Tobia, PE" and "Tobia, John" are one person.
function crWho(s) {
  return String(s || "").toLowerCase().replace(/[.'\u2019]/g, "").split(/[^a-z-]+/)
    .filter(function (w) { return w.length > 1 && !/^(pe|ra|aia|faia|esq|jr|sr|mr|ms|mrs|dr|leed|ap)$/.test(w); }).sort().join(" ");
}
// Two columns of a contract come out on one line, two or more spaces apart.
function crParts(line) {
  return line.split(/ {2,}|\t/).reduce(function (a, x) { return a.concat(x.split(CR_LABEL)); }, []).map(crTidy).filter(Boolean);
}

// [{ name, title, email, phone, page }]: people whose email address is in the
// text (the name must fit the address, so a neighbour's name is not used), and
// people after "Attn:" with none. Never Setty's own staff, and never a shared
// mailbox. signers: [{ name, title }] from the signature block.
function crFindContacts(pages, signers) {
  var out = [], ours = {};
  function add(c) {
    var key = crWho(c.name);
    var had = out.filter(function (o) { return (c.email && o.email && o.email.toLowerCase() === c.email.toLowerCase()) || crWho(o.name) === key; })[0];
    if (had) ["title", "email", "phone"].forEach(function (k) { if (!had[k] && c[k]) had[k] = c[k]; });
    else out.push(c);
  }
  var attn = [];
  (pages || []).forEach(function (p, pi) {
    var lines = String(p || "").split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean);
    lines.forEach(function (line, i) {
      var mails = line.match(/[A-Za-z0-9._%+'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) || [];
      mails.forEach(function (raw, mi) {
        var email = raw.replace(/\.$/, ""), at = email.split("@"), local = crPlain(at[0]);
        var name = "", title = "", phone = "";
        // Nearest line first, above before below.
        [0, -1, 1, -2, -3, -4, -5].some(function (d) {
          var parts = crParts(lines[i + d] || "");
          return parts.some(function (x, xi) {
            if (!crIsName(x)) return false;
            var words = x.replace(/,.*$/, "").split(" ").map(crPlain).filter(function (w) { return w.length > 2; });
            if (!words.some(function (w) { return local.indexOf(w) !== -1; })) return false;
            name = x;
            // The job title follows the name: same line, or up to two lines on.
            var next = parts.slice(xi + 1, xi + 2).concat(crParts(lines[i + d + 1] || "").slice(0, 1), crParts(lines[i + d + 2] || "").slice(0, 1));
            title = next.filter(function (t) { return CR_JOB.test(t) && t.length <= 70 && !/[@:]/.test(t); })[0] || "";
            return true;
          });
        });
        if (!name) {
          var two = at[0].match(/^([a-z]{2,})[._]([a-z]{2,})$/i);
          if (two) name = two.slice(1).map(function (w) { return w[0].toUpperCase() + w.slice(1).toLowerCase(); }).join(" ");
        }
        if (!name) return;
        if (/(^|\.)setty(associates)?\.com$/i.test(at[1])) { ours[crWho(name)] = true; return; }
        [0, -1, 1].some(function (d) {
          var ph = (lines[i + d] || "").match(CR_PHONE) || [];
          if (ph.length === mails.length) phone = ph[mi]; else if (ph.length === 1 && mails.length === 1) phone = ph[0];
          return !!phone;
        });
        add({ name: name, title: title, email: email, phone: phone.trim(), page: pi + 1 });
      });
      (line.match(/\b(?:Attn|Attention)\s*:\s*.*?(?= {2,}|$)/gi) || []).forEach(function (a) {
        var bits = crTidy(a.replace(/^\w+\s*:\s*/, "")).split(/, ?(?!PE\b|P\.E|RA\b|AIA)/);
        if (crIsName(bits[0])) attn.push({ name: bits[0], title: bits[1] && CR_JOB.test(bits[1]) ? bits[1] : "", email: "", phone: "", page: pi + 1 });
      });
    });
  });
  attn.forEach(add);
  (signers || []).forEach(function (x) { if (crIsName(crTidy(x.name))) add({ name: crTidy(x.name), title: crTidy(x.title), email: "", phone: "", page: 0 }); });
  return out.filter(function (c) { return !ours[crWho(c.name)] && !/\bsetty\b/i.test(c.name); }).slice(0, 25);
}

// The ones not yet on a record's list, by email or name.
function crNewContacts(found, have) {
  return (found || []).filter(function (c) {
    return !(have || []).some(function (h) { return (c.email && String(h.email || "").toLowerCase() === c.email.toLowerCase()) || crWho(h.name) === crWho(c.name); });
  });
}

// The directory firm a contact belongs to: the one whose people share the
// email domain, else one of `near` (the record's client, prime, owner) whose
// name contains it ("jacobs.com"). "" = not known, a person picks.
function crFirmFor(c, clients, near) {
  var dom = String(c.email || "").toLowerCase().split("@")[1] || "";
  if (!dom || /^(gmail|yahoo|outlook|hotmail|aol|icloud|msn)\./.test(dom)) return "";
  var n = {};
  (clients || []).forEach(function (f) {
    (f.contacts || []).forEach(function (x) { if (String(x.email || "").toLowerCase().split("@")[1] === dom) n[f.name] = (n[f.name] || 0) + 1; });
  });
  var best = Object.keys(n).sort(function (a, b) { return n[b] - n[a]; })[0];
  if (best) return best;
  var word = crPlain(dom.split(".").slice(-2)[0]);
  return (near || []).filter(function (x) { return x && word.length > 3 && crPlain(x).indexOf(word) !== -1; })[0] || "";
}

// ── A contract and its attachments, read together ───────────────────────────
var CR_KINDS = ["Contract", "Amendment", "Task order or notice to proceed", "Prime agreement", "Exhibit or scope", "Rate schedule", "Insurance", "Proposal", "Drawing", "Other"];
var CR_KIND_RULES = [
  ["Insurance", /insurance|certificate of liability|\bacord\b|\bcoi\b/i],
  ["Amendment", /amend|addend|modification|change order|supplement(al)? agreement|renewal|extension/i],
  ["Prime agreement", /prime (agreement|contract)|owner.?architect/i],
  ["Rate schedule", /rate (schedule|sheet|card)|(hourly|billing|labor|salary) rates?|fee schedule|\brates\b/i],
  ["Proposal", /proposal/i],
  ["Task order or notice to proceed", /task order|work order|notice to proceed|\bntp\b|purchase order/i],
  ["Drawing", /drawing|\bplans?\b|\.dwg$/i],
  ["Exhibit or scope", /exhibit|appendix|attachment|schedule|scope|\brfp\b|\brfq\b|specification/i],
  ["Contract", /contract|agreement|\bmsa\b|\bmca\b|subconsult|executed/i],
];

// What a file is, from its name, else from the top of its first page. A guess
// the person can change in the extractor.
function crKindOf(name, text) {
  var n = String(name || "").replace(/[_-]+/g, " "), top = String(text || "").replace(/\s+/g, " ").slice(0, 400);
  function hit(s) { var h = CR_KIND_RULES.filter(function (k) { return k[1].test(s); })[0]; return h && h[0]; }
  return hit(n) || hit(top) || "Other";
}

// Which file is the contract itself: named like one, else the largest PDF.
function crMainOf(files) {
  var pdfs = (files || []).map(function (f, i) { return { i: i, f: f }; }).filter(function (x) { return /\.pdf$/i.test(x.f.name || ""); });
  var named = pdfs.filter(function (x) { return crKindOf(x.f.name) === "Contract"; });
  var best = (named.length ? named : pdfs).sort(function (a, b) { return (b.f.size || 0) - (a.f.size || 0); })[0];
  return best ? best.i : -1;
}

// What an attachment may fill in when the contract itself is silent. An
// insurance certificate's expiry is not the contract's, and a prime agreement's
// number is not ours, so those kinds fill nothing. The contract date is only
// ever read from the contract.
var CR_FILLS = ["Amendment", "Task order or notice to proceed", "Exhibit or scope", "Contract"];
var CR_FIELDS = [["contractExpiration", "Contract expiration"], ["contractNumber", "Contract number"], ["primeProjectNumber", "Prime's project number"], ["client", "Client / Prime"], ["project", "Project"]];
var CR_GROUPS = ["payment", "reimbursable", "schedule", "legal"];

// main: the contract's review. others: [{ name, kind, size, pages, note, payload }]
// (payload null = not read, note says why). One review comes back: blanks of
// the contract filled from its attachments (filledFrom says which), what an
// attachment says differently (differs, nothing changed), their rate tables
// and clauses with the file's name, and `files`.
function crMerge(main, mainFile, others) {
  var out = Object.assign({}, main), filled = [], differs = [], have = {};
  var rates = main.rates ? { tables: main.rates.tables.slice(), figures: main.rates.figures.slice(), look: main.rates.look.slice() } : { tables: [], figures: [], look: [] };
  out.flags = (main.flags || []).slice();
  out.flags.forEach(function (f) { have[f.id] = true; });
  function row(f, p, isMain) {
    var x = { name: f.name, kind: f.kind || "Other", main: !!isMain, size: f.size || 0, pages: f.pages || 0, read: !!p, note: f.note || "" };
    if (p) {
      x.contractDate = p.contractDate || ""; x.contractExpiration = p.contractExpiration || ""; x.contractNumber = p.contractNumber || "";
      x.clauses = (p.flags || []).length; x.rateTables = p.rates ? p.rates.tables.length : 0;
    }
    return x;
  }
  out.files = [row(mainFile, main, true)];
  (others || []).forEach(function (o) {
    var p = o.payload;
    out.files.push(row(o, p, false));
    if (!p) return;
    if (CR_FILLS.indexOf(o.kind) !== -1) {
      CR_FIELDS.forEach(function (f) {
        var v = p[f[0]];
        if (!v) return;
        if (!out[f[0]]) { out[f[0]] = v; filled.push({ key: f[0], label: f[1], value: v, file: o.name }); }
        else if (/^contract/.test(f[0]) && String(v).trim() !== String(out[f[0]]).trim()) differs.push({ label: f[1], value: v, kept: out[f[0]], file: o.name });
      });
      CR_GROUPS.forEach(function (g) {
        Object.keys(p[g] || {}).forEach(function (k) {
          if (!p[g][k] || (out[g] && out[g][k])) return;
          out[g] = Object.assign({}, out[g]); out[g][k] = p[g][k];
          filled.push({ key: g + "." + k, label: k.replace(/([A-Z])/g, " $1").replace(/^./, function (c) { return c.toUpperCase(); }), value: p[g][k], file: o.name });
        });
      });
    }
    if (o.kind !== "Insurance" && o.kind !== "Proposal") (p.flags || []).forEach(function (f) {
      if (have[f.id]) return;
      have[f.id] = true;
      out.flags.push(Object.assign({}, f, { sectionLabel: o.name + (f.sectionLabel ? ", " + f.sectionLabel : "") }));
    });
    if (p.rates && o.kind !== "Insurance") {
      p.rates.tables.forEach(function (t) { rates.tables.push(Object.assign({}, t, { file: o.name, proposal: t.proposal || o.kind === "Proposal" })); });
      p.rates.figures.forEach(function (f) { rates.figures.push(Object.assign({}, f, { file: o.name })); });
    }
  });
  out.contacts = crNewContacts(main.contacts, []).slice();
  (others || []).forEach(function (o) {
    if (!o.payload || o.kind === "Insurance" || o.kind === "Proposal") return;
    crNewContacts(o.payload.contacts, out.contacts).forEach(function (c) { out.contacts.push(Object.assign({}, c, { file: o.name })); });
  });
  out.rates = main.rates || rates.tables.length ? rates : null;
  out.filledFrom = filled; out.differs = differs;
  return out;
}

function crCell(v) { return String(v == null || v === "" ? "-" : v).replace(/\s+/g, " ").replace(/\|/g, "/"); }

// The metadata file kept in the Contract Folder next to the files: plain text
// (Markdown) that opens in SharePoint. savedAs: { name: name in the folder }.
function crIndexText(ext, recordName, savedAs) {
  var names = savedAs || {}, out = ["# Contract files: " + crCell(recordName), "", "Written by the Setty PMS on " + String(ext.savedAt || "").slice(0, 10) + " from the contract extractor. Read by pattern matching: check anything that matters in the file itself.", ""];
  [["Contract number", ext.contractNumber], ["Contract date", ext.contractDate], ["Contract expiration", ext.contractExpiration], ["Prime's project number", ext.primeProjectNumber], ["Client / Prime", ext.client], ["Project", ext.project]]
    .forEach(function (x) { if (x[1]) out.push("- " + x[0] + ": " + crCell(x[1])); });
  out.push("", "| File | What it is | Pages | Read | Date | Expiration | Number | Clauses flagged | Rate tables |", "|---|---|---|---|---|---|---|---|---|");
  (ext.files || []).forEach(function (f) {
    out.push("| " + [names[f.name] || f.name, f.kind + (f.main ? " (main)" : ""), f.pages || "", f.read ? "yes" + (f.note ? ", " + f.note : "") : "no: " + (f.note || "not a PDF"),
      f.contractDate, f.contractExpiration, f.contractNumber, f.read ? String(f.clauses) : "", f.read ? String(f.rateTables) : ""].map(crCell).join(" | ") + " |");
  });
  if ((ext.filledFrom || []).length) {
    out.push("", "## Taken from an attachment because the contract did not say", "");
    ext.filledFrom.forEach(function (x) { out.push("- " + x.label + ": " + crCell(x.value) + " (" + crCell(x.file) + ")"); });
  }
  if ((ext.differs || []).length) {
    out.push("", "## An attachment says something different", "");
    ext.differs.forEach(function (x) { out.push("- " + x.label + ": " + crCell(x.file) + " says " + crCell(x.value) + "; kept " + crCell(x.kept)); });
  }
  if ((ext.contacts || []).length) {
    out.push("", "## People named", "");
    ext.contacts.forEach(function (c) { out.push("- " + [c.name, c.title, c.email, c.phone].filter(Boolean).map(crCell).join(", ") + " (" + crCell(c.file || ext.fileName) + (c.page ? ", p. " + c.page : "") + ")"); });
  }
  if ((ext.flags || []).length) {
    out.push("", "## Clauses flagged", "");
    ext.flags.forEach(function (f) { out.push("- " + crCell(f.label) + (f.value ? ": " + crCell(f.value) : "") + " (" + [f.sectionLabel, f.pageNumber ? "p. " + f.pageNumber : ""].filter(Boolean).map(crCell).join(", ") + ")"); });
  }
  return out.join("\n") + "\n";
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

var ContractReview = { VERSION: CONTRACT_REVIEW_VERSION, findRates: crFindRates, times: crTimes, note: crNote, findContacts: crFindContacts, newContacts: crNewContacts, firmFor: crFirmFor, KINDS: CR_KINDS, kindOf: crKindOf, mainOf: crMainOf, merge: crMerge, indexText: crIndexText, slim: crSlim, list: crList, add: crAdd };
if (typeof window !== "undefined") window.ContractReview = ContractReview;
if (typeof module !== "undefined" && module.exports) module.exports = ContractReview;
