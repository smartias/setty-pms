// pursuitStage.js: where one pursuit stands in the proposal steps, for the
// Marketing Suite's pipeline table (SettyMarketing.html).
//
// The steps are the PMS's own (ProposalSteps in SettyPMS.html): Set up from
// the request, Scope, Fee, Finalize, Send. Nothing is stored for this: it is
// read off the slim row the page already loads. The row never carries the
// scope text (up to 240 KB a pursuit), only `scoped`, a yes/no the page gets
// from a second, id-only query.
//
// A plain <script src> (not a module), like greetingName.js, because the page
// is one classic script. Tests: pursuitStage.test.mjs. Bump
// PURSUIT_STAGE_VERSION and the ?v= in SettyMarketing.html together.
(function (root) {
  "use strict";
  var PURSUIT_STAGE_VERSION = "2026-12-27";

  // key, the step's number in the PMS strip, and the words the table shows.
  var PURSUIT_STAGES = [
    { key: "setup",    n: 1, label: "Set up from the request" },
    { key: "check",    n: 1, label: "Check Claude's read" },
    { key: "scope",    n: 2, label: "Scope" },
    { key: "fee",      n: 3, label: "Fee" },
    { key: "finalize", n: 4, label: "Finalize" },
    { key: "send",     n: 5, label: "Send" },
    { key: "sent",     n: 5, label: "Submitted" },
    { key: "closed",   n: 0, label: "Closed" },
  ];
  var BY_KEY = {};
  PURSUIT_STAGES.forEach(function (s) { BY_KEY[s.key] = s; });

  function num(v) { var n = parseFloat(v); return isFinite(n) ? n : 0; }

  // row: { status, lockedFee, manualFee, feeAsked, cost, scoped, finalized,
  //        intakeAt, intakeApplied, intakeDismissed, intakeType, intakeBudget,
  //        intakeQs }
  // Returns { key, n, label, attention, flags: [{ key, kind, text }] }.
  //   attention  a person has something waiting on this row now
  //   flags      kind "red" (the PMS red flag), "info" otherwise
  function pursuitStage(row) {
    var r = row || {};
    var hasIntake = !!r.intakeAt;
    var applied = !!r.intakeApplied;
    var waiting = hasIntake && !applied && !r.intakeDismissed;
    var priced = num(r.lockedFee) > 0 || num(r.manualFee) > 0;
    var feeLater = r.feeAsked === "no" && !priced;
    var key;
    if (r.status === "Lost" || r.status === "Cancelled") key = "closed";
    else if (r.status === "Proposal Submitted") key = "sent";
    else if (waiting) key = "check";
    else if (!hasIntake && !r.scoped && !priced) key = "setup";
    else if (!r.scoped) key = "scope";
    else if (!priced && !feeLater) key = "fee";
    else if (!r.finalized) key = "finalize";
    else key = "send";

    var flags = [];
    var open = key !== "closed";
    // Same rule as intakeRedFlags (proposalIntake.js): a read with no budget,
    // and no construction cost on the record either.
    if (open && hasIntake && num(r.intakeBudget) <= 0 && num(r.cost) <= 0) {
      flags.push({ key: "no-construction-budget", kind: "red", text: "No construction budget" });
    }
    if (open && feeLater) flags.push({ key: "fee-later", kind: "info", text: "Fee not asked for yet" });
    var qs = Array.isArray(r.intakeQs) ? r.intakeQs.length : 0;
    if (open && key !== "sent" && qs > 0) {
      flags.push({ key: "open-questions", kind: "info", text: qs + " open question" + (qs > 1 ? "s" : "") });
    }
    if (open && key !== "sent" && !hasIntake && key !== "setup") {
      flags.push({ key: "no-read", kind: "info", text: "Request not read by Claude" });
    }
    var st = BY_KEY[key];
    return { key: key, n: st.n, label: st.label, attention: key === "check", flags: flags };
  }

  root.PURSUIT_STAGE_VERSION = PURSUIT_STAGE_VERSION;
  root.PURSUIT_STAGES = PURSUIT_STAGES;
  root.pursuitStage = pursuitStage;
})(typeof globalThis !== "undefined" ? globalThis : this);
