---
name: review-comment-responses
description: >
  Draft Setty's responses to external design-review comments (DrChecks,
  owner, architect, agency, code reviewer) for a project, using the Setty
  PMS connector (setty-pms): for every open comment in the QA ledger, verify
  what the current drawings show, choose a disposition (comply, partial,
  clarify, no-change, already-addressed, not-in-scope, defer), write the
  response in Setty's voice with the sheets and revisions it rests on, save
  the drafts so they appear in the PMS QA Reviews tab for the engineer's
  sign-off. It stops at drafts: the Comments & Responses register is built
  only when asked, from the responses a person accepted. Use whenever
  someone asks to respond to, answer, or draft responses for review
  comments, DrChecks, owner or agency comments, a comment log, or says "the
  comments came back", "respond to the SUCF comments", "what do we say to
  comment 14". Also ingests a comment log not in the ledger yet, including
  a marked-up drawing set (Bluebeam clouds, callouts, strikeouts). Drafts
  only: never sends anything, never writes the human response, never closes
  an external comment.
---

# Review Comment Responses

The reviewer sent a numbered list of comments. The deliverable back is the
same list with a **Setty response** beside every number, and it goes out
with (or ahead of) the revised set. This skill produces those responses as
**drafts the engineer accepts, edits, or rejects in the QA Reviews tab**.
The register document comes later, from the accepted responses, and only
when asked (Step 5). The comment rows already live in the
ledger (`pms_qa_findings`, one row per comment, `source` naming the
commenter, `external_ref` = the comment number, the review row's
`source_doc` = the log it came from); this skill adds the response side.

Three rules, same as every QA skill here:

1. **Evidence, not assertion.** Every response names the sheet and revision,
   schedule row, spec paragraph, or correspondence it rests on. "Comply" with
   no sheet cited is not a response. If the fix is not on the drawings yet,
   say what will change and where; do not describe a revision that has not
   been drawn.
2. **Say what you could not verify.** A textless sheet, a spec book not in
   the library, a field condition: name it in `needsVerify` so the engineer
   knows what to eyeball before it goes back. A response that reads finished
   but rests on an unchecked assumption is worse than a flagged one.
3. **Drafts only.** `save_comment_responses` writes the row's `ai_response`
   block and nothing else. The human response, the register that actually
   goes out, and any status close are the engineer's clicks. Never send an
   email; never move an external row past `ready_to_backcheck`.

## Step 0: Resolve the project, the role, and the log

1. `get_project` for the project. Establish **prime vs sub** the way the
   qa-coordination-review skill does: a job contracted directly with the
   owner agency with subconsultants under Setty is PRIME. It changes what a
   response can say (below).
2. `list_qa_findings` with `needsResponse:true`. That is the work list:
   external rows with no accepted response. Group by `review_id`; each group
   is one comment log (`pms_qa_reviews.source_doc`). If several logs are
   open, confirm with the user which one is going back now, or work them in
   date order and say so.
3. **If the result carries `commentLogsNotIngested`**, a register arrived by
   email that nobody ingested. Ask before ingesting unless the user pointed at
   that log; then read it. `read_email` with the recordId returns the filed
   attachment's `itemId` under `filedAttachments` (or use `find_document`
   docType 'Comment Log' for the filed copy). **If `read_email` lists the
   log under `attachmentsNotFiled`, or the email's folder is empty, the file
   never reached SharePoint: stop and say so**, naming the folder
   (`spFolderUrl`) the person should save it into. Do not ingest from the
   email body, and do not draft responses to comments you have not read.
   An Excel log longer than one `read_document` call returns
   `truncated:true` and `nextRead {sheet, rows}`: call again with those two
   values until `nextRead` is gone, so every row is read before ingesting.
   Once you can read it, ingest
   with `record_qa_findings kind:'comment-log'`, `sourceDoc` = the attachment
   name, one row per comment, `externalRef` = the comment number, `source`
   naming the commenter. Prime/sub scope rule applies: on a sub job, comments
   outside MEPFP ingest only when they touch MEPFP work, titled "For
   reference: ..."; on a prime job every comment ingests as a full row.
4. If `list_qa_findings` returns nothing to respond to, say so and stop. Do
   not invent comments from a PDF you were not asked to ingest.

### When the log is a marked-up drawing set

Many reviewers do not send a numbered list: they send the drawing set back
with comments drawn on it. Those comments are PDF annotations, not page
text, so a plain `read_document` returns the sheets exactly as issued and
shows no comments at all. Signs: a file named "...Comments.pdf" whose text
is a drawing set, or a `note` on the read saying the PDF carries markups.

1. Call `read_document {itemId, markups:true}`. It lists every annotation:
   `page`, `type`, `author`, `text` (what the reviewer typed), `onText`
   (the printed text a strikeout or highlight covers) and `region`.
2. **A strikeout is a comment** ("delete this"), even with no text. So is a
   cloud with nothing typed in it: look at what it surrounds.
3. A cloud and the callout or text box pointing at it are two annotations
   for ONE comment. Merge them before you count.
4. **Look at every marked sheet** with `view_drawing {itemId, page, region}`
   before recording: the list gives the words, the sheet shows what they
   point at. Anything you could not tie to a spot goes in `needsVerify`.
   Pen marks and markups flattened into the page are not in the list at
   all, so a marked-up set with zero annotations still needs the sheets
   looked at.
5. Take the sheet number from the page's title block, not the page number.
6. **Numbering.** If the reviewer numbered the comments, use their numbers.
   If not, number by sheet in reading order (`E501-1`, `E501-2`, ...), use
   that as `externalRef`, and say in the chat that the numbering is yours.
7. `source` names the commenter (the annotation `author`, checked against
   who sent the email). Say which sheets carried comments and that the rest
   had none, so the coverage is on the record.

## Step 1: Establish what you are responding against

The response describes the drawings **as they will go back**, so pin the set:

- `get_current_set` for the current issued set, or the named resubmission /
  bulletin folder if the user pointed at one (a `QAQC/` folder is a
  pre-issuance set; responses drafted against it say "revised on the
  resubmission" not "revised on Bulletin #X").
- Note the set name; it goes in `respondingSet` on every draft so the tab
  shows which issue the response accompanies.
- `search_agency_preferences` for the reviewing agency (SUCF, DASNY, SCA,
  DDC, NYCHA...): known preferences and past rejections shape how firmly a
  no-change response can be worded and what a "comply" has to show.
- `search_knowledge` on the project and the agency for prior decisions the
  responses should be consistent with.

## Step 2: Verify each comment against the drawings

For every row in the work list, before drafting anything:

1. Read the comment (`title`, `evidence`, `sheets`, `external_ref`). The
   sheets cited by the reviewer are where to look first.
2. **Check the newest revision of each cited sheet**: `search_drawings` with
   the sheet number (the per-sheet `history` block says which revisions exist
   and whether the text changed), `read_drawing_schedule` for schedule values,
   `view_drawing` when the comment is about something graphic (clearance,
   routing, a symbol). Where the comment cites a spec, `find_document`
   docType 'Spec' and `read_document` with `find:` the section.
3. Decide what is TRUE now:
   - The requested change is on the newest revision: **comply**, cite the
     sheet and revision, describe the change in one clause.
   - Part of it is on the drawings and part is not, or will not be: **partial**,
     say which part and why the rest is not incorporated.
   - The drawings already answered it at the revision the reviewer had:
     **already-addressed**, cite where (sheet, detail, note number).
   - No change is warranted and the drawings, as they are, satisfy the intent:
     **clarify**, explain what the reviewer may have missed, cite it.
   - No change is warranted because the request conflicts with code, the
     design basis, or an owner decision on record: **no-change**, state the
     basis (code section, calc, meeting minute) plainly. This is the one
     disposition that needs the engineer's explicit agreement; always set
     `needsVerify`.
   - Outside Setty's contract: **not-in-scope**, name who owns it. On a SUB
     job this is the normal answer for architectural, structural and civil
     comments (the row is a "For reference" row). On a PRIME job this
     disposition is nearly never right: Setty is responsible for the
     subconsultant's answer, so the response names the sub and their pickup,
     and `needsVerify` says the sub must confirm.
   - Needs an owner decision, a survey, or belongs to a later phase: **defer**,
     say what decision or input is needed and when it will be addressed.
4. **Post-bid posture.** If the project is in bid or construction, a comment
   that forces a change is a cost event. The response still answers the
   comment. Say it ONCE for the log, not on every row: record one `cost`
   finding with `record_qa_findings` that lists the comment numbers forcing
   a change and says "post-bid: confirm with the PM whether these go out by
   addendum, bulletin or change order before the responses go back", and
   lead the chat report with it. Keep a row's `needsVerify` for what is
   specific to that comment; add a post-bid line there only when that one
   comment carries its own cost question (a deleted allowance, a larger
   feeder).
5. **Comments that depend on each other.** When one comment's answer decides
   whether others apply (the reviewer asks to delete a feeder on one sheet
   and to improve the same feeder on another), do not pick a side. Draft the
   deciding comment as **defer** with both outcomes laid out, and on each
   dependent row start `needsVerify` with "Depends on comment N: ..." and
   say in the response what it assumes. List the group together in the chat
   report so the engineer settles the deciding one first.

Never mark a comment "complied" because the reviewer asked for something
reasonable. Only the drawings decide the disposition.

## Step 3: Write the response

Setty's voice (the **engineering-judgment** skill is the reference where it
is installed; the rules below stand on their own where it is not):

- 2 to 4 sentences. First word carries the disposition ("Complied.",
  "Clarification:", "No change:", "Noted; outside Setty's scope..."). Then the
  sheet and revision, then the substance.
- Name sheets with revisions: "M601 Rev 12", "E-402 (Bulletin #3)". Name spec
  sections by number. Name schedule tags.
- No hedging words ("we believe", "should"). No apologies. No promises about
  cost or schedule. Where the engineer must decide, the sentence goes in
  `needsVerify`, not in the response.
- A "Complied" says what changed and where, and stops. Do not add why the
  design is sized or routed that way ("3 in. is used for the 230 ft pull"):
  the reviewer did not ask, and a reason invites a second round. A code
  section or calc belongs in a response only when it is the BASIS of the
  disposition (a no-change, a clarify, or a comply that differs from what
  was asked, e.g. the ground size the code table gives).
- A reviewer who is wrong is answered with the code section or the calc, not
  with adjectives. Where Setty was wrong, say what changed and where, without
  narrative.
- Comments raised on the same issue across several sheets get consistent
  wording; say "See response to comment N" only when the register format
  allows cross-reference, otherwise repeat the answer.

## Step 4: Persist the drafts

Call **`save_comment_responses`** once per comment log (up to 50 responses a
call): `projectNumber`, `respondingSet`, and for each row `findingId`,
`disposition`, `responseText`, `evidence` (the verification from Step 2),
`sheets` with revisions, `needsVerify` where anything is unconfirmed, and
`docLinks` for every sheet and spec the response cites (`url` = the `webUrl`
from `get_current_set`, `search_drawings`, or `find_document`, https only; for
a file that is only on the network drive pass `driveId` = its `az:` id instead
and no `url`. The PMS opens it without the VPN, so it does not need copying to
SharePoint first).

- It writes each row's `ai_response` block. The QA Reviews tab shows it as a
  **draft with Accept / Edit & accept** on the row; accepting writes the human
  response with the engineer's name. Nothing was returned to the reviewer.
- A row that already carries a human response is reported
  `humanResponseExists`; your draft sits beside it and does not replace it.
  Say so in the chat.
- **Status is separate.** For a `comply` whose change is on the newest
  revision, `update_qa_finding` to `ready_to_backcheck` with the sheet and
  revision as the note (the tool stamps it "Auto-backcheck: ..."). External
  rows are NEVER closed here; a person confirms. `not-in-scope` and `defer`
  rows stay `open`. Do not dismiss anything.

## Step 5: The register that goes back

**Only when asked, and only from accepted responses.** Drafting (Steps 0
to 4) ends with the drafts in the QA Reviews tab; it does not build a
register. A person reviews each draft there and accepts or edits it. The
register is built later, as its own request (the QA tab's "Build response
register" button, which appears once every comment of a log has an accepted
response), from the ACCEPTED `response` and `response_disposition` on each
row, never from `ai_response`. One register per comment log; that way there
is never a draft register and a final one filed side by side.

Reviewers want their own list back with the response column filled, in their
format where one exists (a DrChecks export is answered in DrChecks by the
engineer; the register you build is the working copy). Build it with the
**xlsx** skill (or docx if the log arrived as a Word table):

| Comment # | Reviewer | Sheet / Section | Comment | Disposition | Setty Response | Revised sheets |

One row per ledger row, in the reviewer's numbering order, the response text
exactly as saved. Add a short cover block: project, set the responses
accompany, date. Then **`file_qa_report`** with title `Review Comment Responses -
<source_doc without extension>` so the register lands in a dated folder
under Design Reports and Narratives, and hand back the folder link.

## Step 6: Lessons from the comments (offer, then on a yes)

A reviewer who asked for something on this job will ask for it on the next
one. Once the drafts are saved, **offer once**: "Want me to turn the
recurring asks in this log into suggested lessons for future QA reviews?"
Do it only on a yes, or when the request itself asked to harvest comments
("harvest the review comments into the knowledge layer" is a request on its
own, with no log to answer: start here).

1. **`list_comment_lesson_candidates`** with `projectNumber` (this log's
   project), or `owner` for a back-fill across that client's jobs. It
   returns the external comments no lesson links to yet, grouped by owner
   and discipline, each with `commentId`, the comment, the design team's
   answer (`settyResponse`) and the back-check note (`outcome`). Comments
   addressed to the architect or structural engineer are left out.
2. **Draft one lesson per recurring ask**, not one per comment. A group can
   hold several asks; a lone comment is enough when it shows how that client
   reviews (a requirement they enforce, a format they want, a check they
   always make). Skip typos, one-off questions answered for that site, and
   decisions about that building alone.
3. **Write it in your own words.** What a designer should do before the
   next submission to that client, and why, in 1 to 3 sentences, citing the
   client's own standard when the comment names one (e.g. SCA design
   requirements 6.1.6). Never quote the reviewer and never name them: the
   connector refuses a summary that copies 8 or more words of a comment.
4. **Save** each with `save_knowledge {automated: true, agency, discipline,
   linkedComments: [every commentId it rests on], source: "<log file
   name(s)>, comments <numbers>"}`. Spell `agency` the way the knowledge
   layer already does (`agencyNamesInUse`: SCA, DASNY, NYCEDC, BPL, ...),
   not the project's long Owner text. Leave out `projectNumber` for a
   client lesson. A firm-wide lesson (no agency) must rest on comments from
   2+ projects; the connector refuses it otherwise.
5. **Report** how many lessons were queued and from how many comments, and
   say plainly: "Queued for review in the Intelligence console; no QA review
   reads them until a reviewer approves them." The linked comments leave the
   candidate list, so a second run does not draft them again.

The automated queue holds 50 suggestions per person: on a large back-fill,
stop at that point and say how many groups remain.

## Step 7: Possible add services

`save_comment_responses` answers with `possibleAddService`. Where a response
has Setty doing **design** work that may be outside the contracted scope (the
reviewer or owner asks for a system, area, study or submission the contract
does not include, or a change to work the owner already approved), call
`flag_possible_add_service` with only the project first (do not raise one a
person dismissed), then once per item with `source: "review-comments"`,
`ref` = the comment log and comment number, and a note saying what was asked
and which part of the scope it falls outside. Give a fee only if the record
supports one.

Do not flag the fix of an error or omission in Setty's own drawings, and do
not flag a `not-in-scope` response that hands the comment to another firm.
Name what you flagged in the report: the PM decides whether it is an add
service.

## Report in the chat

Lead with which logs you took in and which you skipped and why (a register
Setty issued, a forwarded duplicate, a file that is not a design-review log),
then counts by disposition, then any post-bid note and any group of comments
that depend on each other, then the `no-change` and `defer` rows in
full (those are the ones the engineer will argue with), then everything
flagged `needsVerify` (and, for a register request, the link to the filed
register). Say plainly:
"Drafts are in QA Reviews for your sign-off; nothing has gone back to the
reviewer."

## Do not

- Do not write a response for an internal finding (`source` qa / ripple /
  submittal / rfi). The tool refuses them; do not try to route around it.
- Do not describe a drawing change that is not on a revision you read.
- Do not build or file a register while drafting (Step 5 is its own request).
- Do not skip Step 1's `search_agency_preferences` and `search_knowledge`
  checks; if you did, say so in the report.
- Do not treat a marked-up set as having no comments because its text reads
  clean: check for markups, then look at the sheets.
- Do not send, forward, or draft an email to the reviewer unless asked, and
  then only as a draft for the engineer.
- Do not close or dismiss an external row.
- Do not save a lesson from comments without `linkedComments`, and never
  copy the reviewer's wording into one.
