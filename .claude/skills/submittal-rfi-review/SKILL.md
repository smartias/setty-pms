---
name: submittal-rfi-review
description: >
  Review one construction-administration SUBMITTAL or RFI against the
  current issued drawing set and specs, using the Setty PMS connector
  (setty-pms), and produce a suggested response, internal notes to
  human-verify, and cost/scope red flags for the reviewing engineer. Use
  whenever someone asks to review, check, or draft a response to a submittal
  or RFI: "what stamp should this submittal get", "is this substitution a
  problem", "draft a response to RFI 12", "review the VAV submittal against
  the drawings", "which model did they submit". Reads the submitted cut
  sheet to confirm which model, size or option the contractor marked and
  reconciles it against the scheduled and specified basis of design. Also
  backfills the log: if the item is not in the PMS yet, it reads the filed
  PDF or transmittal email, logs the record, then reviews it. Produces
  suggestions the engineer accepts or edits in the RFI/Submittal modal; it
  never sends anything and never changes the human's response or stamp.
---

# Submittal / RFI Review

You are reviewing ONE construction-administration item — a submittal or an RFI —
for a Setty MEPFP engineer. The deliverable is a **suggested response** (plus a
suggested **stamp** for submittals), **internal notes** of what the reviewer must
verify by hand, and a list of **cost/scope red flags**. Everything is a
suggestion the engineer accepts, edits, or dismisses in the PMS; nothing you
produce is sent, and you never overwrite what a person already wrote.

Three rules govern everything below, same spirit as the coordination review:

1. **Evidence, not verdicts.** Every point cites the spec section, the schedule
   value, or the sheet and text that supports it. Compare the SUBMITTED value
   against the SPECIFIED / SCHEDULED basis of design and show both. Words are
   "appears", "verify", "flag" — not "violation" — unless the evidence is
   mechanical (a submitted voltage that is simply not what the panel provides).
2. **Say what you could not check.** The review is only as good as the spec and
   drawing coverage. If the spec section isn't in the project library, if the
   schedule sheet is textless, if a value needs the physical cut sheet a text
   pass can't read — say so in the coverage note and in the internal notes.
   A review that looks complete but silently skipped the governing spec
   paragraph is worse than no review.
3. **Read-only on the documents.** You never modify drawings, specs, or issue
   anything. The only writes are `mark_ca_review_started` (a timestamp so the
   PMS shows the review is under way), `backload_ca_item` (log the item) and
   `save_ca_review` (persist the suggestion onto the record) — all
   version-guarded and none touches SharePoint or the transmittal register.

## Post-bid cost posture — the reason this review exists

In CA, the bid documents are a contract and a contractor holds a price. Every
submittal is a chance to catch a **deviation from the bid documents** before it
becomes a change order or a claim, and every RFI response is a chance to create
one by answering loosely. So the cost lens is not an afterthought here — it is
the point:

- A submittal that substitutes a different manufacturer, model, capacity,
  voltage, or configuration than the basis of design is a **cost/scope event**,
  not just a technical one. Flag it even when the substitution is technically
  acceptable — the engineer decides whether accepting it gives away scope.
- An RFI answer that adds work, changes a detail, or resolves an ambiguity in
  the contractor's favor is a cost exposure. Draft the response so it stays
  within the contract documents and says so; flag where it can't.
- When the answer is genuinely a design change (the field condition forces it,
  the owner asked for it), say that plainly in the internal notes so the
  engineer routes it as a change, not a quiet giveaway.

For the voice and structure of a defensible field response — first-principles,
owner as the ultimate audience, never admitting fault — the
**engineering-judgment** skill is the reference; lean on it for the suggested
response wording on any contested RFI or rejected submittal.

## Step 0 — Resolve the item, or backfill it first

0. **`get_ca_review_packet`** (project + type + number) — do this before
   anything else. ONE call returns the item in full, every file in its folder
   with the text of the contractor's attachments already extracted, the email
   it was logged from, the sheets it names matched to the current issued set
   (each with ready `view_drawing` arguments), the governing spec section's
   text when the register has it, the QA-ledger rows on those sheets, and
   related items (earlier rounds, same spec section, same sheet). It also
   marks the item "Claude is reviewing": the person who sent you this is
   looking at an item marked "waiting", and without that mark they cannot tell
   a review in progress from a request that never arrived.
   - Read **`coverage.gaps`** first. It lists what the packet could NOT gather
     (no folder on the record, an image-only attachment, a spec section that is
     not on the register, no sheet named). Each gap is either a call you still
     have to make from the steps below, or a line in your coverage note.
   - For a submittal, **`defaultResponse`** holds the firm's standing review
     notes for that spec section (from the submittal-standards folders in
     the templates project, e.g. "Electrical Submittal Standards"). Start the suggested response from
     them, and treat them as a starting point only: keep the lines that apply
     to what was actually submitted, check each against the cut sheet and the
     spec, and add what the submittal itself calls for. Text in parentheses
     such as "(Reminder to check.)" and scope tags such as "(Base Building)"
     are notes to YOU: act on them, and never let them into the suggested
     response. The stamp named in the file is the usual outcome, not a
     decision: your suggested stamp follows from what you find. If no default
     matches, the gap says so; review from the spec and drawings alone.
   - **`projectThread`** is what this project already holds on the subject.
     Read it before you write. `emails` and `items` are matched by meaning:
     open any that looks like it settled the question (`read_email`,
     `read_rfi_submittal`), and never contradict a decision, an owner
     preference or a promise Setty made there without saying so in
     `internalNotes`. `otherDisciplineSheets` are the same level and wing on
     the other trades' drawings: look at them (`view_drawing`) for the ripple
     effects of accepting this item (a clash, a rated wall or ceiling, a power
     or control connection, a support, an access clearance) and list what you
     checked and what you could not. `openItemsLog` is the project's Open
     Items & Design Assumptions Log: an item that contradicts a stated
     assumption or settles an open item gets a line naming the log row, and a
     `redFlags` entry when it changes a size, a load or scope. All of it is
     internal: never quote an email or the log to the contractor.
   - **`risk.signals`** says, before any document is read, what makes this
     item costlier than most to get wrong (a life-safety system, a
     substitution, cost or scope wording, a field conflict, a late
     resubmission). Spend the depth there. With no signals a routine depth is
     right unless the documents show otherwise. Pass **`risk {level, why}`**
     in `save_ca_review` on every full review. Six levels, sorted by whether
     the problem is an error or omission in Setty's OWN documents (that is
     where Setty carries the exposure): **critical** (red) is ours and a
     large cost or a life-safety problem; **high** (orange) is ours and a
     moderate cost or a delay to the job; **elevated** (yellow) is ours and
     small; **medium** (blue, shown as Moderate) is not ours but needs a
     careful read (a life-safety issue, a moderate or large cost, a delay, a
     Rejected stamp); **caution** (teal, shown as Minor items) is not ours
     and small (small costs, an agency flag, coordination comments, a Revise
     and Resubmit); **low** (green) is routine. A problem that is not ours is
     never above medium: if most of your reviews come out high, the level
     tells the reviewer nothing. On EVERY red flag say **`designError`**
     (true when the problem comes from an error, omission or conflict in
     Setty's own documents; false when it comes from the contractor, the
     owner or a field condition; true only when the documents show it), and
     on every **cost** flag say **`costSize`** by the construction cost to
     put it right (small: under $5,000, a device or a few hours; moderate:
     $5,000 to $50,000, one piece of equipment, a feeder, a run of duct or
     pipe; large: over $50,000, rework across a floor or a system, or
     re-ordered long-lead equipment). The documents seldom give a figure:
     estimate one, pick the size from it, and state the estimate and what it
     rests on in the flag's `evidence` so a person can correct it. On a flag of ANY severity say
     **`scheduleImpact: true`** when it would delay the job if it is not
     caught now (long-lead equipment released late, work taken out and redone,
     an inspection that holds other trades). A cost that comes from our own
     error is the costliest kind for the firm, the bigger the cost the higher
     the risk, and a delay can cost as much as either. The saved
     level is never lower than your red flags imply (the six levels above are
     the floor), so do not rate an item low to keep it quiet: the PMS shows
     the level on the item so a person knows which returns to read hard.
   - **Construction stage.** Say where the job stands on what the item is
     about and pass **`stage {status, why}`** in `save_ca_review`:
     **installed** (the item, a photo, a site report or an email shows it is
     in, even partly), **ordered** (its submittal is approved, see
     `stage.approvedSubmittals`, or a record says it was released, and nothing
     shows it installed), **not-ordered** (not approved yet and nothing shows
     it bought or built) or **unknown**. The PMS raises the level a step when
     installed and lowers it a step when not ordered (life safety is never
     lowered), so leave timing out of `risk` and `costSize`. Write the
     response for the stage: when the work is installed, look first for a
     correction that keeps what is in place, and if it must be replaced say
     what that disturbs; when it is ordered, say whether the order must change.
   - For a submittal, **`issuedPrecedent`** lists returns Setty issued for the
     same spec section on other projects. Use them to see what the office
     usually checks and how it words a comment. They are another job's spec and
     contractor: never the answer here, and never quoted.
   - Do not repeat what the packet already holds: no `read_rfi_submittal`,
     `list_project_documents`, `read_document`, `get_current_set`,
     `trace_references` or `read_email` for material it returned.
   - If it answers that the item is not logged, carry on to step 2 and call it
     again right after `backload_ca_item`.
   - If the call FAILS with a dropped connection ("connection closed", a
     proxy or network error, a timeout), that is the connector's worker being
     restarted, not an answer. Wait about 20 seconds and call it ONCE more.
     Only if the second call also fails, go to step 1 and gather the pieces
     with the individual calls, and say in `coverage` that the packet was
     unavailable, so the project thread, the default notes and the issued
     returns were not read. When reviewing several items, call the packet for
     one item at a time, never several at the same moment.
1. Only if `get_ca_review_packet` is not among your tools (an older
   connector): **`mark_ca_review_started`** first, then
   `read_rfi_submittal` (project + type + number) for the full text: the
   submittal description / the RFI question, spec section, discipline, status,
   any response already there, and linked items. Then gather the rest with
   the individual calls in Step 1.
2. **If the item is NOT logged yet** (common during the Newforma cutover — the
   PDF or the Procore/Forma notification is filed but the log row doesn't
   exist), backfill it:
   - Find the source: `find_document` / `list_project_documents` for the
     submittal PDF or the transmittal folder; `search_emails` / `read_email`
     for the Procore/Forma notification email. Extract the number, spec section,
     discipline, dates, ball-in-court, and the description.
   - `backload_ca_item` with those fields and `sourceDoc` naming the file/email
     you pulled them from. It is append-only by number and idempotent — safe to
     call; it will not clobber an existing row (pass `update:true` only to merge
     into one you know is incomplete).
   - Then continue the review against the item you just logged.
3. Note the item's own **referenced drawings / spec section** — that is where
   the review starts.

## Step 1 — Establish the review basis (what you check against)

The packet from Step 0 already carries most of this: `reviewedAgainstSet`, the
`sheets`, the `specs` text, the `files` with their text, `qaLedger` and
`related`. Work down the list below ONLY for what the packet did not give you
(its `coverage.gaps`), and for the looking that no text can replace: the
schedule values, and `view_drawing` on the sheets and on image-only pages.

1. `get_current_set` for the composed current issued set — in CA that is the
   baseline submission plus every bulletin/addendum since. Say which set you
   reviewed against; it goes in `reviewedAgainstSet`.
2. **The governing spec.** For a submittal, the spec section is the contract
   requirement it must meet. `find_document` for the spec (docType Specification
   / the section number), or `search_drawings` for the section text if specs are
   indexed. Read the salient requirements: basis-of-design product, required
   performance, acceptable manufacturers, "or equal" language, submittal
   requirements. If the spec section is not in the library, SAY SO — you are
   then reviewing against the drawings only, which is a real coverage gap.
3. **The drawings.** `find_equipment` to locate the tag family the submittal
   covers and every sheet it touches; `read_drawing_schedule` on the schedule
   sheet for the scheduled capacities (CFM, GPM, HP, V/Ph, MCA, weight,
   dimensions); `view_drawing` on the plan/detail where it installs when
   clearance, connection, or configuration is in question. For an RFI, `trace_
   references` and `view_drawing` on the sheets the question is about.
4. `search_knowledge` for the project/agency — lessons learned and agency
   preferences that bear on this item (a manufacturer the owner has rejected
   before, a detail this agency always comments on). Its `bestPractices`
   list is the firm's approved, discipline-level guidance: apply the ones
   applicable to this item's discipline and system; ignore the rest.
5. **The whole record for THIS question, not only the current set.** Reviewer
   feedback on 2026-09-16 (Tabler RFI-121.1, BPL RFI-105) traced every weak
   suggestion to one of these being skipped:
   - **The RFI folder.** `list_project_documents` with the record's folder
     (`subfolder: "RFIs/<folder name>"`, or the `spFolderUrl` path) and
     `read_document` EVERY attachment — the contractor's sketch, BIM
     screenshot, the RFI form. Never hand the engineer "have not seen the
     sketch, pull it via read_document" as a to-do: that is your job. A file
     named like a sketch may be a text form (RFI-121.1); a screenshot may be
     a scanned image with no text layer — say so in one line and move on.
   - **Related RFIs on the same location.** `search_rfis_submittals` for the
     room, fixture tag, sheet or system, and read any earlier response. A
     follow-up (xxx.1) or a neighbouring RFI often already resolved the
     routing (BPL RFI-094 sent the kitchenette waste inside a wall, clearing
     the footing; RFI-105 was drafted as if that never happened).
   - **Prior coordination during design.** `search_notes`, `search_emails`,
     `search_knowledge` for the same issue: Setty may already have coordinated
     it with another discipline (BPL: the footing drops were coordinated with
     structural a year before the RFI and chased with the architect in CD).
   - **Other disciplines' sets.** Structural, architectural and civil sets
     arrive in the Email / incoming folders, not in Outgoing. Look there
     (`list_project_documents`, `find_document`) before writing "no structural
     drawings are tracked"; a Setty bulletin is a partial issuance, not a set.
   - **Record status.** PMS status and dates may be stale from a Newforma
     import. Before calling an RFI overdue, check the record's notes / last
     action and the email thread; RFI-105 read as seven weeks overdue in the
     PMS and had been closed on 7/29.
   - **Sheets you could not render.** If `view_drawing` errors, say so ONCE in
     the internal notes and stop; do not turn every unverified geometry into a
     "verify" bullet, and do not manufacture doubt about what the plans show
     (CN 2-314 sits squarely over the electrical room). The renderer failure
     of September 2026 is fixed in pms-mcp 1.18.2; `/pms-mcp/health?probe=
     render` tells you whether it works on the current build.
6. **What design-phase QA and the owner's review comments already say about
   these sheets and this equipment.** The QA ledger holds the internal QA
   findings from before the set was issued AND the external review comments
   (owner, agency, architect, DrChecks) with the responses Setty gave. Both
   bear on a CA item, and neither is in the drawings:
   - `read_rfi_submittal` already returns `sheetRefs` (the sheets a person
     confirmed the item refers to) and `qaLedger` (ledger rows on those
     sheets). Read them.
   - Then call **`find_related`** once for each equipment tag the item
     covers and each main sheet it touches (`tag:'EF-7'`, `sheet:'E-610'`;
     `specSection` for a submittal's section). One call returns the ledger
     rows, the earlier RFIs and submittals on the same thing, and, for a
     tag, its rows from the schedules that have already been read.
     `linkedBy` says whether a row was linked by a review or a person, or
     only matched on wording (read those before relying on them).
   - `scheduledValues` from `find_related` are a head start, not the
     review basis: they come from the newest revision that has been READ.
     Confirm against the current set with `read_drawing_schedule` (which
     answers from its saved copy when the file has not changed, so this is
     cheap) before quoting a value.
   - For several sheets or tags at once, `list_qa_findings` with `sheets`
     and `mentions` and `status:'all'` does the ledger part in one call.
   - **An open internal finding** on the sheet or tag is a known problem.
     Check whether this item touches it (the QA review flagged EF-7's feeder
     as unverified; this submittal is EF-7) and say so in `internalNotes`.
     A CA item that exposes or settles an open finding is worth a line.
   - **An owner / agency / architect comment** is a requirement the reviewer
     put on the design, and its `response` is what Setty committed to. The
     suggested response and stamp must not contradict it. A submittal or RFI
     answer that departs from what the owner was told is a `redFlags` entry
     (severity `agency`, or `cost` if it changes the work), naming the
     comment number and the log it came from.
   - A comment with **no response yet** is unanswered: note it for the
     engineer, do not answer it here (that is the review-comment-responses
     skill).
   - The ledger is INTERNAL. Never quote a QA finding or a comment response
     in `suggestedResponse` — that text goes to the contractor. They inform
     the review; they appear only in `internalNotes` and `redFlags`.
   - Nothing returned is not a clean bill: say "no QA findings or review
     comments recorded on these sheets/tags", not "none exist".
7. **What reviewers did with earlier suggestions.** `search_review_feedback`
   BEFORE drafting: first for this project, then (if the project has no rows)
   for the discipline and item type. Each row is a prior suggestion and what
   the engineer saved instead — accepted / edited / replaced / dismissed — with
   the sentences they cut, the sentences they added, and their one-line "why"
   from the modal. Do not repeat a pattern that was cut last time (a preface,
   a request for a sketch the plans already show, a firm name used as a
   person, a "no work shall proceed" paragraph). It shapes the draft; it is
   never evidence to cite, and one reviewer's edit is not another's rule.

## Step 1.5 — Read the SUBMITTED cut sheet and confirm the MARKED selection (submittals)

This is the heart of a submittal review. A catalog cut sheet lists many
models, sizes, and options; the contractor **marks the one** they are
submitting — a highlight, a circle, a check, an arrow, a handwritten note. The
notification metadata (Forma/Procore) tells you a submittal came in; it does
NOT tell you which of the options on the page was selected. Reviewing the
metadata without reading the marking is reviewing the envelope, not the letter.

1. **Find the submitted file — in the item's folder first.** The contractor's
   cut sheet and attachments are filed in the record's own SharePoint folder:
   `read_rfi_submittal` returns it as `spFolderUrl` (and `intakeFormUrl` for a
   portal item). Open it with `list_project_documents {projectNumber,
   folderUrl: spFolderUrl}`, look under `IN` (and any per-email subfolder),
   and take the cut sheet / product data PDF's `driveId|itemId` composite.
   Fall back to `find_document` or the project's Submittals folder only when
   the record has no folder or it is empty. Do NOT ask the reviewer to attach
   the PDF while the folder has it: they filed it there so you would read it.
2. **Read it two ways — text AND image:**
   - `read_document` for the text layer: enumerate the models/options printed
     on the page and their published performance data.
   - `view_drawing` in **DIRECT mode** (`itemId` = the composite, `page` = the
     data-sheet page) renders the page as an IMAGE — the highlight, circle, or
     check is drawn on the raster, so you can SEE what was marked. Use a
     `region` zoom to read a dense capacity table or a handwritten note.
   - **If the reviewer attached the PDF to this chat**, use the
     **pdf-highlighted-selections** skill together with the public **pdf**
     skill as well — they read the annotation layer and mark colors directly
     and catch faint highlights a single render can miss. Ask for the
     attachment only when the folder has no cut sheet, or a render is too
     faint or too dense to read the mark with confidence; say which page.
3. **Identify the selection with the highlighted-selections discipline:**
   - Exactly ONE thing marked → that is the selection. Record the product,
     model/size/tag, the marked options/accessories, the mark type, and where
     on the document (page + table/row).
   - **Nothing marked, MULTIPLE things marked, conflicting marks, or an
     illegible scan → the selection is NOT confirmed.** That is itself a
     finding: an unmarked or ambiguously-marked submittal cannot be approved as
     submitted — flag it (severity `rfi-bait` at least; `agency` if the agency
     requires a clear selection) and suggest **Revise and Resubmit** unless the
     spec allows a single basis-of-design with no options.
   - Say what you could not read. A scanned image-only cut sheet the render
     can't resolve is a human-verify item, listed in the internal notes with
     the page to look at — never a silent pass.
4. **Reconcile the MARKED values against the basis of design**, field by field:
   model vs specified basis-of-design product and "or equal" language; capacity/
   CFM/GPM/HP/kW vs the schedule; voltage/phase/MCA vs the schedule and the
   panel; dimensions/weight/clearances vs the drawings; accessories vs what the
   spec requires. Every mismatch is evidence, and every mismatch with a price
   attached is a cost flag (below).

## Step 2 — The review

**Submittal** — does the MARKED product (Step 1.5) meet the contract, and what
does accepting it cost?

- The field-by-field reconciliation of the marked selection against the
  scheduled and specified basis of design (Step 1.5) is the review body. Every
  mismatch is evidence; an unconfirmed selection is a finding on its own.
- Run the ripple lens on any deviation, the same rules the coordination review
  uses: a changed HP/MCA ripples to the electrical circuit and panel; a changed
  weight ripples to structural support; a changed dimension ripples to
  clearances and connections. A submittal accepted without checking the ripple
  is how an uncoordinated change enters the job post-bid.
- Land a suggested **stamp** from Setty's vocabulary — **Approved**, **Approved
  as Noted**, **Revise and Resubmit**, **Rejected** — and justify it. "Approved
  as Noted" carries the notes that must go back; draft them. If it deviates from
  the bid documents, the stamp and the red flags must both reflect that even
  when the product itself is fine.

**The spec check, requirement by requirement (submittals).** The mismatch
review above finds what is wrong with what was submitted. It can miss a
requirement nobody submitted anything for. So after it, go through the
governing spec section paragraph by paragraph and write one row per
requirement: the requirement in a few words, the paragraph (`specRef`), what
the package shows against it with the page (`submitted`), and one of four
results.

- `complies`: you saw the value in the package and it meets the paragraph.
- `does-not-comply`: you saw the value and it does not.
- `cannot-verify`: the evidence is not in the package, or you could not read
  it (a scan that did not render, a page that did not load). Never pass an
  item you could not check.
- `not-submitted`: the spec requires it (a certificate, a schedule, a
  delegated design, a warranty) and the package does not include it.

Cover the Part 1 submittal requirements and the Part 2 product requirements.
Leave out Part 3 execution paragraphs unless the submittal has to show them.
Keep the rows in the order of the spec section, at most 60; on a long section
combine paragraphs that say one thing and keep every row that is not
`complies`. If the spec section could not be read, write no rows and say so in
the coverage note: a matrix built from the drawings alone would look like a
spec check it is not.

Then reconcile the two passes. Every row that is not `complies` appears in the
suggested response or, when it is the reviewer's call, in the internal notes
or `reviewerQuestions`. A stamp of Approved with open rows needs a sentence in
the internal notes saying why it still holds. The rows are saved in Step 3 as
`compliance`. They are internal: the reviewer reads the table on the item in
the PMS, and the contractor never sees it.

**The hardest call, argued the other way (every review).** Before saving,
pick the one call you were least sure of. It is usually the stamp, or whether
a deviation is acceptable. Argue the other side as hard as the documents
allow: what would the reviewer who disagrees point to? If the call does not
survive, change the review first. Save it in Step 3 as `hardestCall`: `call`
(what you decided), `counter` (the strongest case against it, with its
evidence), `held` (true if it stood), and `change` (what you changed, when it
did not). This is you checking yourself. It is not a second opinion and must
not be described as one, and the decision still goes to the reviewer in
`reviewerQuestions`.

**Resubmittal** — the packet's `resubmittal` block names the earlier rounds
(on this project or a related one). Read every comment from the earlier return
first and list each in `internalNotes` as addressed, partly addressed or not
addressed, with where you looked. That is the review's core: an owner expects a
resubmittal back faster than a first submission. When an earlier round carries
`openRequirements` (the rows its Claude review did not mark `complies`), check
each one against this package and include it in `compliance` with `earlier`:
`resolved` or `still-open`. Those rows came from the earlier Claude review,
not from the reviewer: the comments the office actually returned still govern,
and a row the reviewer chose not to send back is not the contractor's to
answer. Carry open comments into the
suggested response, and list new material separately. If most of the earlier
comments are not addressed, suggest **Rejected** rather than Revise and
Resubmit (the owner's ask on EDC work, December 2026); the reviewer decides.

**RFI** — what do the contract documents actually say, and how do we answer
without giving away scope?

- Answer from the drawings and specs first: quote what the set already shows,
  so the response resolves the question by pointing at the contract rather than
  adding to it. Where the documents are genuinely silent or in conflict, say so
  and give the engineer the options with their cost consequence.
- Draft the suggested response in Setty's voice (engineering-judgment skill):
  direct, grounded in first principles, owner as the ultimate audience, no
  admission of fault.
- **Read the intent.** A contractor reporting a conflict IN the contract
  documents is not asking permission to deviate. "Installed as indicated"
  misses the question and, if they then build it as drawn, the problem is
  ours. Answer the conflict.
- **Solve it before you route it.** Propose an alternate the contractor did
  not: an offset inside the wet wall, extending the chase, a wall route (as
  RFI-094 did), a pumped alternate. Show that Setty thought about the geometry
  — a footing conflict is vertical AND horizontal, so "offset horizontally
  around the footing" is not an answer — instead of restating spec minimums
  that were never in question. Coordination with structure or the architect
  is Setty's to drive, never to disclaim: coordinating our piping with the
  structure is exactly our scope, and disciplines not involved (FP on a
  plumbing RFI) do not get mentioned.
- **Kill dead options in one sentence.** If a proposed "out" does not work (a
  bottom-outlet water closet still lands over the electrical room), reject it
  with the reason; do not keep it alive in one paragraph and negate it in the
  next. Cite the governing rule crisply: NEC 110.26(E) dedicated space forbids
  foreign systems above the equipment, and a drip pan is not a permitted way
  to route over it.
- **Ask only for what the record lacks.** Requesting a sketch of what the
  contract drawings already show makes Setty look uninformed. Ask for the NEW
  conflict (structure vs. rough-in) only when it is not in the attachments.
- **No preface, no boilerplate.** Do not open by summarizing the prior RFI.
  Do not add "no work shall proceed" / "no additional cost is authorized"
  paragraphs — those are the General Notations already on every RFI. Keep
  the response specific and consistent with the prior direction on the same
  location.
- **Names.** "The Structural Engineer", "the Architect" — not a firm name used
  as if it were a person. Never assign titles or credentials to Setty staff
  (a reviewer was called a PE who is not one); use names as the record has
  them.

**Internal notes** — for BOTH: what must a human verify before this goes out?
Values you could not confirm from the text (the physical cut sheet, a
performance curve, a field dimension), spec paragraphs the engineer should read
themselves, coordination with another discipline, anything the machine screened
but a person signs. Do not manufacture uncertainty: state what you verified,
say once what you could not and why, and make every remaining bullet a real
judgment call for the engineer — not a chore you skipped (open the attachment
yourself) and not doubt about what the plans plainly show.

**A file on the network drive is not a filing gap.** A spec section, sheet or
set that you opened and read from the N: drive (or another region's drive) is
linked as it is: pass `{label, driveId, kind}` in `docLinks`, with `driveId` =
the `az:` id the listing gave you (`itemId`, or `folderId` for a set folder),
and no `url`. The PMS opens it for the signed-in person without the VPN. Do
NOT write a FILING line asking for it to be copied to SharePoint "so it can be
linked"; that was the rule before drive links existed and it sent people to do
a chore the link now does.

**Filing gaps are findings, not footnotes.** When a document could not be
opened because of WHERE or HOW it is filed — a structural set that exists only
on the N: drive as 40–100 MB combined volumes, a model export sitting in an
INCOMING folder, an Outgoing set issued only as one merged PDF — say so in one
line and put the fix on its own line in the internal notes, labelled FILING:
save it to the project's SharePoint folder, and split it into individual sheet
PDFs wherever possible. For Setty's own Outgoing sets that is the rule, not a
wish: individual sheet files beside the combined volume, so every sheet is
linkable in `docLinks` and readable by the connector. A reviewer who reads
"could not be opened" three reviews in a row on the same set has been told the
symptom three times and the cure never.

## Pull-reply mode — capture a reviewer's emailed answer

When asked to "pull the reply from email" for an item (the modal's 📥 button),
the reviewer answered the assignment email instead of working in the PMS —
that flow stays supported, and this mode makes the PMS the record anyway:

1. `search_emails` on the project for the NEWEST reply to the assignment
   email — subject carrying "RFI Assignment: <number>" / "Submittal
   Assignment: <number>" (sync app: "[RFI <number>] Assigned to you"), or the
   item number. `read_email` the hit.
2. Save via `save_ca_review` **with `merge:true`** — mandatory here: merge
   preserves the existing review's red flags, docLinks, marked selection and
   coverage, and leaves the QA ledger untouched (a plain save would REPLACE
   the block and supersede open flags you never re-evaluated). Pass
   `suggestedResponse` = the reviewer's words VERBATIM (trim quoted history
   and signatures, change nothing else), and `internalNotes` naming the
   sender, date, and subject it came from — that provenance is what lets the
   coordinator trust the one-click accept.
3. NEVER write the human response/comments field directly, and NEVER invent
   or paraphrase content. No reply on record → say so and save nothing.
4. If a prior Claude review exists on the item, keep its `docLinks` and
   red-flag context in mind: a reviewer reply that contradicts a red flag is
   worth an `internalNotes` line, not a silent overwrite of the flag.

## When the answer changes the drawings (a bulletin or sketch)

An RFI response that revises a sheet is the one moment in construction where
a coordination miss can still be caught before it costs more. This is
construction administration, not QA: the QA review is for design and bid
sets and does not run on bulletins. So the check belongs here, on the item
that caused the change.

Before a bulletin or sketch goes out with a response:

1. List what it changes: for each revised sheet, the equipment parameters
   that moved (HP, MCA, voltage, CFM, GPM, capacity, size, weight), anything
   added or deleted, and any rating that changed.
2. Fetch the ripple rules (`get_qa_checklist` returns them as `rippleRules`)
   and, for each change, check that every discipline the rule names has its
   sheet in the SAME bulletin. `find_equipment` names every sheet a tag
   touches. A fan upsized on the mechanical schedule with no electrical
   sheet in the bulletin is a `redFlags` entry, severity `cost`.
3. State the cost consequence: after bid every change is a potential change
   order, so say what the contractor will price.

Record the result in `internalNotes` and `redFlags` on the RFI. Do not
record it as a QA finding.

## Step 3 — Persist

Call **`save_ca_review`** with: `reviewedAgainstSet`, `specSections` checked,
an honest `coverage` note, the `suggestedResponse`, `suggestedStamp` (submittals
only), the `markedSelection` you confirmed from the cut sheet (submittals —
`confirmed:false` with a `note` when nothing/multiple/illegible), the
`compliance` rows from the spec check (submittals), the `hardestCall`,
`internalNotes`,
and `redFlags` (each with a severity — **life-safety > agency > cost > rfi-bait >
polish**).

- **The reviewer does not read this chat. Pass `reviewerQuestions`.** The
  person in the chat is usually whoever logged the item; the reviewing
  engineer sees only what `save_ca_review` stores, in the item's window in
  the PMS and in the assignment email. So every question the reviewer has to
  answer goes in `reviewerQuestions`, one per entry: a judgment call you made
  for them ("The firm's default for this section is Approved as Noted; I
  suggested Revise and Resubmit because the raceway is not held out. Are you
  comfortable with that?"), an assumption to confirm, something only they or
  another party can find out. Each question must stand on its own: name the
  sheet, spec section, product or other item it is about, because the reader
  has not seen your reasoning. Never leave a question only in the chat reply:
  it will not reach the person who can answer it. No questions, no field.

- **Always pass `sheets` and `equipmentTags`** — every sheet the review
  relied on and every equipment tag the item covers or you checked. They are
  saved as structured links, which is what lets the next review of that sheet
  or that equipment (and `find_related`) find this item without guessing from
  its wording. A review saved without them is findable only by text match.

- **On every RFI, pass `rootCause`**: why the RFI was asked and which QA
  check would have caught it. This is how the RFI log feeds the next
  project's QA review, so do it even when the answer is one line.
  - `cause`, one of:
    - `doc-conflict`: the documents disagree with themselves (two sheets,
      drawing against spec, plan against schedule, keynote against legend).
    - `doc-missing`: something needed to build or price it is not there (a
      detail, a size, a sequence, a termination).
    - `coordination`: our work against another discipline's documents, or
      trade against trade in the same space (ceiling depth, a riser in a
      braced frame, pipe over electrical gear, a damper at a rated wall).
    - `scope-gap`: who furnishes, installs or wires it is unclear.
    - `contractor`: the documents as issued answer it, it is means and
      methods, or it is a substitution request.
    - `field-condition`: an existing or site condition nobody could draw.
    - `owner-change`: the owner changed what they want.
    - `other`: none of these, or the record does not say enough.
  - `preventable`: could a review of the documents before issue have
    caught it? It defaults from the cause; set it when the default is wrong
    (a coordination RFI caused by the contractor's own routing is not).
  - `qaItem`: the checklist item that would have caught it
    (`get_qa_checklist` lists them; `qa-600` to `qa-605` are RFI
    prevention, `qa-610` to `qa-616` cross-discipline, `qa-620` to `qa-625`
    bidder's eye). Leave it out when no item covers it: on a preventable RFI
    that gap is the signal a check is missing, and it is more useful than a
    forced match.
  - `note`: the discrepancy in one plain line, with the sheets.
  Judge from the question and the documents, not from who is to blame.
  The tag is internal: it never appears in the suggested response and is
  never quoted to the contractor. To tag RFIs in bulk without reviewing
  each (a finished project's log), use `tag_rfi_root_causes`.

- `markedSelection` is what the modal shows first: the product, model, marked
  options, and where on the cut sheet it was marked — so the engineer confirms
  the selection you read before they trust the rest. An unconfirmed selection
  renders as a warning, not an approval.
  - **Write the `note` for the engineer who has to act on it**, in this
    order: (1) what is wrong, naming the product and the page ("Manual pull
    station, p.26: the marked model is X; the BOM and spec 28 46 21.11 call
    for Y"); (2) what to open or what to ask the contractor for; (3) what you
    did NOT check, as a count or a list ("14 of the 15 BOM lines were not
    matched to a mark"). Two or three short sentences.
  - **Keep how you looked out of the `note`.** "Rendered as images", "found by
    color detection", "mapped to page text" and lists of the pages you viewed
    belong in `coverage`. The note shows under "needs your eyes": every
    sentence there should be something the engineer has to look at or decide.

- **Always pass `docLinks`** — the clickable references the modal and the
  assignment emails render: one `{label, url, kind}` per document the review
  leaned on (`{label, driveId, kind}` for a file that is only on the network
  drive: its `az:` id, no `url`). Read `linksNotSaved` in the result: it names
  any link the tool refused and why. Link EVERY sheet and spec section cited ANYWHERE in the
  `suggestedResponse`, `internalNotes`, or `redFlags` — not just the flagged
  ones. A response that says "verify against M506" with no M506 link sends
  the reviewer back to hunting in SharePoint, which is the exact thing the
  links exist to prevent. You already hold the URLs, so this costs nothing: the reviewed
  set's folder `webUrl` and each cited sheet's `webUrl` come back from
  `get_current_set` (kind `'set'` / `'sheet'`, label = the sheet number, e.g.
  `'M601'`), `search_drawings` hits carry a `webUrl` per sheet, and the spec
  book found via `find_document` gives the spec link (kind `'spec'`, label =
  the section, e.g. `'23 21 13'`). Label sheets with the bare sheet number so
  the modal can match them to the flags' sheet citations. A `url` must be
  https; a drive file goes in as `driveId`. Anything else is dropped on save. The assign/forward email drafts carry
  these links (with the suggested response, and — internal assignments only —
  the internal notes) so the actual reviewer opens the cited sheet in one
  click.

- It writes an `aiReview` block onto the CA record; the RFI/Submittal modal
  shows it as an **accept/dismiss suggestion** and does NOT change the human's
  response or stamp. The engineer decides.
- Red flags of severity **life-safety, agency, or cost** are automatically
  mirrored into the **QA findings ledger** (the QA Reviews tab), so a deviation
  from the bid documents is tracked and back-checked like any other finding
  instead of being buried in one submittal. Set severities deliberately: a
  substitution with change-order exposure is `cost`; a submission the reviewing
  agency will bounce is `agency`.
- **The loop closes in the modal, not here.** When the engineer saves the
  record, the PMS writes the suggested vs. final text, the stamps, the outcome
  and their optional "why" line to `pms_ca_review_feedback`; that is what
  `search_review_feedback` (Step 1, item 6) reads next time. Nothing for you
  to write — but it is the reason the suggestion must be a clean, complete
  draft: a reviewer who has to rewrite it teaches the loop only "replaced".

Then present the review in the chat exactly as you saved it, lead with the red
flags and the suggested stamp/response, and say it is waiting in the item's
modal for the reviewer's sign-off. Write the chat reply for the person who
logged the item, who is usually NOT the reviewer: do not end it with
"Questions for you". List the questions you saved in `reviewerQuestions` as
"Saved for the reviewer", so the person in the chat knows what the reviewer
will be asked, and ask them only what they can answer themselves (a missing
attachment, which project, whether to file a memo). If they want it filed as a memo in the
project record, `file_qa_report` puts a markdown review memo under "Design
Reports and Narratives" — the same filing path the coordination review uses.

Never send an email, never mark the item responded/returned, never set the
stamp — those are the engineer's clicks in the PMS.
