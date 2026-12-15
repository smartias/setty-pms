// Tests for the QA Reviews tab's punch-list helpers in SettyPMS.html: folding
// discipline spellings, inferring a discipline for older rows from their
// sheets, grouping in working order, and picking the review a person's checks
// key to.
//
//   node --test qaPunchList.test.mjs
//
// The helpers are EVALUATED from the shipped source (they are plain script in
// a JSX block and use no JSX), so this cannot drift from the page.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const start = html.indexOf("const QA_DISCIPLINES = [");
const end = html.indexOf("function QAChip(");
assert.ok(start > 0 && end > start, "punch-list helpers not found in SettyPMS.html");
// The email builder reads two lookups defined just above the helpers.
const QA_EXTERNAL_SRC_COPY = 'const QA_EXTERNAL_SRC = { drchecks: "Dr.Checks", owner: "Owner", architect: "Architect", agency: "Agency" };\n';
assert.ok(html.includes(QA_EXTERNAL_SRC_COPY.trim()), "QA_EXTERNAL_SRC changed in SettyPMS.html");
// qaPickCommentLogEmail matches names with qaCommentLogKey, defined above them too.
const QA_LOG_KEY_COPY = 'const qaCommentLogKey = (n) => String(n || "").toLowerCase().replace(/\\.[a-z0-9]{2,5}$/i, "").replace(/[\\s_.\\-]+/g, " ").trim();\n';
assert.ok(html.includes(QA_LOG_KEY_COPY.trim()), "qaCommentLogKey changed in SettyPMS.html");
const api = new Function(QA_EXTERNAL_SRC_COPY + QA_LOG_KEY_COPY + html.slice(start, end) +
  "\nreturn { QA_DISCIPLINES, QA_DISCIPLINE_NONE, QA_DISCIPLINE_ALIASES, qaNormalizeDiscipline, qaDisciplineFromSheets, qaFindingDiscipline, qaGroupByDiscipline, qaIsSetReview, qaIsCaFinding, qaSheetKey, qaIssueReadiness, qaPunchListEmailHtml, qaKeyFirst, QA_KEY_REASONS, qaCommentBatches, qaRegisterReadyLogs, qaRegisterLogs, qaResponseRegisterRows, qaDraftResponsesEmailHtml, qaPickCommentLogFile, qaPickCommentLogEmail };")();

test("discipline spellings fold to one name", () => {
  assert.equal(api.qaNormalizeDiscipline(" m "), "Mechanical");
  assert.equal(api.qaNormalizeDiscipline("FP"), "Fire Protection");
  assert.equal(api.qaNormalizeDiscipline("fire  alarm"), "Fire Alarm");
  assert.equal(api.qaNormalizeDiscipline("Landscape"), "Landscape"); // prime jobs: kept as typed
  assert.equal(api.qaNormalizeDiscipline(null), "");
});

test("a discipline is inferred from sheet prefixes only when they agree", () => {
  assert.equal(api.qaDisciplineFromSheets(["M-601 Rev 3", "M201"]), "Mechanical");
  assert.equal(api.qaDisciplineFromSheets(["FP-101"]), "Fire Protection");
  assert.equal(api.qaDisciplineFromSheets(["FA100 Rev 2"]), "Fire Alarm");
  assert.equal(api.qaDisciplineFromSheets(["M-601", "E-610 Rev 2"]), "Multi-discipline");
  assert.equal(api.qaDisciplineFromSheets(["A-101", "S-201"]), ""); // not ours to guess
  assert.equal(api.qaDisciplineFromSheets(["General notes"]), "");
  assert.equal(api.qaDisciplineFromSheets(null), "");
});

test("a recorded discipline beats the inference, and the inference is labelled", () => {
  assert.deepEqual(api.qaFindingDiscipline({ discipline: "e", sheets: ["M-601"] }), { name: "Electrical", inferred: false });
  assert.deepEqual(api.qaFindingDiscipline({ sheets: ["P-301"] }), { name: "Plumbing", inferred: true });
  assert.deepEqual(api.qaFindingDiscipline({}), { name: api.QA_DISCIPLINE_NONE, inferred: false });
});

test("groups come in working order and keep the rows' order", () => {
  const rows = [
    { id: 1, sheets: [] }, { id: 2, discipline: "Structural" }, { id: 3, discipline: "PM / Project" },
    { id: 4, discipline: "Electrical" }, { id: 5, discipline: "Mechanical" }, { id: 6, discipline: "Electrical" },
    { id: 7, discipline: "Architectural" },
  ];
  const g = api.qaGroupByDiscipline(rows);
  assert.deepEqual(g.map(x => x.name), ["Mechanical", "Electrical", "PM / Project", "Architectural", "Structural", api.QA_DISCIPLINE_NONE]);
  assert.deepEqual(g[1].rows.map(r => r.id), [4, 6]);
  assert.deepEqual(api.qaGroupByDiscipline([]), []);
});

test("a comment-log ingest or a submittal/RFI review is not a review of the set", () => {
  const reviews = [{ id: 3, kind: "comment-log" }, { id: 2, kind: "ca-review" }, { id: 1, kind: "review" }];
  assert.equal(reviews.find(api.qaIsSetReview).id, 1);
  assert.equal(api.qaIsSetReview({ kind: "backcheck" }), true);
  assert.equal(api.qaIsSetReview(null), false);
});

// Issue readiness: QA runs a few days before a set goes out.
const F = (o) => ({ status: "open", severity: "polish", source: "qa", sheets: [], created_at: "2026-11-10T12:00:00+00:00", ...o });
const review = { id: 10, kind: "review", set_name: "100% CD QAQC", run_at: "2026-11-10T12:00:00+00:00" };

test("sheet keys match the connector's", () => {
  for (const sh of ["M-601 Rev 3", "M601", "m 601", "M.601 (Bulletin #2)"]) assert.equal(api.qaSheetKey(sh), "m601", sh);
  assert.equal(api.qaSheetKey("E101.00 Rev 4"), "e101");
  assert.equal(api.qaSheetKey("General notes"), "");
  const ts = readFileSync(new URL("./supabase/functions/pms-mcp/qaLedgerMatch.ts", import.meta.url), "utf8");
  const page = html.match(/function qaSheetKey\(ref\) \{\n  const m = (\/.+\/)\.exec/)[1];
  assert.ok(ts.includes("const m = " + page + ".exec"), "qaSheetKey's pattern drifted from sheetKey in qaLedgerMatch.ts");
});

test("before issue: the review is newer than the last issue, high-consequence items counted apart", () => {
  const findings = [F({ id: 1, severity: "life-safety" }), F({ id: 2, severity: "cost", assignee: "Mo" }), F({ id: 3 }),
    F({ id: 4, status: "closed" }), F({ id: 5, source: "owner", severity: "agency", status: "ready_to_backcheck" })];
  const r = api.qaIssueReadiness(findings, [review], [{ set: "DD Submission", at: "2026-09-01T12:00:00+00:00" }], []);
  assert.equal(r.phase, "pre");
  assert.deepEqual(r.open, { total: 4, high: 3 });
  assert.equal(r.unanswered, 1);
  assert.equal(r.awaitingClose, 1);
  assert.equal(r.unassigned, 3);
  // Nothing ever issued is still "before issue".
  assert.equal(api.qaIssueReadiness(findings, [review], [], []).phase, "pre");
});

test("after issue: what was open when it went out, narrowed to the sheets in that issue", () => {
  const issue = { set: "100% CD Submission", at: "2026-11-13T15:00:00+00:00" };
  const findings = [
    F({ id: 1, severity: "life-safety", sheets: ["M-201 Rev 2"] }),                                   // open then, open now, on an issued sheet
    F({ id: 2, severity: "cost", sheets: ["E-610"], status: "closed", status_at: "2026-11-14T09:00:00+00:00" }), // closed AFTER issue
    F({ id: 3, sheets: ["E-001"], status: "closed", status_at: "2026-11-12T09:00:00+00:00" }),          // closed before issue
    F({ id: 4, sheets: ["P-301"] }),                                                                   // open, sheet not in this issue
    F({ id: 5, created_at: "2026-11-15T09:00:00+00:00", severity: "agency" }),                          // raised after issue
  ];
  const r = api.qaIssueReadiness(findings, [review], [issue], ["M201", "E-610", "E-001"]);
  assert.equal(r.phase, "post");
  assert.equal(r.reviewedBeforeIssue, true);
  assert.deepEqual(r.openAtIssue, { total: 3, high: 2 });
  assert.deepEqual(r.stillOpen, { total: 2, high: 1 });
  assert.deepEqual(r.onIssuedSheets, { total: 2, high: 2 });
  assert.deepEqual(r.onIssuedSheetsStillOpen, { total: 1, high: 1 });
  // No sheet list on the register entry: not narrowed, and says so with null.
  assert.equal(api.qaIssueReadiness(findings, [review], [issue], []).onIssuedSheets, null);
});

test("a comment-log ingest is not a review of the drawings, and no review at all is reported as such", () => {
  const issue = { set: "Bulletin #1", at: "2026-11-13T15:00:00+00:00" };
  const log = { id: 11, kind: "comment-log", run_at: "2026-11-12T12:00:00+00:00" };
  const r = api.qaIssueReadiness([F({ id: 1 })], [log], [issue], []);
  assert.equal(r.phase, "post");
  assert.equal(r.reviewedBeforeIssue, false);
  assert.equal(api.qaIssueReadiness([], [], [], []).phase, "none");
});

test("RFI and submittal flags are construction administration, not QA", () => {
  assert.equal(api.qaIsCaFinding({ source: "rfi" }), true);
  assert.equal(api.qaIsCaFinding({ source: "submittal" }), true);
  for (const source of ["qa", "ripple", "owner", "agency", "architect", "drchecks", "other"]) assert.equal(api.qaIsCaFinding({ source }), false, source);
  // The punch list, its export and issue readiness are built from the design-phase rows only.
  assert.ok(html.includes("const openRows = qaFindings.filter("));
  assert.ok(html.includes("qaIssueReadiness(qaFindings, reviews, issuedSets, issueSheets)"));
  // They are not listed on the QA tab at all (removed 2026-11-16 at the QA lead's
  // request): they are worked in the RFIs and Submittals tabs, and a second list
  // here read as open QA items.
  assert.ok(!html.includes("Not QA items."));
  assert.ok(!html.includes("flags from RFI and submittal reviews"));
});

test("the send-to-team email lists the punch list by discipline and escapes what it prints", () => {
  const groups = [
    { name: "Electrical", rows: [
      { id: 7, severity: "cost", title: "Breaker <20A> vs MCA 24 & MOCP 30", sheets: ["E-601", "E-603"], action: "Change the breaker", assignee: "Dana E" },
      { id: 9, severity: "agency", source: "owner", external_ref: "14", title: "Provide fault current letter", sheets: [] },
    ] },
    { name: "Mechanical", rows: [{ id: 3, severity: "polish", title: "Legend", sheets: ["M-103"] }] },
  ];
  const out = api.qaPunchListEmailHtml({ projectLabel: "TEST1.00 - Demo", groups, setName: "100% CD", reviewDate: "2026-11-10",
    tabUrl: "https://pms.example/SettyPMS.html#project:p1", reportUrl: "javascript:alert(1)", filterNote: "This list is filtered: Electrical." });
  assert.ok(out.includes("3 open items, 2 of them life-safety, agency or cost."));
  assert.ok(out.indexOf("Electrical (2)") < out.indexOf("Mechanical (1)"));
  assert.ok(out.includes("Breaker &lt;20A&gt; vs MCA 24 &amp; MOCP 30") && !out.includes("<20A>"));
  assert.ok(out.includes("Owner comment #14"));
  assert.ok(out.includes("E-601, E-603") && out.includes("Dana E"));
  assert.ok(out.includes('href="https://pms.example/SettyPMS.html#project:p1"'));
  // Only https links are written; anything else is left out.
  assert.ok(!out.includes("javascript:") && !out.includes("filed here"));
  assert.ok(out.includes("Not for the client or the contractor."));
  // The button drafts; it never sends.
  assert.ok(html.includes("const msg = await createOutlookDraft({ subject: \"QA punch list - \""));
});

test("issue readiness stays internal", () => {
  assert.ok(html.includes("Internal - not shown on transmittals or to the client"));
  const transmittal = readFileSync(new URL("./transmittal.html", import.meta.url), "utf8");
  assert.ok(!/pms_qa_findings|pms_qa_reviews|qaIssueReadiness/.test(transmittal), "QA data reached the transmittal page");
});

test("the page and the connector fold disciplines the same way", () => {
  const ts = readFileSync(new URL("./supabase/functions/pms-mcp/index.ts", import.meta.url), "utf8");
  const body = ts.match(/const QA_DISCIPLINE_ALIASES: Record<string, string> = \{([\s\S]*?)\n\};/)[1];
  const fromTs = Object.fromEntries([...body.matchAll(/(?:"([^"]+)"|([a-z]+)):\s*"([^"]+)"/g)].map(m => [m[1] ?? m[2], m[3]]));
  assert.deepEqual(fromTs, { ...api.QA_DISCIPLINE_ALIASES });
});

test("the tab keeps its guard rails", () => {
  // Rows are rendered by function call so the inline editor keeps focus.
  assert.ok(html.includes("g.rows.map(f => renderFinding(f))"));
  assert.ok(!html.includes("<FindingRow"));
  // No browser prompts left in the ledger view for notes, responses or paths.
  const view = html.slice(html.indexOf("function ProjectQAReviewsView("), html.indexOf("function ProjectChecklistsView("));
  assert.ok(!view.includes("window.prompt("), "the QA Reviews tab went back to window.prompt");
  // The picker is not gated on an issued set existing.
  assert.ok(!view.includes("{issuedSets.length > 0 && (\n          <select"));
  assert.ok(view.includes('sheetRefRpc("pms_qa_finding_set_assignment"'));
});

test("one button runs the review; it finds the sets and back-checks first", () => {
  // Per Sara (2026-12-03): no set picker and no separate back-check button.
  const page = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8");
  const view = page.slice(page.indexOf("function ProjectQAReviewsView("), page.indexOf("function ProjectChecklistsView("));
  assert.ok(!/backcheckUrl|Back-check open items|aria-label="Set to review"|Other folder&hellip;/.test(view), "the picker or the back-check button came back");
  assert.match(view, /\{"🤖"\} Run QA Review/);
  const m = /const reviewUrl = [\s\S]*?\]\.join/.exec(view);
  assert.ok(m, "reviewUrl is built");
  assert.match(m[0], /find_latest_drawing_sets/);
  assert.match(m[0], /back-check against those sets every open item/);
  assert.match(m[0], /ready_to_backcheck/);
  assert.match(m[0], /Never close one yourself/);
});

test("review buttons: Resolved - ready for back-check, then Close once a back-check confirms it; Dismiss stays", () => {
  // Per Sara (2026-12-03): no 'Mark as fixed (needs confirm)', no 'Resolved - close' straight from open.
  const page = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8");
  const view = page.slice(page.indexOf("function ProjectQAReviewsView("), page.indexOf("function ProjectChecklistsView("));
  assert.match(view, /f\.status === "open" && <Btn[^>]*onClick=\{\(\) => openStatusEditor\(f, "ready_to_backcheck"\)\}>Resolved - ready for back-check</);
  assert.match(view, /backchecked && <Btn[^>]*onClick=\{\(\) => openStatusEditor\(f, "closed"\)\}>\{"\\u2713"\} Close</);
  assert.match(view, /const backchecked = f\.status === "ready_to_backcheck" && autoNote;/, "Close needs the back-check's evidence");
  assert.match(view, /isOpen && <Btn[^\n]{0,300}?openStatusEditor\(f, "dismissed"\)\}>Dismiss</);
  for (const gone of ["Mark as fixed (needs confirm)", "Resolved - close", "Confirm fixed &amp; close", "Not fixed - keep open", ">Ready to backcheck<"]) {
    assert.ok(!view.includes(gone), "old button came back: " + gone);
  }
  // Two sections above the discipline groups.
  assert.match(view, /Back-checked: picked up - close out \(\{toClose\.length\}\)/);
  // The waiting section's name must not echo the button's (Sara, 2026-12-03).
  assert.match(view, /\{"\\u23f3"\} Waiting for back-check \(\{toBackcheck\.length\}\)/);
  assert.ok(!view.includes("Resolved - waiting for back-check"), "the section name echoes the button again");
  // The review back-checks the rows the team marked resolved, and puts back the ones not picked up.
  const m = /const reviewUrl = [\s\S]*?\]\.join/.exec(view);
  assert.match(m[0], /Resolved - ready for back-check/);
  assert.match(m[0], /goes back to open/);
});

test("key items sort first and keep their order otherwise", () => {
  const rows = [{ id: 1 }, { id: 2, key_item: true }, { id: 3 }, { id: 4, key_item: true }];
  assert.deepEqual(rows.slice().sort(api.qaKeyFirst).map(r => r.id), [2, 4, 1, 3]);
  assert.deepEqual(api.QA_KEY_REASONS, ["recurring", "clear miss", "high consequence"]);
});

test("the team email puts key items in bold with the reason", () => {
  const out = api.qaPunchListEmailHtml({
    projectLabel: "TEST1.00 - Demo", setName: "100% CD", reviewDate: "2026-11-10", tabUrl: "https://x/#project:p1",
    groups: [{ name: "Electrical", rows: [
      { id: 7, title: "Breaker <20A> vs MOCP 30", severity: "cost", sheets: ["E-601"], key_item: true, key_reason: "clear miss" },
      { id: 8, title: "Legend symbol", severity: "polish", sheets: ["E-001"] },
    ] }],
  });
  assert.match(out, /<b>KEY ITEM \(clear miss\): Breaker &lt;20A&gt; vs MOCP 30<\/b>/);
  assert.ok(!/<b>[^<]*Legend symbol/.test(out), "an ordinary row is not bold");
});

test("the team email lists key items in their own block at the top", () => {
  const groups = [
    { name: "Mechanical", rows: [{ id: 3, title: "Duct size", severity: "polish", sheets: ["M-101"] }] },
    { name: "Electrical", rows: [
      { id: 7, title: "Breaker <20A> vs MOCP 30", severity: "cost", sheets: ["E-601", "E-602"], key_item: true, key_reason: "clear miss" },
      { id: 8, title: "Legend symbol", severity: "polish", sheets: ["E-001"] },
    ] },
  ];
  const out = api.qaPunchListEmailHtml({ projectLabel: "TEST1.00 - Demo", groups,
    narratives: [{ setName: "100% CD", date: "2026-11-10", text: "Cooling: two chillers serve the building." }] });
  assert.match(out, /<b>1 key item<\/b>, listed first\./);
  const block = out.indexOf("Key items (1)");
  assert.ok(block > 0, "the block is there");
  assert.ok(block < out.indexOf("Mechanical (1)"), "ahead of the discipline tables");
  const narr = out.indexOf("Design as read");
  assert.ok(narr < 0 || block < narr, "ahead of the narrative");
  const rowAt = out.indexOf("<b>Breaker &lt;20A&gt; vs MOCP 30</b>");
  assert.ok(rowAt > block && rowAt < out.indexOf("Mechanical (1)"), "its row names the item, escaped");
  assert.match(out.slice(block, out.indexOf("Mechanical (1)")), />Electrical<.*>clear miss<.*>E-601, E-602</s);
  // Still bold in its own discipline table.
  assert.match(out, /<b>KEY ITEM \(clear miss\): Breaker &lt;20A&gt; vs MOCP 30<\/b>/);
  const none = api.qaPunchListEmailHtml({ projectLabel: "x", groups: [groups[0]] });
  assert.ok(!/Key items|key item/.test(none), "no block and no count without key items");
});

test("the tab marks key items through the RPC and shows them in bold", () => {
  const page = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8");
  assert.match(page, /sheetRefRpc\("pms_qa_finding_set_key", \{ p_id: f\.id, p_key: !!key/);
  assert.match(page, /fontWeight: f\.key_item \? 700 : 400/);
  assert.match(page, /\.sort\(qaKeyFirst\)/);
  const mig = readFileSync(new URL("./supabase/migrations/20261116200000_qa_findings_key_item.sql", import.meta.url), "utf8");
  assert.match(mig, /add column if not exists key_item\s+boolean not null default false/);
  assert.match(mig, /function public\.pms_qa_finding_set_key\(p_id bigint, p_key boolean, p_reason text\)/);
  const src = readFileSync(new URL("./supabase/functions/pms-mcp/index.ts", import.meta.url), "utf8");
  assert.match(src, /mcp\.tool\("mark_qa_key_item"/);
  assert.match(src, /keyItem: z\.boolean\(\)\.optional\(\)/);
});

test("the team email carries the missing-backgrounds warning before the list", () => {
  const groups = [{ name: "Electrical", rows: [{ id: 7, title: "Breaker vs MOCP", severity: "cost", sheets: ["E-601"] }] }];
  const out = api.qaPunchListEmailHtml({
    projectLabel: "TEST1.00 - Demo", setName: "100% CD", reviewDate: "2026-11-10", groups,
    backgroundGaps: [
      { key: "arch", label: "Architectural", what: "plans, RCPs", stale: false, items: ["qa-080", "qa-081"] },
      { key: "struct", label: "Structural", what: "framing <plans>", stale: false, items: ["qa-613", "qa-080"] },
      { key: "ls", label: "Life safety plan", what: "life safety plan", stale: true, items: [] },
    ],
  });
  assert.match(out, /&#9888; NOT CHECKED AGAINST: Architectural, Structural<\/p>/);
  assert.match(out, /&#9888; CHECKED AGAINST OUT-OF-DATE: Life safety plan<\/p>/);
  assert.match(out, /so 3 checklist items could not be checked\. Nothing in this review says those items are clean\./);
  assert.match(out, /<b>Structural<\/b> - ask for: framing &lt;plans&gt;/);
  assert.match(out, /2 items: qa-613, qa-080/);
  assert.ok(out.indexOf("NOT CHECKED AGAINST") < out.indexOf("Breaker vs MOCP"), "the warning comes before the list");
  // No gaps, no warning.
  const plain = api.qaPunchListEmailHtml({ projectLabel: "TEST1.00 - Demo", groups });
  assert.ok(!/NOT CHECKED AGAINST|OUT-OF-DATE/.test(plain));
  assert.ok(!/NOT CHECKED/.test(api.qaPunchListEmailHtml({ projectLabel: "x", groups, backgroundGaps: [null, {}] })));
  // The tab passes the newest review's gaps to the email.
  const page = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8");
  assert.match(page, /backgroundGaps: latest && typeof qaBackgroundGaps === "function" \? qaBackgroundGaps\(latest\.checklist_results, latest\.coverage\) : \[\]/);
});

test("reviewer comments have one button that takes logs in and drafts responses; no ingest banner", () => {
  // Per Sara (2026-12-03): the separate "Ingest with Claude" banner was confusing.
  const page = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8");
  const view = page.slice(page.indexOf("function ProjectQAReviewsView("), page.indexOf("function ProjectChecklistsView("));
  assert.ok(!/ingestUrl|Ingest with Claude|Not yet in the ledger:/.test(view), "the ingest banner came back");
  assert.match(view, /Respond to reviewer comments/);
  assert.match(view, /\(awaitingResponse > 0 \|\| pendingLogs\.length > 0\) && \(/, "shown when logs are waiting, even with no open comment yet");
  const m = /const responsesUrl = [\s\S]*?\]\.join/.exec(view);
  assert.ok(m, "responsesUrl is built");
  assert.match(m[0], /kind:'comment-log'/);
  assert.match(m[0], /office drive/);
  assert.match(m[0], /save_comment_responses/);
  assert.match(m[0], /do not stop to ask/);
  // Drafting stops at the drafts: the register is built once, from accepted responses (step 3).
  assert.match(m[0], /do NOT build or file a Comments & Responses register now/);
  assert.ok(!/file it with file_qa_report/.test(m[0]), "the Respond prompt files a register again");
});

test("reviewer comments are offered batch by batch: each log, the rest, and logs not taken in", () => {
  const reviews = [
    { id: 90, kind: "comment-log", source_doc: "CD Comments - DDC.xlsx", run_at: "2026-11-20T10:00:00Z" },
    { id: 80, kind: "comment-log", source_doc: "DD Comments - DDC.xlsx", run_at: "2026-08-01T10:00:00Z" },
    { id: 70, kind: "comment-log", source_doc: "SD Comments.pdf", run_at: "2026-05-01T10:00:00Z" },
    { id: 60, kind: "review", set_name: "100% CD" },
  ];
  const rows = [
    { id: 1, source: "owner", review_id: 90 }, { id: 2, source: "owner", review_id: 90 },
    { id: 3, source: "agency", review_id: 80 }, { id: 4, source: "agency", review_id: 80, response: "Done." },
    { id: 5, source: "owner", review_id: 70, response: "Will comply." },
    { id: 6, source: "architect", review_id: 60 },
    { id: 7, source: "qa", review_id: 60 },
  ];
  const b = JSON.parse(JSON.stringify(api.qaCommentBatches(reviews, rows, [{ attachment: "PRB comments 12-01.xlsx", date: "2026-12-01" }])));
  assert.deepEqual(b.map((x) => x.value), ["log:90", "log:80", "other", "new:0"]);
  assert.deepEqual(b.map((x) => x.count), [2, 1, 1, null]);
  assert.equal(b[0].label, "CD Comments - DDC.xlsx (2026-11-20)");
  assert.match(b[3].label, /^New, not taken in yet: PRB comments 12-01\.xlsx/);
  // A fully answered log and internal findings are not offered.
  assert.ok(!b.some((x) => x.reviewId === 70));
  assert.deepEqual(JSON.parse(JSON.stringify(api.qaCommentBatches([], [], []))), []);
  // The prompt narrows to the chosen batch.
  const page = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8");
  assert.match(page, /Answer ONLY the comments from " \+ batch\.label/);
  assert.match(page, /aria-label="Which reviewer comments to respond to"/);
  assert.match(page, /commentBatches\.length > 1 && \(/, "the selector shows only when there is a choice");
});

test("the register button appears once every comment of a log has an accepted response, and uses those responses", () => {
  const now = Date.parse("2026-12-03T12:00:00Z");
  const reviews = [
    { id: 90, kind: "comment-log", source_doc: "CD Comments.xlsx", run_at: "2026-11-20T10:00:00Z" },
    { id: 80, kind: "comment-log", source_doc: "DD Comments.xlsx", run_at: "2026-10-01T10:00:00Z" },
    { id: 50, kind: "comment-log", source_doc: "SD Comments.xlsx", run_at: "2026-02-01T10:00:00Z" },
  ];
  const rows = [
    { review_id: 90, source: "owner", response: "Will comply." }, { review_id: 90, source: "owner", response: "Revised.", status: "closed" },
    { review_id: 80, source: "agency", response: "Done." }, { review_id: 80, source: "agency", ai_response: { responseText: "draft" } },
    { review_id: 50, source: "owner", response: "Ok." },
  ];
  const ready = JSON.parse(JSON.stringify(api.qaRegisterReadyLogs(reviews, rows, 120, now)));
  assert.deepEqual(ready.map((x) => x.reviewId), [90], "DD has a comment with only a draft; SD is older than 120 days");
  assert.equal(ready[0].count, 2);
  const page = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8");
  const view = page.slice(page.indexOf("function ProjectQAReviewsView("), page.indexOf("function ProjectChecklistsView("));
  const m = /const registerUrl = [\s\S]*?\]\.join/.exec(view);
  assert.ok(m, "registerUrl is built");
  assert.match(m[0], /ACCEPTED response/);
  assert.match(m[0], /never Claude's draft/);
  assert.match(m[0], /no DRAFT marking/);
  assert.match(view, /Build response register/);
  assert.match(view, /<b>Reviewer comments:<\/b> <b>\{"\\u2460"\} Respond<\/b> drafts an answer on each/, "the tab says what to do, step by step");
  assert.match(view, /<b>QA items:<\/b> Run QA Review/);
});

test("the punch list filters by source: reviewer comments, unanswered ones, internal findings, or one comment log", () => {
  const page = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8");
  const view = page.slice(page.indexOf("function ProjectQAReviewsView("), page.indexOf("function ProjectChecklistsView("));
  assert.match(view, /aria-label="Filter by source: reviewer comments or internal findings"/);
  for (const v of ["__external__", "__unanswered__", "__internal__"]) assert.ok(view.includes('value="' + v + '"'), v + " option missing");
  assert.match(view, /fSrc\.startsWith\("log:"\) \? String\(f\.review_id\) === fSrc\.slice\(4\)/);
  // The filter is named in the email and the export, and Clear resets it.
  assert.match(view, /const filterParts = \[[^\]]*srcLabel\]/);
  assert.match(view, /"This list is filtered: " \+ filterParts\.join/);
  assert.match(view, /setFWho\(""\); setFSrc\(""\); \}\}>Clear/);
});

test("the response register export uses accepted responses only, in the reviewer's numbering, with no internal columns", () => {
  const review = { id: 90, kind: "comment-log", source_doc: "CD Comments.xlsx" };
  const rows = [
    { id: 5, review_id: 90, source: "owner", external_ref: "10", title: "Add VFD", sheets: ["M-101"], response: " Added on M-101 rev 2. ", response_disposition: "comply", severity: "cost", assignee: "x@setty.com", ai_response: { responseText: "draft" } },
    { id: 3, review_id: 90, source: "agency", external_ref: "2", title: "Egress", sheets: null, response: "No change.", response_disposition: "no-change" },
    { id: 4, review_id: 90, source: "qa", external_ref: "1", title: "internal", response: "x" },
    { id: 6, review_id: 91, source: "owner", external_ref: "1", title: "other log", response: "y" },
  ];
  const labels = { comply: "Comply", "no-change": "No change" };
  const reg = api.qaResponseRegisterRows(review, rows, labels);
  assert.deepEqual([...reg.headers], ["Comment #", "Reviewer", "Sheet / Section", "Comment", "Disposition", "Setty Response"]);
  assert.deepEqual(JSON.parse(JSON.stringify(reg.rows)), [
    ["2", "Agency", "", "Egress", "No change", "No change."],
    ["10", "Owner", "M-101", "Add VFD", "Comply", "Added on M-101 rev 2."],
  ], "numeric order (2 before 10); internal QA rows and other logs left out; never the draft");
  assert.equal(reg.missing, 0);
  const pending = api.qaResponseRegisterRows(review, [...rows, { id: 7, review_id: 90, source: "owner", external_ref: "11", title: "t", ai_response: { responseText: "draft" } }], labels);
  assert.equal(pending.missing, 1, "a comment with only Claude's draft counts as unanswered");
  const page = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8");
  const view = page.slice(page.indexOf("function ProjectQAReviewsView("), page.indexOf("function ProjectChecklistsView("));
  assert.match(view, /exportResponseRegister\("xlsx"\)/);
  assert.match(view, /exportResponseRegister\("pdf"\)/);
  assert.match(view, /if \(!draft && reg\.missing\)/, "the export refuses a log with unanswered comments");
});

test("the DRAFT register for the team shows accepted responses, else Claude's draft, with status and what to verify", () => {
  const review = { id: 90, kind: "comment-log", source_doc: "90% QAQC.pdf" };
  const rows = [
    { id: 1, review_id: 90, source: "architect", external_ref: "E002-6", title: "Pole footing", response: "Accepted text", response_disposition: "comply", ai_response: { responseText: "old draft", disposition: "clarify", needsVerify: "ignored once accepted" } },
    { id: 2, review_id: 90, source: "architect", external_ref: "E002-10", title: "Panel", ai_response: { responseText: "Draft text", disposition: "partial", needsVerify: "Confirm with DOT" } },
    { id: 3, review_id: 90, source: "architect", external_ref: "E002-2", title: "Nothing yet" },
  ];
  const reg = api.qaResponseRegisterRows(review, rows, { comply: "Comply", partial: "Partial" }, { draft: true });
  assert.deepEqual([...reg.headers], ["Comment #", "Reviewer", "Sheet / Section", "Comment", "Disposition", "Response", "Status", "Verify before it goes back"]);
  assert.deepEqual(JSON.parse(JSON.stringify(reg.rows)), [
    ["E002-2", "Architect", "", "Nothing yet", "", "", "No response yet", ""],
    ["E002-6", "Architect", "", "Pole footing", "Comply", "Accepted text", "Accepted", ""],
    ["E002-10", "Architect", "", "Panel", "Partial", "Draft text", "Claude draft", "Confirm with DOT"],
  ]);
  assert.equal(reg.missing, 1);
  const page = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8");
  const view = page.slice(page.indexOf("function ProjectQAReviewsView("), page.indexOf("function ProjectChecklistsView("));
  assert.match(view, /fSrc\.startsWith\("log:"\) && \(\s*<span[\s\S]*?exportResponseRegister\("xlsx", \{ draft: true, reviewId: fSrc\.slice\(4\) \}\)/, "draft buttons show when one comment log is picked in the filter");
  assert.match(view, /if \(!draft && reg\.missing\)/, "only the final register refuses unanswered comments");
});

test("the 'Send draft responses to team' email lists every comment with its draft and what to verify, and how to finish in the PMS", () => {
  const review = { id: 90, kind: "comment-log", source_doc: "90% QAQC.pdf" };
  const rows = [
    { id: 1, review_id: 90, source: "architect", external_ref: "E002-6", title: "Pole <footing>", sheets: ["E501.00"], ai_response: { responseText: "Will add\ndetail", disposition: "comply", needsVerify: "Confirm DOT & sealing" } },
    { id: 2, review_id: 90, source: "architect", external_ref: "E002-7", title: "Receptacle", response: "Done" },
    { id: 3, review_id: 90, source: "architect", external_ref: "E002-8", title: "Conduit" },
  ];
  const reg = api.qaResponseRegisterRows(review, rows, { comply: "Comply" }, { draft: true });
  const html = api.qaDraftResponsesEmailHtml({ projectLabel: "261208 - River Run", logName: "90% QAQC", headers: reg.headers, rows: reg.rows, tabUrl: "https://x.test/#project:1:tab:QA%20Reviews" });
  assert.match(html, /Not for the reviewer/);
  assert.match(html, /3 comments: 1 accepted, 1 Claude draft, 1 with no response yet\./);
  assert.match(html, /Pole &lt;footing&gt;/, "escaped");
  assert.match(html, /Will add<br>detail/, "line breaks kept");
  assert.match(html, /Confirm DOT &amp; sealing/);
  assert.match(html, /Receptacle/, "every comment is listed, not only those with a verify note");
  assert.match(html, /No response drafted yet/);
  assert.match(html, /<a href="https:\/\/x\.test\/#project:1:tab:QA%20Reviews">QA Reviews tab<\/a>/);
  assert.match(html, /Accept response<\/b>, or <b>Edit &amp; accept/);
  assert.match(html, /Responses Excel<\/b> and <b>[^<]*Responses PDF/, "names the buttons that issue the register to the client");
  const page = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8");
  const view = page.slice(page.indexOf("function ProjectQAReviewsView("), page.indexOf("function ProjectChecklistsView("));
  assert.match(view, /exportResponseRegister\("email", \{ draft: true, reviewId: fSrc\.slice\(4\) \}\)/);
  const branch = view.slice(view.indexOf('if (fmtKind === "email") {'), view.indexOf('if (fmtKind === "xlsx") {'));
  assert.ok(!/attachments\s*:|fileAttachment/.test(branch), "the team email carries no attachment");
});

test("a QA Reviews link can carry the comment log, which the punch list filter opens on", () => {
  const page = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const s = page.indexOf("function pmsParseTabLink(");
  const src = page.slice(s, page.indexOf("\n}\n", s) + 3);
  const parse = new Function(src + "; return pmsParseTabLink;")();
  assert.deepEqual(parse("project:0mjpk417:tab:QA%20Reviews:log:90"), { projectId: "0mjpk417", tab: "QA Reviews", log: "90" });
  assert.deepEqual(parse("project:0mjpk417:tab:QA%20Reviews"), { projectId: "0mjpk417", tab: "QA Reviews", log: "" }, "old links still work");
  assert.deepEqual(parse("project:p1:tab:Notes"), { projectId: "p1", tab: "Notes", log: "" });
  assert.equal(parse("project:p1:rfi:12"), null);
  assert.equal(parse("dashboard"), null);
  const view = page.slice(page.indexOf("function ProjectQAReviewsView("), page.indexOf("function ProjectChecklistsView("));
  assert.match(view, /const \[fSrc, setFSrc\] = React\.useState\(\(\) => \{[\s\S]*?window\.__pmsOpenQaLog[\s\S]*?return "log:" \+ ql\.reviewId;/);
  assert.match(view, /encodeURIComponent\("QA Reviews"\) \+ ":log:" \+ rv\.id \}\);\n\s*const msg = await createOutlookDraft/, "the team email links to its log");
  const stash = page.match(/pmsStashTabLink\(tl\)/g) || [];
  assert.equal(stash.length, 2, "both the first load and an already-open tab read the log");
});

test("the comment log is found in the folder of the filed email that brought it in", () => {
  const doc = "Pages from 261208-River Run PG_90%QAQC.pdf";
  const emails = [
    { email_date: "2026-12-01T10:00:00Z", sp_folder_url: "", attachment_names: [doc] },
    { email_date: "2026-12-14T21:59:13Z", sp_folder_url: "https://x.sharepoint.com/Emails/2026_12_14", attachment_names: ["Pages from 261208-River Run PG_90%QAQC.PDF"] },
    { email_date: "2026-12-10T10:00:00Z", sp_folder_url: "https://x.sharepoint.com/Emails/2026_12_10", attachment_names: ["other.pdf"] },
  ];
  assert.deepEqual(api.qaPickCommentLogEmail(emails, doc), { folderUrl: "https://x.sharepoint.com/Emails/2026_12_14", attachment: "Pages from 261208-River Run PG_90%QAQC.PDF", date: "2026-12-14" });
  assert.equal(api.qaPickCommentLogEmail(emails, "nothing.pdf"), null);
  assert.equal(api.qaPickCommentLogEmail(emails, ""), null);

  const kids = [
    { name: "email.html", file: {}, webUrl: "https://x/email.html" },
    { name: "Pages from 261208-River Run PG_90%QAQC.pdf", file: {}, webUrl: "https://x/log.pdf" },
    { name: "Pages from 261208-River Run PG_90%QAQC.pdf", folder: {}, webUrl: "https://x/folder" },
  ];
  assert.equal(api.qaPickCommentLogFile(kids, doc).webUrl, "https://x/log.pdf");
  // The Outlook pane saves "a:b?.pdf" as "a-b-.pdf".
  assert.equal(api.qaPickCommentLogFile([{ name: "SL Comments 12-11-26 a-b-.pdf", file: {}, webUrl: "https://x/sl.pdf" }], "SL Comments 12/11/26 a:b?.pdf").webUrl, "https://x/sl.pdf");
  assert.equal(api.qaPickCommentLogFile([{ name: doc, file: {}, webUrl: "javascript:alert(1)" }], doc), null);
});

test("the team email links the reviewer's file, else the email's folder, else the project folder", () => {
  const base = { projectLabel: "P", logName: "L.pdf", headers: ["Comment #", "Comment", "Response", "Status", "Verify before it goes back", "Sheet / Section", "Disposition", "Reviewer"], rows: [], tabUrl: "https://t", sourceDoc: "L.pdf" };
  let html = api.qaDraftResponsesEmailHtml({ ...base, sourceFile: { name: "L.pdf", url: "https://f/L.pdf", date: "2026-12-14" } });
  assert.match(html, /comments and markups:<\/b> <a href="https:\/\/f\/L\.pdf">L\.pdf<\/a> \(SharePoint, saved with the reviewer\u2019s email of 2026-12-14\)/);
  html = api.qaDraftResponsesEmailHtml({ ...base, emailFolder: { url: "https://f/Emails/x", date: "2026-12-14" }, folderUrl: "https://f/proj" });
  assert.match(html, /<a href="https:\/\/f\/Emails\/x">open the email\u2019s SharePoint folder<\/a>/);
  assert.ok(!html.includes("https://f/proj"));
  html = api.qaDraftResponsesEmailHtml({ ...base, folderUrl: "https://f/proj" });
  assert.match(html, /project\u2019s SharePoint folder/);
  html = api.qaDraftResponsesEmailHtml({ ...base });
  assert.ok(!html.includes("comments and markups"));
  // The markups line sits above the directions.
  html = api.qaDraftResponsesEmailHtml({ ...base, folderUrl: "https://f/proj" });
  assert.ok(html.indexOf("comments and markups") < html.indexOf("Send changes to the responses"));
});

test("before a log is ready, the Responses Excel / PDF buttons show greyed out with how many are accepted", () => {
  const now = Date.parse("2026-12-15T12:00:00Z");
  const reviews = [
    { id: 180, kind: "comment-log", source_doc: "River Run.pdf", run_at: "2026-12-14T22:10:00Z" },
    { id: 179, kind: "comment-log", source_doc: "SL Comments.pdf", run_at: "2026-12-14T22:09:00Z" },
    { id: 170, kind: "comment-log", source_doc: "Empty.pdf", run_at: "2026-12-10T10:00:00Z" },
  ];
  const rows = [
    { review_id: 180, source: "owner", response: "Will comply." },
    { review_id: 180, source: "owner", ai_response: { responseText: "draft" } },
    { review_id: 180, source: "owner" },
    { review_id: 180, source: undefined, response: "internal, not counted" },
    { review_id: 179, source: "agency", response: "Done.", status: "closed" },
  ];
  const all = JSON.parse(JSON.stringify(api.qaRegisterLogs(reviews, rows, 120, now)));
  assert.deepEqual(all.map(l => [l.reviewId, l.accepted, l.count, l.ready]), [[180, 1, 3, false], [179, 1, 1, true]], "a log with no comments is left out");
  assert.deepEqual(api.qaRegisterReadyLogs(reviews, rows, 120, now).map(l => l.reviewId), [179]);

  const page = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const view = page.slice(page.indexOf("function ProjectQAReviewsView("), page.indexOf("function ProjectChecklistsView("));
  assert.match(view, /const progressLogs = registerLog \? \[\] : qaRegisterLogs\(reviews, findings\)\.filter\(l => !l\.ready\);/, "only when no log is ready");
  assert.match(view, /progressLogs\.find\(l => fSrc === "log:" \+ l\.reviewId\) \|\| progressLogs\[0\]/, "follows the punch list's source filter");
  const block = view.slice(view.indexOf("{progressLog && ("), view.indexOf("{progressLog && (") + 1400);
  assert.match(block, /<Btn small variant="ghost" disabled>\{"\\u2b07"\} Responses Excel<\/Btn>/);
  assert.match(block, /<Btn small variant="ghost" disabled>\{"\\ud83d\\udda8"\} Responses PDF<\/Btn>/);
  assert.match(block, /\{progressLog\.accepted\} of \{progressLog\.count\} accepted/);
  assert.ok(!/onClick/.test(block), "the greyed-out buttons do nothing");
});
