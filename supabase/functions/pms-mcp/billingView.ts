// A project's BILLING fields as the connector reports them (get_project_billing).
//
// get_project returns the whole project blob, about 55,000 characters on a
// job with a directory and a scope: too large for one tool result, and the
// billing fields are a small part of it. This view returns only them.
//
// The fields are the ones the PMS writes: project.invoices (Invoices tab),
// project.changeOrders (the "Change Orders" tab: Setty's own additional
// services with the client, NOT the construction change log), feeType,
// billingMethod, hourlyRates, the billable milestones, and
// contractExtraction.payment / .reimbursable (the contract review).
//
// The PMS is NOT the accounting record. These fields are filled in on some
// projects and empty or stale on most, so the view never turns an empty field
// into a statement: it lists what is empty and says what that means.
//
// Key names matter. The connector redacts by key for callers without
// fees.view (isFeeKey in index.ts): `invoices`, `invoiced`, `feeType`,
// `billingMethod`, `hourlyRates`, `fee` and anything ending in `Fee` are
// replaced whole. Every amount in this view sits under such a key, so a
// caller without the capability gets the instructions and the approval states
// and no money. billingView.test.mjs holds that.
//
// Pure: a project blob in, plain objects out. Read-only.

const str = (v: unknown) => String(v ?? "").trim();
const num = (v: unknown): number => { const n = typeof v === "number" ? v : parseFloat(String(v ?? "")); return Number.isFinite(n) ? n : 0; };
const round2 = (n: number) => Math.round(n * 100) / 100;
const day = (v: unknown): string | null => { const s = str(v).slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null; };
const strip = (h: unknown) => String(h ?? "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
const clip = (s: string, n: number) => s.length > n ? s.slice(0, n).trimEnd() + " …" : s;

// Whole days from one YYYY-MM-DD to another; null when either is not a date.
export function daysBetween(from: unknown, to: unknown): number | null {
  const a = day(from), b = day(to);
  if (!a || !b) return null;
  return Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86400000);
}

const list = (v: unknown): any[] => Array.isArray(v) ? v.filter((x) => x && typeof x === "object") : [];

// Hourly when the fee type or the billing method says so. Unset is unset: the
// PMS shows "Lump Sum" for a blank fee type, but nobody chose it.
export function isHourly(p: any): boolean {
  return /hourly/i.test(str(p?.feeType)) || /hourly/i.test(str(p?.billingMethod));
}

// Only the keys that carry something, so an empty contract review is null.
function filled(o: any, keys: string[]): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (const k of keys) { const v = str(o?.[k]); if (v) out[k] = v; }
  return Object.keys(out).length ? out : null;
}
const PAYMENT_KEYS = ["payWhenPaid", "invoiceReview", "conditionsPrecedent", "interestOnLate", "retainage", "billingRequirements"];
const REIMBURSABLE_KEYS = ["multiplier", "markupPolicy", "markupExclusions", "rules"];

export function contractTermsOf(p: any) {
  const x = p?.contractExtraction;
  if (!x || typeof x !== "object") return null;
  const payment = filled(x.payment, PAYMENT_KEYS);
  const reimbursable = filled(x.reimbursable, REIMBURSABLE_KEYS);
  if (!payment && !reimbursable) return null;
  return {
    reviewedFrom: str(x.fileName) || null, reviewedAt: day(x.savedAt), contractDate: day(x.contractDate),
    payment, reimbursable,
  };
}

function invoiceOut(inv: any, today: string, withLines: boolean) {
  const amount = num(inv.amount), paid = num(inv.amountPaid);
  // The PMS treats an invoice as open while amountPaid is below amount, and
  // never shows a negative balance (a rounded payment can exceed the amount).
  const balance = round2(Math.max(0, amount - paid));
  const lines = list(inv.lineItems);
  const hourLines = lines.filter((l) => num(l.hours) > 0);
  const hours = round2(hourLines.reduce((a, l) => a + num(l.hours), 0));
  return {
    number: str(inv.number) || null, date: day(inv.date),
    phase: str(inv.phaseName) || str(inv.phase) || null, milestone: str(inv.milestoneName) || null,
    method: inv.method === "hours" ? "hours" : inv.method === "pct" ? "percent" : (str(inv.method) || null),
    amount: round2(amount), amountPaid: round2(paid), datePaid: day(inv.datePaid), balance,
    open: balance > 0,
    daysSinceInvoice: balance > 0 ? daysBetween(inv.date, today) : null,
    ...(hours ? { hours } : {}),
    ...(str(inv.description) ? { description: clip(strip(inv.description), 200) } : {}),
    ...(withLines && hourLines.length ? { lines: hourLines.map((l) => ({
      name: str(l.name) || null, role: str(l.role) || null, rate: num(l.rate), hours: num(l.hours), amount: round2(num(l.amount)),
    })) } : {}),
  };
}

// Hours and amount billed per role, over invoices entered with the hours
// method. The PMS keeps no timesheets: this is hours BILLED, not worked.
function hoursByRole(invoices: any[]) {
  const by = new Map<string, { role: string; hours: number; amount: number }>();
  for (const inv of invoices) {
    for (const l of list(inv.lineItems)) {
      const h = num(l.hours);
      if (!(h > 0)) continue;
      const role = str(l.role) || str(l.name) || "Unspecified";
      const row = by.get(role) ?? { role, hours: 0, amount: 0 };
      row.hours += h; row.amount += num(l.amount) || num(l.rate) * h;
      by.set(role, row);
    }
  }
  return [...by.values()].map((r) => ({ role: r.role, hours: round2(r.hours), amount: round2(r.amount) }))
    .sort((a, b) => b.amount - a.amount);
}

// The stages of the PMS Add Services page (stageOf in addServices.js): an
// approved one stays approved, a declined one (co.declined.at) is closed and is
// no longer waiting on the client.
function serviceState(c: any): "approved" | "declined" | "sent-not-approved" | "not-sent" {
  if (c.approved === true) return "approved";
  if (c.declined && c.declined.at) return "declined";
  return c.sentToClient === true ? "sent-not-approved" : "not-sent";
}

// Possible add services (project.addServiceLeads): noticed, not yet drafted.
// A person decides each one on the PMS page; this only lists the open ones.
function possibleOut(l: any) {
  return {
    title: str(l.title) || null, source: str(l.source) || "manual", flaggedOn: day(l.at),
    ...(str(l.note) ? { note: clip(str(l.note), 300) } : {}),
    ...(num(l.estFee) > 0 ? { estFee: round2(num(l.estFee)) } : {}),
  };
}

// An add service that has its own project record (co.linkedProjectId, "Own
// record" on the PMS card). A pointer only: no fee moves with it. `own` is
// what the caller may see of that record; a record that is gone or hidden
// from the caller reads the same, so hiding never confirms it exists.
export type OwnRecord = { projectNumber: string | null; name: string | null; status: string | null; archived: boolean; hasOwnFee: boolean };
function ownRecordOut(c: any, state: string, own: Record<string, OwnRecord> | undefined) {
  const id = str(c.linkedProjectId);
  if (!id) return {};
  const r = own && own[id];
  if (!r) return { ownRecord: { found: false, note: "This add service points at its own project record, which no longer exists or is not visible to you." } };
  // A line with its own record is never added to this project's contract total
  // (countsInContract in addServices.js): the record carries the fee.
  const lineFee = num(c.fee) > 0 && state !== "declined";
  const nowhere = lineFee && !r.hasOwnFee;
  return {
    ownRecord: {
      found: true, projectNumber: r.projectNumber, name: r.name, status: r.status, ...(r.archived ? { archived: true } : {}),
      // Keys end in Fee on purpose: a caller without fees.view gets neither.
      recordCarriesFee: r.hasOwnFee, uncountedLineFee: nowhere,
      note: nowhere
        ? "This line's fee is counted NOWHERE: a line with its own record is not added to this project's contract total, and that record carries no fee. A person should put the fee on the record or unlink it."
        : "A pointer only: this line is not added to this project's contract total. The work and its fee are on that record. Call get_project_billing on it for its own fee and invoices.",
    },
  };
}

function serviceOut(c: any, today: string, scopeChars: number, own?: Record<string, OwnRecord>) {
  const state = serviceState(c);
  return {
    number: str(c.number) || null, name: str(c.name) || null, state,
    fee: round2(num(c.fee)), date: day(c.date),
    sentToClient: c.sentToClient === true, dateSent: day(c.dateSent), approved: c.approved === true,
    // Days waiting counts only while it is with the client and unapproved.
    daysSinceSent: state === "sent-not-approved" ? daysBetween(c.dateSent, today) : null,
    ...(strip(c.scope) ? { scope: clip(strip(c.scope), scopeChars) } : {}),
    ...(state === "declined" ? { declinedOn: day(c.declined.at), ...(str(c.declined.reason) ? { declinedReason: clip(str(c.declined.reason), 200) } : {}) } : {}),
    ...(str(c.notes) ? { notes: clip(strip(c.notes), 300) } : {}),
    ...ownRecordOut(c, state, own),
  };
}

// The ids of the project records this project's add services point at.
export function ownRecordIds(p: any): string[] {
  return [...new Set(list(p?.changeOrders).map((c) => str(c.linkedProjectId)).filter(Boolean))];
}

export type BillingOpts = { openOnly?: boolean; includeLineItems?: boolean; scopeChars?: number; ownRecords?: Record<string, OwnRecord> };

export function billingView(p: any, opts: BillingOpts, today: string) {
  const allInvoices = list(p?.invoices);
  const services = list(p?.changeOrders);
  const milestones = list(p?.milestones).filter((m) => m.type === "billable" && !m.cancelled);
  const terms = contractTermsOf(p);
  const rates = list(p?.hourlyRates);
  const scopeChars = Math.min(Math.max(Math.round(opts.scopeChars ?? 400), 0), 4000);

  const invoices = allInvoices.map((i) => invoiceOut(i, today, opts.includeLineItems === true))
    .sort((a, b) => String(a.date ?? "").localeCompare(String(b.date ?? "")) || String(a.number ?? "").localeCompare(String(b.number ?? "")));
  const open = invoices.filter((i) => i.open);
  const total = round2(invoices.reduce((a, i) => a + i.amount, 0));
  const paid = round2(invoices.reduce((a, i) => a + i.amountPaid, 0));
  const outstanding = round2(open.reduce((a, i) => a + i.balance, 0));
  const openDays = open.map((i) => i.daysSinceInvoice).filter((d): d is number => typeof d === "number");
  const byRole = hoursByRole(allInvoices);

  // Per milestone: what the PMS invoices cover. Matched by milestoneId, the
  // way the PMS Invoices tab does it.
  const invoicedFor = (id: string) => allInvoices.filter((i) => id && i.milestoneId === id).reduce((a, i) => a + num(i.amount), 0);
  const milestoneRows = milestones.map((m) => {
    const fee = num(m.fee), inv = invoicedFor(str(m.id));
    return {
      name: str(m.name) || null, phase: str(m.phase) || null, dueDate: day(m.dueDate),
      pctComplete: num(m.pctComplete),
      fee: round2(fee), invoicedFee: round2(inv),
      // null when there is no fee to take a percentage of.
      pctInvoiced: fee > 0 ? Math.round(inv / fee * 100) : null,
    };
  });

  const svc = services.map((c) => serviceOut(c, today, scopeChars, opts.ownRecords));
  const count = (s: string) => svc.filter((c) => c.state === s).length;
  const sum = (f: (c: any) => boolean) => round2(svc.filter(f).reduce((a, c) => a + c.fee, 0));
  const isOpen = (c: any) => c.state === "sent-not-approved" || c.state === "not-sent";
  const possible = list(p?.addServiceLeads).filter((l) => l.id && (str(l.status) || "open") === "open").map(possibleOut);

  const empty: string[] = [];
  if (!str(p?.feeType)) empty.push("feeType");
  if (!str(p?.billingMethod)) empty.push("billingMethod");
  if (!rates.length) empty.push("hourlyRates");
  if (!terms) empty.push("contractTerms");
  if (!allInvoices.length) empty.push("invoices");
  if (!services.length) empty.push("additionalServices");
  if (!str(p?.contractNumber)) empty.push("contractNumber");
  if (!str(p?.clientContact)) empty.push("clientContact");

  return {
    name: str(p?.name) || null, status: str(p?.status) || null,
    parties: {
      client: str(p?.clientName) || null, prime: str(p?.prime) || null, owner: str(p?.owner) || null,
      clientContact: str(p?.clientContact) || null,
      contractNumber: str(p?.contractNumber) || null, primeProjectNumber: str(p?.primeProjectNumber) || null,
      taskOrderNumber: str(p?.taskOrderNumber) || null,
      contractStatus: str(p?.contractStatus) || null, contractDate: day(p?.contractDate),
    },
    feeType: str(p?.feeType) || null,
    billingMethod: str(p?.billingMethod) || null,
    hourly: isHourly(p),
    hourlyRates: rates.length ? rates : null,
    contractTerms: terms,
    milestones: milestoneRows,
    invoiced: {
      count: invoices.length, total, paid, outstanding, openCount: open.length,
      oldestOpenDays: openDays.length ? Math.max(...openDays) : null,
      ...(byRole.length ? { hoursBilledByRole: byRole } : {}),
    },
    invoices: opts.openOnly ? open : invoices,
    additionalServices: {
      count: svc.length, approved: count("approved"), sentNotApproved: count("sent-not-approved"), notSent: count("not-sent"),
      declined: count("declined"),
      // unapprovedFee is what is still open: a declined one is in neither total.
      // approvedFee is what approved add services add to this project's contract
      // total. One with its own record is left out (its fee is on that record)
      // and summed apart, so nothing is counted twice across projects.
      approvedFee: sum((c) => c.state === "approved" && !c.ownRecord),
      approvedOnOwnRecordFee: sum((c) => c.state === "approved" && !!c.ownRecord),
      unapprovedFee: sum(isOpen), declinedFee: sum((c) => c.state === "declined"),
      items: opts.openOnly ? svc.filter(isOpen) : svc,
      // Noticed but not yet drafted or sent. Not an add service until a person starts one in the PMS.
      possible: { count: possible.length, items: possible },
    },
    emptyFields: empty,
    reliability:
      "These are the PMS's own billing fields, not the accounting record. They are filled in on some projects and " +
      "empty or out of date on most. Quote a filled field as 'the PMS lists ...' with its date. An entry in " +
      "emptyFields proves nothing: no invoices here does NOT mean nothing was invoiced, and an additional service " +
      "shown unapproved may have been approved by email. Check filed email (search_emails) and ask for the " +
      "accounting aging report or invoice register before stating what is unpaid or unapproved." +
      (rates.length ? "" : " hourlyRates is empty: the PMS then applies the firm default schedule, which is not the contract's rates.") +
      " The PMS keeps no timesheets: hours appear only as lines on invoices entered by the hours method (hours billed, not worked).",
  };
}
