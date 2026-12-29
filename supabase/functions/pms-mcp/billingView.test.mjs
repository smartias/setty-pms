// Tests for billingView.ts: the connector's read of a project's billing fields
// (get_project_billing).
import { strict as assert } from "node:assert";
import test from "node:test";
import { readFileSync } from "node:fs";
import { billingView, contractTermsOf, daysBetween, isHourly, ownRecordIds } from "./billingView.ts";

const TODAY = "2026-11-30";
const P = {
  name: "South End Courts", status: "In Construction Administration",
  clientName: "QRP", prime: "QRP", owner: "State Parks", contractNumber: "", clientContact: "",
  contractStatus: "Fully Executed", feeType: "Hourly",
  milestones: [
    { id: "m1", name: "Construction Documents", type: "billable", phase: "CD", dueDate: "2024-09-01", pctComplete: 100, fee: 37459.56 },
    { id: "m2", name: "CA", type: "billable", phase: "CA", dueDate: "2026-12-31", pctComplete: 40, fee: 0 },
    { id: "m3", name: "Kickoff", type: "non-billable", dueDate: "2024-01-01" },
    { id: "m4", name: "Dropped", type: "billable", cancelled: true, fee: 5000 },
  ],
  invoices: [
    { id: "i2", number: "INV-002", date: "2026-07-07", method: "hours", amount: 1200, milestoneId: "m2", phaseName: "CA",
      lineItems: [{ name: "K. Miller", role: "Electrical Engineer II", rate: 150, hours: 6, amount: 900 },
                  { name: "S. Arias", role: "Project Manager", rate: 200, hours: 1.5, amount: 300 }] },
    { id: "i1", number: "INV-001", date: "2024-07-01", method: "pct", amount: 37459.56, amountPaid: 37460, datePaid: "2026-03-09",
      milestoneId: "m1", milestoneName: "Construction Documents", lineItems: [{ name: "100% of Construction Documents", amount: 37459.56 }] },
    null,
  ],
  changeOrders: [
    { number: "CO-1", name: "Add 1", scope: "Relocation of lighting", fee: 10521.8, sentToClient: true, dateSent: "2026-03-09", approved: false },
    { number: "CO-3", name: "Add 3", scope: "<p>Site &amp; plumbing</p>" + " x".repeat(400), fee: 5450, sentToClient: false },
    { number: "CO-4", name: "Add 4", scope: "Electrical room", fee: 12500, sentToClient: true, dateSent: "2026-03-10", approved: true },
  ],
};

test("daysBetween and isHourly", () => {
  assert.equal(daysBetween("2026-07-07", TODAY), 146);
  assert.equal(daysBetween("2026-10-26T10:43:27Z", TODAY), 35);
  assert.equal(daysBetween("", TODAY), null);
  assert.equal(daysBetween("not a date", TODAY), null);
  assert.equal(isHourly({ feeType: "Hourly Not-to-Exceed" }), true);
  assert.equal(isHourly({ feeType: "Lump Sum", billingMethod: "Hourly" }), true);
  assert.equal(isHourly({ feeType: "Lump Sum" }), false);
  assert.equal(isHourly({}), false);
});

test("invoices: sorted by date, balance never negative, days only on open ones", () => {
  const v = billingView(P, {}, TODAY);
  assert.deepEqual(v.invoices.map((i) => i.number), ["INV-001", "INV-002"]);
  const [a, b] = v.invoices;
  assert.equal(a.balance, 0);          // paid 37,460 against 37,459.56
  assert.equal(a.open, false);
  assert.equal(a.daysSinceInvoice, null);
  assert.equal(a.method, "percent");
  assert.equal(b.balance, 1200);
  assert.equal(b.open, true);
  assert.equal(b.daysSinceInvoice, 146);
  assert.equal(b.method, "hours");
  assert.equal(b.hours, 7.5);
  assert.equal(b.lines, undefined);    // lines only on request
  assert.deepEqual(v.invoiced, {
    count: 2, total: 38659.56, paid: 37460, outstanding: 1200, openCount: 1, oldestOpenDays: 146,
    hoursBilledByRole: [
      { role: "Electrical Engineer II", hours: 6, amount: 900 },
      { role: "Project Manager", hours: 1.5, amount: 300 },
    ],
  });
});

test("includeLineItems returns the hours lines; openOnly drops paid invoices and approved services", () => {
  const v = billingView(P, { includeLineItems: true, openOnly: true }, TODAY);
  assert.deepEqual(v.invoices.map((i) => i.number), ["INV-002"]);
  assert.equal(v.invoices[0].lines.length, 2);
  assert.equal(v.invoices[0].lines[0].rate, 150);
  assert.deepEqual(v.additionalServices.items.map((c) => c.number), ["CO-1", "CO-3"]);
  // The totals still cover everything.
  assert.equal(v.invoiced.count, 2);
  assert.equal(v.additionalServices.count, 3);
});

test("milestones: billable and not cancelled, with what the invoices cover", () => {
  const v = billingView(P, {}, TODAY);
  assert.deepEqual(v.milestones.map((m) => m.name), ["Construction Documents", "CA"]);
  assert.equal(v.milestones[0].invoicedFee, 37459.56);
  assert.equal(v.milestones[0].pctInvoiced, 100);
  assert.equal(v.milestones[1].invoicedFee, 1200);
  assert.equal(v.milestones[1].pctInvoiced, null); // no fee to take a percentage of
});

test("additional services: three states, days waiting, clipped plain-text scope", () => {
  const v = billingView(P, {}, TODAY);
  const s = v.additionalServices;
  assert.equal(s.approved, 1);
  assert.equal(s.sentNotApproved, 1);
  assert.equal(s.notSent, 1);
  assert.equal(s.approvedFee, 12500);
  assert.equal(s.unapprovedFee, 15971.8);
  const [co1, co3, co4] = s.items;
  assert.equal(co1.state, "sent-not-approved");
  assert.equal(co1.daysSinceSent, 266);
  assert.equal(co3.state, "not-sent");
  assert.equal(co3.daysSinceSent, null);
  assert.ok(co3.scope.startsWith("Site & plumbing"));
  assert.ok(co3.scope.length <= 402 && co3.scope.endsWith("…"));
  assert.equal(co4.state, "approved");
  assert.equal(co4.daysSinceSent, null);
  assert.ok(billingView(P, { scopeChars: 0 }, TODAY).additionalServices.items[1].scope.length <= 2);
});

test("contract terms: null when the review captured nothing; only filled keys otherwise", () => {
  assert.equal(contractTermsOf({}), null);
  assert.equal(contractTermsOf({ contractExtraction: { fileName: "x.pdf", payment: { retainage: "  " } } }), null);
  const t = contractTermsOf({ contractExtraction: {
    fileName: "Agreement.pdf", savedAt: "2026-06-05T12:00:00Z",
    payment: { retainage: "10%", payWhenPaid: "", billingRequirements: "Timesheets by day" },
    reimbursable: { multiplier: "2.50" },
  } });
  assert.deepEqual(t, {
    reviewedFrom: "Agreement.pdf", reviewedAt: "2026-06-05", contractDate: null,
    payment: { retainage: "10%", billingRequirements: "Timesheets by day" },
    reimbursable: { multiplier: "2.50" },
  });
});

test("an empty project lists what is empty and states nothing as fact", () => {
  const v = billingView({ name: "Bare" }, {}, TODAY);
  assert.equal(v.feeType, null);          // not "Lump Sum": nobody chose it
  assert.equal(v.hourly, false);
  assert.equal(v.hourlyRates, null);
  assert.equal(v.contractTerms, null);
  assert.deepEqual(v.invoices, []);
  assert.equal(v.invoiced.oldestOpenDays, null);
  assert.deepEqual(v.emptyFields, [
    "feeType", "billingMethod", "hourlyRates", "contractTerms", "invoices", "additionalServices", "contractNumber", "clientContact",
  ]);
  assert.match(v.reliability, /does NOT mean nothing was invoiced/);
  assert.match(v.reliability, /firm default schedule/);
  // Survives a blob with the wrong shapes.
  assert.doesNotThrow(() => billingView({ invoices: "x", changeOrders: [null, 3], milestones: {}, hourlyRates: [null] }, {}, TODAY));
  assert.doesNotThrow(() => billingView(null, {}, TODAY));
});

// Callers without fees.view get this view through the connector's key-based
// redactor (redactFees in index.ts; capsEnforcement.test.mjs tests it). The
// key list and pattern are READ from index.ts here, so a key dropped there
// fails this test, and no dollar amount may survive.
test("every amount sits under a key the fee redactor removes", () => {
  const src = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  const setSrc = src.match(/const FEE_KEY_EXACT = new Set\(\[([\s\S]*?)\]\);/);
  const patSrc = src.match(/const FEE_KEY_PATTERN = \/(.+)\/;/);
  assert.ok(setSrc && patSrc, "fee key list not found in index.ts");
  const exact = new Set([...setSrc[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]));
  const pattern = new RegExp(patSrc[1]);
  const isFeeKey = (k) => exact.has(k.toLowerCase()) || pattern.test(k);
  const MARK = "[redacted: requires fees.view]";
  const redactFees = (v) => Array.isArray(v) ? v.map(redactFees)
    : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, isFeeKey(k) ? MARK : redactFees(x)]))
    : v;

  const withRates = { ...P, billingMethod: "Hourly", hourlyRates: [{ role: "Engineer", rate: 185 }],
    contractExtraction: { payment: { retainage: "10%" } },
    changeOrders: [...P.changeOrders, { number: "CO-9", name: "Declined", fee: 8765.43, sentToClient: true, declined: { at: "2026-10-01T00:00:00Z" } }],
    addServiceLeads: [{ id: "l1", title: "Possible", estFee: 4321.09, status: "open" }] };
  const red = redactFees(billingView(withRates, { includeLineItems: true }, TODAY));
  for (const k of ["feeType", "billingMethod", "hourlyRates", "invoices", "invoiced"]) assert.equal(red[k], MARK, k);
  assert.equal(red.additionalServices.approvedFee, MARK);
  assert.equal(red.additionalServices.unapprovedFee, MARK);
  assert.equal(red.additionalServices.items[0].fee, MARK);
  assert.equal(red.milestones[0].fee, MARK);
  assert.equal(red.milestones[0].invoicedFee, MARK);
  // What stays: instructions and approval states.
  assert.equal(red.contractTerms.payment.retainage, "10%");
  assert.equal(red.additionalServices.items[0].state, "sent-not-approved");
  assert.equal(red.additionalServices.sentNotApproved, 1);
  assert.equal(red.additionalServices.declinedFee, MARK);
  assert.equal(red.additionalServices.possible.items[0].estFee, MARK);
  assert.equal(red.additionalServices.possible.items[0].title, "Possible");
  // No amount from the fixture is left anywhere in the redacted result.
  const text = JSON.stringify(red);
  for (const amount of ["37459.56", "37460", "38659.56", "1200", "10521.8", "5450", "12500", "15971.8", "185", "8765.43", "4321.09"]) {
    assert.ok(!text.includes(amount), `amount ${amount} survived redaction`);
  }
});

test("a declined add service is closed: not waiting, not in the open total, not in openOnly", () => {
  const proj = { ...P, changeOrders: [...P.changeOrders,
    { number: "CO-5", name: "Add 5", fee: 5900, sentToClient: true, dateSent: "2026-01-05", approved: false, declined: { at: "2026-10-02T14:00:00Z", by: "a@b.c", reason: "Client withdrew it" } },
    { number: "CO-6", name: "Add 6", fee: 100, sentToClient: true, dateSent: "2026-01-05", approved: true, declined: { at: "2026-02-01T00:00:00Z" } },
  ] };
  const s = billingView(proj, {}, TODAY).additionalServices;
  const co5 = s.items.find((c) => c.number === "CO-5");
  assert.equal(co5.state, "declined");
  assert.equal(co5.daysSinceSent, null);
  assert.equal(co5.declinedOn, "2026-10-02");
  assert.equal(co5.declinedReason, "Client withdrew it");
  assert.equal(s.declined, 1);
  assert.equal(s.declinedFee, 5900);
  assert.equal(s.sentNotApproved, 1);
  assert.equal(s.unapprovedFee, 15971.8);
  // Approved wins over an old decline, as on the PMS page.
  assert.equal(s.items.find((c) => c.number === "CO-6").state, "approved");
  assert.equal(s.count, s.approved + s.declined + s.sentNotApproved + s.notSent);
  const open = billingView(proj, { openOnly: true }, TODAY).additionalServices.items.map((c) => c.number);
  assert.deepEqual(open, ["CO-1", "CO-3"]);
});

test("possible add services: open ones only, no amount outside a fee key", () => {
  const proj = { ...P, addServiceLeads: [
    { id: "l1", title: "Owner asked for a second generator", note: "Raised at the 12/15 meeting", source: "minutes", estFee: 12000, status: "open", at: "2026-11-20T15:00:00Z" },
    { id: "l2", title: "Dismissed one", status: "dismissed", at: "2026-11-01T00:00:00Z" },
    { id: "l3", title: "Already started", status: "started" },
    { id: "l4", title: "No status means open" },
    null, { title: "no id" },
  ] };
  const poss = billingView(proj, {}, TODAY).additionalServices.possible;
  assert.equal(poss.count, 2);
  assert.deepEqual(poss.items.map((l) => l.title), ["Owner asked for a second generator", "No status means open"]);
  assert.deepEqual(poss.items[0], { title: "Owner asked for a second generator", source: "minutes", flaggedOn: "2026-11-20", note: "Raised at the 12/15 meeting", estFee: 12000 });
  assert.equal(poss.items[1].estFee, undefined);
  assert.deepEqual(billingView(P, {}, TODAY).additionalServices.possible, { count: 0, items: [] });
  assert.doesNotThrow(() => billingView({ addServiceLeads: "x" }, {}, TODAY));
});

test("the stage rule matches the PMS page's stageOf", async () => {
  const AS = await import("./addServices.js");
  const map = { approved: "approved", declined: "declined", sent: "sent-not-approved", draft: "not-sent" };
  const cases = [
    { approved: true }, { approved: true, declined: { at: "x" } }, { declined: { at: "x" }, sentToClient: true },
    { declined: {} , sentToClient: true }, { sentToClient: true }, {},
  ];
  for (const co of cases) {
    const got = billingView({ changeOrders: [{ number: "CO-1", ...co }] }, {}, TODAY).additionalServices.items[0].state;
    assert.equal(got, map[AS.stageOf(co)], JSON.stringify(co));
  }
});

test("an add service with its own project record names it, as a pointer", async () => {
  const P = { changeOrders: [
    { number: "CO-1", name: "Task 2", fee: 0, approved: true, linkedProjectId: "rec2" },
    { number: "CO-2", name: "Trailer", fee: 5000, approved: true, linkedProjectId: "rec3" },
    { number: "CO-3", name: "Old", fee: 900, declined: { at: "2026-12-01" }, linkedProjectId: "rec3" },
    { number: "CO-4", name: "Hidden", fee: 100, linkedProjectId: "gone" },
    { number: "CO-5", name: "Plain", fee: 100 },
  ] };
  assert.deepEqual(ownRecordIds(P), ["rec2", "rec3", "gone"]);
  assert.deepEqual(ownRecordIds({}), []);
  const own = {
    rec2: { projectNumber: "X.01", name: "Task 2 record", status: "Active", archived: false, hasOwnFee: true },
    rec3: { projectNumber: "X.03", name: "Trailer record", status: "Active", archived: true, hasOwnFee: true },
  };
  const v = billingView(P, { ownRecords: own }, TODAY).additionalServices;
  const [a, b, c, d, e] = v.items;
  assert.equal(a.ownRecord.projectNumber, "X.01");
  assert.equal(a.ownRecord.uncountedLineFee, false, "a $0 line has nothing to lose");
  assert.equal(a.ownRecord.recordCarriesFee, true);
  assert.equal(b.ownRecord.uncountedLineFee, false, "the record carries the fee");
  assert.equal(b.ownRecord.archived, true);
  assert.match(b.ownRecord.note, /not added to this project's contract total/);
  assert.equal(c.ownRecord.uncountedLineFee, false, "a declined line is in no total");
  assert.deepEqual(Object.keys(d.ownRecord), ["found", "note"], "a missing or hidden record gives nothing away");
  assert.equal(d.ownRecord.found, false);
  assert.equal(e.ownRecord, undefined);
  // A line with its own record is not in this project's approved total.
  assert.equal(v.approvedFee, 0);
  assert.equal(v.approvedOnOwnRecordFee, 5000);
  const none = { rec3: { projectNumber: "X.03", name: "r", status: "Active", archived: false, hasOwnFee: false } };
  const n = billingView(P, { ownRecords: none }, TODAY).additionalServices.items[1].ownRecord;
  assert.equal(n.uncountedLineFee, true);
  assert.match(n.note, /counted NOWHERE/);
  const AS = await import("./addServices.js");
  for (const co of P.changeOrders) assert.equal(AS.countsInContract(co), co.approved === true && !co.linkedProjectId);
  // With no lookup at all a linked line still says it is linked.
  assert.equal(billingView(P, {}, TODAY).additionalServices.items[0].ownRecord.found, false);
});

test("the own-record fee flags are removed for a caller without fees.view", () => {
  const src = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  const pat = new RegExp(src.match(/const FEE_KEY_PATTERN = \/(.+)\/([a-z]*);/)[1], src.match(/const FEE_KEY_PATTERN = \/(.+)\/([a-z]*);/)[2]);
  for (const k of ["recordCarriesFee", "uncountedLineFee", "approvedOnOwnRecordFee"]) assert.ok(pat.test(k), k);
  assert.match(src, /ownRecordIds\(p\)\.slice\(0, 40\)/, "the lookup is by id and capped");
  assert.match(src, /projectVisible\(caps, r\.project_number\)/, "a hidden record is not named");
});
