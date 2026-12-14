// proposalDeliverables.js: the Scope tab's Deliverables table, read out of and
// written back into the Included box's HTML.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const SRC = readFileSync(new URL("./proposalDeliverables.js", import.meta.url), "utf8");
const sandbox = {};
vm.runInNewContext(SRC, sandbox);
const D = sandbox.ProposalDeliverables;
const plain = (x) => JSON.parse(JSON.stringify(x));

// The library clause as stamped into a box (tokens already filled).
const LIB_BLOCK = '<div data-clause="inc-deliverables" data-clause-v="3"><p>Setty will prepare mechanical, electrical, and plumbing (M/E/P) design documentation in electronic format for the following project phases:</p><ul>' +
  '<li data-phase="DD"><strong>Design Development / Design Manual (DD/DM):</strong> One (1) DD submission package.</li>' +
  '<li data-phase="CD"><strong>Construction Documents (CD):</strong> Two (2) M/E/P CD submission packages.</li>' +
  '<li data-phase="BS"><strong>Bid Phase:</strong> One (1) M/E/P bid package.</li></ul></div>';

const BOX = "<h3>1. Predesign Site Visit</h3><div data-clause=\"inc-predesign-visit\"><p>One visit.</p></div>" +
  "<h3>2. Preparation of Deliverables</h3>" + LIB_BLOCK +
  "<h3>3. Construction Administration Support</h3><div data-clause=\"inc-ca\"><p>CA.</p></div>";

test("reads the library clause as intro + one row per item", () => {
  const t = plain(D.readDeliverables(BOX));
  assert.equal(t.found, true);
  assert.equal(t.title, "Preparation of Deliverables");
  assert.match(t.intro, /^Setty will prepare mechanical/);
  assert.deepEqual(t.rows, [
    { phase: "DD", title: "Design Development / Design Manual (DD/DM)", body: "One (1) DD submission package." },
    { phase: "CD", title: "Construction Documents (CD)", body: "Two (2) M/E/P CD submission packages." },
    { phase: "BS", title: "Bid Phase", body: "One (1) M/E/P bid package." },
  ]);
});

test("a list pasted INSIDE a library item reads as its own rows, phase from each row's own name", () => {
  // The Gateway Estates shape: RFP milestones pasted into the DD item.
  const html = '<h3>7. Preparation of Deliverables</h3><div data-clause="inc-deliverables" data-clause-v="3"><p>Intro:</p><ul>' +
    '<li data-phase="DD"><!--StartFragment--><li><span style="font-size: 10pt;">Schematic Design (SD): One (1) SD package.</span></li>' +
    '<li><span>50% Design Submission: One (1) package.</span></li><!--EndFragment--></li>' +
    '<li data-phase="BS"><strong>Bid Phase:</strong> One (1) bid package.</li></ul></div>';
  const t = plain(D.readDeliverables(html));
  assert.deepEqual(t.rows.map((r) => [r.phase, r.title, r.body]), [
    ["SD", "Schematic Design (SD)", "One (1) SD package."],
    ["", "50% Design Submission", "One (1) package."],
    ["BS", "Bid Phase", "One (1) bid package."],
  ]);
});

test("the browser's un-nested shape (empty DD item, then siblings) reads the same; our own block never guesses", () => {
  const lib = '<div data-clause="inc-deliverables"><p>Intro:</p><ul><li data-phase="DD"></li>' +
    '<li><span>Final Construction Documents with Permit Approvals: One (1) set.</span></li>' +
    '<li>80% Design Submission: One (1) package.</li></ul></div>';
  assert.deepEqual(plain(D.readDeliverables(lib)).rows.map((r) => [r.phase, r.title]), [
    ["CD", "Final Construction Documents with Permit Approvals"],
    ["", "80% Design Submission"],
  ]);
  const own = '<div data-deliverables="1"><p>Intro:</p><ul><li><strong>Schematic Design:</strong> One.</li></ul></div>';
  assert.equal(plain(D.readDeliverables(own)).rows[0].phase, "", "an explicit 'Every phase' row stays that way");
});

test("plain 'Name: text' splits only on a short lead; a sentence with a colon stays whole", () => {
  const html = '<div data-deliverables="1"><p>Intro:</p><ul>' +
    '<li>95% Construction Documents: One (1) package.</li>' +
    '<li>Setty will prepare the documents listed in the request for proposal for these submissions: one per phase.</li>' +
    '<li>Note. Later: text</li></ul></div>';
  const t = plain(D.readDeliverables(html));
  assert.deepEqual(t.rows.map((r) => [r.phase, r.title, r.body]), [
    ["", "95% Construction Documents", "One (1) package."],
    ["", "", "Setty will prepare the documents listed in the request for proposal for these submissions: one per phase."],
    ["", "", "Note. Later: text"],
  ]);
});

test("a one-phase clause reads as one row titled by its heading", () => {
  const html = '<h3>4. Schematic Design Deliverables</h3><div data-clause="inc-deliv-sd" data-clause-v="1"><p>Setty will prepare one (1) SD submission.</p></div>';
  assert.deepEqual(plain(D.readDeliverables(html).rows), [{ phase: "SD", title: "Schematic Design", body: "Setty will prepare one (1) SD submission." }]);
});

test("write replaces the block in place, keeps the item number, round-trips", () => {
  const table = {
    title: "Preparation of Deliverables",
    intro: "Setty will prepare M/E/P design documentation for the following milestones:",
    rows: [
      { phase: "SD", title: "Schematic Design (SD)", body: "One (1) SD submission package." },
      { phase: "DD", title: "50% Design Submission", body: "One (1) M/E/P package & outline specs <draft>." },
      { phase: "", title: "", body: "   " },                       // blank row dropped
    ],
  };
  const out = D.writeDeliverables(BOX, table);
  assert.ok(!out.includes('data-clause="inc-deliverables"'), "library clause replaced");
  assert.ok(out.includes('<h3>2. Preparation of Deliverables</h3><div data-deliverables="1">'), "same item number, our block");
  assert.ok(out.includes('<li data-phase="DD"><strong>50% Design Submission:</strong> One (1) M/E/P package &amp; outline specs &lt;draft&gt;.</li>'), "escaped, phase-tagged");
  assert.ok(out.includes("<h3>3. Construction Administration Support</h3>"), "following items untouched");
  const back = plain(D.readDeliverables(out));
  assert.equal(back.intro, table.intro);
  assert.deepEqual(back.rows, [
    { phase: "SD", title: "Schematic Design (SD)", body: "One (1) SD submission package." },
    { phase: "DD", title: "50% Design Submission", body: "One (1) M/E/P package & outline specs <draft>." },
  ]);
  assert.equal(D.writeDeliverables(out, back), out, "writing what was read changes nothing");
});

test("extra deliverables clauses fold into the table and the items renumber", () => {
  const html = "<h3>1. Visit</h3><p>a</p><h3>2. Schematic Design Deliverables</h3><div data-clause=\"inc-deliv-sd\"><p>SD.</p></div>" +
    "<h3>3. Preparation of Deliverables</h3>" + LIB_BLOCK + "<h3>4. CA</h3><p>b</p>";
  const t = D.readDeliverables(html);
  assert.equal(t.rows.length, 4, "SD row + three library rows");
  const out = D.writeDeliverables(html, t);
  assert.equal((out.match(/data-deliverables/g) || []).length, 1, "one block");
  assert.ok(!/inc-deliv/.test(out), "both library clauses gone");
  assert.deepEqual(out.match(/<h3>\d+\. [^<]*/g), ["<h3>1. Visit", "<h3>2. Preparation of Deliverables", "<h3>3. CA"]);
});

test("no block yet: appended as the next numbered item; empty table removes the item", () => {
  const html = "<h3>1. Visit</h3><p>a</p><h3>2. CA</h3><p>b</p>";
  const out = D.writeDeliverables(html, { intro: "Intro:", rows: [{ phase: "SD", title: "SD", body: "One." }] });
  assert.ok(out.endsWith('<h3>3. Preparation of Deliverables</h3><div data-deliverables="1"><p>Intro:</p><ul><li data-phase="SD"><strong>SD:</strong> One.</li></ul></div>'));
  const gone = D.writeDeliverables(out, { rows: [] });
  assert.equal(gone, html);
  assert.equal(D.writeDeliverables(html, { rows: [] }), html, "nothing to remove: unchanged");
});

test("no block yet: a new item goes before Construction Administration and the items renumber", () => {
  const html = "<h3>1. Visit</h3><p>a</p><h3>2. Construction Administration</h3><p>b</p>";
  const out = D.writeDeliverables(html, { intro: "Intro:", rows: [{ phase: "", title: "Final", body: "One." }] });
  assert.equal(out, '<h3>1. Visit</h3><p>a</p><h3>2. Preparation of Deliverables</h3><div data-deliverables="1"><p>Intro:</p><ul><li><strong>Final:</strong> One.</li></ul></div><h3>3. Construction Administration</h3><p>b</p>');
});

test("libraryRows: filled clause rows for the carried phases, in schedule order", () => {
  const lib = [
    { clause_key: "inc-deliv-bid", sort: 5, title: "Bid Phase Deliverables", body_html: "<p>Bid {{DISCIPLINE_ABBR}}.</p>" },
    { clause_key: "inc-deliverables", sort: 1, title: "Preparation of Deliverables", body_html: LIB_BLOCK.replace(/^<div[^>]*>|<\/div>$/g, "") },
    { clause_key: "inc-deliv-sd", sort: 4, title: "Schematic Design Deliverables", body_html: "<p>SD {{DISCIPLINE_ABBR}}.</p>" },
    { clause_key: "inc-deliv-feasibility", sort: 2, title: "Feasibility Study Deliverables", body_html: "<p>Study.</p>" },
    { clause_key: "inc-ca", sort: 3, title: "CA", body_html: "<p>CA</p>" },
  ];
  const fill = (c) => c.body_html.replace(/\{\{DISCIPLINE_ABBR\}\}/g, "M/E/P");
  const r = plain(D.libraryRows(lib, new Set(["SD", "DD", "CD"]), fill));
  assert.match(r.intro, /^Setty will prepare/);
  assert.deepEqual(r.rows.map((x) => x.phase + "|" + x.title), ["SD|Schematic Design", "DD|Design Development / Design Manual (DD/DM)", "CD|Construction Documents (CD)"],
    "BS dropped (not carried), feasibility left to the clause panel");
  assert.equal(r.rows[0].body, "SD M/E/P.");
});

test("findDeliverablesBlocks ignores other clauses and nested matches", () => {
  const html = '<div data-clause="inc-ca"><p>x</p></div><div data-deliverables="1"><div data-clause="inc-deliv-sd"><p>y</p></div></div>';
  const b = D.findDeliverablesBlocks(html);
  assert.equal(b.length, 1);
  assert.equal(b[0].own, true);
  assert.equal(b[0].end, html.length);
});
