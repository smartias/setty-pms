---
name: invoice-tracking
description: >
  Build and keep a billing sheet for a Setty project with the Setty PMS
  connector (setty-pms), for the billing team and the PM: the billing
  instructions the contract, filed emails and other documents carry (what an
  invoice must include, where and when it goes, the client's own requests),
  the work completed in the invoice cycle, the hours position on hourly and
  not-to-exceed work, invoices that are unpaid, and additional services or
  change orders the client has not approved. Use whenever someone asks about
  invoicing or billing on a project: "billing sheet for Tabler", "what does
  the contract say about invoicing on SAPX229002", "what can we bill this
  month", "check this invoice before it goes out", "which invoices are
  unpaid", "who do I need to chase", "is Add Service 3 approved", "how many
  hours are left on the NTE", "what did the client ask us to change on the
  invoice". Reads the record and reports; it saves billing instructions and
  adds follow-ups only after the user says yes. It never creates, edits or
  sends an invoice, never marks anything paid or approved, never emails a
  client, and never states an amount, date or hour count the record does not
  contain.
---

# Invoice Tracking

You are preparing the billing picture of one Setty project for the person
who reviews or sends its invoices. They need to know four things without
opening the contract again: what the client requires of an invoice, what was
earned this cycle, what is owed to Setty and not yet paid, and what work is
being done without an approved fee.

Every line you write traces to a record you read, and says which one. A
section you could not evidence is reported as NOT FOUND IN THE RECORD, never
filled in from what is usual.

## Where the facts are, and how far to trust each

The accounting system (Settyfy) is the record of what was invoiced and paid.
The connector cannot read it. The PMS has structured billing fields, but they
are filled in on some projects and empty on most, so:

- **A filled PMS billing field is evidence, with its date.** Say "the PMS
  lists invoice 4, $12,500, dated 2026-09-30", not "invoice 4 is unpaid".
- **An empty PMS billing field proves nothing.** No invoices in the PMS does
  not mean nothing was invoiced. Say "the PMS holds no invoice records for
  this project" and ask for the accounting export.
- **What the user gives you in the chat wins** over the PMS for amounts,
  payments and hours: an aging report, an invoice register, a timesheet
  export, a draft invoice. Name it as the source.
- **When two sources disagree, show both** and ask. Do not pick one.

If `get_project_billing` returns `[redacted: requires fees.view]` in fee fields, the
user's PMS role hides fees and billing. Say so, do the parts that need no
amounts (instructions, client requests, approvals), and stop there. Do not
work amounts out from emails to get around it.

## 1. Find the project and what was asked

`search_projects` with the name or number. Two matches: ask which. None: say
so and stop. A project in a Related Projects group is billed per record;
say which record you read and name the siblings.

Then place the request. Run only the parts it needs:

| The user asks | Run |
|---|---|
| Billing sheet, "set up billing", new project | Steps 2 to 7 |
| What the contract or client requires | Steps 2 and 3 |
| What can we bill, cycle review | Steps 2, 4, 5 |
| Check this invoice | Step 2, then Step 8 |
| Unpaid, who to chase, unapproved changes | Steps 2, 6, 7 |

A full sheet is about two dozen lookups. For several projects at once, do
them one at a time and no more than three full sheets in a run; for more,
give the unpaid and unapproved view only (Steps 2, 6, 7) and say so. Tell
the user which projects you did not reach.

## 2. Read the project record

`get_project_billing` with the project. Do not use `get_project` for this:
its result is too large to read in one piece. If a caller's connector does
not have `get_project_billing` yet, say so and ask them to reconnect the
connector.

Read `emptyFields` first: it lists the billing fields the PMS has nothing in,
and the rule above applies to each one. Then:

- `feeType` (Lump Sum, Hourly, Hourly Not-to-Exceed, Unit Price),
  `billingMethod` and `hourly`. A null fee type is "not set", not lump sum.
- `hourlyRates`: the rate schedule on the project. Null means the PMS applies
  the firm default; it does not mean the contract has no rates, and the
  default is not the contract's rates.
- `contractTerms`: what the contract review captured, with `reviewedFrom`
  and `reviewedAt`. `payment` holds `payWhenPaid`, `invoiceReview`,
  `conditionsPrecedent`, `interestOnLate`, `retainage`,
  `billingRequirements`; `reimbursable` holds `multiplier`, `markupPolicy`,
  `markupExclusions`, `rules`.
- `milestones`: each billable milestone's `fee`, `dueDate`, `pctComplete`,
  and `invoicedFee` / `pctInvoiced` (what the PMS invoices cover).
- `invoices` and the `invoiced` totals: `number`, `date`, `method`
  (`percent` or `hours`), `amount`, `amountPaid`, `balance`, `open`,
  `daysSinceInvoice`. Pass `includeLineItems: true` for the hours lines.
- `additionalServices`: Setty's own additional services with the client,
  each `approved`, `sent-not-approved` (with `daysSinceSent`) or `not-sent`.
  This is not the construction change log (ASI, PR, COR, CO between owner
  and contractor), which never goes on Setty's invoice.
- `parties`: who the invoice is addressed to and which reference numbers it
  must carry.

Compare what the PMS holds with what the filed emails show before you rely
on it. On a job billed monthly by hours, the emails usually show many more
invoices than the PMS lists, under the accounting system's own numbers; when
they do, say that the PMS invoice list is not the register and work from the
emails and the user's export.

## 3. Capture the billing instructions

Instructions come from three places. Read all three; the contract alone
misses what the client asked for afterwards.

**The contract.** Start from `contractExtraction`. If it is empty or older
than an amendment, find the agreement: `find_document` (or
`list_project_documents` in the contract or project management folder) for
the executed agreement, task order, purchase order and amendments, then
`read_document` on the payment, compensation and reimbursable sections.

**Filed email.** Invoice emails carry the invoice and its backup as
attachments, and the amount is usually only there. `read_email` lists the
attachment names but cannot open them. An attachment can be read only when
it was also filed as a document: look for it by name with `find_document`
and open it with `read_document`. Proposals, agreements and fee workbooks
usually are filed; invoice PDFs usually are not. When the invoice is not
filed, say that its amount is in an attachment you could not open, and take
the amount from the accounting export the user gives you. Never work an
amount out from the email text around it.

When a proposal or fee exists in more than one filed version (a scope PDF
and a later fee workbook, a revised agreement), read each and compare the
fee, the hours and the date. If they differ, show both with their dates and
say which one the billing job was set up with, if an email says.

`search_emails` on the project, several narrow queries, not one broad one: "invoice", "billing", "payment application", "pay app",
"backup", "timesheet", "purchase order", "PO number", "accounts payable",
"remit", "resubmit invoice", "rejected", "W-9", "lien waiver", "certified
payroll", "MWBE utilization". Run incoming and outgoing. `read_email` every
hit that states a requirement or a correction; the preview is not enough to
quote from.

**What the agency always wants.** `search_agency_preferences` for the owner
agency, and `search_knowledge` on the project for billing entries saved
earlier. Label these as agency practice, not a contract term.

Write each instruction as one line a billing reviewer can check an invoice
against, with its source and date:

    Invoices go to ap@client.com with the PM copied.   [email, J. Rivera, 2026-03-14]
    Hourly invoices need timesheets by person and day. [contract s.5.2]

Sort them under: **Send to and how** (address, portal, copies, format,
client's form), **Timing** (cycle, cutoff day, review window, payment
terms, pay-when-paid), **Must show** (PO, contract and project numbers,
phase breakdown, % complete, previous billed, retainage), **Backup required**
(timesheets, receipts, sub invoices, lien waivers, certified payroll, MWBE
forms), **Reimbursables** (what is billable, markup, pre-approval, caps),
**Hourly terms** (rates, who may bill, not-to-exceed, notice before the cap),
**Client requests since the contract** (each request, who made it, the date,
and whether a later email shows it was done).

Where an email changes a contract term, show both and mark the email as the
later one. You are not deciding whether the email amended the contract: say
that a person should confirm it.

## 4. Work completed in the cycle

Ask for the cycle if the user did not give one; default to the calendar
month just ended and say that you assumed it.

Evidence that work was completed, in the cycle's dates:

- Billable milestones whose % complete is above what the invoices cover, or
  whose due date fell in the cycle (`milestones`). When `invoices` is
  empty you cannot tell what is already billed: list the milestones and
  their % complete and say that the comparison needs the invoice register.
- What went out: transmittals and submissions in the Outgoing folders
  (`list_project_documents`), and outgoing email with deliverables attached.
- Construction administration: RFIs and submittals answered in the cycle
  (`search_rfis_submittals`), site visits and reports, meetings attended
  (`project_briefing`, filed minutes).
- Additional services work started (Step 7).

Report it as a list of dated events grouped by phase. The % complete in the
PMS is the PM's entry; quote it with that label. Do not propose a
percentage of your own and do not multiply a fee by one.

## 5. Hourly and not-to-exceed work

Run this when the project, a phase, or an additional service is hourly.

Report: the rates in force and their source; the cap and what it covers,
quoted from the contract; any notice the contract requires before the cap
(often at a stated percentage); and who the contract allows to bill.

Then the hours position. The PMS does not keep timesheets. Hours appear
there only as line items on invoices entered with the hours method. So:

- If the PMS invoices carry hours, `invoiced.hoursBilledByRole` totals them
  by role; compare the amount with the cap.
- Ask the user for the timesheet or work-in-progress export for the cycle.
  With it, show hours by person against the rate schedule, flag anyone
  billing a role or rate the schedule does not have, and work out what is
  left under the cap after this cycle.
- Without it, say that hours worked but not yet invoiced are not visible to
  you, and give only the billed position.

Flag, each with its numbers: billed plus this cycle within 20% of the cap;
past the contract's notice threshold with no notice email on file
(`search_emails`); work continuing after the cap is reached.

## 6. Unpaid invoices

Sources, in this order: the aging report or register the user gave you; the
PMS `invoices` (unpaid is `open: true`); the user's
`list_followups` with `kind: "payment"`; and filed email
(`search_emails`: "invoice" with "past due", "outstanding", "status of
payment", "remittance", "check", "ACH").

For each open invoice give: number, date, amount, amount received, days since
the invoice date, and the date payment is due under the terms from Step 3.
With no payment terms on record, give the days outstanding and say no due
date can be worked out. On a pay-when-paid contract, say that the clock
depends on the prime being paid, which the record usually does not show.

Then what was done about it: the last email to or from the client on that
invoice, with its date. An invoice the client disputed or sent back is not
"late": list it under **Returned or disputed** with the client's reason
quoted, because the fix is a corrected invoice, not a reminder.

## 7. Unapproved additional services and change orders

From `additionalServices.items`: every entry whose `state` is not
`approved`. Split them:

- **Sent, not approved**: `sentToClient` true. Give days since `dateSent`.
- **Not sent**: drafted in the PMS only.

Then look for added scope the PMS does not list: `search_emails` for
"additional services", "add service", "added scope", "out of scope",
"change order", "proceed", "authorization", "notice to proceed", "fee
proposal". An email in which the client asks for work outside the scope, or
Setty says a fee will follow, with no matching entry, goes under **Possible
additional service, not logged**, quoted and dated.

For each unapproved item, check whether the work has started: a deliverable
issued, hours on a timesheet export, a milestone moved. Work under way
without written approval is the first thing in the report. Quote any written
approval you find (an email saying "proceed" is evidence; whether it is
enough under the contract is for a person to decide). The construction
change log is not this list; do not read it into it.

## 8. Checking a draft invoice

When the user gives you an invoice to check, read it and go down the Step 3
instructions one by one: met, not met, or cannot tell from the invoice.
Then check the arithmetic the invoice itself shows (lines against total,
previous plus current against to date, retainage), the rates against the
schedule, the reference numbers against the record, and the period against
the cycle. Report what does not agree, with both numbers. You are checking
the invoice against the instructions, not approving it.

## 9. The billing sheet

Use this layout. Leave out a section the request did not cover; keep a
section that was covered and came back empty, and say it is empty.

    BILLING SHEET
    Project:   <number> <name>
    Client:    <who is invoiced>   Owner: <agency>
    Basis:     <fee type> / <billing method>   Cycle: <dates>
    Sources:   <PMS record as of today; contract file; N emails; what the user supplied>

    NEEDS ATTENTION
    <at most six lines, worst first: work without approval, cap nearly
     reached, invoice returned, payment long overdue, instruction not met>

    BILLING INSTRUCTIONS            <Step 3, by heading, each with its source>
    WORK COMPLETED THIS CYCLE       <Step 4>
    HOURLY POSITION                 <Step 5, hourly work only>
    UNPAID INVOICES                 <Step 6, oldest first>
    UNAPPROVED ADDITIONAL SERVICES  <Step 7>
    NOT FOUND IN THE RECORD         <what you looked for and where, and what
                                     the user could give you to fill it>

Amounts as the source writes them. Dates as YYYY-MM-DD. Give totals only
when every line under them came from the same source.

## 10. Saving and follow-ups, only when the user says yes

After the sheet, offer once, in two short lines:

- **Save the billing instructions to the project.** On yes, `save_knowledge`
  with the `projectNumber`, a `summary` that begins "Billing instructions:"
  and carries the instructions in a few sentences, and the `source` list.
  One entry per project; when an earlier one exists (`search_knowledge`),
  say what changed. Then read the response and report exactly what
  happened: an entry that quotes contract terms is usually held for a
  reviewer before the team sees it. Held is not shared; say which it is.
- **Put the chases on your follow-up list.** On yes, `create_followup` for
  each item the user picks: `kind: "payment"` for an unpaid invoice (label
  "Invoice 4", the amount, the client contact), `kind: "approval"` for an
  additional service awaiting approval, `kind: "info"` for something the
  client owes before an invoice can go. Check `list_followups` first so an
  item already tracked is not added twice. Follow-ups belong to the user who
  is signed in, and tracking sends nothing.

Offer to draft the reminder or the notice email as text for the user to
send. Do not send it.

## What this skill never does

- Create, change, number or send an invoice, or change a fee, a milestone's
  % complete, or any PMS billing field.
- Mark an invoice paid or an additional service approved.
- Email or call a client, a prime or accounts payable.
- State an amount, an hour count, a date or an approval the record does not
  contain, or treat an empty PMS field as a fact.
- Decide what the contract means where its terms and a later email disagree,
  or whether an email is a valid authorization. It shows both to a person.
