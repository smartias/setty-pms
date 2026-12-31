# pms-mcp

The read-only MCP server that exposes PMS data to the firm's enterprise Claude accounts. Runs as a Supabase Edge Function (Deno) using the Streamable-HTTP MCP transport.

- Endpoint: `https://khxmgjilwhdguuepbhne.supabase.co/functions/v1/pms-mcp/mcp`
- Health: `/functions/v1/pms-mcp/health` (unauthenticated, returns `{"ok":true,"build":"…"}`)
- Full runbook: the **Claude / MCP** tab of `SettyAdmin.html`

## This directory is now the source of truth

**It did not used to be.** For most of this function's life the only current copy was the live deployment, because deploys were done by pasting the whole file into a dashboard or an API call. On-disk copies drifted stale, and deploying one would silently regress features. The standing rule was "always pull the live function before editing".

That is no longer necessary. This directory was seeded from the deployed **v32** source, byte-for-byte verified, and the CLI can deploy straight from here.

**The rule going forward: edit here, deploy from here, and disk stays equal to live.**

If you have any doubt about whether that still holds, verify rather than assume. See below.

## `how_to_use`, the connector explaining itself

Users see a chat box, not tool descriptions. `how_to_use` returns the ways to
ask, example prompts grouped by task, the skill workflows, what to expect
and troubleshooting, so Claude can show someone what to ask when they say
"what can you do", "help", or ask something too vague to route. `topic` narrows
to one group. It reads no project data. The content mirrors
`docs/PMS-CONNECTOR-GUIDE.md` (the human guide and the published page); change
both together.

## `project_briefing`, and why it exists

Asked "what's going on with 280 Broadway", the connector used to answer out of the
structured PMS record: milestones, fee, contacts, open counts. Sara's verdict was that
this is not useful, because it is the same thing anyone can read off the PMS web app in
seconds. The substance of a status question is in the **meeting minutes** and the
**review comments**, and getting there took a second round trip every time.

`project_briefing` is the fix. One call returns the orientation block *and* the ranked
minutes *and* the review-comment attachments, with a `readNext` list and guidance that
tells the model to read the documents before answering. `get_project` now describes
itself as background and points here.

Two things it is easy to get wrong, both learned the hard way:

- **Minutes live in two places, and which one is per-project.** Some projects file them
  in the numbered `01 📋 Project Management` folder. Others — 280 Broadway among them —
  have an empty PM folder and keep every set of minutes in the `Emails` folder, as the
  attachment it arrived as. Searching only the PM folder finds nothing on those projects.
  Both are scanned. Note also that folder names carry numeric and emoji prefixes, so
  matching is by substring; an exact `subfolder: 'Project Management'` lookup returns zero.
- **There is no firm-wide naming convention for minutes.** They appear as
  `... - Minutes.pdf`, `Meeting minutes`, `Mtg 001 Minutes_Final.pdf`, `_Notes.pdf`, and
  on 280 Broadway as `2026.07.29_Design Meeting #16.pdf`, which contains neither
  "minutes" nor "notes". `scoreMeetingDoc()` handles the spread, and an agenda has to
  score *below* the minutes filed beside it or the wrong document gets read.

- **Paginate the folder listings.** Graph caps a page at 200 entries. Tabler has 3,226
  filed emails and 771 with attachments, so its Emails folder is the kind that overflows
  a single page. Reading only the first page treats a truncated slice as the whole folder
  and then picks the "newest" meetings out of it, which is worse than finding nothing
  because it looks like it worked. `meetingRecords()` follows `@odata.nextLink` up to
  `MAX_FOLDER_PAGES` and reports `truncated: true` when it stops early.
  `list_project_documents` now does the same, through the shared `listChildren()` helper,
  and sets `truncated` + `coverageWarning` on the response when it stops.

That heuristic is the fragile part, so it has tests, built from real filenames across six
projects:

```bash
node supabase/functions/pms-mcp/scoreMeetingDoc.test.mjs
```

The function is copied into the test rather than imported, because importing `index.ts`
would boot the server. Change the scoring in one place and you must change it in both.

## Background drawing sweep covers every active project (`drawingSweepPlan.ts`, 1.39.0)

`/admin/drawings-index` (pg_cron `pms-drawings-index`) indexes drawing PDFs
ahead of `search_drawings`. It used to visit only projects queried through the
connector in the last 30 days (168 of 524 active). It now also visits every
other project in an active phase (In Progress, In Construction Administration,
Top Priority, In for Review), most recently saved first, interleaved two
queried to one other so both are reached; projects with part-read files still
go first. A project whose drawing scope is empty is marked in
`pms_mcp_tree_cache` as `<number>#drawings-none` and skipped for a day, so its
folders are not crawled every run; `search_drawings` ignores the mark. The job
runs every 5 minutes (was 15; migration `20261201170000`), each run with the
same 6-second indexing budget, because the edge runtime's CPU limit is per
request.

## Per-project file storage (`projectStorage.ts`, 1.37.0)

A region says where its projects' files live (SharePoint, or a network-drive
share). `project.fileStorage` overrides that for one project: `sharepoint`,
`drive` or `both`; empty means the region's rule, as before. No page sets it
since 2026-12-22 (the Overview tab's selector was removed as unused; set it by
SQL if a project needs it). `projectTree` reads it, so it
changes what `find_document` and the nightly document index (`pms_documents`)
cover: a NY project kept on the N: drive is searchable once it is set to
`drive` or `both`. Drive files come back with `az:` ids and open with
`read_document`, like a drive region's.

Since 1.38.0 "empty" means BOTH for a SharePoint region that has a drive
registered (NY and N:), because most NY projects keep files in both places.
The drawing tools follow the setting too, with one difference: when a project
is read from both, drawings come from SharePoint and the drive's Outgoing is
used only when SharePoint holds none, so a set saved in both places is not
indexed twice. A named subfolder (`subtreeFiles`) stays on SharePoint for a
"both" project. A change reaches the 5-minute tree cache first and the document
index at its next daily sync of that project.

Cost, measured 2026-12-01 before the change: a drive scope takes about 30 s to
sync against 6 s for a NY SharePoint scope; the whole rotation was about 196
minutes of walking a day. NY's 179 scopes walking N: as well adds an estimated
90 minutes, so a full rotation takes longer than a day. `pms_documents_sync`
shows the real figure (`last_completed_at - last_started_at`).

## `find_document` filters and unlabelled files (1.36.0)

`docType` and `discipline` used to be strict filters on the document index. The
index reads both labels off folder and file names, and on 2026-12-01 half of
indexed files had no type and four in ten no discipline, so a filtered search
left those files out without saying so. Now a file labelled with a DIFFERENT
type or discipline is still left out, but a file with no label is kept: listed
after the labelled matches, marked `labelMissing`, and counted in `labelFilter`
(`labelledMatches`, `unlabelledMatches`). `phase` is unchanged (it already
reports `excludedForNoPhase`). Code: `keepUnlabelled` in `buildDocumentsQuery`
and `unlabelledFor` (`documentSearch.ts`).

## Related Projects in searches (`relatedSearch.ts`, 1.35.0)

Projects that share a Related Projects group (the PMS "Related Projects"
editor; `relatedGroup` in the project document, matched after trim and
case-fold) are one job kept as several records. A project-scoped search reads
the whole group unless `includeRelated: false`, and always says which siblings
it read, or that it left them out.

| How | Tools | Shape of the answer |
| --- | --- | --- |
| Merged into one list | `search_emails`, `search_rfis_submittals`, `search_notes`, `list_action_items`, `summarize_project_emails`, `search_field_photos` | Each row names its project; `relatedProjects` is a sentence. |
| Attached per sibling (`withRelated`) | `list_milestones`, `find_document`, `search_drawings`, `find_equipment` (tag mode) | The named project's answer is unchanged; each sibling's own answer is under `relatedProjects.results`. |
| Not followed, on purpose | construction changes, closeout, billing, QA findings, cost estimates, follow-ups, current set | Per-project ledgers: totals and statuses would be wrong added together. |

Limits worth knowing:
- `search_drawings` never indexes a sibling's drawings: the sibling is searched
  with `maxFilesToIndex: 0`, and its `coverage` says what is pending. Ask about
  the sibling by its own number to index it. No siblings with `subfolder` or
  `indexOnly`.
- `find_document` returns at most 5 matches per sibling; `find_equipment`
  follows siblings only with a `tag`.
- At most 6 siblings are read per call, in parallel. A sibling that fails is a
  row with `error`; it never fails the call or changes the named project's
  answer.
- `get_project` and `project_briefing` list the siblings (`relatedProjects`)
  but do not read their records.
- Telemetry: a call that finds nothing on the named project but something on
  a sibling is logged `hit` with the siblings' row count and the detail
  "0 on the named project; N on related project(s)" (`relatedResultCount`).

## Maintenance

Everything in `project_briefing` fails **silently**. A filename that does not match scores
zero and vanishes; a renamed status quietly stops gating; a stale copy of a function keeps
passing its tests. Nothing throws. So the guards are built to make failure visible rather
than to rely on anyone remembering to look.

Already in place:

- **The heuristic has tests**, including a drift detector that reads this `index.ts` and
  fails if the copies in the test file no longer match the shipped functions. Verified to
  fail on a one-character change, so it is a real check and not decoration.
- **The project-folder lookup is memoized.** It is a linear scan of the drive root, which
  holds about one folder per project, paged at 200. At 148 projects that is one Graph call
  and the firm adds roughly 27 a year, so it would have quietly grown to two calls in about
  two years and kept climbing, on every briefing and every `list_project_documents`.
- **The construction-admin gate matches loosely** rather than by string equality, so
  recasing or renaming the status in the app does not silently disable it. The test asserts
  it still selects exactly one of the eleven statuses that exist in the data.
- **Truncation is reported.** `meetingRecords()` sets `truncated: true` when it hits the
  page bound, so a partial read is never passed off as complete.

The one thing worth checking periodically, because no code can detect it, is whether the
**filename heuristic is still matching how people name things**. New clients and new PMs
bring new conventions.

```sql
-- Coverage canary. Baseline 2026-07-31: 87 active projects, 81 with attachments,
-- 19 with at least one meeting-named attachment. Watch the trend, not the absolute:
-- a fall in the third number means naming has drifted away from the heuristic.
with active as (
  select p.id from pms_projects p
  where coalesce((p.project->'archived')::boolean, false) = false
    and p.project->>'status' in ('In Progress','In Construction Administration','In for Review','Top Priority')
), scored as (
  select a.id,
    count(*) filter (where lower(replace(replace(att,'_',' '),'.',' ')) ~ 'minutes?|meeting|mtg|notes') as md
  from active a
  join pms_project_emails e on e.project_id = a.id
  cross join lateral jsonb_array_elements_text(e.attachment_names) att
  group by a.id
)
select (select count(*) from active) as active_projects,
       count(*) as with_attachments,
       count(*) filter (where md > 0) as with_meeting_docs
from scored;
```

Two caveats on that query. It is a **proxy, not a replica**: it uses a looser pattern than
`scoreMeetingDoc` and it only sees the email-attachment path, not minutes filed in the
Project Management folder. And 19 of 81 is low because most projects genuinely do not
circulate minutes by email, not because the heuristic is broken. It is a trend line.

If it does drift badly, the escape hatch is to stop guessing from filenames altogether and
have the model pick from the folder listing. That costs a round trip and buys robustness.

Known and deliberately not fixed: 44 of 148 projects have no project number, so the
document half of a briefing cannot resolve a SharePoint folder for them at all.

## Renumbered sheets (`record_sheet_rename`)

The current-set fold (`currentSet.ts`, mirrored in `currentSetFold.js`) knows a
sheet only by its number. A sheet renumbered between issuances (Skyport:
`ED110` became `EM100`, 2026-12) therefore looked like a new sheet, and its old
number stayed "current" beside it.

- **Confirmed pairs** are stored in the register, on the row that issued the new
  number: `files.renames: [{from, to, by, at}]`, or a `replaces` field on the new
  sheet's entry (`"ED110"` or a list). The old number drops out of the current
  set only when the new one is current and was issued later; a set that lists
  both numbers keeps both. The fold reports the pairs as `renamed`.
- **Unconfirmed look-alikes** are only SUGGESTED, as `possibleRenames` in
  `get_current_set`, the full-set `extract_sheet_index` and the Current Set panel:
  a sheet that first appeared in its latest issuance, and an older current sheet
  in the same discipline family (same first letter) with the same title (letters
  and digits only, at least 8 of them) that the newer issue did not reissue.
  Both numbers stay listed until a person confirms.
- **Recording a pair** takes `projects.edit` on the project, by either route.
  In the PMS, the Current Set panel shows **Confirm** on each suggestion, a
  "Record a renumbered sheet" form for pairs nobody suggested (like
  `ED110` -> `EM100`, whose titles differ), and **Undo** on confirmed ones. In
  Claude, `record_sheet_rename` does the same (with `undo`). Both run
  `planRenames` (`currentSet.ts` / `currentSetFold.js`), so the rules are one:
  refused when the old sheet was never issued, the new one is not issued yet, or
  the old sheet is the newer one. The database itself lets any signed-in user
  write the register's `files` (every logger must be able to log), so the
  permission is enforced in the page and the tool, not by RLS. A rename written
  on a sheet entry's `replaces` field cannot be undone from either place.
- Matching on number prefix alone was left out on purpose: `E101` and `ED101`
  are usually two sheets, not one renamed.

## `extract_sheet_index`, and why it does not use the project tree

Found on 2026-08-01 during the Tabler (SAPX196006.00) sheet-index pilot, and worth
knowing before touching any of the SharePoint crawl code.

`projectTree()` is a breadth-first walk of every library, capped at
`TREE_MAX_REQUESTS = 150` **for the whole project**. On a large job the budget runs out
before the walk reaches deep set subfolders, and those files are then simply absent from
`tree.files`. Anything filtering that array by path concludes "no files found under X",
which reads like a bad path when the path is perfectly good. On Tabler that hid all 68
sheet PDFs under `Outgoing/2024-10-24_Revised 100% CD Submission/INDIVIDUAL PDF's/`, plus
the Addendum #1, Addendum #2 and Revised Bulletin #1 drawing folders — while
`list_project_documents` showed every one of them, because it lists on demand.

The tell that it is a budget problem and not a depth rule: under Addendum #1 the sibling
`Specifications` folder **was** visible and `Drawing` was not. It is order dependent, so
no depth limit or path convention will predict it.

So `extract_sheet_index` resolves the named `subfolder` through the Graph **path API**
(`/items/{root}:/{rel}:`) and crawls only beneath it — one request to resolve, then the
whole budget spent inside the folder the caller actually asked about. The whole-project
walk stays as a fallback for a path that is close but not exact, and when THAT is what
answered, the response says so in `scope.mode`. When neither finds anything, the response
distinguishes "no such folder" from "the crawl ran out of budget, this scan is
incomplete". Never let a truncated crawl report as an empty folder.

Two smaller things fixed in the same pass, both of which silently reported the wrong
answer rather than failing:

- **Set totals are PER DISCIPLINE.** Tabler's title blocks say "of 68" on E, "of 54" on M
  and "of 22" on T. `isPartialIssue` originally tested for exactly one distinct total
  across the whole result, so any multi-discipline package produced 2+ totals and reported
  `false` — Bulletin #13's 8 sheets across E and M were called a complete set.
  `summarizeDisciplines()` groups first, and an issue is partial when **any** discipline is
  short of its own stated total. A discipline with no stated total reports `null`, not
  `false`: unknown is not "complete".
- **Combined books blew the size cap.** Baseline sets often ship one combined PDF per
  discipline; Tabler's electrical book is 42MB against `MAX_DOC_BYTES` of 20MB, so it was
  dropped as a single quiet `unparsed` row. On a set that ships combined-only that loses a
  whole discipline. Sheet extraction walks pages and never returns the file body, so it now
  has its own `SHEET_MAX_BYTES` (64MB) with a per-call `SHEET_OVERSIZE_BUDGET`, oversized
  files are opened **last** so a book that fails cannot cost the individual sheets, and any
  file skipped for size appears in a top-level `oversizedFiles` with an `oversizedWarning`
  naming what is missing.

All three are covered in `sheetIndex.test.mjs`, including drift checks that fail if the
direct-resolve call or the per-discipline test is removed from `index.ts`:

```bash
node supabase/functions/pms-mcp/sheetIndex.test.mjs
```

## `search_drawings`, the drawing text index (Drawing Intelligence phase 2)

"Which sheets show the perchloric fume hood?" is answered from the TEXT LAYER of the
drawings: phase 0 proved the sheets are Revit vector exports carrying tags, keynotes,
schedules and the revision block as extractable text. Reading sheets through
`read_document` to answer it costs ~500k characters per set through the conversation,
so `search_drawings` puts the text in Postgres once per file and turns the question into
one indexed query.

- **Tables** (migration `20260816000000_drawing_text_index.sql`): `pms_drawing_text`, one
  row per SharePoint item + page, with the title-block fields the sheet parser already
  reads (sheet number, revision, revision date, layout) and a `pg_trgm` GIN index on the
  text; `pms_drawing_index_files`, one row per PDF with `status`/`attempts`, so a file that
  fails or is oversized is not retried forever. Both are connector-written CACHES, same
  posture as `pms_mcp_tree_cache`: not a business record, safe to truncate and rebuild.
  Nothing here touches the transmittal register.
- **Lazy fill, never a sweep.** Each call indexes up to `maxFilesToIndex` (default 10,
  cap 20, time-boxed at ~28s) not-yet-indexed PDFs under the project's Outgoing folder,
  then searches everything indexed. The result's `coverage` block says how many files
  are in scope, indexed, pending, skipped for size (over 400MB; a file between 20MB and 400MB is
  read in byte ranges, see `pdfRanged.ts`, a few pages per call) or given up after 3 attempts, and `complete` is true only when
  nothing is pending. A miss with `filesPending > 0` means "not read yet", and the
  description tells the model to call again. `indexOnly:true` pre-loads a project.
- **Current sets first, duplicates never** (`planDrawingScope`, 2026-08-17). Tabler has
  745 PDFs under Outgoing; most are the superseded 2019 CD sets or the combined-book copy
  of sheets that also ship individually. So the scope is planned: the newest date-prefixed
  set whose name reads like a full submission ("100% CD", "Final CD", "100 DD"...) and not
  like a partial (bulletin, addendum, RFI, resub) is the **baseline**; it and every set
  after it are the `currentSets` tier and index first, newest set first; older sets follow
  as `supersededSets`. Combined-PDF books in a set that also has an INDIVIDUAL folder are
  dropped from scope and counted as `duplicateBooksSkipped` (pass the combined folder as
  `subfolder` to read one anyway). `coverage.currentSets.complete` means "the drawings as
  issued today are fully indexed"; plain `complete` still means all of Outgoing, which
  only "when did it FIRST appear" needs. No baseline recognised = one tier = old behaviour.
- **The scope crawl is cached** (`drawingScopeFiles`, 15 min, in-memory + a row in
  `pms_mcp_tree_cache` under key `<prefix>#drawings:<subfolder>`). Measured 2026-08-17: the
  crawl alone (find the project folder across ~37 libraries, resolve Outgoing, walk 745
  files) took ~20 of the 28-second box on EVERY call, leaving ~8s to index, hence 3 files
  per call. Warm calls now spend the whole box indexing. A new bulletin folder is invisible
  for up to 15 minutes; a cache failure falls through to the walk.
- **The attempt is recorded BEFORE the download.** If the request dies mid-file there
  is no later chance to write; without the early mark a file that always times out would
  be retried on every call and starve the rest.
- **Search runs in SQL** (`pms_drawing_search`, service_role only). Query words are AND
  terms, a quoted phrase is one term, and a hyphen or space inside a term matches "-",
  " " or nothing, so `FCU-11` finds `FCU 11` and `FCU11`. User text is escaped, never regex.
  Snippet (360 chars around the first hit) and match count are computed with
  `regexp_instr`/`regexp_count` so a 12k-character page never leaves the database.
- **Results are grouped by sheet with every indexed revision listed newest first**, each
  with the set it was issued in (read off the folder path), page, snippet and webUrl.
  `earliestSeen` is phase 3's "first appeared on Rev N with Bulletin #M", honest only when
  `coverage.complete` is true. Revisions are ordered by `revisionDate`, never the label,
  because the label scheme changes mid-project (A/B/C, then 2, 3, 6...).
- **`history` per sheet** (`drawingSheetHistory`, 2026-08-17) makes absence explicit. One
  extra query fetches EVERY indexed revision of each matched sheet, hit or not, and the
  result carries `indexedRevisions`, `absentAt` (indexed revisions WITHOUT the term),
  `latestSeen` / `latestIndexed` / `stillPresentAtLatest` ("still there at Rev 13?"),
  `earliestIndexed` / `presentSinceEarliestIndexed` (if the term is already on the oldest
  indexed revision, "first appeared" may be earlier still), and `revisionDescription`, the
  revision block's own label (`BULLETIN #13`), so the answer can say "issued with Bulletin
  #13" off the sheet rather than the folder name. Revisions not yet indexed are unknown, not
  absent; the model is told so in the `note`.

```bash
node supabase/functions/pms-mcp/searchDrawings.test.mjs
```

### Knowledge search: words, then meaning (`knowledgeQuery.ts`)

`search_knowledge`, `search_engineering_standards` and
`search_agency_preferences` answer a query in up to three parts:

- **Results** (`lessons` / `bestPractices` / `standards` / `preferences`): rows
  carrying every meaningful word of the query, at the start of a word; rows
  carrying the query as a phrase first.
- **`closeMatches`**: only when nothing carries every word, the rows carrying at
  least half, with `matchedTerms` and `missingTerms`.
- **`relatedByMeaning`**: up to 5 served rows nearest the query by vector, with
  `similarity`, that are not already in the results. This is what finds an entry
  written in other words.

The vectors are gte-small, the model the email and CA item search use, kept in
`pms_knowledge_embeddings` (migration `20261124140000`), one row per served
knowledge row. The once-a-minute email embed job embeds knowledge rows when no
email is waiting (`knowledge` in its answer); a changed entry is re-embedded on
the next pass. A meaning hit is looked up in the rows the tool has already
filtered, so status, agency, discipline and project visibility apply to it as
they do to a word match.

Any failure of the meaning lookup returns the word results alone. Kill switch:
function secret `KNOWLEDGE_SEMANTIC=0`. The similarity floor is
`KNOWLEDGE_MIN_SIMILARITY` in `index.ts`.

```
node --test supabase/functions/pms-mcp/knowledgeQuery.test.mjs
```

### Sheet numbers for combined books (`sheetFromDrawingList.ts`)

`parseTitleBlock` reads a title block with a pattern per architect's template,
and knows three projects' templates. Every other combined book used to index
with no sheet number on any page, so `view_drawing` and `read_drawing_schedule`
could not open its sheets by number.

The pages of a combined book are numbered from the book's own drawing list (the
"DRAWING LIST" / "DRAWING INDEX" on its cover, `parseDrawingList`). A page is
recorded as a sheet only when two things agree: its text carries the sheet's
number and its title, or it carries the number, no other page can be that sheet,
and the pages so numbered run in the list's order. A page that fails both stays
unnumbered. Against the 177 pages whose title blocks do parse, this numbered 146
and got none wrong.

It works from the text already in `pms_drawing_text`; no PDF is re-read. Rows it
fills carry `title_block_layout = 'drawing-list.N'` (the rule's name, now `.3`), and a file it has been
through carries `pms_drawing_index_files.sheets_rule`. It runs for one project
when `search_drawings`, `view_drawing` or `read_drawing_schedule` is called on
it, and across all projects in the background sweep (`sheetNumbering` in its
answer). To re-run every file after changing the rule, change
`DRAWING_LIST_LAYOUT`. To undo, see the migration
`20261124110000_drawing_index_sheets_rule.sql`.

A book with no drawing list of its own (a discipline set issued without its
cover, a later issue of a few sheets) gets a second pass against the sheets the
REST of the project names: other files' drawing lists and pages already
numbered (`assignSheetsFromProjectList`). Here only number + title counts, the
title must be two words and ten characters, and a title two sheets share is not
used. Rows it fills carry `title_block_layout = 'project-list.1'`, and the file's
`sheets_rule` becomes `project-list.1`. A file takes this pass once, so a sheet
the project only learns about later is not picked up; to run every file again,
change `PROJECT_LIST_LAYOUT` and reset the stamp
(`update pms_drawing_index_files set sheets_rule = 'drawing-list.3' where sheets_rule = 'project-list.1'`).
To undo its fills:
`update pms_drawing_text set sheet_no = null, sheet_title = null, title_block_layout = null where title_block_layout = 'project-list.1'`.
Checked against 2,105 pages with a known number, using only other files: 1,582
answered, 1,576 right; the 6 wrong are the cases the guards above now refuse.

Not covered: sheets no file of the project lists, and scanned pages with no text.

```
node --test supabase/functions/pms-mcp/sheetFromDrawingList.test.mjs
```

### A PDF that cuts off the worker (`drawingCrashPlan.ts`)

A page heavy enough to pass the 2 s CPU limit kills the worker. A file that has
died once is read one page at a time, with the page written to the row before it
is read; a page that kills two runs is skipped (at most 10 a file) and named in
`coverage.pagesNotRead`. `search_drawings` leaves such a file to the background
sweep, so a person's search does not die with it, unless the search names a
`subfolder`: the sweep never reads a folder outside its default list. A file that dies while being
opened still gets three attempts and is then left alone.

### Background sweep (`POST /pms-mcp/admin/drawings-index`)

The lazy index is what made `search_drawings` sit at 7-14 s per call: each call
read a few PDFs before searching. The sweep does that reading in the background,
with the same indexer (`indexDrawingFiles`) and the same per-file resume rules,
for the projects people are actually working in: any project named in a tool
call in the last 30 days (`pms_mcp_telemetry`). A run takes up to 4 projects and
6 s, indexes up to 3 files per project, and rotates its starting point with the
quarter-hour so one project with a long backlog cannot hog every run. A project
whose scope is already fully indexed costs one cache read to skip.

A run works candidates until its 6 s deadline rather than up to a project count,
puts projects with unfinished files first (resumable books, files not yet given
up), and reuses a project's file list for up to 6 hours instead of the 15-minute
live-search TTL. The first version visited four projects per run, usually
no-ops, and re-crawled a project's folders every run because the cron interval
equals the default TTL: its first three runs indexed nothing (read the bodies in
`net._http_response`). The response now reports `scanned`, `withWork` and
`noWork`.

The budget is CPU-sized: PDF parsing is CPU-bound and the platform kills a worker
that exceeds its CPU allowance ("CPU Time exceeded", status 546), which the first
90 s / 8 project / 20 file runs did every time. A run now stops opening files and
pages after 6 s, takes up to 4 projects and 3 files each, and relies on the
per-page resume pointer to continue next quarter-hour. Watch for 546s in
`function_edge_logs` for `admin/drawings-index` before raising any of these.

- **Body:** `{}` sweeps; `{"projectNumber":"SAPX..."}` does one project;
  `maxProjects` (max 20) and `maxFilesPerProject` (max 20) tune a run.
- **Auth:** the same `x-pms-cron` header as `documents-sync`, or a PMS admin
  Supabase JWT.
- **Schedule:** every 15 minutes, offset from the documents sync. The secret
  never goes in a migration; copy it from the job that already carries it:

```sql
select cron.schedule('pms-drawings-index', '2,17,32,47 * * * *',
  replace((select command from cron.job where jobname = 'pms-documents-sync'),
          'admin/documents-sync', 'admin/drawings-index'));
```

`search_drawings` itself is unchanged: it still indexes a few files per call when
something is pending, so a project the sweep has not reached yet behaves exactly
as before.

## `view_drawing`, eyes on the sheet (Drawing Intelligence phase 4)

`search_drawings` says WHERE something is (file, page, revision); `view_drawing` renders that
page as an image so the model can look at the drawing itself — plan layout, details, schedules,
the title block. PDFium (wasm, `@hyzyla/pdfium`) rasterizes the page and imagescript encodes it,
both proven by the `pdf-render-test` probe function and loaded lazily like unpdf.

- **Sheet mode**: `projectNumber` + `sheet` resolves through `pms_drawing_text` — hyphen/space/dot
  agnostic (a loose `ilike` candidate pattern, then exact normalized-token equality). Newest
  indexed revision by default (same `drawingRevSort` as search), pinnable with `revision` or
  `set`; at the same revision an INDIVIDUAL sheet file beats a combined book (smaller download).
  The result lists the other indexed revisions. A miss reports close matches and index coverage.
- **Direct mode**: `itemId` (+ `page`) renders any PDF from `list_project_documents`, no index needed.
- **`region`**: full sheet targets ~1600px on the long edge — layout resolution. Quadrants
  (`top-left`, ..., `center`) render at roughly double the effective resolution for reading
  notes and schedules, overlapping 6% so seam content is never lost. A full-page pixel cap
  (24M px) bounds memory; oversized PNGs re-encode as JPEG so the response stays shippable.
- Read-only. A file up to 40MB is downloaded whole, once per call; a larger one (to 400MB) has
  only the page asked for read from it, see "One page of a large PDF" below. Index pages are 1-based, PDFium 0-based —
  the `- 1` at `getPage` is pinned by a drift anchor.
- **Page objects are single-use (1.18.2).** In `@hyzyla/pdfium`, `page.render()` closes the PDFium
  page on its way out, so any later call on the same object (a second render, `getSize`) dies in
  the wasm with "null function" / "null function or function signature mismatch". 1.18.1 rendered
  once to learn the size and then re-rendered the same page whenever the size accessor was
  missing — and 2.1.11+ of the package made `getSize()` private and throwing, so once a deploy
  picked up the newer package every production render took that path and failed. Now: the
  package is pinned at 2.1.9 (deno.json + deno.lock), the size is read without rendering
  (`getSize` on 2.1.9, `getOriginalSize` on 2.1.11+), a page object is rendered at most once (the
  size-unknown re-render uses a fresh `getPage`), a wasm-level failure re-initializes the shared
  library and retries once, and every failure is logged. `GET /pms-mcp/health?probe=render`
  renders an embedded PDF twice through the real path and reports `render.ok`/`ms`.

```bash
node supabase/functions/pms-mcp/viewDrawing.test.mjs
```

## `read_drawing_schedule`, schedules as rows (phase 5 slice)

The text index flattens each page to one space-joined string, so it could FIND the fan schedule
but not READ it. `read_drawing_schedule` re-opens the page and uses the text runs' positions
(which the indexer discards) to rebuild every titled `... SCHEDULE` table into structured rows:
lines cluster by y (±3pt), columns by x-starts that recur across ≥30% of the block's rows (±6pt) —
CAD-generated schedules are strongly aligned, which is what makes this work with no per-drawing
configuration. Split text runs fold into the column to their left; empty cells stay empty; plan
text beside the schedule is excluded by the header row's horizontal extent.

Sheet resolution is shared with `view_drawing` (`resolveIndexedSheet`: newest indexed revision,
pinnable by `revision`/`set`, individual file over combined book), so "compare the fan schedule
between revisions" is two calls with `set` pinned. `match` filters by schedule title; direct mode
(`itemId` + `page`) works without the index. Header rows arrive as printed (multi-row headers are
separate rows) — the model interprets them. Scanned sheets have no text: the tool says so and
points at `view_drawing`.

```bash
node supabase/functions/pms-mcp/readDrawingSchedule.test.mjs
```

## `find_equipment`, the tag registry (derived, never stored)

Tags are extracted from `pms_drawing_text` AT QUERY TIME by the `pms_equipment_tags` RPC
(migration `20260907000000_equipment_tags.sql`, service_role only), so the registry is exactly as
fresh and as complete as the drawing index — no second store, no backfill job. Enumeration mode
(no `tag`) groups every recurring hyphenated tag by family with sheet counts; two noise gates are
pinned by tests: a tag on ≥60% of the set's sheets is title-block boilerplate (live case: STTQ-01
on all 192 Tabler sheets), and a discipline letter + exactly three digits is a sheet reference
(M-501). Tag mode links one unit across the PMS: the sheets it appears on (schedule sheets
flagged first, revisions listed) plus the CA record — submittals/RFIs whose text mentions it,
word-bounded and hyphen/space-tolerant so FCU-11 never matches FCU-110. Hyphenated tags only in
enumeration; tag mode is spelling-tolerant like `search_drawings`.

```bash
node supabase/functions/pms-mcp/findEquipment.test.mjs
```

## `get_qa_checklist`, the QA Deliverables Checklist as content

The firm's internal coordination review standard was code-defined in SettyPMS.html
(`CHECKLIST_TEMPLATES`, "not user-editable in PMS"). It now lives in `pms_qa_checklist`
(migration `20260907120000_qa_checklist_content.sql`), seeded with the SAME item ids so
per-project check-off state (`project.checklists`) keeps working. Reads for all authenticated;
writes admin-only (`is_pms_admin()`), so QA edits the checklist — and lessons learned land as
new rows (`source='lesson'`) — without a deploy. Every item carries an `automation` class for
the coordination review: `auto` (19 items the connector checks mechanically — the hint names the
tools: drawing index, `read_drawing_schedule`, `find_equipment`, `search_drawings`), `assisted`
(101 — Claude gathers evidence and flags exceptions, a human confirms), `manual` (8 — plot and
engineering judgment). The tool groups by section, filters by section/automation, and its text
holds the posture line: findings are evidence for a human sign-off; the review never marks items
complete itself. `qaChecklist.test.mjs` pins the app-template ↔ seed id agreement and the
automation contract.

```bash
node supabase/functions/pms-mcp/qaChecklist.test.mjs
```

## `get_design_tasks`, the design task lists

What each discipline does in SD, DD, CD and CA, and what a PM does to start a job: 169 tasks from the
firm's five `Project_Tasks` exports, in `pms_design_tasks` (migration `20261229120000`; read for all
signed-in users, write for admins). It is the work that leads to a set; `get_qa_checklist` checks the
finished set. There is no status column on purpose: nobody would keep it up to date. The result's note
(`DESIGN_TASKS_NOTE`, `designTasks.ts`) tells the chat to look for evidence of each task on the project,
name only the few gaps that matter, and say "nothing found on file", never "not done". Gaps in the
source: no telecom list, no CA tasks for fire protection, and project management covers start-up only.

## The QA findings ledger (`record_qa_findings` / `list_qa_findings` / `update_qa_finding`)

One shared record (migration `20260907140000_qa_findings_ledger.sql`: `pms_qa_reviews` +
`pms_qa_findings`) for internal coordination-review findings AND ingested external comments
(DrChecks/owner/architect — `kind:'comment-log'`, `external_ref` = comment number), so one
back-check engine serves both. Status contract: `open → ready_to_backcheck → closed`, or
`dismissed`; terminal states REQUIRE a note; every write stamps the signed-in caller and the
shared-secret lane is refused (`qaLedgerCaller`). The behavioral rule the tools and the
pms-checker skill both carry: an automated pass may close internal (`source:'qa'`)
rows with evidence, but external rows stop at `ready_to_backcheck` — a human clicks close,
because agency backchecks are contractual. `list_qa_findings` defaults to the working set
(open + ready_to_backcheck), which is exactly what the next bulletin's back-check re-verifies
against the newest revisions. The Tabler pilot's 11 findings are seeded as review #1.

```bash
node supabase/functions/pms-mcp/qaFindingsLedger.test.mjs
```

## Review comment responses (`save_comment_responses`, 1.19.0)

The drafting half of roadmap item P1.4. A comment log ingests one ledger row per
comment; this adds the RESPONSE side of the register (migration
`20260916000000_qa_comment_responses.sql`): `ai_response` (jsonb) holds Claude's
draft, written by `save_comment_responses` from the review-comment-responses
skill: a disposition (`comply / partial / clarify / no-change / already-addressed
/ not-in-scope / defer`), the response text, the evidence it rests on, a
`needsVerify` note, and `docLinks` (an https address, or a file on the
project's network drive passed as `driveId` and stored as `{drive, path}`;
`docLinkDrive.ts`, same rule as `save_ca_review`). `response` /
`response_disposition` / `response_by` / `response_at` hold what a signed-in
person accepted; they are written ONLY by the `pms_qa_finding_set_response`
RPC from the QA Reviews tab (Accept / Edit & accept / Write response), which
stamps the caller from the JWT and refuses internal rows. The tool refuses
internal rows too (`source` qa / ripple / submittal / rfi: nobody to answer),
refuses the service lane, and never moves status; a `comply` whose fix is on
the newest revision goes to `ready_to_backcheck` through `update_qa_finding`,
and external rows are still closed only by a person.

**Punch list (2026-11-16, migration `20261116120000_qa_findings_discipline_assignee.sql`).**
Findings carry the responsible `discipline` (free text, folded by
`qaNormalizeDiscipline`; `record_qa_findings` takes it per finding) and an
`assignee` that only a signed-in person sets, in the QA Reviews tab through the
`pms_qa_finding_set_assignment` RPC: the review names a discipline, the PM names
a person. `record_qa_findings` skips a finding whose title matches a row that is
still open on the project (`skippedDuplicates`; `allowDuplicates` overrides) and
accepts an empty `findings` list so a review that found nothing new still leaves
its review row. `list_qa_findings` defaults to 200 rows (max 500), filters by
`discipline`, and says `truncated` when older rows were left out.
`file_qa_report` takes `reviewIds` and saves the filed folder's `webUrl` on
those `pms_qa_reviews` rows (`report_url`, this project's rows only) so the tab
links the report. Findings appear only in the project's QA Reviews tab; nothing
here writes to the knowledge layer.

With a `reviewId`, `checklistResults` and `knowledgeResults` are merged into the
stored lists (`mergeChecklistResults`, `mergeKnowledgeResults`): an entry for the
same item, or the same kind and ref, replaces the old one and the rest are kept,
so a correction can be sent alone. `unreadSheets`, the narrative and the coverage
note are still replaced whole.

**Backgrounds in the drawing index (2026-11-16).** `search_drawings` with a
`subfolder` indexes any folder, so the architect's and structural engineer's
sets can be indexed from where they were received (`Emails/...`, an Incoming or
Backgrounds folder). `drawingTier.ts` marks those paths as backgrounds, and
every reader that leaves QA copies out (`isNotIssuedPath`: the index-derived
current set, default drawing search, newest-revision lookup, `find_equipment`,
`find_related`) leaves them out too, so the architect's compiled copy of our own
sheets never competes with the Outgoing one. Default search reports
`coverage.backgroundsExcluded`; pass the folder as `subfolder` to search it.
**Large PDFs (2026-11-16).** A PDF over 20MB used to be skipped by the index,
which left out exactly the files the cross-discipline pass needs (BPL's
architectural set is 124MB). Those are now read in byte ranges (`pdfRanged.ts`):
pdf.js fetches the cross-reference table and then only the bytes each page
needs, from the SharePoint download URL or an Azure Files Range request. A
ranged file advances until `DRAWING_INDEX_RANGED_BYTE_BUDGET` or the time box
stops it (`DRAWING_INDEX_RANGED_PAGE_WINDOW` is only an upper bound; opening
the file costs most of the bytes, pages after that are cheap), because pdf.js keeps what it
fetches and the worker has a memory limit; the next call reopens the file and
continues from `pages_done`. Rows marked `skipped` under the old cap become
pending again. Only a file over `DRAWING_INDEX_RANGED_MAX_BYTES` (400MB) is
still skipped. Proven live on BPL's 38MB spec book (2026-11-16). A smaller file whose
whole-file read killed the request (attempt marked, no error recorded) is
retried in ranges too.

**RFI root causes (2026-11-16).** `pms_rfi_root_causes` (migration
`20261116230000`) holds one tag per RFI: why it was asked (`rfiRootCause.ts`:
doc-conflict, doc-missing, coordination, scope-gap, contractor,
field-condition, owner-change, other), whether a pre-issue document review
could have caught it, and the checklist item that would have. `save_ca_review`
takes `rootCause` on an RFI review; `tag_rfi_root_causes` back-fills a log, 50
per call; `rfi_root_cause_summary` returns the counts per cause, per phase and
per checklist item, and the preventable RFIs no item covers. The QA skill reads
the summary at setup. Internal, like the ledger. The bidder's eye checks are on
the checklist as `qa-620` to `qa-624` (migration `20261116231000`).

**Actions (2026-11-16).** The team works the punch list from each finding's
`action`. `qaAction.ts` is a lenient floor under the skill's standard:
`record_qa_findings` still records an internal finding whose action is empty,
only a vague verb ("Coordinate.", "Verify and revise as required") or names
nowhere to look, and returns it under `actionNeedsRewrite`;
`revise_qa_finding_action` rewrites the action of an existing row (action text
only) and refuses a vague one. Reviewer comments are exempt. The cross-discipline
pass of the skill is also on the checklist as `qa-610` to `qa-616` (migration
`20261116220000`).

**Risk level (2026-12-28).** `pms_qa_findings.risk_level` is a generated column
(migration 20261228110000): the six levels of an RFI or submittal review
(`caRisk.ts`), read as what the finding would cost us if it went out uncaught.
life-safety, or a cost with `cost_size` large = critical; a moderate cost, or
`schedule_impact` = high; a small or unsized cost, or agency = elevated;
rfi-bait = medium; polish = caution. A row mirrored from a CA review (source
`rfi` / `submittal`) is the contractor's unless `design_error` is true, and then
is never above medium. `record_qa_findings` takes `costSize` and
`scheduleImpact` per finding; `save_ca_review` passes its flags' marks to the
rows it mirrors. Never write the column. Findings recorded before that date
have no size.

**Key items (2026-11-16).** `pms_qa_findings.key_item` / `key_reason` mark the
few findings the team must see first: recurring, a clear miss, or high
consequence (migration `20261116200000`). `record_qa_findings` takes
`keyItem` + `keyReason` per finding and still records the row when the columns
are missing (`keyItemNotStored` in the result); `mark_qa_key_item` marks or
unmarks an existing row without touching its status. A signed-in person toggles
it in the tab through the `pms_qa_finding_set_key` RPC. The tab, the Send to
team email and the export show key items in bold, first in their group.

**Automatic back-check (2026-11-16).** `list_backcheck_candidates` lists the
projects whose ledger has open rows the newest issued set has not been checked
against (`backcheckCandidates.ts`). The newest set is the newest dated Outgoing
folder holding discipline drawings in `pms_documents`. A row is due unless its
own review names that set, or a `kind:'backcheck'` review naming that set was
recorded after the row was created; so a back-check pass must record its review
row with `setName` equal to the set's folder name even when nothing moved.
Source `rfi`/`submittal` rows are not counted. The connector cannot start a
Claude run: a scheduled Claude task (created in claude.ai with this connector
attached) calls the tool daily and back-checks what it returns. External rows
stop at `ready_to_backcheck`; a person closes them in the tab.

**The ledger in CA reviews (2026-11-16).** `list_qa_findings` takes `sheets`
and `mentions` (equipment tags) and returns only the rows that cite or name
them, each with `matchedOn` (`qaLedgerMatch.ts`: sheet references reduce to a
key, tags match hyphen/space-tolerantly and word-bounded). `read_rfi_submittal`
returns `sheetRefs`, the PM-confirmed sheet links stored on the item, and
`qaLedger`: open findings on those sheets plus answered owner/agency/architect
comments, whose responses stay binding after the row closes. The
submittal-rfi-review skill reads both in Step 1. The ledger is internal: it
informs `internalNotes` and `redFlags`, never the text that goes to the
contractor.

**Pre-issuance QA copies (2026-11-16).** QA runs a few days before a set is
transmitted, on PDFs in the project's QAQC folder; reviewing that set indexes
it, and the issued copy under Outgoing is indexed again later. Index readers
that answer "what do the drawings say" leave rows under a `*qaqc*` folder out
unless the caller names that folder (`isPreIssuePath`): `search_drawings`
without `subfolder`, `find_equipment` (new `subfolder` input; enumeration goes
through `pms_equipment_tags_scoped`, migration `20261116140000`, falling back
to the unscoped RPC with a note until it is applied), `view_drawing` /
`read_drawing_schedule` sheet mode (an issued copy wins; a QA copy is used only
when `set` names it or nothing was issued, and is marked `preIssueCopy`), and
the index-derived current set on drive projects. `trace_references` still
counts a QA copy as proof a sheet number exists, which is harmless.

**Saved schedules and structured links (2026-11-16, migration
`20261116160000_drawing_schedule_cache_and_refs.sql`).** This reverses two
"derive every time" decisions on the owner's call, with the staleness guard
that made them safe to reverse.

- `read_drawing_schedule` keeps what it parses in `pms_drawing_schedules`,
  keyed on file and page like the drawing index (a revision is a new file). A
  row is used only when the extractor version (`SCHED_PARSER`) matches and the
  file's current size equals the size it was parsed at, checked with one
  metadata call; otherwise the PDF is parsed again and the row replaced.
  `fromCache` / `cachedAt` mark a saved answer; `refresh:true` forces a parse.
  Bump `SCHED_PARSER` whenever `extractSheetTables` changes its output. Cache
  reads and writes are best-effort and never fail a read.
- `record_qa_findings` takes `tags` per finding (`pms_qa_findings.tags`), and
  `save_ca_review` takes `sheets` and `equipmentTags`; with `specSections` and
  the sheets its red flags cite they are written to `pms_ca_item_refs` (a full
  review replaces the item's earlier review links, `merge` only adds).
- `find_related` is the one lookup over all of it for a sheet, a tag or a spec
  section: ledger rows, RFIs and submittals (recorded links, PM-confirmed
  `sheetRefs`, spec section, then text match — `linkedBy` says which), and for
  a tag its rows from the saved schedules, newest issued revision that was
  read, never a pre-issuance QA copy.

**QA is design-phase; RFI prevention items (2026-11-16).** QA is proactive:
it exists to remove the causes of RFIs and change orders before a set goes
out, through bid. The pms-checker skill no longer runs on
construction bulletins or carries post-bid guidance; a bulletin that answers
an RFI gets its ripple check in submittal-rfi-review, on that RFI. Migration
`20261116180000_qa_rfi_prevention_items.sql` adds four checklist rows
(qa-600 to qa-603, section "RFI Prevention", `source` 'rfi-lesson') written
from Tabler's RFI log: note and keynote sizes against the feeder schedule,
keynote legend defects, specifications against drawings for major equipment,
and riser against detail against controls diagram. The skill carries the
method for each. Further projects' RFI logs are meant to add rows the same way.

**Schedule reader, second pass (2026-11-16, `scheduleExtract.ts`).** On
Tabler's 100% CD set the reader returned nothing or garbage for M601, M602,
P601 and every panel schedule. Three causes, all fixed in the extractor, which
now lives in its own pure module:

- *Rotated pages.* A landscape sheet is often a portrait page with `/Rotate 90`;
  its text runs carry the rotation, so raw x/y read columns as rows.
  `orientSheetItems` turns the page upright from the runs' own transforms and
  drops runs in any other direction.
- *Side-by-side tables.* A table's width is found from where the text under its
  title actually sits (runs carry their printed width), a table ends at the
  next title below it, and columns come from the clear paper between them, which
  reads right-aligned numbers that start-position clustering merged.
- *Panel schedules.* "Branch Panel: RP1A" / "PANELBOARD: LP-2" are titles; the
  ratings block comes back as `details`, the circuits as rows. Notes under any
  schedule come back as `notes`.

Known limits: a table with no title of either kind (Tabler's E614 feeder
schedule) is still not read; when two tables nearly touch, the left one can
pick up the right one's first column. `SCHED_PARSER` is `sched-v2`, so parses
saved by the first version are not served.

**Panel schedules, third pass (2026-11-25).** On Tabler E603-E612 the reader
found 20 of 32 panels, and spliced EM1B and EL1B into one 29-column table. Two
causes: panels printed side by side do not share row heights, so the rows of
the panel beside one left empty lines between its rows and three of them ended
the table after one circuit; and panels were paired as "side by side" by line
number, which missed titles 45 pt apart. Now a table skips lines with nothing
inside its own span and ends at a real vertical gap (40 pt, or three row
pitches if larger); panel titles within 80 pt vertically and more than 100 pt
apart horizontally share a row. A panel's circuits end at "Load
Classification" / "Panel Totals"; that block has other columns and comes back
as `loadSummary`, one string per printed line. Result: 32 of 32 panels, and
across all 313 pages of Volumes 2 and 3 no table was lost (54 changed, mostly
longer, 18 new). The switchgear schedule (no CKT header) is still not read.
`SCHED_PARSER` is now `sched-v3`; `find_equipment` reads only saved parses of
the current version, so it shows fewer scheduled values until sheets are read
again.

**Panel load columns (2026-11-25, `sched-v4`).** A panel prints one phase
heading ("A[KVA]") over two loads, the left-hand circuit's and the right-hand
circuit's. On DP2A, DP2B and DP1B the two came back in one cell ("63.39
55.08"): the "Total Load" / "Total Amps" lines run across both loads and
bridged the clear paper between them. A panel's columns are now found from its
circuit rows only, without the heading or total lines. Three further rules
keep the layout regular:
- A heading goes to the column it sits over, or else to the nearest column
  edge.
- A heading printed over the gap between two columns names both, and a short
  phase heading names the empty load column it leans toward.
- A column with text in only one circuit row (a stray run after a
  description) joins the column on its left.
Every Branch Panel on Tabler E603-E611 now reads with 14 columns,
`A, A, B, B, C, C` in the middle (EM1G, which has no A phase, has 12). Of the
218 tables in Volumes 2 and 3, data moved only in the seven panels that were
misread: DP2A, DP2B, DP1B, EM1A, EL4A, EM4A and EM4B. The rest are unchanged
or gained headings. E612's PANELBOARD templates are still read poorly: half
the circuits are lost, and title block text gets in.

**Panels with centred titles (2026-11-25, `sched-v5`).** On E612 the window
for each PANELBOARD panel started at its title, which the extractor assumed
sits about 80 pt inside the panel's left edge (true on E603-E611, about 42 pt).
E612 centres the title over the panel, about 206 pt inside. Each table
therefore lost its own left-hand columns (CKT NO., LOAD DESCRIPTION) to the
panel on its left, and the last panel in the row took the title block and
north arrow. Gaps cannot separate these panels, because the 36 pt between two
panels is narrower than some gaps inside one. Instead, the row's first panel
shows how far its panels start left of their titles: its left-most CKT
heading. Every panel in a row is printed the same way, so that inset applies
to all of them. The window only ever widens from the old 80 pt, so the Branch
Panels are unchanged. Panel headings that take two lines ("CKT." over "NO.")
now get the heading rules on both lines.

Results: all six E612 tables (four PXXXX templates, PA-113, PB-113) now read
CKT 1 to 30, with both sides and their full ratings, `A, A, B, B` load columns,
and no title block. The other 212 tables in Volumes 2 and 3 are unchanged.
Still open: the four templates share the title "PANELBOARD: PXXXX" as printed,
so `match` cannot pick one; their `details` (LOCATION) tell them apart.

**Switchgear (2026-11-25, `sched-v6`).** Tabler E603's "SWITCHGEAR: SWGR" was
not read at all. Its primary switch and main sections put the distribution
table 217 pt below the title. The branch panel beside it, whose rows sit at
other heights, adds lines in between, so the CKT heading was past the 16-line
header search. Three changes:
- A panel's heading is also looked for within `PANEL_HEADER_REACH` (240 pt)
  of its title. The next row of panels is 480 pt or more below.
- A panel's heading words on lines of their own ("CIRCUIT" over "NUMBER", or
  a right-hand "CKT" printed a little off the heading line) join the heading
  row instead of being dropped.
- Each panel's left edge comes from its own nearest CKT heading, not the
  row's first panel's. A switchgear starts 98 pt left of its title, a branch
  panel beside it 42 pt.

The switchgear now reads `CIRCUIT NUMBER | FRAME | POLES | TRIP |
DISTRIBUTION SUMMARY | Load`, one row per feeder (DP1B, DP2A, DP2B, CH-1, …).
The ratings, primary switch, main and transformer are in `details`, and the
connected and demand totals in `notes`. Of the other 218 tables, 199 are
unchanged. The other 19 are Branch Panels whose right-hand CKT heading, blank
before, now reads "CKT"; no data moved.

Equipment tags themselves are still derived from the drawing text at query
time (`find_equipment`); only links that a review or a person established are
stored.

`list_qa_findings` now returns the response columns, takes `needsResponse:true`
(external rows with no accepted response, the drafting work list), and reports
`commentLogsNotIngested`: attachments in the project's filed emails
(`pms_project_emails.attachment_names`) that look like a comment register and
that no `kind:'comment-log'` review names as `source_doc`. That is the
on-demand half of the comment-log watcher; the scheduled half stays blocked
(routine-fired sessions get no connectors), so detection runs on every ledger
read and on every open of the QA Reviews tab instead, with an "Ingest with
Claude" seat link. Detector and key-folding are pure and pinned by the test.

```bash
node supabase/functions/pms-mcp/commentResponses.test.mjs
```

## The review packet (`get_ca_review_packet`, 1.28.0)

One call that hands a reviewer everything a single RFI or submittal needs. It
exists because of telemetry: across 37 Claude reviews (Sept to Nov 2026) the
median review made about 20 tool calls, and half of them were the hunt for
material: `list_project_documents` 4.6 times per review (walking the item
folder level by level), `read_document` 3.8, `search_drawings` 1.6 (46% empty),
`find_document` 1.1 (28% empty), plus the email search and `get_current_set`.

What it returns, for `{projectNumber, type, number}`:

| Key | Content |
| --- | --- |
| `item` | The record as `read_rfi_submittal` gives it, plus any Claude review already saved on it. |
| `files` | Every file under the record's `spFolderUrl` (IN, OUT and the per-email folders; a drive project's CA folder instead; also when that link fails or the folder is empty or holds only the `_pms-metadata.json` marker, and then `coverage.gaps` says the files came from the drive: `listPacketFiles`). Up to 6 are read: `text` holds the extracted text, `imageOnlyPages` the pages with no text layer. |
| `sourceEmail` | The email the record was logged from (`sourceEmailId` / `sourceEmail.recordId`), body included. |
| `sheets` | Sheets a person confirmed on the item, plus the ones its text, email and attachments name, kept only when the current set or the drawing index knows them. Each row carries the current revision and a ready `view` argument for `view_drawing`. |
| `reviewedAgainstSet` | One line naming the newest issued set, for `save_ca_review`. |
| `specs` | The record's spec section (and any the text names) matched to the register's specifications, with the section's text. A spec book over 40 pages is searched for the pages that name the section. A section the register does not list is read from its own file in the newest Outgoing set that has one (`pickSpecFile`: the file name starts with the section number), marked `inferred: true`, and `coverage.gaps` tells the reviewer to confirm no later addendum revised it. |
| `defaultResponse` | Submittals only (1.29.0): the firm's standing review notes for the spec section, from the templates project's "Electrical Submittal Standards" folder. See below. |
| `qaLedger`, `related` | Ledger rows on those sheets; earlier rounds of the same item, same spec section, same sheet. |
| `projectThread` | What this project already holds on the subject: up to 5 filed emails and 5 other log items matched by MEANING to the item's subject and question (one embedding, `search_project_emails` and `search_ca_items` on this project only; the email the item was logged from and the `related` rows are left out), and `otherDisciplineSheets`: up to 6 plan sheets of the SAME LEVEL on the trades this one runs into (architectural first, ceiling plans before floor plans), from the current set. The level is read from sheet titles, so a detail or schedule sheet names none. The note tells the review to check the ripple effects on those sheets and to say what it could not check. Absent when nothing is found. |
| `projectThread.openItemsLog` | The project's Open Items & Design Assumptions Log, when it has one: the newest workbook named like one (`isOpenItemsLogName`; highest issue, then newest date, then revision, the project's own copy before an emailed one), with its rows as text (7,000 characters; `partial` says when that is not all of it) and how many other versions are on file. The note tells the review to check the item against the stated assumptions and open items and to name the log row. No log is not a gap: most construction-phase projects have none. A log that is found but cannot be read is a gap. |
| `risk` | `signals`: what the item says about its own risk before anything is read (`caRiskSignals`, `caRisk.ts`: a life-safety system, a substitution, cost or scope wording, a field conflict on an RFI, a submittal on its third submission or later), with the standing paragraphs of the office's RFI form left out. `save_ca_review` takes `risk {level, why}` and stores `aiReview.risk {level, reasons, statedLevel, at}` rated by `rateCaRisk` on six levels, sorted by whether the problem is an error or omission in Setty's own documents (`designError: true` on the flag). Ours: a large cost or a life-safety flag = critical (red); a moderate cost or `scheduleImpact: true` = high (orange); a small cost or any other flag = elevated (yellow). Not ours, never above medium: a life-safety flag, a moderate or large cost, `scheduleImpact: true`, or a Rejected stamp = medium (blue, shown as Moderate); a small cost, an agency, rfi-bait or polish flag, an unconfirmed marked selection, a Revise and Resubmit stamp, or any signal = caution (teal, shown as Minor items); else low (green). A cost flag with no `costSize` counts as small. Each red flag takes `designError`, `costSize` (small, moderate, large) and `scheduleImpact` for that. The review may raise the level, never lower it. |
| `issuedPrecedent` | Submittals only. Up to 6 returns Setty issued on OTHER projects for the same spec section, found on the office drive by file name (`<section>-<n>-<rev> Response MMDDYYYY.pdf`), newest first, at most two per project, only projects the caller may see. The first 3 carry the text of their first two pages (the form with the action and the comments); each has an `itemId` for `read_document`. A lead on what the office usually checks, never the answer: another job, spec and contractor. |
| `coverage` | `included` and, above all, `gaps`: what could not be gathered and why. |

**When a packet call is cut off.** Each worker has 256 MB of memory and 2 s of
CPU; over either, the platform ends it and the caller sees a dropped
connection, with nothing in the log from the worker itself. So each packet
step logs `[ca-packet] start <step> <MB>` and `[ca-packet] end <step> <ms>
<MB>` (`packetTiming.ts`; step names only). In the function's logs, the last
`start` with no `end` before a "Memory limit exceeded" or "CPU Time exceeded"
line is the step that was running. The packet's one embedding runs in the
`pms-embed` function (its own worker; POST `{text}` with the service key,
GET answers `{ok, build, model}`), with a 12 s limit; when it fails the thread
is matched on words only and `coverage.gaps` says so. The function secret
`CA_PACKET_EMBED=local` runs the model in the connector's worker again.

Rules worth knowing before changing it:

- **It marks the review started** (`aiReviewStarted`, the same write as
  `mark_ca_review_started`) unless `markStarted:false`. A failed mark is a gap,
  not an error: the read still returns.
- **Fail-soft.** Each fetcher either returns or throws, and a throw becomes a
  line in `coverage.gaps`. A packet that silently lacked the governing spec
  would be worse than no packet.
- **No OCR and no rendering.** Image-only pages are named so the reviewer looks
  at them with `view_drawing`; `read_document` attaches their page images.
- **Same gates as the piecemeal tools.** The item folder goes through
  `sharePointItemVisible` before it is listed, drive files through
  `azurePathProject`, the spec file through `sharePointItemVisible`, and the
  source email must belong to the project.
- **Budgets** are `PACKET_LIMITS` in `caReviewPacket.ts` (6 files, 12 pages and
  9,000 characters each, 36,000 in all; 12,000 for spec text). An attachment over
  12 MB or a spec file over 32 MB is listed with a note and left for
  `read_document`: the limit is the worker's memory.
- **Zips are opened.** Up to two zips of 24 MB or less among the item's files
  are opened and the files inside are listed after the zip, each with its own
  id, and read like the rest (see "Files inside a zip").
- **Telemetry:** it is in `RECORD_TOOLS`, so an empty `files` list does not log
  the call as "empty". To see whether it worked, compare calls per review
  before and after (sessions ending in `save_ca_review`).

**Default responses (1.29.0).** The firm's standing submittal review notes are
Word files, one per spec section, in the templates project (`SAPX26XXX - NY 2026
Templates and Standards`). The electrical set is in **Electrical Submittal
Standards** at the project root. Any folder named like "<Discipline> Submittal
Standards" (or "Submittal Default Responses") is read, at the project root,
under "01 Project Management" or inside "Templates for MCP Connector"
(`isSubmittalStandardsFolder`), so a mechanical or plumbing folder named the
same way joins in with no code change;
the listing is cached for five minutes. Drop a file in and it is used on the
next review, no redeploy. `matchDefaultResponses` picks the file(s):

- by the six-digit section number(s) that lead the file name
  ("262416 Panelboards.docx", "260573 & 260574 Short Circuit ….docx");
- when several files share a number (the fifteen "017823 O & M Manuals - …"
  files), by the words of the name that the submittal's own text contains,
  plus the general file;
- only when no file carries the section number, by equipment name
  ("Switchboard.docx" for a 26 24 13 submittal that says switchboards).
- last, by division: a file named `Division NN <name>.docx`
  (`defaultFileDivision`; plumbing, fire protection and mechanical keep one
  list per discipline) answers for any section of that division that has no
  section file and no equipment-name match.

Nothing is guessed for a section the folder does not cover: the packet says so
in `coverage.gaps`. The returned `note` tells the reviewer that parenthesised
text ("(Reminder to check.)", "(Base Building)") is addressed to them and that
the file's stamp is the usual outcome, not a decision. Name new files the same
way, section number first.

The logic is `caReviewPacket.ts` (pure, tested with fake fetchers in
`caReviewPacket.test.mjs`); `index.ts` supplies the fetchers.

`backload_ca_item` now stores only the log's own statuses
(`canonicalCaStatus` in `caLookup.ts`): two submittals had been backfilled as
"In Review", which no screen offers.

## Submittal / RFI review (`save_ca_review` / `backload_ca_item`)

The write side of the submittal-rfi-review skill and the CA-item modal's "Send to
Claude for review" button. With `set_project_fee` (next section) these are the
connector's only tool writes into the project
blob, and all of them go through the SAME optimistic-concurrency guard the PMS app uses
(`updateProjectRecord`: read `{id, project, version}`, PATCH filtered on that
version — a concurrent app save bumps the version, the filter matches nothing, and
the write aborts cleanly with nothing clobbered). `save_ca_review` writes an
`aiReview` block onto the CA record — never the human's response/comments/stamp,
which the modal renders as an accept/dismiss suggestion. For submittals the block
carries a `markedSelection` (the model/option the contractor actually
highlighted/circled on the cut sheet, read via `view_drawing` DIRECT renders or
the pdf-highlighted-selections skill; `confirmed:false` when nothing/multiple/
illegible is marked, which is itself a finding), shown first in the modal so the
engineer verifies the reading. It also mirrors
life-safety/agency/cost red flags into the QA ledger (`source:'submittal'`/`'rfi'`,
`kind:'ca-review'`, `external_ref` = the item number; migration
`20260909000000_qa_ca_review_sources.sql` widens both enums). `backload_ca_item` is
the Newforma-cutover backfill: append-only by item number, idempotent (an existing
number is left alone unless `update:true`), stamped with source/provenance. An RFI
that looks already logged under another number (`012` against `RFI-012`, or the same
question; the rule is `rfiLikelyDuplicates` in `primeCa.js`) is not written: the call
returns `outcome: "possibleDuplicate"` until the caller passes `allowDuplicate:true`.
`search_rfis_submittals` flags such twins already in a log as `possibleDuplicateOf`,
and the PMS RFI log shows the same warning as a chip. Both are
signed-in-only (`qaLedgerCaller`); neither touches SharePoint or the transmittal
register.

**Where the files are** (2026-11-05): `read_rfi_submittal` now returns the
item's `spFolderUrl` (and `intakeFormUrl` for a portal item) with a `filesNote`,
and `list_project_documents` gained a fourth mode, `folderUrl` + `projectNumber`,
that opens a SharePoint folder by its URL through the Graph shares API. The
review skill reads the contractor's cut sheet from that folder (under `IN`)
and renders the marked page with `view_drawing` DIRECT mode; an attached PDF is
the fallback, not the first ask.

**`mark_ca_review_started`** (2026-11-05) is the skill's first call. The pages
stamp `aiReviewRequested {at, by}` on the item when a person presses "Send to
Claude" (they only open a Claude tab, so that stamp is the only trace of the
request); this tool stamps `aiReviewStarted {at, by}` so the PMS, the Tracker
and the add-in can show "Claude is reviewing" rather than "waiting", and tell a
request that never reached Claude (no start after a few minutes: the tab was
closed before Enter) from a chat that stalled (started, nothing saved after 30
minutes). The three surfaces derive the state the same way: `ready` when
`aiReview.at` is newer than both stamps, else `reviewing`/`stalled` when the
start is newer than the request, else `waiting`/`notstarted`. Same guards as
`save_ca_review`; writes nothing else.

**The feedback loop (1.19.0).** When an engineer saves an RFI/submittal record that
carries an `aiReview` block, the PMS modal records the suggested vs. final response,
the stamps, an outcome (`accepted` / `edited` / `replaced` / `dismissed`) and the
reviewer's optional one-line "why" into `pms_ca_review_feedback` (migration
`20260916120000_ca_review_feedback.sql`; one row per `(project, item, aiReview.at)`,
written through the `SECURITY DEFINER` RPC `pms_ca_review_feedback_record`, which
stamps the reviewer from the JWT). `search_review_feedback` is the read side: newest
rows by project / type / discipline / outcome / reviewer, each with a sentence-level
delta (`cutFromSuggestion`, `addedByReviewer`) or, with `full:true`, both texts. The
submittal-rfi-review skill reads it in Step 1 before drafting. Rows follow project
visibility like knowledge does; the connector never writes this table.

## Construction cost history (`record_construction_cost`, 1.30.0)

`project.constructionCostLog` is a dated history of the project's construction
cost, kept beside the Fee Calculator's `manualConstructionCost` and never
written to it: a new estimate must not move a fee. One entry per check
(`value`, `source`, `deliverable`, `document`, `by`, `via`). The rules are in
`constructionCost.js`, a byte-identical copy of the repo-root module the PMS
Construction Costs tab loads (`constructionCostDrift.test.mjs`).

- The PMS flags a billable base-contract milestone when it reaches 100%
  (`costCheckPending`) and the Construction Costs tab asks "still $X, or a new figure?".
  A figure can also be recorded there at any time.
- `record_construction_cost` reads the history (project only) or adds an
  entry. It may record a figure read from a cost estimate, naming the
  document; the QA review does this in Step 0. Fenced like `set_project_fee`
  (signed-in, `fees.view` + `projects.edit`, `updateProjectRecord`).
- `rfi_root_cause_summary` returns `perMillionConstructionValue`: preventable
  tagged RFIs per $1M, over projects with a cost on record (history first,
  else the Fee Calculator's typed cost, never SF x cost per SF). Projects
  with none are listed, not guessed.
- The nightly file sync (`syncProjectDocuments`) flags a cost estimate saved
  to the project folder: files first seen in the last 7 days whose NAME reads
  like one (`looksLikeCostDocument`; pdf, Excel, Word, csv; not fee, proposal
  or invoice paper) go on `project.costDocFlags` as `open`. The Construction Costs tab
  shows each with "Enter its figure / Still $X / Not a cost estimate";
  recording a figure answers the open flags, and a file is never flagged
  twice. The flag is a prompt to look: no figure is read from the file by the
  sync. Flags appear the morning after the file is saved, not at once.
- When the sync misses an estimate (an unhelpful name, or saved today), a
  person adds it on the Construction Costs tab: "Upload a file" saves it to
  `<project folder>/Cost Estimates` (`uploadCostDocument`), "Paste a
  SharePoint link" resolves the link through Graph (`resolveCostDocLink`).
  Both call `addCostDocument`, which flags the file as `open` with
  `manual: true`. Anything in a folder named "Cost Estimates" is also picked
  up by the sync whatever it is called.
- Since 2026-12-21 the rule also reads the FOLDER: a document under a folder
  named for an estimate (the drive's `50-<number>_COST EST`, "09-Cost
  Estimate", "Cost Estimation", a dated "..._Pre-Bid Cost Estimate") counts
  under any name, and the index query looks at `folder_path` as well as
  `name`. A drawing or spec set sent TO the estimator ("Cost Estimating Set",
  "Bid Set to Cost Estimator", a sheet or spec-section file name) does not.
  Flags raised before this change are not re-judged.
- Tightened 2026-12-22, after the folder rule raised about 100 lines in a day
  of which 4 were estimates: on the folder alone a file counts only IN the
  estimate-named folder or one subfolder below it (`COST_DOC_FOLDER_DEPTH`),
  and never when the path has a supporting-material folder (LCCA, TRACE,
  SUPPORT, CALC, exports, quotes, review comments; `COST_DOC_SUPPORT_FOLDER`).
  A file named "quote" is never an estimate. A file whose own name says
  estimate still counts wherever it is.
- Copies of one estimate (the same file saved in several Outgoing packages):
  the Construction Costs tab shows one line per file NAME (`groupCostDocFlags`),
  whatever the sizes, because each package's copy is re-saved and a few bytes
  different. "Not a cost estimate" closes every copy on the line. A flag
  carries `size` since 2026-12-21: the sync does not flag an identical copy
  (same name AND size, `costDocFlagKey`) of a file already flagged, but does
  flag a same-named file of another size, which joins the open line or, if
  that one was answered, shows as a new one.
- `get_cost_estimate_packet` (`candidatesOnRelatedProjects`) and the reading
  form of `record_construction_cost` (`costDocumentsOnRelatedProjects`) also
  list cost documents filed under the project's Related Projects, each with
  `filedUnderProject`. Listing only: history, totals and the nightly flags
  stay per project.
- The connector reads a file for a project through `costFileForProject`: in
  the file index under the project's scope, or, when the index has not seen
  it, visible to the caller (`sharePointItemVisible`) and either inside the
  project's folder or attached to the project as a manual flag.
- The log and the flags are redacted with the other fee keys for callers
  without `fees.view`.

## Cost estimate review (`get_cost_estimate_packet` / `save_cost_estimate_review`, 1.31.0)

The read and write sides of the cost-estimate-review skill and of "Send to
Claude for review" on the Construction Costs tab's cost panel, built like
`get_ca_review_packet` / `save_ca_review`.

- The PMS link opens `claude.ai/new?q=...` with the request prefilled and
  stamps `project.costEstimateReviewRequested {at, by, document, reconcile}`.
- `get_cost_estimate_packet` stamps `costEstimateReviewStarted` and returns the
  estimate to read (requested, flagged as new, or matched by name in the file
  index), whether to reconcile against the drawings, the cost history, the
  last three reviews, and the method.
- `save_cost_estimate_review` appends one entry to
  `project.costEstimateReviews` (`planCostEstimateReview` in
  `constructionCost.js`): total and its basis, an amount per discipline
  (`mechanical`, `electrical`, `plumbing`, `fireProtection`, `technology`), the
  larger line items, notes, unknowns, reconciliation findings with sheets, and
  `changes` against the previous review, computed there. Discipline amounts
  that exceed the total are refused. The total goes into the construction cost
  history unless `recordTotal` is false.
- The panel shows the latest review; state (waiting, reviewing, ready) comes
  from the three stamps (`costReviewState`).
- Reviews are redacted with the other fee keys for callers without `fees.view`.

### Line-by-line detail (`save_cost_estimate_lines` / `get_cost_estimate_lines`)

Every line of a reviewed estimate goes in `pms_cost_estimate_lines` (migration
`20261124180000`), keyed by project number and the review's id. The review
entry carries only `lines: {count, source, at}` (`setReviewLines`). Rules in
`costEstimateLines.js` (pure; `costEstimateLines.test.mjs`).

- **Workbook**: the reviewer describes each sheet's layout (heading row, which
  column is which, by heading text, letter or number) and `extractSheetLines`
  reads the cells. No number passes through the model. The file must be in
  `pms_documents` under the project's scope, which is what ties the read to
  the project. `preview: true` writes nothing and returns the first lines.
- **PDF**: the reviewer passes the lines (400 a call, `append`), stored as
  `source = 'transcribed'`. `verifyLinesAgainstPages` looks for each amount in
  the PDF's text layer the way an estimate prints it (commas, cents,
  parentheses) and sets `verified`; the tool returns the ones not found. A
  scan has no text and is left unchecked (`verified` null).
- A row with a description and no numbers is a section heading (not stored);
  a row whose description says total or subtotal is stored with `is_subtotal`
  and left out of sums. Discipline comes from the heading, CSI code or sheet,
  never from the description.
- `checkAgainstReview` reports the gap between the lines' sum per discipline
  and the review's amounts. It is reported, never corrected.
- Without `append`, saving replaces the review's lines. Cap: 20,000 per review.
- RLS: readable by a signed-in user with `fees.view` on the project
  (`pms_has_cap`); written by the connector with the service key. The PMS
  loads them on demand in the review panel ("Line items"), with a discipline
  filter, a search and a CSV download.

## Schedule arithmetic (`check_schedule_arithmetic`, QA item qa-638)

Whether the numbers on an equipment schedule row agree with each other. The
reviewer reads the rows (`read_drawing_schedule`) and passes the numbers; the
sums are done in `scheduleArithmetic.js` (pure; `scheduleArithmetic.test.mjs`)
so no arithmetic is left to the model. Read-only: it touches no project data.

- Kinds: `airHeating`, `airSensibleCooling` (1.08 x cfm x dT),
  `airTotalCooling` (4.5 x cfm x dh), `hydronic` (500 x gpm x dT), `kwMbh`
  (3.412), `electricalLoad` (kW or kVA against volts, phase, amps),
  `overcurrent` (breaker between MCA and MOCP), `voltage` (equipment against
  the feeding panel's system), `capacity` (a count against a limit), plus
  `models` (one model number under different descriptions).
- Default tolerance 15%; kW against MBH is held to 5%.
- A row without the inputs is `cannot-check`, never estimated.
- A flag says the row is not consistent with itself. It does not say which
  number is wrong, that the selection is wrong, or that the product exists.
  Product-availability lessons belong in the knowledge layer.

## Document agreement (`check_document_agreement`, QA item qa-632)

Whether plan, schedule, detail and specification say the same thing about the
same item. The reviewer collects what each document says and passes it; the
comparing is done in `documentAgreement.js` (pure;
`documentAgreement.test.mjs`, whose cases replay the RFIs behind qa-632).
Read-only: it touches no project data.

- `statements` (subject, attribute, source, value): entries with the same
  subject and attribute are compared. Materials by name, grade and
  construction (double wall, lined, flexible or hard connection); quantities
  after conversion to one unit; anything else as text. `limit: max | min`
  marks a statement the others must meet. `silent: true` marks a document
  that should state it and does not.
- `circuits` (per panel: `plan` homeruns, `schedule` rows): drawn but not
  scheduled, drawn on a spare or space, given to a different room or load, a
  different device count, and with `plansComplete` scheduled but on no plan.
- Homerun numbers are read from the rendered plan. On the text layer they are
  bare numbers that cannot be told from keynotes, so this is not a text match.
- A conflict does not say which document is right. A subject only one
  document states is `not-compared`.
- Migration `20261125120000` marks qa-632 `auto` and rewrites its hint.

## Tags against schedules (`check_tag_schedule_coverage`, QA item qa-622)

Every equipment tag on a plan has a schedule row, and every scheduled tag is
drawn. One call for a whole set, from the drawing text index. Read-only.

- `pms_tag_sheet_kinds` (migration `20261125130000`) returns each hyphenated
  tag on the newest indexed revision of every sheet in scope, with the sheets
  it is on split into schedule sheets (title contains SCHEDULE, or passed in
  `scheduleSheets`), plans (PLAN or LAYOUT) and others.
- `tagCoverage.js` (pure; `tagCoverage.test.mjs`) decides what is a finding. A
  tag is judged only inside a family the set shows to be equipment: a prefix
  with a member both scheduled and on a plan. That keeps out sheet references,
  code sections, model numbers and RFI numbers.
- Returns `notScheduled`, `notOnPlans`, `familiesNotScheduled` (a prefix on
  two or more plans, never scheduled) and `writtenTwoWays` (FCU-01 and FCU-1).
- Limits: hyphenated tags only; text only; a schedule on a sheet not titled
  SCHEDULE must be passed in `scheduleSheets`.
- qa-622 stays `assisted`: untagged devices, the architect's sheets and
  Division 01 still need a reviewer.

## Deferred decisions (`check_deferred_decisions`, QA item qa-637)

Every place a sheet, or a specification PDF the reviewer names, leaves a
decision to the owner, the authority or an unnamed code edition. Read-only.

- Phrases, in `deferredDecisions.js` (pure; `deferredDecisions.test.mjs`): as
  allowed / permitted / approved / directed by; owner's option or approval;
  verify / confirm / coordinate with owner; if or where applicable, if
  required; TBD and to be determined; latest edition and code in effect. Bare
  "as required" is left out: it is on a fifth of the sheets and says nothing.
- The patterns are written once and used in both engines: Postgres over the
  drawing text index (`pgPattern`, `\b` becomes `\y`) through
  `pms_sheet_phrase_hits` (migration `20261125140000`), and JS over spec pages.
  The SQL function finds each occurrence by position (`regexp_instr`), so two
  phrases close together on a sheet are both returned.
- Specification books are not in the drawing index, so up to three PDFs per
  call are read page by page (`projectPdfPageTexts`, text layer, 400 pages).
- The same note on many sheets is one entry listing the sheets.
- A place is somewhere to look, not a finding. Deciding whether the answer is
  stated elsewhere is the reviewer's step.

## Controls coverage (`check_controls_coverage`, QA item qa-633)

Which scheduled mechanical equipment the controls sheets never mention. One
call for a whole set, from the drawing text index. Read-only.

- `pms_tag_controls_kinds` (migration `20261125150000`) returns each tag's
  schedule sheets, controls sheets and plans, plus every short word printed on
  the controls sheets. A controls sheet is one titled CONTROL(S), BMS, BAS,
  DDC, ATC, AUTOMATION, SEQUENCE or POINTS LIST (not LIGHTING), or one passed
  in `controlsSheets`.
- `controlsCoverage.js` (pure; `controlsCoverage.test.mjs`) works by FAMILY,
  because a controls diagram draws one unit and calls it typical:
  `notMentioned` (no tag and no bare prefix on any controls sheet),
  `byTypeOnly`, `partlyShown`. Passive prefixes (grilles, drains, tanks,
  fixtures) are left out (`PASSIVE`, plus `ignore`).
- `bmsConditional`: "BMS if applicable" and the like, through
  `pms_sheet_phrase_hits`.
- qa-633 stays `assisted`: whether a thermostat is drawn, untagged dampers and
  detectors, and the controls specification still need a reviewer.
## Revision carried (`check_revision_carried`, QA item qa-634)

Whether an addendum's or bulletin's tag changes were carried to the sheets
that were not re-issued. One call for one set folder. Read-only.

- `pms_set_tag_changes` (migration `20261125160000`) compares each sheet in
  the folder with the same sheet's previous issued revision (sets are ordered
  by the date in their folder name) and returns each tag added or removed,
  with the other sheets of the set and the sheets outside it that show the tag
  at their current revision.
- `revisionCarried.js` (pure; `revisionCarried.test.mjs`): `removedStillShown`
  (removed from the set's sheets, still on a sheet not re-issued) and
  `addedOnOneSheet` (added on one sheet, on no other sheet in the project). A
  tag moved between two sheets of the set is not reported.
- Tags only. Changed notes, sizes, quantities, backgrounds and specification
  sections are not seen, so qa-634 stays `assisted`.

## Space fit (`check_space_fit`, QA items qa-614 and qa-070; 1.32.0)

Whether what is drawn fits the space it is drawn in. The reviewer reads the
dimensions off the sheets and passes them as drawn (`9'-6"`, `114"`, `9.5'`
or a number of inches); the conversion and the sums are done in
`spaceCheck.js` (pure; `spaceCheck.test.mjs`). Read-only: it touches no
project data.

Why it exists: qa-614 is the checklist item the RFI log rewards most (63
preventable RFIs on 14 projects at 2026-11-24). Read one by one, about a third
are congested routes that need a person; the rest are sums nobody did.

- `plenum`: floor to floor less structure less ceiling height (or underside
  of structure less ceiling height, or a dimensioned plenum) against the
  things stacked at one spot. Insulation counts on both sides; a sloped pipe
  adds its fall over the run. A flag also says what ceiling height the stack
  would take.
  `beamDepth` takes a beam below the deck off what is available; a row
  that fits with neither `beamDepth` nor `noBeam` is marked `toDeckOnly` and
  counted apart, because RCP and wall-section elevations usually stop at the
  deck.
- `fit`: one dimension of a room, closet, shaft or pit against the parts
  along it, clearances included. Also a corridor's clear width against what
  runs side by side above its ceiling.
- `workingSpace`: clear depth, width and headroom against NEC 110.26(A).
  Depth by voltage to ground and condition (0 to 150 V: 36 in.; 151 to 600 V:
  36, 42, 48 in.; 601 to 1000 V: 36, 48, 60 in.); width 30 in. or the
  equipment's; headroom 6'-6" or the equipment's. With no condition given, a
  depth between the condition 1 and condition 3 values is not checked.
- Results: `ok`, `tight` (less than 2 in. left, or `tightIn`), `flag`,
  `cannot-check`. A row that lacks a dimension is never estimated.
- Tried on two projects' RFIs (2026-11-24). Sinclair Hall: not checkable, the
  bid set prints no ceiling heights and the architect's set is not on file.
  Tabler: caught the cable tray elevation against the plank and the corridor
  ducts under the tray; missed a corridor that was short on width (hence the
  width sum) and a bathroom that passed to the plank while something below
  it set the duct low (hence `toDeckOnly`).
- It does not choose the locations, does not know what was not passed, and
  does not find congested routes. The table values are the model code's: the
  adopted edition and local amendments are the engineer's to confirm.

## Scope reconstructed from the records (`save_scope_record`)

Most records brought in from the drives have no scope (496 of 608 on
2026-12-30). Three tools let a Claude run fill them in from what is filed
(`scopeRecord.ts`, `scopeRecord.test.mjs`; migration 20261230100000):

- `list_projects_missing_scope {team?}`: projects with an empty, unlocked
  scope, through `pms_projects_missing_scope()` (one unpack per project
  document). Leaves out proposals being written and projects a run marked
  `insufficient`.
- `save_scope_record`: writes the description to the Project Description box,
  opening with a line that says it was reconstructed by Claude and is not the
  contract scope, and locks the scope (one `locked` entry in the scope audit
  log). Refused over a person's scope, a lock, a finalized proposal or a
  "Proposal Due" record. Included Services stays empty. It writes NO fee
  field: square footage and construction cost go in the text and the comps
  row only. `insufficient: true` leaves the record alone and marks the project.
  Signed-in caller with `projects.edit`, through `updateProjectRecord`.
- `search_project_comps`: filters `pms_project_comps` (one row per project:
  type of work, facility, size, agency, systems, construction cost, location,
  dates, what is worth telling, sources) to projects the caller may see.

## A read of an email's attachments (`save_email_read`)

The Outlook pane's "Have Claude read the attachments" ends with Claude saving
its read. `save_email_read {recordId, markdown}` stores it as one row in
`pms_email_reads` (signed-in caller with `projects.edit` on the email's
project; rules in `emailRead.ts`, `emailRead.test.mjs`). It writes nothing to
SharePoint: the connector's Graph consent is read-only in production, and
`upload_document` was refused with a 403 when this was first tried. The pane
files the row as "Claude read - <date>.md" in the email's folder with the
person's own access and marks it filed. `read_email` returns the newest three
reads as `claudeReads`. An email keeps at most ten.

## Proposal step 1 (`save_proposal_intake`)

Every proposal starts with the request (teaming email with attachments, RFP or
RFQ) filed to the project. Claude reads it (`search_emails`, `read_email`,
`list_project_documents`, `read_document`) and calls `save_proposal_intake`,
which STAGES what it read on `project.rfpIntake`: firms, RFP name and dates,
address, area, budget, category, fee type, disciplines, phases, contacts,
submission requirements, open questions, and whether a fee is due now. It sets
no record field. A person ticks the facts in the PMS (Proposal section, "Set up
from the request") and presses Apply. Signed-in callers with `projects.edit`;
written through `updateProjectRecord`. The field rules are
`intakeFieldRules` in `proposalIntake.js`, a byte-identical copy of the
repo-root file (`proposalIntakeDrift.test.mjs`).

## Logging completed non-billable work (`log_completed_milestones`)

Adds site visits (named with who went) and other finished non-billable
deliverables to a project's schedule at 100%, so a confirmed list does not have
to be retyped. Rules in `nonBillableLog.ts`:

- Adds or renames a **non-billable** row only. A billable milestone is never
  matched or changed.
- Past or today only (New York date), and one invalid entry writes nothing.
- The same name on the same date is reported, not added again. A different
  entry on that date comes back under `needsConfirmation` until the user says
  it is a second one (`allowSameDay`).
- `renameFrom` changes the name of one completed entry, for adding names.
- New rows carry `loggedBy {via: "connector", by, at}` and renamed ones
  `renamedBy {via, by, at, from}`. On NY projects the Monday email lists both to
  the project's PM (`connectorLog.ts` in `pms-user-emails`). No calendar event is made.

Signed-in callers with `projects.edit`, saved through `updateProjectRecord`.

## Placeholder dates and unlogged Outgoing (NY only)

Rules in `scheduleDates.ts`; both tools are read-only.

- **A NY due date is real once it is on the NYC Shared Calendar**
  (`calendarEventId`). Any other open date is a placeholder waiting for a
  schedule. `list_milestones` returns it as `dateStatus`, and project summaries
  split `overdueCount` into `overdueOnCalendar` and `placeholderDatesPassed`.
  Other offices have no such calendar, so they get none of these fields.
- `list_placeholder_dates` lists the placeholders passed or due soon, by project
  manager, so they are chased and not called late. Syncing the milestone in the
  PMS takes it off the list. `needsConstructionSchedule` lists each project whose
  construction phase (CA, told by the milestone's name) has no confirmed date,
  at any distance: its PM needs to get the construction schedule.
- `list_unlogged_outgoing` compares dated Outgoing folders with the non-billable
  milestones within 3 days. It reads the file index by `first_seen_at`, so a
  folder saved up to 14 days late is still caught, and also reads the one
  drive folder named `99-<number>_OUT`. Anything ambiguous is `needsLook`.
- `list_unlogged_site_photos` (`sitePhotoFolders.ts`) compares dated picture
  folders on the office drive ("2026-12-22_JT") with the site visits on the
  schedule. Pictures are not in the file index, so the drive walk keeps one row
  per dated folder in `pms_drive_photo_folders` (migration 20261230110000).
  Names come from the staff directory by initials or first name; a name that
  fits two people is reported, not guessed. Read-only.
- Both list tools give a drive package's `folderId`. Passed to
  `log_completed_milestones`, it is checked to be inside the project and kept on
  the milestone as `sourceFolder {label, drive, path}`, which the Schedule tab
  and Team Dashboard open ("📁 Folder"). SharePoint packages get no link yet.
- `list_calendar_milestones` lists every on-calendar NY milestone in a window
  (on-hold projects and pursuits included) to hold against the calendar.
- `sync_milestones_to_calendar` leaves an on-hold project alone unless
  `allowOnHold` is passed (a person's yes for that project).
- `sync_milestones_to_calendar` (`calendarSync.ts`) is the write: the caller reads
  the NYC Shared Calendar and passes event titles and dates, and a milestone the
  title names exactly takes that date. `calendarMatch {date, title, via, by, at}`
  marks it as on the calendar while the due date stays the same; `dateSyncedBy`
  keeps the previous date. A billable date moves its phase end too, as on the
  page. Fees, percents and finished work are never touched.

## Fee Calculator write (`set_project_fee`, 1.25.0; inputs 1.26.0)

When a PM tells Claude a fee, this puts it in the PMS so nobody retypes it. It
writes fields a person types in the **Fee Calculator** and nothing else:

| Input | Field written | In the app |
| --- | --- | --- |
| `settyFee` | `project.manualSettyFee` | the Setty Fee box (shows "overridden") |
| `phaseFees[]` | `project.phases[].manualFee` | the Setty Fee column of Phase Fees |
| `squareFootage` | `project.squareFootage` | Square Footage |
| `constructionCost` | `project.manualConstructionCost` | the typed construction cost |
| `buildingCategory` | `project.buildingCategory` | Building Category (sets the cost per SF) |
| `projectType` | `project.projectType` | Project Type (fee curve and discipline percentages) |

**Phase list (1.27.0).** `addPhases[]` (`code`, `name`, `fee`, optional
`before`) creates a billable phase in the shape the app's "+ Add Phase" makes
(`pct: 0`, stored `fee: 0`, no dates until lock) with the fee as `manualFee`.
`removePhases[]` drops phases by code or name, and their `phaseSubFees` entry.
`phaseRemovalBlock` refuses a phase with a `pctComplete`, an invoice whose
`phase` is its code, or a billable milestone with progress; the code `CO` is
reserved for change-order invoices. Removals apply first, then additions, then
`phaseFees`, and one problem anywhere writes nothing. Milestones are still
never touched: a milestone left from an earlier lock is rebuilt by the next
lock, as with a phase deleted by hand.

`buildingCategory` must be one of `BUILDING_CATEGORIES` in `feeCalculator.ts`,
which mirrors the keys of `RS_MEANS_COST_PER_SF` in `SettyPMS.html` (a test
fails if they drift); anything else writes nothing and returns the list.
`projectType` works the same way against `PROJECT_TYPES` (1.26.1); the tool is
told to set it only when the user names the Type, never to infer the tier.
Values Claude reads from an RFP do not come
through this tool: they ride the proposal draft and the PM ticks them on import.

It **stages** a fee; it does not commit one. The Schedule tab's Fee column,
`lockedSettyFee` and invoicing all come from "Finalize & Lock Fee Schedule →
Populate Milestones", which stays a person's click in the app. The tool never
writes `milestones`, `feeScheduleFinalized` or `lockedSettyFee`.

Fences:

- **Signed-in callers only**; the shared-secret lane is refused.
- **`fees.view` AND `projects.edit`** on the project (per-project overrides
  apply through `capFor`), which is what doing the same by hand takes.
- **A locked schedule is refused.** Unlocking is done in the app (Unlock & Edit).
  Fees added after signing belong on the Change Orders tab, which this does not write.
- **Version-guarded** through `updateProjectRecord`; a concurrent app save wins
  and the caller re-runs.
- **All or nothing.** Phases match by code or full name (exact, case ignored).
  One unknown, ambiguous, duplicate or non-billable phase refuses the whole call
  and returns the project's phases.
- **Audited.** Each change appends a `feeAuditLog` entry with
  `action: "connector-set"`, the caller, the note and the before/after values.
  The app derives the contract fee only from `action === "locked"` entries, so
  this entry cannot be read as a lock; `feeAuditLabel` in `SettyPMS.html` shows
  it as "Set via Claude".

The result carries the phase split the calculator will show and a `warning` when
the phase fees miss the Setty fee by 50 cents or more (the app's own threshold).
With no typed total, the total is still calculated in the app from construction
cost, which the connector does not reproduce, so only typed phase fees are
reported. Amounts must be greater than zero; clearing a typed fee back to the
calculated value is done in the app.

The rules are in `feeCalculator.ts`:

```bash
node --test supabase/functions/pms-mcp/feeCalculator.test.mjs
```

## Regions and the network-drive annex (`azureFiles.ts`)

The firm runs hybrid while offices migrate to SharePoint region by region:
project records move into each region's SharePoint site, and the office
network drives are synced into Azure Files shares. `pms_regions` (managed in
the Admin console's Regions tab) maps a project's PMS **team code** to:

- `sharepoint_site_id` + `doc_library` — the region's site (full features);
- `storage_kind` — `sharepoint` (default) or `azure_files` (the share IS the
  project record: browse/read only);
- its drive shares, in `pms_region_shares` (one row per drive: `label` such as
  `I`, `W` or `SAP`, `share_url`, and `sas_env`, the NAME of the Edge Function
  secret holding that share's read-only SAS). A region may carry any number
  of shares as drive **annexes**, whatever its storage kind — DC has its I:
  and W: drives. The legacy single-share columns on `pms_regions` are a
  fallback for a team the table has no rows for (one release, then dropped).

**Storage rule: every office but NY is drive-first.** DC and Baltimore work
from their network drives, so their region rows are `storage_kind =
azure_files`: the drive is the record and the connector never consults the
region's SharePoint site. SharePoint-as-record (`sharepoint`, drives as
annexes) is the NY exception. The Admin console's Regions tab defaults a new
region to drive-first since v27; BT had been saved SharePoint-first by the
old default, which is how Tivoly ended up at a Graph 403 with its SAOP folder
in reach the whole time.

**A region's SharePoint site needs its own Graph grant.** The connector reads
SharePoint app-only with `Sites.Selected`, which IT (Nikhil) grants one site
at a time to the "Setty PMS - Claude Connector" app registration
(`b49e795c…`). A `pms_regions` row that names a site without that grant makes
EVERY SharePoint tool on that region's projects fail before anything
project-specific runs (`docDriveId` / `siteDrives` resolve the site's drives
first), so `list_project_documents`, `get_current_set`, `search_drawings` and
the rest all report the same failure. Since 1.19.1:

- that failure is a `RegionAccessError` (`regionAccess.ts`) naming the site,
  the grant and the Regions-tab alternative;
- **a refused region with drive shares is served from its drives.**
  `storageFor` / `effectiveRegionForTeam` return the EFFECTIVE storage kind:
  a `sharepoint` region whose site the connector cannot read (403, or 404
  on the row's site) and which has `pms_region_shares` rows is treated as
  `azure_files` by every storage-kind gate, so `list_project_documents`,
  `read_document`, `search_drawings`, `extract_sheet_index`,
  `get_current_set`, `find_document` and the CA folder walk work off the
  drive exactly as they do for DC; each drive-served result carries a
  `sharepoint` block with the refusal and the fix. The refusal is remembered
  300 s (a grant shows up without a redeploy); a site with drives cached is
  never re-probed; a network or token failure keeps the declared kind. A
  refused region WITHOUT shares gets the error alone, and
  `list_project_documents` adds `recordSays` when the PMS record's own
  `projectFolderUrl` sits on another site (the PMS web app creates every
  project folder on its hardcoded NY drive, so a project tagged into a new
  region usually has its folder where the app put it);
- `GET /pms-mcp/health?probe=regions` asks Graph for every region's drives,
  uncached: the check to run BEFORE the first project is tagged into a new
  region.

First seen 17 Sep 2026 on Tivoly (SIPX251008.00), the first project tagged
BT: its SAOP folder was there all along, but the SharePoint call failed
first and hid it.

Slice A (Sep 6) cut the seam: tools that need search, thumbnails or library
semantics refuse `azure_files` regions with one shared note. Slice B (Sep 14)
is the provider, in `azureFiles.ts`:

- `list_project_documents` on an `azure_files` region searches every share of
  the region for the project folder at the share root by number (same
  startsWith rule as SharePoint), lists the first hit and points at the others
  (`alsoOn`); on a `sharepoint` region with shares it adds `driveAnnex.folders`
  to the default result (one pointer per drive the project has a folder on).
  Items on a share carry ids of the form `az:<TEAM>.<LABEL>:<rel/path>`; pass
  one as `folderId` to browse it. An id without a label means the region's
  first share (the 1.14.0 form).
- `read_document` accepts `az:` ids: HEAD for size, GET for bytes, then the
  same extractors as SharePoint content.
- The SAS is read from `Deno.env.get(<share row's sas_env>)` and nowhere else. Missing
  secret, malformed share URL, expired token, and a storage-account firewall
  each produce a distinct, actionable error rather than a generic failure.
- The share root listing is cached per region for 300s, like the region map.
- Drive layouts (1.15.1): a project folder may sit under a **year** folder
  (DC: `I:\2026\SIPX262012.00`) or under an **entity** code then a year (NY:
  `N:\SAP\2025\SAPQ256919.01`, with `SAIG` and `SAG` beside `SAP`); the
  connector tries the year encoded in the project number (digits 5-6), then
  other year folders, then entity folders ranked by how well they prefix the
  number. Register the share at the folder that holds the grouping folders
  (for NY, the share root, not `/SAP`). DC subfolders
  are `NN-<number>_NAME` (`99-SIPX262012.00_OUTGOING`); listings report the
  plain name as `aka`, and a `subfolder` argument resolves by exact name, plain
  name, alias (`Emails` ↔ `INCOMING`, `QA/QC` ↔ `QA-QC`), or unique contains.
  The visibility gate skips at most two leading year segments.
- Drawing tools on a drive (1.16.0): `search_drawings` indexes a drive
  project's Outgoing folder (resolved by standard name, so DC's
  `99-<number>_OUTGOING` works) exactly as it indexes SharePoint — rows in
  `pms_drawing_text` / `pms_drawing_index_files` carry `az:` ids, `web_url`
  holds the UNC path. `view_drawing`, `read_drawing_schedule`, `find_equipment`
  and `trace_references` then work unchanged. `extract_sheet_index` (default
  mode) and `get_current_set` have no register on a drive, so they compose the
  set from the drawing index instead (`basis` says so; `coverage` rides along).
  Still SharePoint-only: `prepare_transmittal`, `file_qa_report` and
  `upload_document` (writes), field photos. `download_document` (1.19.0)
  serves a drive file's bytes through the same gate as `read_document`. `find_document` works on a drive since 1.17.2: `projectTree()`
  has a drive branch (breadth-first walk of the project folder on each share,
  same caps and the same `pms_mcp_tree_cache` row as the SharePoint walk), so
  the ranking, phase filter and register-based supersession status all apply;
  what a drive lacks is SharePoint's full-text index, so matches are on file
  and folder names. The transmittal tool writes the register for drive
  projects in register-only mode (v19).
- Visibility: an `az:` id is a typed path, not an unguessable Graph id, so
  both tools gate it before any share call — the first segment must be a
  registered project's folder (longest project-number prefix), on that
  project's own team, and `projectRefVisible` for the caller; otherwise the
  HIDE not-found shape. The share root is never listed for a caller.

**Adoption reminder (1.19.1).** The drive is a name-only, read-only window,
and people move to SharePoint when they feel that at the moment it costs them.
So one string, `SHAREPOINT_NUDGE`, rides as `reminder` on every result that
came off a drive (`list_project_documents` listings and drive refusals, a
SharePoint project's drive annex, `read_document` on an `az:` id,
`find_document` on a drive project), on the SharePoint-only writes when they
are refused on a drive (`prepare_transmittal`, `file_qa_report`,
`upload_document`), and on the moments the record is simply empty
(`search_emails` / `summarize_project_emails` with nothing filed, a
`project_briefing` with no minutes or no emails). It tells the model to pass
on, once per conversation, that the drive is limited and that saving the
drawings, specs, meeting notes, narratives and comment logs to the project's
SharePoint folder makes them searchable, readable in full and editable. The
empty-email results additionally say where the email log comes from (the
Outlook add-in). Successful SharePoint paths never carry it.
`sharePointNudge.test.mjs` pins the text and the sites.

**Unanswered emails (2026-12-08).** `project_briefing` and
`summarize_project_emails` carry `unansweredEmails`, worked out from the
whole filed log of the project (headers only): `waitingOnThem` is people
outside Setty who were sent an email (To, not cc) and have sent nothing
filed since; `waitingOnUs` is people who emailed Setty and have had no filed
email back. `search_emails` takes `participant` (a name or an address): what
the person sent AND what they were sent, with `replyStatus`. A name is first
resolved to the addresses the person writes from, because an email sent TO
someone carries only the address. This exists because a session judged
"has counsel replied?" from counsel's own emails and answered the reverse of
the truth. Every block says the log only holds filed emails, so a reply left
in a mailbox must be checked before saying someone is silent.
`emailReplies.ts`, `emailReplies.test.mjs`.

Gotchas: the storage account must allow traffic from outside the tenant
(Supabase's egress is not on the corporate network), the SAS needs `r` and
`l` on the share (account SAS: service `f`, resource types `sco`), and the
share URL must not carry the token (the console refuses one that does).
`azureFiles.test.mjs` covers the pure parts over a stub fetch;
`regionRouting.test.mjs` pins the wiring in `index.ts`.

## RFIs and submittals on a drive (1.18.0)

The record stays in the PMS; the filed documents on a drive live under
`<project>/70-<number>_CA/` → `8. RFIs` or `9. Submittals` → a folder per
discipline (`E`, `FA`, `FP`, `M`, `P`, `Misc`) → a folder per item (older
jobs also have a bare `RFI` folder, and some skip the discipline level).
`azureCaItems()` walks that on every share of the project's region (drive-only
regions and SharePoint regions with a drive annex alike, capped at
`CA_MAX_LISTINGS` listings), and:

- `read_rfi_submittal` adds `driveFiled`: the item folder(s) whose name
  carries the item's number; only when none does, the same number at another
  revision, then the spec section (`pickCaItemFolders`, leading zeros ignored;
  the review packet uses the same rule), each with its files as `az:` ids for `read_document`. When
  folders exist but none match, `driveNote` names the CA folder ids to browse.
- `search_rfis_submittals` with a project adds `driveOnly`: CA item folders
  no log entry matches, so they can be logged with `backload_ca_item`
  (its `spFolderUrl` accepts the folder's UNC path).
- `search_rfis_submittals` answers from the `pms_ca_items` table (see "CA items
  table" below) and says so in `source`; the drive listing is unchanged.

`resolveChildFolder`'s last-resort contains-match is word-bounded since
1.18.0: `CA` used to resolve to `SIPX262012.00_Load Forecasting` on a job
with no CA folder yet.

## Drive discovery (`POST /pms-mcp/admin/discover-projects`, 1.17.0)

A project folder on a region's drive with no `pms_projects` record is
invisible to every tool: routing (team → region → share) and the
`azurePathProject` visibility gate both start from the PMS record. The Admin
console's **Drive discovery** tab closes that gap without creating anything
on its own.

- The console posts `{ team, label, fromYear }` with the admin's Supabase
  session JWT. The route checks it by calling `is_pms_admin()` **as that
  user** (apikey + the user's bearer), the same predicate the admin RLS
  policies use.
- `discoverDriveProjects()` lists the share root, the year folders
  (`fromYear` and later) and each entity folder's year folders, collects
  every folder whose name starts with a project number
  (`PROJECT_FOLDER_RE`), diffs against `getProjectsUnfiltered()` (archived
  included) and upserts the misses into `pms_project_candidates`. The name
  is read from the `00-<number> <NAME>` child folder
  (`projectNameFromFolders`), one listing per new candidate.
- The listing budget is `DISCOVERY_MAX_LISTINGS` uncached listings per call;
  the response says `more: true` when it ran out and the console loops. The
  300 s directory cache makes the follow-up passes cheap.
- A candidate already registered (in the PMS directly, or from the tab) is
  closed as `created` on the next scan. Dismissed ones stay dismissed.
- A folder whose number is not in the PMS exactly but has a close relative
  is flagged (1.17.1): a PMS number that extends it (`SAPQ226904.04.01` for
  folder `SAPQ226904.04`) or a bare base record for a `.00` folder is stored
  as `pms_match_*` and the console offers **Link to it** (the candidate
  closes as `created` against that record; nothing is written to
  `pms_projects`). Sibling task orders under the same base number are
  listed in `siblings` as context.
- The console creates the record with a `newProject()`-shaped blob, the
  `team` column set from the region, and an external link to the drive path.
  A project already in the PMS keeps its PMS name; discovery never writes to
  `pms_projects` rows that exist.

## Files inside a zip (`zipMembers.ts`, 2026-12-18)

A portal's "download all" files a submittal as one `.zip` (Newforma: the shop
drawings plus the transmittal). `read_document` used to answer "No text
extractor for .zip", and a review stopped there. Now:

- `read_document` on a zip (40 MB or less) lists the files inside. Each has its
  own id, `<the zip's itemId>#zip:<path inside the zip>`.
- That id works in `read_document` (text, `find`, `pages`, `markups`) and in
  `view_drawing` (`itemId` + `page`), as if the file were filed on its own.
  `get_ca_review_packet` opens the zips in an item's folder by itself.
- Nothing is written to SharePoint and nothing is downloaded by the caller.
  `download_document` still serves only the zip itself.
- Visibility is decided on the zip (`zipMemberBytes` fetches it through
  `packetFileBytes`), never on the member id. A PDF taken out is cached for
  five minutes under its member id.
- Not read: password-protected files, a zip inside a zip, ZIP64 archives, and a
  file over 64 MB unzipped (40 MB for `view_drawing`). Each says so.
- The reader is our own (central directory + `DecompressionStream`), so only
  the file asked for is inflated and its size is capped while it streams.

## Outlook emails (`msgFile.ts`, 2026-12-22)

An email dragged out of Outlook into a project folder is a `.msg` file, and an
RFI's IN folder often holds nothing else. `read_document` used to answer "No
text extractor for .msg". Now:

- `read_document` on a `.msg` (40 MB or less) returns who sent it, to whom,
  when, the subject and the message text. An email attached to the email is
  shown after it in the same text.
- Each attachment has its own id, `<the email's itemId>#msg:<file name>`, and
  opens like a file inside a zip: `read_document` for the text, `view_drawing`
  for a PDF page. A zip attached to an email opens through it
  (`…#msg:Shop drawings.zip#zip:K128.pdf`). `download_document` still serves
  only the `.msg` itself.
- `get_ca_review_packet` reads a `.msg` in the item's folder and lists its
  attachments as files (three emails per packet, 24 MB each).
- Visibility is decided on the filed `.msg` (`memberRootId`, then the same
  gates as a zip), never on the attachment id.
- Pictures shown inside the message body (a pasted site photo or sketch, and
  every signature logo) are listed as `inlinePictures`, apart from the real
  attachments. All of them over 3 KB come back as images after the text, in
  the message's order, scaled to 900 px (`msgPicturesToShow`,
  `downscaleForView`): up to 20 per call and 12 MB of source pictures, the
  largest first when there are more. Only the tiny ones (icons, spacers) are
  left out, so a logo over 3 KB is shown too. Any other, and any picture
  attached to the email, opens by its own id with `read_document`. A format
  that cannot be decoded (`.emz`, HEIC) is named in the note, not skipped
  silently.
- The body is the plain text Outlook stored; a message with only HTML or only
  rich text is converted. Not read: an `.eml` file, and encrypted (S/MIME)
  mail, whose body is not in the file as text.
- The reader is our own (the compound-file container, then the message's
  properties). Its tests build their own files; never commit a real `.msg`.

## One page of a large PDF (`pdfPageExtract.ts`, 1.33.0)

`view_drawing` refused any PDF over 40MB and `read_document` any over 64MB,
because PDFium and pdf.js are handed the whole file. An architect's combined
set is 50 to 150MB. On 2026-11-25 a QA look-back on Tabler could read the 70MB
architectural and structural volume only by downloading it by hand.

Above the whole-file cap, the page asked for is cut out of the file by byte
ranges and handed on as a one-page PDF, so the renderer and the text reader are
unchanged: they see page 1 of a small file.

- `pdfPageExtract.ts` (pure; `pdfPageExtract.test.mjs`) reads the
  cross-reference table (classic tables, cross-reference streams, object
  streams, incremental updates), walks the page tree to the page, follows its
  references, and writes those objects out under their original numbers. Bytes
  are copied, never re-encoded. Only the page dictionary is rewritten: new
  parent, inherited `MediaBox` / `Resources` / `Rotate` / `CropBox` made
  explicit.
- Two things come from outside the page. A hybrid file lists its packed
  objects as free in the table and gives their real places in `/XRefStm`, so
  the stream is read before the table's free entries are applied. And layer
  visibility lives in the catalog: `/OCProperties` is carried over as written,
  with only the layers the page uses, so a layer the drawing has switched off
  stays off. (Both found by review on the PR.)
- It does not repair a damaged cross-reference table, does not decrypt, and
  does not follow references to other pages (link targets, the structure
  tree): those are left dangling, which readers treat as null. Each of the
  first two fails with a sentence, and the tool's `nextStep` points to
  `download_document`.
- `drawingPagePdf(itemId, page, sizeHint?)` in `index.ts` is the one entry
  point: whole file when it is 40MB or under (as before), a cut page above
  that, up to 400MB (the drawing index's ranged cap). The cut page is cached
  under `<itemId>#page<n>`, so region zooms on one sheet read it once. Used by
  `view_drawing` (both modes) and `read_drawing_schedule`. A result that came
  this way carries `readInPieces`.
- `read_document` on a PDF over 64MB goes through `readPdfPagewise`: each page
  cut out, its text extracted, a textless page attached as an image as usual. It is bounded by CPU, not page
  count: the platform kills a request past 2 s of CPU, and on the live
  connector a `find` over 25 pages of Tabler's 70MB volume died that way
  while 4 pages answered. Estimated CPU (elapsed time less time waiting on
  range reads) stops it at the indexer's 600 ms, so a call covers a few pages
  and says which it reached. With `find`, `pages:"40-"` continues from page 40.
- Cost, measured on four real drawing sets of 27 to 102MB (2026-11-25): a
  sheet needs 2 to 15MB of reads in 5 to 30 range requests, and comes out as a
  0.3 to 1.5MB file (12MB for a cover sheet with a large image). 25 sheets
  were compared with their pages in the originals: every one rendered pixel
  for pixel the same and gave the same text.
- Limits: a single page over 40MB, or one that needs more than 96MB of reads,
  is refused. Sheet mode costs one extra metadata call when the file is not
  cached, which is what tells a 70MB file from a 7MB one before downloading.

## Markups on a PDF (`read_document {markups:true}`, `pdfMarkups.ts`, 2026-12-04)

A reviewer's comments drawn on a drawing set in Bluebeam or Acrobat (clouds,
callouts, text boxes, strikeouts, notes) are PDF annotations, not page text.
A plain `read_document` reads the text layer only, so a marked-up set read
exactly like the set we issued (Upstate's "1223 TX-1_BID Submission
Drawings_Comments 12-4-26.pdf": 17 comments, none returned).

- `read_document {itemId, markups:true}` returns them as a list, one entry per
  annotation: `page`, `n` (reading order on the upright sheet), `type`,
  `author`, `text` (what the reviewer typed), `onText` (the printed text a
  strikeout, highlight or bare cloud covers; approximate), `region` (the
  `view_drawing` region that shows it) and `modified`. `pages:'14-16'` narrows it.
- A plain read counts the markups on the pages it showed and says so in `note`,
  so a caller that did not ask still learns they are there.
- It reads annotations through pdf.js (`page.getAnnotations()`); no page is
  rendered. Links, form fields and pop-up windows are skipped.
- Limits: `MARKUPS_MAX_PER_CALL` entries and `MARKUPS_MAX_PAGES` pages a call;
  not offered for a PDF over 64 MB (the page-at-a-time reader). A cloud and the
  callout pointing at it are two entries for one comment. Markups that were
  FLATTENED into the page are no longer annotations and are not listed: those
  still need `view_drawing`. Bluebeam's subject ("Cloud+", "Callout") is not
  exposed by pdf.js, so `type` comes from the annotation kind.

## OneNote sections (`read_document` on a `.one` file, 2026-11-23)

Graph's OneNote API refuses app-only tokens (retired March 2025), so the
connector cannot ask for a page's content. It reads the section FILE instead: a
notebook on a SharePoint site is a folder of ordinary files, one `.one` per
section, under `Notebooks/<number> — <name>/` in the site's Documents library.
`oneNoteSection.ts` parses that file (the packaged MS-ONESTORE / MS-FSSHTTPB
layout SharePoint stores) and returns each page's title, creation time and text.

- **Finding a notebook.** `search_notes` with a `projectNumber` adds
  `oneNoteSections` (section name, `itemId`, size). The notebook link on the
  PMS record (`teamsOneNoteUrl`, `oneNoteNotebookUrl`, `oneNoteUrl`) is tried
  first, so a project whose `team` points at the wrong region is still found;
  then a folder starting with the project's number under `Notebooks/` on the
  region's site. A notebook that is neither linked nor there is not found; its
  section file can still be read by `itemId` if the connector can reach it.
- **Reading.** `read_document` on a section returns `pageIndex` (every page) and
  page text up to the usual 50,000 characters; `pages:'4-9'` and
  `find:'keyword'` select pages, and `nextPages` says what to ask for next.
- **Size does not matter.** The file is read in byte ranges and pictures,
  printouts and attached files are jumped over: a 350MB section costs about 80
  range requests and 24MB. The 25MB/60MB `read_document` limits do not apply.
- **What is and is not read.** Typed and pasted text, tables, and the text
  OneNote itself recognised in a picture or a printed PDF sheet (marked
  `[text in image: <file>]`; it is OneNote's recognition and can be partial).
  A picture of real size with no recognised text is marked `not read` and
  counted (`imagesNotRead`). Attached files are named, not opened. Ink,
  version history and conflict copies are not read.
- **Visibility.** A section is gated on the project its notebook folder names
  (`oneNoteNotebookFolder`), like the project's own folder.
- **Not handled.** The desktop "revision store" layout of `.one` (a section
  saved to a local disk by OneNote 2016); the error says so. Keyword search
  ACROSS sections: `find` works inside one section per call. Nothing is cached
  between isolates, so each call re-reads the section's object data.

Tests: `oneNoteSection.test.mjs` builds a section byte by byte (no real notebook
is in the repo). The parser was checked against three real sections of 22MB,
81MB and 350MB on 2026-11-23.

## Drive folders from the PMS page (`POST /pms-mcp/drive-browse`)

The PMS shows which RFI, submittal, Outgoing and email folders exist only on a
region's network drive. "Show files" on one of those rows calls this route, so
a person can open a drive file from the browser without the VPN.

- **Request:** the page's Supabase session as `Authorization: Bearer`, and
  `{"projectNumber":"…","drive":"N","folder":"SAP/2019/<project folder>/…"}`
  (drive label and share-relative folder exactly as `pms_ca_drive_files` /
  `pms_project_drive_folders` return them).
- **Answer:** `folders` (subfolders, each with the `folder` to ask for next),
  `files` (name, size, modified, `url`), `truncated`, `linksExpireAt`. Each
  `url` is a `/pms-mcp/file/<token>` link, the same kind `download_document`
  mints, good for 15 minutes.
- **Who may read what:** the route asks Supabase Auth whose token it is and
  runs as that person. The folder must sit inside the asked project's own
  folder on that project's region drive, and the person must be allowed to see
  the project (`azurePathProject`, the gate `read_document` uses). Anything
  else answers 404, the same as a folder that does not exist. The gate runs
  again when a link is used.
- Read-only. At most 300 entries per folder; marker and litter files are left
  out. Pure half and tests: `driveBrowse.ts`, `driveBrowse.test.mjs`.

## Photo tags (`POST /pms-mcp/photo-tags`)

The PMS Photos tab's "Tag photos" button labels a project's photos with Claude.
One call labels one picture; the page loops.

- **Body:** `{ projectNumber, photo: { source: "sharepoint"|"drive", key, folder, name }, image }`.
  `image` is a base64 JPEG copy about 1,000 px on its long side (700 KB at most),
  made by the page: the browser already has the picture and can convert HEIC.
  `key` is `sp:<item id>` or `drive:<folder hash>/<picture hash>` (the two
  hashes of the picture's kept preview).
- **Answer:** `{ tag: { photo_key, description, tags, discipline, nameplate, ... }, already }`.
  A picture that already has tags is answered from the table with no new
  call. A photo cannot be tagged twice, so the rows count the paid calls.
- **Who:** the page's Supabase session. The caller must see the project and
  hold `projects.edit` on it (`pms_has_cap`, asked as that person). 403 otherwise.
- **Cost guard:** 600 tagged photos per project per rolling 24 hours (429 with
  `capReached`). Model `claude-haiku-5-5`, thinking off, low effort.
- **Stored in** `pms_photo_tags` (migration 20261222140000). Reading needs
  `projects.view`; only the connector writes. The fixed tag list, the prompt and
  the reply check are in `photoTags.ts` (`photoTags.test.mjs`): a tag or
  discipline outside the lists is dropped before anything is stored.
- The connector does not fetch the picture itself, so it cannot prove the image
  matches the key. Tags are a finding aid, not a record.

### Tagging from a Claude chat (no API key)

The button's route needs the `ANTHROPIC_API_KEY` secret. Without it the route
answers 503 `notConfigured` before any work and the page stops the run. The
other way in needs no key: the Claude a person is talking to does the looking.

- `photo_tagging_plan { projectNumber }` lists the project's photo folders
  (SharePoint `Photos/*`, the drive's photo sessions) with the `folderUrl` /
  `folderId` for `view_photos`, the fixed tag list and the steps.
- `view_photos { ..., untaggedOnly: true }` leaves out tagged photos and gives
  each shown photo's `itemId`.
- `save_photo_tags { projectNumber, photos: [{ itemId, description, tags,
  discipline, nameplate }] }` stores up to 24 per call with `model:
  "claude-chat"`. The caller must be signed in with `projects.edit`; each
  photo must sit in that project's SharePoint or drive folder; tags are checked
  by the same `parsePhotoTagReply`; the key is the button's key
  (`photoTagKeyOf`). Saving again replaces a photo's tags.
- The PMS dialog's "Tag through Claude chat" step only builds the request text
  for the person to paste; it sends nothing.

### Where the tags are read

- `search_field_photos` with a `query` also returns `taggedPhotos`: single
  photos whose tags, description, nameplate text, file or folder name hold
  every word of the query, best 40. With `project` it searches that record
  and the siblings listed with it; without, every project the caller may see.
- `get_ca_review_packet` adds `fieldPhotos`: up to 8 tagged photos of the
  item's project that carry a tag its text names (from the fixed list) or show
  an equipment mark in it (`AHU-1`, `RTU-2`), each with why it matched.
- `get_qa_review_packet` adds `fieldPhotos`: how many photos are tagged, by
  discipline and by most common tag. A QA review has no single question, so it
  gets the coverage and searches for itself.
- A hit carries `itemId` for `view_photos` when it can be worked out: the
  project's SharePoint library plus the item id, or the drive whose label
  reproduces the folder hash in the key (`driveLabelForTag`). It always
  carries the folder and file name.
- All three read through `visiblePhotoTagRows`, which drops rows of projects
  the caller may not see before anything is matched. Rules in
  `photoTagSearch.ts` (`photoTagSearch.test.mjs`). Nothing here calls Claude
  or writes.

## Raw file access (`download_document` / `upload_document`, 1.19.0)

Every tool result is text on the way into the model, so `read_document` on an
.xlsx hands back rows and loses the formulas, data-validation dropdowns, other
sheets and formatting. That is fine for reading and useless for "edit this
comment log and give me back the working workbook". The fix is not a bigger
text extraction; it is a channel for the bytes.

- **`download_document`** takes the same `itemId` as `read_document` (SharePoint
  composite or `az:` drive id) and returns a **signed, short-lived download
  link** the connector serves itself: `GET /pms-mcp/file/<token>` streams the
  original bytes with the right `Content-Type` and `Content-Disposition`. The
  model's sandbox fetches it with a plain GET (`curl -L -o`), or the person opens
  it in a browser. `inline:true` also returns `contentBase64` for files up to
  1 MB, which is expensive through the conversation and only there for tiny
  files. Works on both storages, gated exactly as `read_document`.
- **`upload_document`** writes an edited file back into **SharePoint**: target an
  existing file's `itemId` with `overwrite:true` (a new SharePoint **version**;
  the previous one stays in version history) or `name:'…'` (a new file in the
  same folder), or a folder's `itemId` plus `name`. Bytes go inline as base64
  (≤ 3.5 MB) or, better, by **signed upload link**: the tool returns a
  `PUT /pms-mcp/file/<token>` URL and the sandbox PUTs the file to it
  (`curl -T`). Under 4 MB is a Graph simple PUT; above it an upload session in
  320 KiB-multiple chunks, 50 MB cap.

The token is the credential (`fileLinks.ts`): HMAC-SHA256 over a base64url
payload naming **one file, one verb, an expiry (5–240 min, default 30) and the
minting caller**. The routes take no bearer, which is the point (the sandbox
has no sign-in), so a GET re-runs the visibility gate **as the minting caller**
before streaming, a PUT token can only ever write the target it was minted for,
and a token for one verb is refused by the other. Links should be treated like
the file: whoever holds one can fetch that file until it expires.

Write posture is `file_qa_report`'s: signed-in callers only (the shared-secret
lane cannot upload), SharePoint only (drive SAS tokens are read-only by policy,
see ROADMAP-drives.md), **never under an Outgoing folder** in any office's
spelling (`Outgoing`, `99-<number>_OUTGOING`, emoji-prefixed), office and text
formats only (xlsx/xlsm/docx/pptx/pdf/csv/txt/md/json/xml/html), and a new
name that already exists in the folder is refused (`conflictBehavior=fail`) so
the only way to replace anything is by id with `overwrite:true`. Every write is
logged with the person. The intended loop is download → edit in the sandbox →
upload, with the person confirming before an overwrite.

Configuration: `FILE_LINK_SECRET` (optional; without it the signing key is
derived from the service key) and `FILE_LINK_BASE` (optional; defaults to this
function's `/pms-mcp/file` URL on the Supabase gateway, which is reachable with
no headers because the function is deployed `--no-verify-jwt`). Tests:
`fileLinks.test.mjs` exercises the token and the guards for real under Node and
pins the wiring in `index.ts`.

## `pms_documents`, the derived file index (`POST /pms-mcp/admin/documents-sync`)

One row per file (project folder trees, plus the name-based Proposals and
Contract libraries; images are excluded). Attributes are DERIVED, never typed:
doc type, discipline, design phase, set name and date, sheet number, revision,
RFI/submittal number, email-row link and supersession status. `documentMeta.ts`
holds the pure derivation (tested in `documentMeta.test.mjs`); the sync lives at
the bottom of `index.ts`; the schema is migration `20261002120010_pms_documents.sql`.

- **Evidence order:** the transmittal register, then file and folder names, then
  library and area convention. `derived_from` on each row says which one won.
- **Corrections:** write a key into `overrides` (for example
  `{"doc_type":"Narrative"}`). The sync never names that column, so a correction
  survives every run. Read through the `pms_documents_v` view, which applies it.
- **Truncated walks never delete.** A scope whose walk hit its cap upserts what it
  saw and leaves `pms_documents_sync.complete = false`. Only a complete walk
  tombstones (`deleted_at`) the files it did not see.
- **A big project's walk resumes (2026-12-14, `docsWalkCursor.ts`).** One run
  reads one SEGMENT of a project: up to 600 folders (function secret
  `DOCS_WALK_SEGMENT_REQUESTS`, 100-2400), 6,000 files or 45 s. Folders still to
  read are saved in `pms_documents_sync.walk_cursor`; the project's
  `last_completed_at` does not move, so it stays at the head of the rotation and
  the next run continues. When nothing is left the PASS ends: `complete`,
  `file_count` and `last_completed_at` are written, and files not seen since
  `pass_started_at` are tombstoned. Before this, 69 projects restarted from the
  top every time, stopped at the same folder and never completed. Rules:
  - A folder that fails to list is retried once in a later run. If it fails again
    the pass still ends, but tombstones NOTHING (`walk_errors` holds the count):
    the files under it were not seen only because it could not be read. A
    library or drive share that could not be searched at the start counts the
    same way. A folder deleted since it was queued (404) is not an error.
  - A run that throws keeps the saved place; three in a row, or 60 segments,
    ends the pass as incomplete and sends the project to the back.
  - `{"projectNumber":"..."}` runs ONE segment, so a big project needs the call
    repeated until the result no longer says `inProgress`.
  - The walk is depth-first (the saved list stays short) and reads SharePoint
    before the drive. `find_document`'s own live walk (`projectTree`) is
    unchanged. The migration that adds the columns carries two progress queries.
  - Cost: a big project now takes several runs per rotation, not one, so a
    full rotation is longer. `find_document` stops trusting a project's rows
    3 days after its last finished pass and walks live instead.
- **Proposals / Contract Library** folders are named by client, so each top folder
  is its own scope (`lib:<library>/<folder>`). It links to a project
  (`project_prefix`, `link_basis`) only on a project number in the name, an exact
  name, or one unambiguous containing name. Unlinked folders are still indexed.
- **Rotation:** each call syncs the least recently completed scopes, up to 6, and
  starts no new scope after 40 s. A "big" scope (last walk saw 1,500+ files, or
  hit its cap) runs only as the first and only scope of a call, so a call ends
  in well under pg_net's 120 s (`docsSyncPlan.ts`). Before 2026-11-25 the budget
  was 90 s; a big project starting late ran calls past 150 s, and calls sharing
  the worker failed with 546. Send `{"projectNumber":"..."}` for one project,
  `{"libraries":false}` to skip the libraries, `{"librariesOnly":true}` to run only the
  Proposals/Contract folders, `{"maxScopes":N}` (max 20).
- **Auth:** an `x-pms-cron` header equal to the `DOCUMENTS_SYNC_CRON_SECRET`
  function secret, or a PMS admin Supabase JWT. Scheduled every 5 minutes with
  pg_cron + pg_net (`pms-documents-sync`, `*/5`, since migration
  `20261125173000`; it was every 15 minutes with longer calls).
- **`find_document` reads it.** When a project has a sync that completed within 3
  days and holds files, candidates come from `pms_documents_v` (hard SQL filters
  on `docType`, `discipline`; a token prefilter; stored phase) and the existing
  `scoreDocument` ranks them. A fresh sync that COMPLETED and saw no files is
  trusted too: the tool answers "no files indexed" with the sync time instead of
  walking every drive root of the region to look for a folder the sync already
  proved absent (that walk cost 8-14 s per call on pipeline projects, 66 of 316
  scopes, measured 2026-10-08). Otherwise (stale, incomplete, or any read
  error) it uses the live folder walk exactly as before, and says which in
  `source`. Results also carry
  stored `docType`/`discipline`, and Proposals/Contract files linked to the project
  appear. Supersession status is still computed live from the register, so it is
  never stale. Set the function secret `FIND_DOCUMENT_USE_TABLE=0` to force the
  live walk without a redeploy. Query building and freshness live in
  `documentSearch.ts`.
- The vocabulary copies in `documentMeta.ts` and `index.ts` still need to collapse
  into one definition (a parity test guards them until then).

## CA items table (`pms_ca_items`, 2026-10-17)

RFIs and submittals live in two jsonb arrays inside `pms_projects.project`, and
that stays the source of truth. Migration `20261017120000_pms_ca_items.sql`
adds `pms_ca_items`, one row per item, kept current by a trigger on
`pms_projects` (design: `PROPOSAL-ca-items-table.md`). The row carries what
people filter and search by (number, subject, status, `is_open`, discipline,
spec section, dates), a weighted full-text column, an HTML-stripped
`body_text`, and the item as stored in `raw`. A projection failure never blocks
a save: the trigger warns and returns, and `pms_ca_items_reconcile()` repairs.

- **`search_rfis_submittals` reads it** through the `search_ca_items` RPC
  (`20261017130000_search_ca_items.sql`). `caItems.ts` classifies the query:
  an item-number token (`RFI-012`, `12`, `SUB-004`) matches numbers with leading
  zeros ignored; a spec section (`23 09 23`, `230923`) matches on digits; prose
  goes through `websearch_to_tsquery('english')`, so "dampers" finds "damper",
  ranked, with a `[highlighted]` snippet. `status`, `discipline`, `openOnly` and
  `type` are SQL filters. The visible-project set is still resolved in the
  connector (`getProjects()` / `getProjectById()`) and passed as row ids: the
  RPC runs as definer, is `service_role` only, and returns nothing for an empty
  list. The answer carries `source: "table"` and `searchMode`; `count` is every
  match (the RPC's window `total`, `20261017140000`), `returned` the rows sent.
- **Fallback.** Any RPC failure (migration not applied, transient error) falls
  back to the old in-memory substring scan for that call, with `source:
  "memory"` and a `note`. Set the function secret `CA_ITEMS_USE_TABLE=0` to force
  the scan without a redeploy.
- **Drift repair.** The pg_cron job `pms-ca-items-reconcile` (hourly at :45,
  migration `20261125173000`) runs `pms_ca_items_reconcile_all()`, which calls
  `pms_ca_items_reconcile()` over every project with a 5-minute statement
  timeout and returns `{projects, written, repaired, failed}`; failures go to
  the Postgres log as a WARNING. A failed run shows in `cron.job_run_details`,
  so the cron alert reports it. It used to ride every `documents-sync` call,
  but through PostgREST it hit service_role's 8 s statement timeout on every
  run and never finished. `{"caItems":true}` on a `documents-sync` call still
  tries it there.
- **Semantic ranking, as an experiment** (`PROPOSAL-ca-items-embeddings.md`,
  migration `20261017150000`). Each item's text (subject + body minus the
  known boilerplate, `pms_ca_items_embed_text`) is embedded with the edge
  runtime's built-in `gte-small` model (384 dims; nothing leaves Supabase) by
  `POST /pms-mcp/admin/ca-items-embed`, a route of its own with the same auth
  as `documents-sync`: `pms_ca_items_to_embed` lists rows with no embedding
  or a changed text hash, the call embeds up to 20 of them (`{"max": N}`, max
  200) inside a 0.8 s deadline (1.5 s until 2026-11-25, which ran calls into
  546 CPU kills during bursts) and `pms_ca_items_store_embeddings` writes
  every 5. It is sized for the runtime's CPU cap (2 s of active compute per
  request): the first version embedded 200 rows inside the 15-minute sync and
  was killed before it stored any. Scheduled every 5 minutes (`3-59/5`, since
  `20261125190000`). A call that finds nothing to do costs one cheap RPC: the
  text hash is the stored generated column `embed_src_hash`, so the queue
  check no longer re-runs `pms_ca_items_embed_text` over every row (it took
  ~1.1 s per call). **After replacing `pms_ca_items_embed_text`, run
  `update pms_ca_items set subject = subject`** so the stored hashes follow
  the new text and changed rows re-embed. The secret never goes in a
  migration; copy it from the job that already carries it:

  ```sql
  select cron.schedule('pms-ca-items-embed', '* * * * *',
    replace((select command from cron.job where jobname = 'pms-documents-sync'),
            'admin/documents-sync', 'admin/ca-items-embed'));
  ```

  The response reports `queued`, `embedded`, `failed`, `batches`, `ms` and
  `stoppedEarly`; the ~2,900-row backfill takes about two and a half hours of
  one-minute calls. On a prose query the query is embedded too and `search_ca_items` fuses
  the keyword ranking with the nearest vectors (reciprocal rank, similarity
  floor 0.82, `CA_MIN_SIMILARITY`); the answer says `searchMode: "hybrid"`. Numbers, spec sections
  and plain listings never use it. ON by default since the ten-question
  experiment passed on hit counts (`EXPERIMENT-ca-items-semantic.md`, run
  2026-10-20: hybrid found 9 of 10, keyword 2 of 10, nothing lost); the
  function secret `CA_ITEMS_SEMANTIC=0` is the kill switch, no redeploy. The
  experiment-only `semantic` and `minSimilarity` tool arguments are gone. If
  the model is unavailable the call falls back to keyword ranking with a
  `semanticNote`.
- **Verify in production** with `supabase/ca-items-verify.sql` (section 7b for
  embedding coverage); the behaviour test is `supabase/ca-items-local-test.sql`
  (local Postgres 16 with pgvector).
- `read_rfi_submittal`, `save_ca_review` and `backload_ca_item` still read and
  write the blob; nothing writes the table but the trigger.

## Email embeddings (`pms_project_emails`, migration `20261020120000`)

Step 1 of `PROPOSAL-emails-embeddings.md`: the storage and the search half of
meaning-based ranking for the filed email log, for every project whatever its
status. Nothing uses it until the connector PR (step 2) ships, and the
keyword search behaves exactly as before.

- **The live keyword function is kept, not rewritten.** `search_project_emails`
  was created in the SQL editor; migration `20261020110000` is its text,
  captured with `pg_get_functiondef` on 2026-10-20, under the name
  `pms_emails_search_lexical` (it ranks with `ts_rank` over the table's
  `search_tsv` column). `20261020120000` renames the live function to that
  name if the capture has not run yet, drops whatever else is still called
  `search_project_emails`, and creates the new `search_project_emails(q,
  proj, lim, p_embedding, p_min_similarity)`, which delegates every keyword
  ranking to the lexical function. With no embedding (every caller today) the
  wrapper returns the lexical rows in the lexical order, `search_mode:
  "keyword"`. The two migrations can be applied in either order.
- **Hybrid mode** (an embedding and a non-blank query): the lexical list and a
  cosine nearest-neighbour list (floor `p_min_similarity`: 0.75 in the function, 0.82 sent by the connector) are
  fused by reciprocal rank as `search_ca_items` does, then collapsed to **one
  row per exchange**: first by Outlook `conversation_id` (or the project and
  subject minus RE:/FW: when it is missing), then groups that share a project
  and a subject are merged (migration `20261029120000`), because one exchange
  filed from two mailboxes carries two conversation ids that differ only in a
  per-mailbox prefix. The newest matched message represents the exchange, it
  carries the best score, and `thread_count` says how many matched messages it
  stands for. Two different threads in one project with the same generic
  subject show as one row. A keyword-only hit still appears, so nothing the
  keyword search finds is lost. Migration `20261029130000` adds three result
  columns, because the add-in never fills `preview`: `snippet` (a keyword hit
  gets `ts_headline` of the body with the matches `[marked]`; a meaning-only
  hit gets the first 240 characters of the cleaned new text of the exchange's
  best-matching message), `keyword_hit` (false when the row was found by
  meaning alone; the connector adds a `note` when no row has it), and
  `best_record_id` (the message the snippet is cut from, when it is not the
  newest one shown). The same migration strips Newforma's notification
  prefixes ("Submittal Forwarded:", "Responded to and Closed:", and so on)
  in the thread key, so one submittal's notices are one row. Migration
  `20261029140000` cuts the keyword snippet from the cleaned text: first the
  subject plus the new text of the message (what its vector was made from),
  and only when the words are nowhere in it, the whole body with its quoted
  header lines, reply markers, external-sender banners, rule lines, urls and
  quote prefixes removed, so a match in the quoted history shows without the
  "Subject: RE: …" line around it.
- **What gets embedded** (`pms_emails_embed_text`, the five-argument form
  since migration `20261030100000`): the subject minus its prefixes, a
  `From <name> (<organisation>)` line (the organisation is the sender's
  domain minus its ending, left out for gmail/outlook-style mailboxes), an
  `Attachments: <names>` line (extensions off, underscores to spaces, image
  stubs skipped, cut at 300 characters) and the NEW text of the message;
  the two-argument form, subject and body only, is what the search snippet
  is cut from. The body is cut at the first
  reply marker (`-----Original Message-----`, an "On … wrote:" line, a
  From:/Sent:/To: header block) when the text above it is a message of its
  own (40+ characters); a forward with a one-line note keeps the forwarded
  content. Known portal and legal footers, URLs, quote prefixes, rule lines
  and the mail-client banners above a message (Outlook's "Some people who
  received this message don't often get email from …", "External Email:"
  and "** WARNING: … outside the organization" lines; `pms_emails_strip_banners`,
  migration `20261029150000`, shared with the snippet) go; 1,500-character
  cap. Defined once, in SQL. A tuning change is a migration that ends with
  a one-off like the one in `20261029150000`: it marks the rows that can
  have changed as stale (`embedded_at = null`, vector KEPT so the row stays
  searchable on its old text until the job reaches it) by a cheap test on
  the body, never by re-cleaning the table in the SQL editor, which runs a
  pasted file as one transaction and rolled the first version back when
  that re-clean timed out.
- **Job helpers**: `pms_emails_to_embed(p_limit)` lists never-embedded rows
  first and stale rows after them, newest first in each (two partial indexes,
  two index walks, so it does NOT re-hash 21,000 bodies a minute as the CA
  helper does), and `pms_emails_store_embeddings(p_rows)` writes a batch,
  refusing a row whose text no longer hashes to what was embedded. Both are
  `service_role` only.
- **Baseline** `20261020100000` creates the table and a stand-in keyword
  function only where they are missing (a Supabase Preview branch, a local
  replay); in production, which has both, every statement is skipped by its
  guard. Columns, nullability and indexes are production's as read on
  2026-10-20; `search_tsv` and `direction` are generated there because
  nothing else fills them in a replay.
- **Verify** with `supabase/emails-verify.sql` (capture query, object list,
  keyword-unchanged check, coverage, queue sample, latency, thread collapse);
  the behaviour test is `supabase/emails-local-test.sql` with
  `supabase/emails-local-standin.sql` (roles only; local Postgres 16 with
  pgvector).

## The Knowledgebase (`browse_knowledgebase`, 1.22.0)

SETTYfy's internal reference share (`IntranetFiles/Knowledgebase` on
ffxfilestorage) is registered in Admin → Regions as team `KB`, share `K`,
secret `AZURE_SAS_K` (read + list SAS, expires 31 Mar 2028). It holds no
project folders, so the project visibility gate does not apply: `azurePathProject`
has a KB branch, and any signed-in caller may read it. Read-only, like every drive.

- `browse_knowledgebase` with no arguments lists the root; `path` opens a
  folder (loose name matching, like drive subfolders); `query` finds files by
  name or folder path (every word must match; a bounded breadth-first walk of
  80 listings, reported `truncated` when it stops early).
- Files open with `read_document` / `download_document` by the returned
  `az:KB.K:` itemId. KB files may sit at the share root, so the "must be inside a
  project folder" id check has a KB exception (`azFileIdOk`).
- `KB_EXCLUDE` (Edge Function secret, optional): comma-separated folder names to
  hide, matched on any path segment, case-insensitive. Excluded folders are never
  listed, searched or opened. Set it BEFORE telling people the tool exists if any
  part of the share is restricted (HR, finance).
- Drive discovery on `KB` finds 0 projects. That is expected.
- Deploy: `pms-mcp` only; no migration. Check `/health` shows build
  `2026-10-05-knowledgebase`, then start a fresh conversation.

## Email embeddings, the connector half (`POST /pms-mcp/admin/emails-embed`)

Step 2 of `PROPOSAL-emails-embeddings.md`; the database half (migration
`20261020120000`, the helpers and the hybrid `search_project_emails`) is PR
#372 and must be applied before this is scheduled.

- **The embed job**: `POST /pms-mcp/admin/emails-embed`, same auth and sizing
  as `ca-items-embed` (`{"max": N}`, default 20, max 200; store every 5; 0.8 s
  deadline), `runEmbedPass` with `pms_emails_to_embed` /
  `pms_emails_store_embeddings` injected (`emailEmbedStoreRow`). Schedule it
  once a minute next to the CA job, copying the secret the same way:

  ```sql
  select cron.schedule('pms-emails-embed', '* * * * *',
    replace((select command from cron.job where jobname = 'pms-documents-sync'),
            'admin/documents-sync', 'admin/emails-embed'));
  ```

  About three days for the ~21,000-row backfill at the measured 5 rows a
  minute; a second entry on a `30 seconds` schedule halves it. Coverage:
  `supabase/emails-verify.sql` section 3.
- **`search_emails`**: with a prose query, embeds it and passes `p_embedding`.
  ON by default since the ten-question experiment (2026-10-29,
  `EXPERIMENT-emails-semantic.md`: hybrid found 5 of 10, keyword 2 of 10,
  nothing lost, no repeated thread after migration `20261029120000`); the
  function secret `EMAILS_SEMANTIC=0` is the kill switch, no redeploy, and the
  experiment-only `semantic` tool argument is gone. The answer carries
  `searchMode` (`keyword` or `hybrid`, from the rows), `similarity` and
  `threadCount` per row in hybrid mode, and a `semanticNote` when the model or
  the hybrid call failed and the rows are keyword-ranked instead (the call is
  retried without the embedding, so an unapplied migration degrades, never
  breaks). Without a query nothing changes.

## Portal email intake (`POST /pms-mcp/admin/ca-items-intake`, 2026-11-02)

Step 2 of `PROPOSAL-portal-email-intake.md`. Appends NEW **Procore** RFIs and
submittals from the filed email log to each Construction-Administration
project's CA log, so nobody has to open the RFI / Submittal Tracker and press
Import.

- **Queue mode (2026-12-14).** `CA_INTAKE_LIVE=updates` writes only the status
  updates below; new items are not appended but returned in `queue` (each with
  `projectId` and the record `id`). `PortalIntake.html` reads the queue with
  `{"dryRun":true,"queue":true}` and an admin decides each item with
  `{"action":"accept"|"dismiss"|"restore","projectId":"…","ids":["…"]}`
  (admin session only, never the cron secret; `acceptQueued` /
  `dismissQueued` in `caIntakeRun.ts`). Accept re-plans against the project as
  it is now and appends only the chosen ids, without `intakeReviewed:false`
  and with `intake.acceptedBy`. Dismiss stores the ids in
  `project.caPortalDismissed`, which `planIntake` then skips
  (`skipped.dismissed`). `CA_INTAKE_LIVE=1` is unchanged: everything is added
  unattended. The response carries `mode`: `off`, `updates` or `all`.
- **Same decisions as the tracker.** Parsing and matching are `caIntake.js`, a
  byte-identical copy of the repo-root module the tracker loads
  (`caIntakeDrift.test.mjs` fails if they diverge: fix with
  `cp caIntake.js supabase/functions/pms-mcp/caIntake.js` from the repo root).
  The loop is `caIntakeRun.ts` (tests: `caIntakeRun.test.mjs`).
- **Append-only.** Only items the log does not have are added; an item already
  logged, or a newer revision of a logged submittal (the tracker's UPDATE),
  is never edited. Writes go through `updateProjectRecord` (version-guarded);
  a race fails that project for this run and the next run retries. A PM with
  the project open merges the additions without a prompt (cloud-added array
  items merge silently in the PMS 3-way merge).
- **One portal per project.** The route may read Procore, Autodesk Forma,
  Newforma and Kahua mail, but each project imports from ONE: the CA platform confirmed
  in the tracker (`project.caPortal.platform`; Autodesk Build → Forma). A
  project with nothing confirmed stays **Procore only**, and PMWeb / email-only
  projects import nothing unattended. That is the duplicate guard: the same
  RFI often arrives twice under two numbers (the contractor's Procore number
  and the architect's Newforma forward), and only the confirmed platform's
  copy becomes a log item. Setty's own internal Newforma forwards (tag e.g.
  `:FCqqN`) carry the same id as the architect's and collapse onto it; they
  stop once Newforma is retired internally.
- **Narrow on purpose.** CA projects only, never archived ones; only items
  whose latest email is within `days` (default 14, max 90), so the first run
  does not backfill old closed items (those stay importable by hand). An
  item's full email history still builds it. Newforma `RE:` / `FW:` /
  automatic replies are never events.
- **Status updates on logged items** (2026-11-03). A closing or answering
  event from the project's portal moves a logged item FORWARD: RFI Open →
  Responded ("Response to RFI") → Closed ("RFI Closed", Newforma "Responded
  to and Closed"); submittal → Returned (Procore distribution or Setty
  approver response, Forma status Closed, Newforma closed), with the stamp
  only when none is recorded and the responded/returned date only when
  empty. Never backwards, never Void, never response/comment text, never on
  a title-only match, an ambiguous number, or another revision. The item
  carries `intakeStatus` (`from`, `to`, `prev`, `vendor`, `eventDate`,
  `reviewed`); the PMS shows "↻ Closed by Procore" with Keep / Undo, and an
  undo is never re-applied by the same email. The response reports
  `updated` and `statusChanges`; `statusUpdates: false` in the deps (or a
  dry run) writes none.
- **Marked for review.** Each new record has `intakeReviewed: false` and
  `intake: {at, by: "ca-items-intake", vendor}`. Same ids as the tracker's
  import (`sync-procore-<pid>-<n>`, `sync-nf-<pid>-<base>`), so a manual import
  and the intake never double up.
- **Body:** `{"dryRun":true}` reports what it would add and writes nothing;
  `{"days":N}`; `{"maxProjects":N}` (default 40, max 200). 40 s wall-clock
  budget; `stoppedEarly` when it hits it. The response lists `items` (project,
  kind, number, title, status), `created`, `skipped`, `notInCA`, `failed`.
- **Auth:** the `x-pms-cron` secret, or a PMS admin Supabase JWT.
- **Dry run until switched on.** Without the function secret
  `CA_INTAKE_LIVE=1` every call is a dry run (`"live": false` in the
  response). Removing the secret (or `select
  cron.unschedule('pms-ca-items-intake');`) is the off switch; no redeploy.

Turning it on, in order:

1. Deploy (Actions → "Deploy pms-mcp" → Run workflow on `main`) and confirm
   `/health` reports build `2026-11-03-ca-intake-kahua`.
2. Schedule it, copying the secret from the job that already carries it. It
   is still a dry run:

   ```sql
   select cron.schedule('pms-ca-items-intake', '7,22,37,52 * * * *',
     replace((select command from cron.job where jobname = 'pms-documents-sync'),
             'admin/documents-sync', 'admin/ca-items-intake'));
   ```

3. Read what it would add: Edge Functions → pms-mcp → Logs, search
   `ca-items-intake`. Each run that finds something logs
   `[ca-items-intake] DRY RUN (would add) {...}` with the items. Check them
   against Procore.
4. Go live, but only once the PMS shows the **Unreviewed** badge for
   `intakeReviewed: false` items (the companion PMS change): Edge Functions →
   Secrets → add `CA_INTAKE_LIVE` = `1`. The next
   run writes; its log line no longer says DRY RUN.

## Client portal intake (`POST /pms-mcp/admin/portal-ca-intake`, 2026-11-03)

Step 2 of `PROPOSAL-portal-ca-exchange.md` (repo root). On a job where Setty
is prime there is no Procore: the contractor fills the form workbook in the
portal's `RFIs/` or `Submittals/` folder (planted by the PMS, step 1, with
`project.portalIntake` recording the two folder URLs) and saves it beside
its attachments. This route reads those two folders and logs each new
complete form as an RFI or submittal.

- **Same form as the page.** The reader is `portalFormSpec.js`, a
  byte-identical copy of the repo-root module the PMS builds the forms with
  (`portalFormSpecDrift.test.mjs`; fix with
  `cp portalFormSpec.js supabase/functions/pms-mcp/portalFormSpec.js`). It
  reads the workbook's defined names (`Subject`, `Question`, `SpecSection`,
  ...), never fixed rows, so a contractor who inserts rows above the table
  does not break it. Numbering is `primeCa.js`, likewise a copy
  (`primeCaDrift.test.mjs`). The loop is `portalIntakeRun.ts`
  (`portalIntakeRun.test.mjs`).
- **What becomes an item.** An `.xlsx` in either folder that is not the blank
  template, not an Excel lock file (`~$...`), modified within `days`, not
  already logged (by the file's drive item id, kept in `intake.driveItemId`)
  and whose required cells (`*` on the form) are filled. It gets the
  project's next `RFI-nnn` / `SUB-nnn` (the prime's own numbering; the
  high-water mark is bumped so a number is never reused), `intakeReviewed:
  false`, `intake: {by: "portal-ca-intake", vendor: "Client portal",
  driveItemId, formName, formUrl, formModified}`, `source: "portal"`, the
  contractor's own number in `extNumber`, their email in
  `contractorEmail`, the folder in `spFolderUrl`, and a due date from the
  form's "date needed" or the project's default review period. The PMS shows
  it as **Unreviewed** until a person confirms discipline and assignee.
- **Incomplete or foreign files** are recorded under
  `project.portalIntake.skipped[fileId]` with the reason and the file's
  modification time, so they are not downloaded again until the contractor
  saves the file. The response lists them under `incomplete`; emailing the
  contractor about a blank cell is step 3.
- **Append-only, version-guarded.** Writes go through `updateProjectRecord`;
  a race fails that project for this run and the next run retries. Archived
  projects are skipped.
- **Folder access.** Folder URLs are resolved through the Graph shares API
  (like the drawing index's NYSharesite crawl), so a 403 in `failed` means
  the Graph app has no access to the NYSharesite site: an IT grant.
- **Folder ids (2026-11-25).** A web address breaks when someone moves or
  renames the folder in SharePoint (High Point, SAIP26119.09, was dragged into
  another project's folder on 2026-11-24 and every run failed with "cannot
  find the file"). The PMS now also records `rfisFolderId`,
  `submittalsFolderId` and `driveId` in `project.portalIntake` when it plants
  the folders, and the sweep looks a folder up by id first, then by address.
  A live run (not a dry run) records the ids of folders it found by address,
  and the new address of a folder its id found somewhere else
  (`folderPatch`, `foldersRecorded` in the response). Projects set up before
  this get their ids on the first live run, or straight away when a PM
  presses the intake-folders button again.
- **Body:** `{"dryRun":true}`, `{"days":N}` (default 30, max 180),
  `{"maxProjects":N}` (default 40, max 200). 40 s budget; `stoppedEarly`.
- **Auth:** the `x-pms-cron` secret, or a PMS admin Supabase JWT.
- **Dry run until switched on.** Without the function secret
  `PORTAL_INTAKE_LIVE=1` every call is a dry run (`"live": false`).

- **The contractor's log view (step 5).** The same route then refreshes
  `RFI Log.xlsx` and `Submittal Log.xlsx` in each portal project's
  Deliverables folder (`portalLogsRun.ts`, workbook from `portalLogSpec.js`,
  a copy of the repo-root module pinned by `portalLogSpecDrift.test.mjs`).
  A log is rewritten when the project was saved after the file was last
  written (`pms_projects.updated_at` against the file's
  `lastModifiedDateTime`), so nothing is stored and no project version is
  bumped. Contractor-facing columns only: number, their reference, subject,
  spec section, received, due, a status in their words (Open / Responded /
  Closed; Under review / Returned / Resubmittal required), stamp and
  revision, responded or returned date, and an Open link to the returned
  document. Generated files only, so it writes even while the intake is a
  dry run; `{"logs": false}` skips it; `{"dryRun": true}` reports what it
  would rewrite. The response carries `logs` (written, current, failed).

Turning it on, in order:

1. Deploy and confirm `/health` reports build `2026-11-03-portal-logs`.
2. Schedule it as a dry run, copying the secret from the documents sync job:

   ```sql
   select cron.schedule('pms-portal-ca-intake', '9,24,39,54 * * * *',
     replace((select command from cron.job where jobname = 'pms-documents-sync'),
             'admin/documents-sync', 'admin/portal-ca-intake'));
   ```

3. Put a filled form in a pilot project's RFIs folder and read the log:
   Edge Functions → pms-mcp → Logs, search `portal-ca-intake`. A run that
   finds something logs `[portal-ca-intake] DRY RUN (would add) {...}`.
4. Go live: Edge Functions → Secrets → add `PORTAL_INTAKE_LIVE` = `1`.
   Removing it (or `select cron.unschedule('pms-portal-ca-intake');`) is the
   off switch; no redeploy.

## Construction changes (`list_construction_changes` / `read_construction_change`, 2026-11-03)

On jobs where Setty is prime the PMS is the record for construction-phase
changes: the "Construction Changes" tab writes `project.constructionChanges`
(ASIs, proposal requests, CCDs, the contractor's CORs, change orders) and
`project.constructionContract` (contractor, original sum, contract time).

- `list_construction_changes` returns the running totals (original, approved,
  revised sum and time, pending, projected) and one row per document with its
  status, who holds the ball, due date / overdue, amounts and links. Filters:
  `type`, `status`, `openOnly`, `query`.
- `read_construction_change` returns one document in full: description,
  amounts, links both ways (what it answers, what references it, what a CO
  includes), related RFIs, notes, the SharePoint folder and the dated status
  history. Loose numbers work ("COR 4", "co-1").
- `get_project` summarizes `constructionChanges` (counts, totals, what Setty
  owes, what is overdue) instead of returning the array; `project_briefing`
  adds the same block and a guidance line when the project has changes.
- Read-only: the connector never writes changes; a person issues and signs
  them in the PMS.
- Rules and totals come from `constructionChanges.js`, a byte-identical copy
  of the repo-root module the PMS loads (`constructionChangesDrift.test.mjs`
  fails if they drift: `cp constructionChanges.js supabase/functions/pms-mcp/`).
  The connector's view is `constructionChangesView.ts`
  (`constructionChangesView.test.mjs`).

## Closeout checklist (`list_closeout_items`, 2026-11-03)

The PMS "Closeout" tab (prime jobs) writes `project.closeout.items`: each
deliverable the contractor owes at closeout (O&Ms, warranties, record
drawings, attic stock, training, TAB, test reports, agency sign-offs) plus
the completion certificates Setty issues, with status, dates, the
responsible trade, review comments and a dated history.

- `list_closeout_items` returns progress over required items (accepted,
  outstanding, with the contractor, with Setty or a sub, overdue, ready for
  final completion) and one row per item. Filters: `category`, `status`,
  `openOnly`, `query`; `includeHistory` adds each item's history.
- `get_project` and `project_briefing` add a `closeout` summary (progress,
  what the contractor owes, what Setty must review or issue, overdue).
- Read-only. Rules come from `closeout.js`, a byte-identical copy of the
  repo-root module (`closeoutDrift.test.mjs`); the view is `closeoutView.ts`
  (`closeoutView.test.mjs`). Punch lists are not here (field report app).

## Billing fields (`get_project_billing`, 2026-11-30)

`get_project` returns the whole project blob, which on a job with a directory
and a scope is larger than one tool result may carry (55,000 characters on
SAPX236021.00). `get_project_billing` returns only the billing fields:

- who is invoiced and the contract references; `feeType`, `billingMethod`,
  `hourly`, `hourlyRates`;
- `contractTerms`: `contractExtraction.payment` and `.reimbursable` from the
  PMS contract review, only the keys that carry something;
- `milestones`: billable ones, each with `fee`, `pctComplete`, and
  `invoicedFee` / `pctInvoiced` (invoices matched by `milestoneId`, as the PMS
  Invoices tab does);
- `invoices` and the `invoiced` totals (balance is never negative; an invoice
  is open while `amountPaid` is below `amount`; `hoursBilledByRole` from
  invoices entered by the hours method);
- `additionalServices`: `project.changeOrders`, the PMS "Change Orders" tab,
  which is Setty's own additional services with the client and not the
  construction change log. Each is `approved`, `sent-not-approved` (with days
  waiting) or `not-sent`.

The PMS is not the accounting record, and these fields are empty or stale on
most projects. The result lists `emptyFields` and carries a `reliability`
note so the model words an empty field as empty, not as "nothing invoiced".
`openOnly`, `includeLineItems` and `scopeChars` trim or widen the result.

Read-only. Every amount sits under a key the fee redactor removes (`invoices`,
`invoiced`, `feeType`, `billingMethod`, `hourlyRates`, `fee`, `...Fee`), so a
caller without `fees.view` still gets the contract's invoice instructions and
the approval states. The view is `billingView.ts`; `billingView.test.mjs`
reads the redactor's key list from `index.ts` and fails if an amount survives.
The invoice-tracking skill calls this first.

## Deploying

**A merge to `main` deploys this function.** It is declared in
`supabase/config.toml`, and Supabase's GitHub integration deploys it on every
merge (and builds it on every PR preview). That path has no health check, so
after a merge, check that `/health` reports a new `build` (`deploy-<n>`, with
`n` one higher than before the merge). If it hasn't changed after a couple of
minutes, run the workflow below, which redeploys and verifies.
Everything that follows still works and is the way to deploy by hand.

One-command version: `deploy.ps1` in this folder pulls main, notes the build
that is live, deploys, and polls `/health` until a new build answers (see the
header of the script). A pending deploy, when there is one, is described in
`DEPLOY-NEXT.md` beside it. The manual steps follow.

**From GitHub:** the `Deploy pms-mcp` workflow (Actions tab, Run workflow, main only) does the
same deploy and health check. It needs a repo secret `SUPABASE_ACCESS_TOKEN` (a personal access
token, same as below) and does not change the manual steps.

Needs a Supabase personal access token, generated at **supabase.com → Account → Access Tokens**. It is account-wide, so revoke it when you are done.

```powershell
cd C:\path\to\setty-pms          # the REPO ROOT — the folder that contains supabase\
git checkout main; git pull origin main
$env:SUPABASE_ACCESS_TOKEN = "sbp_..."
npx supabase functions deploy pms-mcp `
  --project-ref khxmgjilwhdguuepbhne `
  --no-verify-jwt --yes
```

`--yes`: newer Supabase CLIs ask to confirm the deploy, and a non-interactive
run (the GitHub Action) exits 1 having deployed nothing without it.

Notes, each learned the hard way (14 Sep 2026):

- **Run it from the repo root**, not from `supabase\`. From inside `supabase\` the CLI
  looks for `supabase\supabase\functions\…` and fails with "Entrypoint path does not
  exist" / "no such file or directory".
- **No `--import-map` flag.** The CLI picks up `supabase/functions/pms-mcp/deno.json`
  on its own; passing the flag resolves the path relative to `supabase\` and fails
  with `ENOENT … supabase\supabase\functions\pms-mcp\deno.json`.
- `--no-verify-jwt` is required: the function does its own auth, and dropping the
  flag would put Supabase's JWT gate in front of the MCP endpoint and break every client.
- "WARNING: Docker is not running" is harmless — without Docker the CLI uploads the
  sources and Supabase bundles them.
- Edge Function **secrets** (e.g. the `AZURE_SAS_*` tokens) are set in the dashboard
  under Edge Functions → Secrets, not by this command; a new secret is picked up on the
  function's next cold start, and a redeploy forces it.

## After every deploy

1. **Health check.** `curl .../pms-mcp/health` returns `{"ok":true,"build":"<BUILD>"}`. A 200 proves it compiled and booted, which catches most mistakes immediately — and `build` (`deploy-<n>`, named by the runtime from its deployment id, `buildLabel.ts`) proves a NEW copy is the one running: note it before you deploy and check it changed here rather than assuming.
2. **Confirm the auth gate.** An unauthenticated `POST` to `/mcp` should return `401`.
3. **Verify the deploy is byte-exact** against this directory, using `get_edge_function` and comparing hashes. This is what keeps the promise above true.
4. **Reconnect any Claude client** if tools or their descriptions changed. Clients cache the tool list at connect time, so existing sessions will not see changes until they disconnect and reconnect.

## Gotchas

- **Pass `--import-map` explicitly.** When `deno.json` ships alongside the function, the platform can otherwise re-apply a stale absolute path from a previous deploy and fail with "import map path does not exist".
- **`imagescript` must be the deno.land build** if drawing rendering is ever added. `npm:imagescript` crashes the edge worker on an unsupported native codec.
- **Cold starts run 1.5 to 8 seconds.** A `pms-mcp-keepwarm` pg_cron job pings `/health` every two minutes, but the first call right after a deploy can still be slow. One retry is normal.

## Configuration

No secrets live in this source. Everything sensitive is read from Edge Function secrets at runtime:

`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `MCP_SHARED_SECRET`, `ENTRA_TENANT_ID`, `ENTRA_CLIENT_ID`, `GRAPH_TENANT_ID`, `GRAPH_CLIENT_ID`, `GRAPH_CLIENT_SECRET`, `GRAPH_SITE_ID`, `GRAPH_DOC_LIBRARY`, the `AZURE_SAS_*` share tokens named by `pms_region_shares.sas_env`, and optionally `FILE_LINK_SECRET` / `FILE_LINK_BASE` for the raw file links (1.19.0)

The tenant and client IDs appearing as literals in the code are public identifiers used as defaults, and are overridable by the environment.

## Auth model, worth knowing before changing anything

The Microsoft sign-in is an **authentication gate, not an identity**. `verifyEntraToken()` validates signature, issuer, audience and tenant, then returns a boolean and discards the payload. No user claim reaches any query, and every read uses the service-role key, which bypasses RLS by design.

So the Phase 5 role capabilities enforced in the database do **not** narrow what this connector returns. That is deliberate: it is read-only and surfaces what staff already see in PMS. But it means per-role visibility would be a build, not a configuration change, and it is not one line away.

## From the RFI log to a lesson (`list_lesson_candidates`)

Root-cause tags say which RFIs a document review could have prevented
(`save_ca_review` `rootCause`, `tag_rfi_root_causes`). A lesson is what carries
that to the next project, and until 2026-11-24 nothing connected the two: 483
RFIs were tagged preventable and 64 lessons came from RFIs.

- `list_lesson_candidates` (read-only) returns the preventable RFIs no lesson
  covers, grouped by the QA checklist item that would have caught them, or by
  cause when no item does (`noChecklistItem`: also a candidate for a new
  checklist item, which a person adds). Patterns on the most projects first.
- One lesson per GROUP, saved with `save_knowledge {automated: true,
  linkedRfis}`. An automated save is always `suggested`: a reviewer approves it
  in the Intelligence console before any review reads it.
- An RFI is covered when an approved or suggested lesson links to it
  (`linked_records`, the shape the mining passes write) or, on the same
  project, names it in `source_reference`. Rules and tests: `rfiRootCause.ts`.
- `rfi_root_cause_summary` reports `coverage`: RFIs in the log with no tag.

## From a review comment to a lesson (`list_comment_lesson_candidates`)

External comments (owner, agency, DrChecks, architect) are ledger rows
(`record_qa_findings kind:'comment-log'`). On 2026-12-03 there were 454 on 9
projects and no lesson or agency preference cited one. This is the RFI loop
above, for comments (`commentLessons.ts`, `commentLessons.test.mjs`):

- `list_comment_lesson_candidates` (read-only) returns the external comments
  no lesson links to, on projects the caller can see, grouped by owner and
  discipline, asks on the most projects first (`firmWideEligible` when on 2+).
  Leaves out dismissed rows and comments addressed to the architect or
  structural engineer (`isAimedAtOthers`: "For reference: ..." or every cited
  sheet marked (Arch)/(Struct)). Returns `agencyNamesInUse` so lessons spell
  the client the way existing ones do.
- `save_knowledge {linkedComments: [ids]}` writes
  `linked_records [{type:"qa_comment", finding_id, project}]` and
  `source_type "comment"`. Rules (owner's call, 2026-12-03): every id must be
  an external row on a visible project; the summary must paraphrase (a run of
  8+ words copied from a comment's title or evidence is refused,
  `verbatimRun`; a section number such as "DR 6.3.1A" counts as one word, so
  citing the same code section is not copying); a firm-wide lesson (no agency, no project) needs comments
  from 2+ projects, one comment is enough for a client lesson; and the save
  always queues as `suggested`, project-scoped or not.
- Covered = an approved or suggested lesson links the row, or an archived one
  the reviewer promoted to Agency Preferences (`lessonCoverage.ts`: the
  console archives it with review_note "Promoted to Agency Preferences (...)").
  Rejected and other archived lessons release their comments back to the list.
  The RFI list (`list_lesson_candidates`) follows the same rule.
- The review-comment-responses skill offers the harvest after drafting
  responses (Step 6) and runs it as a back-fill on request.

## The checklist review routine (`start_checklist_routine` / `propose_checklist_items`)

A preventable RFI that no checklist item covers (`pms_rfi_root_causes`:
`preventable`, `qa_item` null) means a check is missing. The routine reads
those RFIs, groups the kinds that recur and proposes a checklist item for each.
Anyone with the Admin Console can start it: QA Checklist tab, "Run with Claude".

- The button records the request (`pms_request_qa_routine()`, table
  `pms_qa_routine_runs`) and opens Claude with the prompt written out. The tab
  shows the state of the latest run: waiting, running, finished, or stalled.
- `start_checklist_routine` (no inputs) stamps the start and returns the
  uncovered RFIs, the current checklist, earlier proposals and the method.
- `propose_checklist_items` stores proposals in `pms_qa_item_proposals` and
  closes the run. It never writes `pms_qa_checklist`. A proposal must rest on
  at least 3 uncovered preventable RFIs on at least 2 projects; the connector
  counts them from the tags and refuses repeats of an existing item or an
  earlier proposal. Rules and tests: `qaRoutine.js`.
- An admin approves or rejects each proposal in the console.
  `pms_decide_qa_item_proposal()` is the only path to the checklist: it takes
  the next `qa-N`, inserts the item under "RFI History" and tags the RFIs the
  proposal rests on that are still uncovered.
- Lessons too (`20261124230000_qa_routine_lessons.sql`): the routine also
  reads the approved lessons no checklist item describes yet (tied to a
  project, not superseded). A proposal may rest on lessons instead of, or as
  well as, RFIs: at least 2 lessons from at least 2 projects. Approval links
  those lessons to the new item in `pms_qa_lesson_coverage`; a run can also
  record that an EXISTING item already describes a lesson
  (`lessonsAlreadyCovered`). Linked lessons are not read again. The lesson
  itself is never changed and every QA review still reads it.
- Best practices and firm-wide lessons (`20261124240000_qa_routine_best_practices.sql`):
  the routine also reads approved best practices (`pms_best_practices`) and
  lessons with no project. Each is already a firm-level statement a person
  approved, so ONE can carry a proposal. Links go to
  `pms_qa_practice_coverage` (best practices) or `pms_qa_lesson_coverage`.
- Agency preferences (`20261125110000_qa_routine_agency_preferences.sql`): the
  routine also reads active agency preferences. The checklist has no agency
  scope, so a preference earns an item only when at least 2 preferences from
  at least 2 different agencies ask for the same thing; the item is then
  written for every project. Links go to `pms_qa_preference_coverage`.
- Migrations: `20261124220000_qa_checklist_routine.sql`,
  `20261124230000_qa_routine_lessons.sql`,
  `20261124240000_qa_routine_best_practices.sql`,
  `20261125110000_qa_routine_agency_preferences.sql`.

## The QA review packet (`get_qa_review_packet`)

What a QA drawing review needs before its first check, in one call. Before it,
a review spent about twenty calls on setup and, on a large building, ran out of
budget before the cross-discipline pass finished.

- Returns: the set, its phase and sheets by discipline; index coverage and
  text-less files; sheets whose notes hand work to others (`handOffNotes`) or
  leave a decision open (`deferredDecisions`), each one regex over the drawing
  text; other disciplines' drawings on file by name and date (`backgrounds`);
  open findings and earlier reviews (`carryOver`); cached schedules; the RFI
  log read forward for a job like this (`rfiHistory`, same function as the
  project briefing's `designWatchlist`); knowledge counts.
- `ownerComments` (2026-12-03): the external reviewer comments (any ledger
  source but `qa`, `ripple`, `rfi`, `submittal`; dismissed rows left out)
  logged on the same owner's OTHER projects, so a reviewer's comment on one
  job becomes a check on the next. Same owner means the same `owner` text,
  trimmed and case-folded, as `designWatchlist` matches it; only projects the
  caller can see (`getProjects`, `projects.view`). Up to 60 listed, one
  discipline at a time and newest first in each, with counts per project and
  per discipline. Absent when the project has no owner or the owner has no
  comments elsewhere. Read-only: it does not write to the knowledge layer;
  turning comments into reviewed lessons is a separate step.
- Database only: no SharePoint call and no rendering. A read that fails becomes
  a line in `coverage.gaps` and the rest still returns.
- It finds things; it does not read drawings. Rules and tests:
  `qaReviewPacket.ts`, `qaReviewPacket.test.mjs`.

`project_briefing` carries `designWatchlist` on a project that has not reached
construction: the checks behind the most preventable RFIs on other jobs,
weighted toward the same owner and kind of work (`rfiRootCause.ts`).

## The newest drawing set per discipline (`find_latest_drawing_sets`)

Where each discipline's newest drawings are, before a QA review picks what to
read. Drive-era jobs keep them wherever the team last plotted: a dated folder
under each discipline's `04-PDF-CHECK SETS` on the office drive, the QA-QC
folder, Outgoing, or SharePoint. On Skyport (2026-12-02) electrical was in
`26-..._E/04-PDF-CHECK SETS/2026-12-01`, the plumbing check-set folder was
empty, and the newest plumbing was a 07-21 set in `60-..._QA-QC/Plumbing`
with a marked-up copy beside it.

- **Sources.** The check-set folders (the three newest dated subfolders of
  each discipline's) and the QA-QC folder are read live on every call. Outgoing
  and SharePoint come from the file index (`pms_documents`, refreshed about
  daily); `sources.indexedAt` says when.
- **Per discipline:** the newest full set (date, where, the files with
  itemIds), the newest issued set when older, newer partial sets (demo
  sheets, single exported sheets), marked-up QC copies dated on or after the
  set, and `daysBehindNewest`. A discipline more than 30 days behind the newest
  one is `stale`: the review asks whether a newer plot exists and says in its
  coverage note which date each discipline was reviewed at.
- **Dates** come from the file name, then the deepest dated folder, then the
  index's set date, then the file stamp (drive folders were re-stamped when
  the share was copied, so folder stamps are not used).
- It finds files by folder and name and does not open them. The rules are in
  `latestDrawingSets.ts` (`latestDrawingSets.test.mjs`).
