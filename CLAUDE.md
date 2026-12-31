# setty-pms — working notes for Claude sessions

Static HTML apps (no build step) published from `main` (see below), plus Supabase
edge functions under `supabase/functions/` (the `pms-mcp` connector). Data is
Supabase Postgres; SharePoint access goes through Microsoft Graph from the
browser (PMS pages) or from the connector (app permissions).

## Where the pages are served

- **Production is GitHub Pages: `https://smartias.github.io/setty-pms/`.** The
  "pages build and deployment" run publishes it on every merge to `main`
  (about a minute). People, the Outlook/Word add-in (`smartias/setty-pms-addin`,
  itself served from `smartias.github.io/setty-pms-addin/`) and links saved in
  emails, calendar events, SharePoint and project records all use this address.
- Vercel also builds `main`, but its main job is the per-PR preview link (the
  vercel[bot] comment). No code points at a Vercel address.
- Do not move the app to another address as a find-and-replace: the Microsoft
  sign-in `redirectUri` (`SettyPMS.html`, about line 744) must be registered in
  Azure (and Supabase) first, each browser's saved settings are per address,
  and old github.io links would still be out there. If it ever moves, give it a
  custom domain so later host changes don't break links.

## Hard rules for `SettyPMS.html`

1. **Bump `window.__appVersion` (top of the file) in every PR that changes the
   file.** Convention: `YYYY-MM-DD-pms-vNNN-short-slug`, incrementing `vNNN`.
   The boot script at the bottom caches the Babel-compiled JSX in
   `localStorage` keyed by this string, and the "New version available"
   banner in open tabs fires only when it changes. A forgotten bump once
   shipped a fix that no existing user actually ran (PR #277). The cache key
   now also carries a source hash, so a fresh load recompiles anyway, but
   open tabs still need the bump to be told to reload.
2. **The file is CRLF.** Read and write it in binary mode and keep `\r\n`; a
   text-mode rewrite turns a 20-line change into a 33,000-line diff. Other
   CRLF files: `SettyFieldPhotos.html`, `SiteReport.html`, `transmittal.html`.
   `SettyAdmin.html`, `Accolades.html`, `taskpane.html`, the `.js` modules and everything under
   `supabase/` are LF.
3. **Two `text/x-pms-jsx` script blocks share one global scope.** Top-level
   `function` declarations in block 1 are visible in block 2. Do NOT use
   object-rest destructuring in function parameters (`({ a, ...rest })`):
   Babel's `_objectWithoutProperties/_excluded` helper collides across the
   two blocks. See the comment on `CommitInput`.
4. **Syntax check before pushing.** Extract each block and parse it with
   `@babel/parser` (`plugins: ["jsx"]`); `node --check` cannot read JSX. Run
   the unit tests with `node --test *.test.mjs` (repo root) and
   `node --test supabase/functions/pms-mcp/*.test.mjs`.
   The "Tests" workflow (`.github/workflows/tests.yml`) runs the same three
   things on every PR, plus a CRLF/LF check
   (`.github/scripts/check-source.mjs`); a red run means do not merge.

## Typing speed in `SettyPMS.html`

- Any change to a project runs the auto-save effect and re-renders the page, so
  nothing heavy may run there. Until 2026-12-29 it packed every project (over
  20 MB) into localStorage on each change: about 4 s per letter typed, and the
  copy never fit. `writeSnapshot` now keeps only UNSAVED records, when a save
  fails or the page is hidden or closed (`localSnapshot.test.mjs`).
- A text box on a record uses `CommitInput` / `CommitTextarea` (commits when the
  box is left), never `onChange` straight into `updateField` / `setField`.

## Email greetings (all pages)

- Build every "Hi …," from `greetingFirstName(name)` in `greetingName.js`
  (`greetingName.test.mjs`), never from the first word of a name: about a
  third of contacts are stored "Last, First", some carry ", PE" / ", Jr.",
  and directories fall back to an email address. It returns "" when there is
  no usable name; the caller picks the fallback. It is a plain
  `<script src>` (not an ES module) so it exists before page code runs;
  `SettyPMS.html`, `transmittal.html` and `Newsletter.html` load it, and the
  test fails if a page keeps its own copy.

## Browser error reporting (all pages)

- `errorReport.js` (`errorReport.test.mjs`) is the FIRST `<script>` of every
  page that loads `setty-auth.js`; the test fails a page that puts anything
  ahead of it. It writes one row to `pms_client_errors` for an uncaught error,
  an unhandled promise rejection, or a `<script>`/stylesheet that failed to
  load: at most 10 per page load, one per distinct error, signed-in users only
  (errors before sign-in wait and go out once the session exists).
- It strips tokens, email addresses and URL queries before sending. Do not add
  a field that carries what the user typed or a project's content.
- From a `catch` that would otherwise hide a failure:
  `window.settyReportError?.(err, "what failed")`.
- `pms-cron-alert` emails `CRON_ALERT_TO` when a page fails for 3 or more
  people in an hour, or a library fails to load for 2 or more (check 5 of
  `pms_cron_problems()`). One person's error is only in the table; the
  migration that creates it carries the queries to run first. Rows are kept
  30 days (`pms-client-errors-prune`).

## Suite name and logo (all pages)

- The software is "Setty PMS: Project Intelligence Suite" (since 2026-12-31).
  Its logo is the Setty wordmark in navy with "PMS" in a blue-to-teal italic;
  the files are in `brand/` (`-logo` has the tagline, `-mark` does not, and
  `-reversed` is the white-letter copy for dark backgrounds), with the tab and
  phone icons.
- `SettyPMS.html` draws it with `PmsBrand` (CSS picks the copy by theme). Every
  other page puts `<a class="suite-brand">` with BOTH copies above its heading
  and loads `suiteBrand.js` in `<head>` (`suiteBrand.test.mjs`; bump
  `SUITE_BRAND_VERSION` and the `?v=` on every page together). The script
  reads the background the browser painted and shows the copy that fits,
  because the pages do not share one theme switch. It is hidden in print.
- The pages' colours follow the logo (since 2026-12-31): navy `#0b1e4a`, blue
  `#0a6bd6` (`#2b7de9` on a dark background), teal `#10b5a0`. Each page keeps
  its own CSS variables, set to the same values: dark background `#0a1020`,
  card `#111a33`, border `#24325a`; light accent `#0a6bd6`, link `#0857b0`.
  Change a colour in the variables, never by find-and-replace on a hex value:
  the same hex is also in emails, printed forms and the risk-level colours
  (`CA_RISK_STYLE`), which must not move. Red, green and yellow keep their
  meaning (error, done, warning).
- The RED Setty logo (`setty-logo.png`) is the firm's, and stays on everything
  a client sees: proposals, transmittals, site reports, the RFI and submittal
  forms. Do not swap it for the suite logo. The connector is still named
  "Setty PMS connector" in the Claude requests; that is its real name.

## CDN libraries (all pages)

- Every `<script src>` from jsdelivr, cdnjs or unpkg names an exact version
  and carries `integrity="sha384-..." crossorigin="anonymous"`. The browser
  refuses the file if its bytes differ, so **changing a library version means
  changing the hash in the same edit**, or that page stops loading the library:
  `curl -s <url> | openssl dgst -sha384 -binary | openssl base64 -A`
  (prefix the result with `sha384-`). The Tests workflow fails a tag that lacks
  either; it cannot check the hash is right, so load the page once.
- `supabase-js` is pinned (it used to float on `@2`). Scripts loaded lazily
  from JS (confetti, the pdf.js worker and fallback, xlsx) and `office.js`
  have no integrity attribute.

## SharePoint / Graph rules (PMS pages)

- **Create folders with `ensureSpSubfolder(driveId, parentPath, name)`**
  (defined next to `createMilestoneSpFolder`). It is GET-first, creates with
  `conflictBehavior: "fail"`, re-checks on conflict and throws a message that
  names the real cause. Never use `conflictBehavior: "replace"` on a folder:
  on current Graph it can delete and recreate the folder with its contents.
- **`graphFetch` returns `null` on 404 instead of throwing.** A POST against
  a missing parent comes back `null`; check `result?.id` before treating a
  write as done. Never wrap a Graph write in an empty `catch`.
- **Never assemble a SharePoint link by hand.** GET the item and use its
  `webUrl`. Project folders live at the root of the hardcoded
  `SP_DRIVE_ID_HARDCODED` drive, named `<projectNumber> - <name>`; the last
  segment of `project.projectFolderUrl` (via `safeDecodeFolderUrl`, trailing
  slash stripped) is the drive-root-relative path.
- **Regional sites (in progress, 2026-12):** `pms_regions.sp_drive_id` /
  `sp_library_url` name a region's own project library (the Admin console's
  Regions tab fills them in on save; empty = use NY). `spRegionDrive.js`
  (`projectSpDrive`, `spRegionDrive.test.mjs`) is the one rule: an existing
  folder keeps its library, a new folder goes to the region's library, NY
  otherwise. Proposals stay on NY. The PMS pages, the add-in and
  the connector do not use it yet; each is its own PR.
  Update 2026-12-03: the PMS pages, Field Photos, Site Report, Transmittal and
  the Outlook and Word panes now use it. The connector still does not. Admin
  onboarding (`grantSpAccess`, `spDrivesToGrant`) invites a new person on the
  three NY libraries plus every enabled region's own libraries.
  Update 2026-12-29: contract folders follow the region too
  (`sp_contracts_drive_id` / `sp_contracts_library_url`, migration
  20261229130000; `contractSpDrive`). DC and Baltimore have a "Contracts"
  library, NY its "Contract Library"; the Admin console finds it by either name
  on every region save, and a region without one uses NY. A term contract's
  region is `termContractRegions`; several or none = NY. Proposals stay on NY.
- Where the connector looks for one project's files is the region's rule
  (`pms_regions`): SharePoint, plus the drive when the region has one
  registered (NY and N:). `project.fileStorage` (`sharepoint`, `drive`, `both`)
  still overrides it for one project in the connector's folder walk
  (`projectStorage.ts`), but no page sets it: the Overview tab's selector was
  removed on 2026-12-22 as unused (1 project of 678 had a value). Do not add
  it back without a reason; set a value by SQL if one project needs it.
- Project tabs: `TAB_GROUPS` is the awarded layout. A pipeline project gets
  `tabGroupsFor(project)`, which moves Scope and Fee Calculator into one
  "Proposal" section whose sub-tab row is the step strip (`ProposalSteps`:
  Set up from the request, Scope, Fee, Finalize, Send). The strip stores nothing: `proposalProgress`
  reads `scopeContent`, `proposalFeeData`, `proposalFinalized` and the status, and step 1 reads `rfpIntake`.
  Tab names are keys (deep links, `tab === "..."`): regroup, never rename.
- After award, once the scope is locked, the Scope tab opens as `ScopeReference` (the scope to read, fee
  by phase, alternates, approved change orders; `scopeReference.test.mjs`),
  not the editor: `scopeAsReference` in `ProjectDetail`. "Edit scope /
  proposal tools" opens `ScopeView` until the person leaves the project. It
  must stay read-only. The Fee Calculator already has its own locked view.
- The Proposal folder (`project.proposalFolderUrl`: the RFP and our proposal) is
  on the Overview tab while a job is in the pipeline and at the top of the Scope
  tab after award (`ProposalFolderField`: find or create, or paste a link). The
  Proposals library names folders by project NAME, so the connector reaches one
  only through this link: `list_project_documents` returns it as
  `proposalFolder` (`proposalFolder.ts`), and `get_project` points at it.
- A project's main agency is `project.owner` (one name). Others on the same job
  go in `project.otherAgencies`, a list of directory names (since 2026-12-29;
  SPARC Hunter College is NYC EDC with CUNY and the DOE). Read it through
  `otherAgenciesOf` (`otherAgencies.test.mjs`); never put two agencies in
  `owner`, which is matched to the directory as one name. The connector and
  the Marketing Suite read `owner` only.
- A project's short names ("DSAI", "Red Hall") are `project.aka`, a list of
  texts typed on the Overview tab as "Also known as" (since 2026-12-31;
  `projectAkaOf`, `projectAkaFromText`, `projectAka.test.mjs`). Every project
  search on the page reads `projectSearchText(p)` (number, name, short names);
  a new project search uses it too. The connector's `search_projects` reads
  the same list (`projectAka` in `projectSearch.ts`, column `aka` of
  `pms_projects_slim`, migration 20261231150000) and returns it as
  `alsoKnownAs`. The Outlook pane's project picker does not read it yet.
- The Overview tab is grouped under `OverviewSection` headings (Project,
  Contracting chain, Contract & fee, Contacts, Files & links; Teams, OneNote &
  templates is an `OverviewFold`, shut by default). Put a
  new field in the group it belongs to, not at the end; a setting few projects
  need goes in a folded `<details>` the way `DriveNumberField` does.
- Files that are only on a region's network drive show in the PMS as "ghost"
  rows (`caDriveGhost.js`; `pms_ca_drive_files`, `pms_project_drive_folders`,
  refreshed hourly from `pms_documents`). "Show files" on a row lists the
  folder and opens a file without the VPN through the connector's
  `POST /pms-mcp/drive-browse` (`driveBrowse.ts`; README "Drive folders from
  the PMS page"), which runs as the signed-in person. Bump
  `CA_DRIVE_GHOST_VERSION` and the `?v=` in `SettyPMS.html` and
  `transmittal.html` together. The transmittal page's "Bring a set from the
  office drive" lists the project's OUTGOING folders the same way and copies
  one folder's files into the SharePoint set folder (`openDriveImport`), one
  file at a time through the drive-browse links.
  The RFI and Submittals tabs also list drive folders that have NO log entry
  ("On the network drive, not in this log"; `caDriveUnlogged`). "Log it" adds
  one item as Unreviewed (`intakeReviewed: false`, `intake.by: "drive-folder"`)
  with no dates, so it cannot show as overdue until a person confirms it. Several
  can be logged in one go ("Log selected", since 2026-12-22): the person ticks
  them (none ticked to start), presses the button, reads the count and
  confirms; at most `CA_DRIVE_BULK_MAX` (100) per press (`caDriveBulkPick`,
  `caLogManyFromDrive`). Do not add a "log everything" button or log without
  that second press: on 2026-12-21 about 9,300 drive items had no entry
  (1,400 on projects that keep a log), and a folder gives no status, so each
  one still has to be opened by a person.
  The Overview tab lists the drive's PM folder (`02-<number>_PM`, one row per
  subfolder) and the Photos tab the drive's PHOTOS folder (ONE row, listed
  live: the index holds no pictures, so it cannot count them). Both come from
  `pms_drive_folder_summary` (migration 20261222120000).
  "🔎 Search drive files" in the project header searches one project's drive
  files by file name and, since 2026-12-23, by the names of the folders on a
  file's path (`pms_project_drive_search`, migration 20261223120000: each word
  in `name` or `folder_path`). That reads all of one project's drive rows,
  1.5 to 3.4 s on the five largest projects against the 8 s limit: do not add
  a third column or a join to it without timing it as `authenticated`. It
  opens a hit through the same drive-browse route.
  The Field Photos page's "Pictures on the office drive"
  (`openDrivePhotos`, rules in `drivePhotoImport.js`, `?v=` bumped with
  `DRIVE_PHOTO_IMPORT_VERSION`) finds the project's folder on the drive from
  any indexed row, lists its PHOTOS folder live, downloads one folder's
  pictures through drive-browse and hands them to `handleFiles()`; the normal
  form and Upload button file them. Pictures only, 100 per batch.
  Since 2026-12-22 the same panel (and the Gallery tab's "Office drive"
  button, look only) shows the folder as thumbnails WITHOUT copying: the drive
  makes none, so the first browser to show a picture makes a 320 px JPEG and
  keeps it in the private `drive-photo-thumbs` bucket at
  `<project id>/<hash>/<hash>.jpg` (`drivePhotoThumbPath`; read and insert need
  `projects.view` on that project id, no update or delete). Do not make the
  bucket public or change the path's first segment: the rule reads it. A HEIC
  picture is converted first with heic2any, which `drivePhotoThumbs.js` loads
  on demand (same URL and hash as the tag in `SettyFieldPhotos.html`: change
  both together); one that will not convert is labelled, not left blank.
  The viewer's "Save to SharePoint" copies ONE picture to the project's
  `Photos/<date> - Office drive` folder (`saveDrivePhotoToSharePoint`): GET
  first, folders created with `conflictBehavior: "fail"`, an existing file
  of that name is never replaced.
  The PMS Photos tab has the same button under each drive preview
  (`saveDrivePictureToSp`, through `ensureSpSubfolder`): same folder, same
  rules. Keep the two in step.
  The connector's `view_photos` reads the same previews, read-only, with the
  service key after its project gate: `previews: true` skims up to 24 per
  call, and a drive picture it cannot decode (HEIC) falls back to its kept
  preview. `drivePhotoThumbKey.ts` is a port of the naming rule in
  `drivePhotoImport.js`; `drivePhotoThumbKey.test.mjs` fails if they differ.
  The listing and preview code is `drivePhotoThumbs.js`
  (`createDrivePhotoThumbs`, `drivePhotoThumbs.test.mjs`, `?v=` bumped with
  `DRIVE_PHOTO_THUMBS_VERSION`), shared with `SiteReport.html`: its photo
  picker has an "Office drive" view, and a picture picked there goes into the
  report without being uploaded to SharePoint (`pickedPhotoSource = "drive"`).
  Neither page keeps its own copy of that code (the test fails one that does).
  The PMS Photos tab's drive row uses it too (`DriveFolderGhosts previews`,
  `DrivePhotoGrid` in `SettyPMS.html`): "Show files" draws the pictures as
  previews and keeps videos and other files as rows; other drive panels pass
  no `previews` and are unchanged.
- Photo tags (in progress, 2026-12-22): `pms_photo_tags` holds what Claude
  says one project photo shows (description, tags from a fixed list,
  discipline, nameplate text). The connector's `POST /pms-mcp/photo-tags`
  labels ONE picture per call from a small JPEG the page sends (`photoTags.ts`,
  `photoTags.test.mjs`; README "Photo tags"): the caller needs `projects.edit`,
  600 photos per project per day, model `claude-haiku-5-5`. The edit
  check and the read rules ask by project NUMBER (`pms_can_view_project_id`,
  migration 20261222140100): the permission tables are keyed by number, and a
  record id handed to `pms_has_cap` silently ignores per-project rules. Each call is paid,
  so never loop it without a person choosing the folders first. The PMS Photos tab's "🏷 Tag photos" button (`TagPhotosDialog` in
  `SettyPMS.html`, `photoTagsButton.test.mjs`) is the only caller of that route: the person
  picks folders (none ticked to start; on the drive a "Pictures" folder, or a
  PHOTOS folder's only subfolder, is opened so each visit folder inside it can
  be picked on its own, `photoTagIsPicturesFolder`), sees the count and a warning, ticks
  "I understand", and only then are photos sent, two at a time, at most
  `PHOTO_TAG_RUN_MAX` (300) per press; already-tagged photos are skipped. The
  browser makes the small JPEG (so a HEIC can be tagged). The tab's search box
  and the lightbox read `pms_photo_tags` directly. The connector reads the tags in
  three places, all through `visiblePhotoTagRows` (`photoTagSearch.ts`):
  `search_field_photos` (`taggedPhotos`), `get_ca_review_packet` and
  `get_qa_review_packet` (`fieldPhotos`). The route needs the
  `ANTHROPIC_API_KEY` function secret, which production does not have (the
  user chose on 2026-12-02 and again on 2026-12-22 that the connector holds no
  key): the route answers 503 `notConfigured` and the page stops. The way that
  works with no key is a Claude chat: `photo_tagging_plan`, `view_photos`
  with `untaggedOnly`, then `save_photo_tags` (signed-in caller with
  `projects.edit`; stores what the chat's Claude saw, calls no model). The
  dialog's "Tag through Claude chat" step builds the request to paste. Both
  ways write the same keys (`photoTagKeyOf` = the page's `drivePhotoTagKey`).
- A review's reference links (`docLinks` from `save_ca_review` and
  `save_comment_responses`) are an https address OR a file on the project's
  drive, stored as `{label, drive, path}` with no `url`
  (`docLinkDrive.ts`, `docLinkDrive.test.mjs`; the tool takes the file's
  `az:` id as `driveId` and keeps it only when the path is inside that
  project). `ReviewDocLink` / `openDriveDocLink` in `SettyPMS.html` open one
  through drive-browse; the Tracker shows the path. Do not render a stored
  link any other way, and do not tell people to copy a drive file to
  SharePoint only to link it.
- A project whose files sit on the drive under ANOTHER number (a task or
  package filed in the `.00` project's folder) names that number in
  `project.driveNumber` (Overview tab, Files & links, "Network drive folder number"; empty =
  its own). `pms_project_drive_number` (migration 20261222150000) resolves it
  inside `pms_ca_drive_files`, `pms_project_drive_folders` and
  `pms_project_drive_search`, and the drive-browse gate accepts it, so pages
  keep passing the project's own number. The "office drive" pictures on Field
  Photos and Site Report ask `pms_project_drive_number` first
  (`photoFolders` in `drivePhotoThumbs.js`), because they find the project's
  folder by the number in its path. The connector's `find_document` searches
  that number's DRIVE files as well, and `list_project_documents` points at
  its folder (`visibleDriveNumber` in `index.ts`: only when that number is a
  project the caller can see, because its files open through that project's
  gate). The connector's readers of ONE project's drive folder
  (`azureProjectHitsDn`: `search_field_photos`, `photo_tagging_plan`,
  `find_latest_drawing_sets`' live check sets, the RFI / submittal drive
  folders) fall back to that number's folder when the project's own number has
  none, and `save_photo_tags` accepts a picture in it. `search_drawings` and
  `find_equipment` read that project as a sibling (`drawingSiblingsOf`),
  because the drawing index is keyed by file (`pms_drawing_index_files`
  primary key `item_id`): do NOT point `projectTree` or `azureDrawingScope` at
  the other number, or a folder indexed under two project numbers flips
  between them. `get_current_set`, `extract_sheet_index` and
  `read_drawing_schedule` answer for the named project first and, only when
  that is a miss, give the other project's answer marked `driveFolderProject`
  (`withDriveFolderProject`, `relatedSearch.ts`).
  A submittal's drive folder matches its log entry whatever the zero padding of
  the LAST part of the number (`caDriveKey`: `-001` = `-1`).
  The Admin console's "Drive folders" tab is where this is maintained
  (`pms_admin_drive_mapping`, `pms_admin_set_project_drive`, migration
  20261222160000; labels and sort in `driveMapping.js`,
  `driveMapping.test.mjs`, `?v=` bumped with `DRIVE_MAPPING_VERSION`): every
  active project against the drive index, the ones with no folder first, with
  the same-base number offered as the fix. The save function edits the two
  keys in place and bumps `version`. The report unpacks each project document
  once with `jsonb_to_record` (migration 20261222160200): a signed-in user's
  statements are cut off at 8 s, and reading `project->>'x'` per field on
  every project passed that. Time a new report as `authenticated`, not as the
  database owner. `project.driveFolderFilter` ("show only
  folders containing": texts split on `,` `;` or a new line, a folder is kept
  when its path contains any one) narrows a shared folder inside
  `pms_ca_drive_files`, `pms_project_drive_folders` and
  `pms_project_drive_search` only: Field Photos, Site Report and the connector
  still see the whole folder. It tells folders apart by name, so it cannot
  split one unlabelled RFI folder between packages (SAPX256010.00: 1 of 79
  folders names a package).
  A drive folder number that NO live record carries (the base `.00` job has
  no record, only its `.01` add-service does) is indexed by the project that
  names it: `unownedDriveNumber` (`documentSearch.ts`), used by the file
  index (`startDocsWalk`; the rows go in under the folder's number), by
  `visibleDriveNumber` and by the path gate `azurePathProject`. Do not create
  a shell record only to get a folder indexed. The index reads the drive of
  the record's own team, about once a day per project.
  A folder linked to a record by hand in drive discovery ("Link to…",
  `pms_project_candidates`) is a last resort after the by-number search
  (`azureLinkedFolder`). It never worked before 2026-12-23: the record was
  looked up by the exact text of a lower-cased number. It now compares
  without case (`liveRecordForNumber`) and skips a folder another live
  record is numbered after (`linkedFolderIsFree`), for the same two-numbers
  reason as above.
  For that case `project.driveHideUnlogged` (same tab, migration
  20261222160100) hides "On the network drive, not in this log" on the
  project's RFI and Submittals tabs (`DriveUnloggedPanel hidden`): one line
  still says how many, and logged items keep their drive badges.
- How an RFI response or submittal return leaves depends on the job's platform
  (`caIssueGuide`, `caIssueButtons`; `caGenerateResponse.test.mjs`). On a job
  that runs on someone else's platform (Procore, Newforma, ...) the main button
  is "Generate Response / Return" (`openGeneratePanel`, `generateResponseDoc`):
  ONE PDF the way the office files a return, Setty's form as the cover page
  and the contractor's PDF behind it. A Procore RFI keeps "Reply in Procore"
  as the main button; the email draft is in the Email menu. No transmittal is
  made (the user's choice, 2026-12-23).
  The cover is `portalReturnDoc.js` (`portalReturnDoc.test.mjs`), laid out
  after the forms filed on the office drive (SAPX196006.00, December 2026):
  the RFI response form, or the SUBMITTAL PROCESSING FORM, on the letterhead
  (services line, `setty-logo.png`, footer with the office of the project's
  OWN entity, `proposalEntity`; the user said on 2026-12-23 that the DC and
  Baltimore pair on those forms is not for every project). The two standing
  paragraphs (`RFI_GENERAL_NOTATIONS`, `SUBMITTAL_REVIEW_COMMENTS`) are word
  for word: do not reword them. REVIEWER is the people assigned to the item,
  "By:" whoever presses the button, followed by their own job title from the
  staff directory (`issuerTitle`; none on record prints the name alone). A layout change needs a look at the
  rendered page (LibreOffice: `soffice --headless --convert-to pdf`), not only
  the tests. The PDF is Word's rendition of that .docx, staged for a moment in
  the person's OneDrive (`PMS Temp`) and removed (`responseDocPdf`, same Graph
  conversion as the proposal).
  Behind the cover go the PDFs the person ticks in the panel (none ticked to
  start): the item's SharePoint folder, its folders on the office drive
  (through drive-browse), or files from the computer. `responsePdf.js`
  (`mergePdfs`, `responsePdf.test.mjs`) copies their pages, reviewer markups
  included, with pdf-lib, loaded on demand from jsdelivr with the address and
  hash in that file (change both together). CI has no pdf-lib, so a change to
  `mergePdfs` needs a run against real PDFs. A file that cannot be read
  (password-protected) stops the merge and is named.
  A submittal's copy can carry Setty's review stamp (`drawReviewStamp` in
  `responsePdf.js`, since 2026-12-23): the box the office used to add by hand,
  green border and purple text, "<ACTION> / Refer to the attached comment
  sheet by Setty. / Reviewer: <name> <date>", read off a return filed on the
  drive. The person picks the page behind the cover and the corner in the
  Generate Return panel (remembered per project in the browser, key
  `pmsReviewStamp:<project id>`); it is on by default (page 2, lower right: `STAMP_DEFAULT`), never on an RFI, and
  a page past the end is refused. The comments stay on the cover form: do not
  put them in the box. It is drawn into the merged copy only; the contractor's
  own file is never changed. (An earlier stand-alone "Stamp submittal PDF"
  with the notes in the box was built and removed the same day; do not bring
  `submittalStamp.js` back.)
  The result is saved in the item's SharePoint folder (`spFolderUrl`), never
  replacing a file (`-r2`, `-r3`), named `<number> Response MMDDYYYY.pdf`. An
  item with no SharePoint folder gets a download and the message says where on
  the office drive to save it; the page cannot write to a drive and creates no
  SharePoint folder for this. Return via Portal uses the same form, with the
  contractor's question printed (`includeQuestion`) because nothing goes
  behind it.
  The standing notes a reviewer starts a submittal from are not in the page:
  they are the Word files in the templates project's "<Discipline> Submittal
  Standards" folders, which the connector hands to the Claude review as
  `defaultResponse` (`isSubmittalStandardsFolder`, `caReviewPacket.ts`). They
  reach the form through the Review Comments box. Electrical has a file per
  spec section; plumbing, fire protection and mechanical have ONE file each,
  named `Division NN ... General Notes.docx` (`defaultFileDivision`), which
  answers for any section of that division with no file of its own. Their
  wording was copied from issued returns on 2026-12-23 (68 forms read).
- The submittal / RFI review packet reads the governing spec from the
  transmittal register. A set issued before the transmittal tool has its spec
  sections on file in Outgoing and none on the register, so for a section the
  register does not list the packet reads that section's own file from the
  file index (`pickSpecFile`, `specFileLeads` in `caReviewPacket.ts`): Outgoing
  only, the name must START with the section number, newest dated set first.
  The row says `inferred: true` and a gap says so: it is found by name, so a
  later addendum may have revised it. Do not drop that gap or widen the match
  to other folders (a submittal's files start with the same digits). The
  lasting fix for one project is the transmittal page's "Log a past
  transmittal".
- The RFI / submittal review packet carries `projectThread`
  (`caReviewPacket.ts`: `threadQuery`, `pickThreadEmails`, `pickThreadItems`,
  `crossDisciplineSheets`): this project's filed emails and other log items
  matched by meaning to the item, and the other trades' plan sheets for the
  same level (`sheetLevelKey` reads the level from the sheet title;
  `COMPANION_PREFIXES` says which trades). One embedding and two searches on
  the ONE project per packet: do not widen it firm-wide or add a search per
  sheet (the 2026-12-23 overload). It is internal context: the note says never
  to quote an email to the contractor.
- The text the RFI / submittal meaning search reads is
  `pms_ca_items_embed_text` (newest migration that defines it;
  `caEmbedTextCleanup.test.mjs`): subject, then a line "Equipment: ..." with
  the full name of each abbreviation the text uses without spelling it out
  (ACCU, FCU, DOAS ...; migration 20261227100000), then the body with the
  routing text removed, cut at 1,500 characters. An abbreviation with two
  common meanings stays out of that list. Replacing the function needs the
  `update ... set subject = subject` at the end of the migration, and the
  re-index then runs at about 25 items an hour. Score a change with
  `docs/rfi-search-eval.md` before and after.
- A Claude review carries a risk level, `aiReview.risk {level, reasons}`
  (`caRisk.ts`, `caRisk.test.mjs`; since 2026-12-24): high, medium or low. It
  is a FLOOR set by rule from the review's own red flags and stamp
  (`rateCaRisk`); the review may raise it with a reason, never lower it.
  High by rule is narrow on purpose: a life-safety flag, a Rejected stamp, or
  a cost flag the review marked `designError: true` (the cost comes from an
  error or omission in Setty's own documents) or `costSize: "large"`, or any
  flag marked `scheduleImpact: true` (the user's rule, 2026-12-27: a cost
  change due to an error is high, the more expensive the higher, and a delay
  can be high too). Any other agency, cost or rfi-bait flag is medium.
  Since the end of 2026-12-27 there are SIX levels, and what sorts them is
  whether the problem is an error or omission in Setty's OWN documents
  (`designError: true` on the flag; the user: "clear errors and omissions are
  the main risk categorizer", red is where Setty may have liability
  exposure). Ours: `critical` (red) = a large cost or a life-safety flag;
  `high` (orange) = a moderate cost or a delay; `elevated` (yellow) = a small
  cost or any other flag. Not ours, never above `medium` (blue, "Moderate"):
  a life-safety flag, a moderate or large cost, a delay, a Rejected stamp.
  `caution` (teal, "Minor items") = small costs, agency (reviews use it for
  any spec miss by the contractor: a TAB qualifications return came out
  Moderate on two expired certificates), rfi-bait and polish flags, an
  unconfirmed selection, a Revise and Resubmit stamp, any signal. `low`
  (green, "Routine"). A cost flag with no `costSize` counts as small.
  The sizes have dollar lines (the user's choice, 2026-12-28; construction
  cost to put it right): small under $5,000, moderate $5,000 to $50,000,
  large over $50,000 (`CA_COST_SIZE_GUIDE`, `CA_COST_SIZE_LIMITS` in
  `caRisk.ts`, read by `save_ca_review`, `record_qa_findings` and the packet
  note; the two skills repeat the figures, and `caRisk.test.mjs` fails if one
  differs). The review estimates when the documents give no figure and states
  the estimate. Sizes saved before that date were judged without the lines.
  `high`, `medium`, `caution` and `low` keep their stored names so older
  reviews still show; the pages' labels and colours are `CA_RISK_STYLE`
  (`loud` = filled chip and banner: critical and high; `top` = the tinted
  list row: critical only). Do not let size alone lift a level again: with
  four levels 60 of 80 open reviewed items were orange.
  Do not make every cost flag high again: on the 97 reviews saved by that date
  88 carried one, so 92 came out high and the level said nothing. The
  packet's `risk.signals` are read off the item before the review
  (`caRiskSignals`) and alone make an item caution (Minor), never more. The PMS item
  window, the item list and the Tracker's review panel
  show it (`CaRiskChip`, `caRiskChipHtml`); the pages only display what was
  saved, they do not rate. Critical and high are made to stand out on purpose
  (a filled chip with a warning sign, a coloured border on the review panel
  and a banner listing the reasons: `CaRiskReasons`, `caRiskBannerHtml`; in
  the PMS lists an OPEN critical item's whole row is tinted red with a red
  left edge, `caRiskRow`, and the Tracker's list does the same,
  `caRiskRowHigh` and the `riskhigh` row class); the lower levels
  stay quiet, so do not dress them up the same way. Reviews saved before that date have no level. Do
  not let a level hide or reorder items, and do not skip a person's review of
  a "low" item because of it: it says where to look hard, not what is safe.
  Under the tiles on the PMS RFI and Submittals tabs, and under the Tracker's
  filter bar, a row counts the OPEN items by level (`CaRiskTally`,
  `renderRiskTally`; since 2026-12-29). A count is a filter the person presses
  (`quick: "risk:<level>"`, `FILTER.risk`), off to start and never a default.
  The Team Dashboard has the same row above its list (`dashRiskTally`,
  `dashRiskFilter`; since 2026-12-30): it counts the RFIs and submittals the
  other filters leave on the list, and "Clear filters" clears it.
  An OPEN item with no saved level shows a PROVISIONAL colour (the user,
  2026-12-30): `caRiskProvisional.js` (`caRiskProvisional.test.mjs`; a plain
  `<script src>`, bump `CA_RISK_PROVISIONAL_VERSION` and the `?v=` in
  `SettyPMS.html` and the Tracker together) reads the item's own words with
  the same patterns as `caRiskSignals` (the test fails if they differ). It
  says only teal "Minor items?" (something in the text says look harder) or a
  grey "Not reviewed" (nothing stands out; never green, the user's choice the
  same day: all six unreviewed items had come out "Routine?"), the ceiling
  signals alone have. `CaProvisionalChip` /
  `caProvisionalChipHtml` draw it dashed on the PMS lists, the Team
  Dashboard and the Tracker list. It is never stored, and those items stay
  counted under "No review yet", not with the reviewed levels. Do not raise
  its ceiling or draw it like a saved level: no document was read.
- The level also moves with construction (the user, 2026-12-31: highest risk
  late, lower before anything is bought or installed). `save_ca_review` takes
  `stage {status, why}` (not-ordered, ordered, installed, unknown), saved as
  `aiReview.stage`; `rateCaRisk` moves the finished level one step up when
  installed and one down when not ordered. A step stays on its side (ours
  elevated-critical, not ours low-medium), life safety is never lowered and
  `low` is never raised. "not-ordered" with no submittal logged for the trade
  is saved as unknown (`caCheckedStage`). The stage is the first of
  `risk.reasons`, which is how the pages show it. The packet's `stage` block
  lists the trade's approved submittals. Schedule dates are not used: on
  2026-12-31 one project of 34 with a log had a confirmed construction date.
  QA ledger rows mirrored from a review do not move with the stage.
- A QA finding carries the same six levels: `pms_qa_findings.risk_level`, a
  GENERATED column (migration 20261228110000), so the rule lives in one place
  and nothing writes it. At QA every finding is in our own drawings, so the
  level is what it would cost us if it went out uncaught (the user's choice,
  2026-12-28): life-safety or a large cost = critical; a moderate cost or a
  delay = high; a small cost or an agency rejection = elevated; rfi-bait =
  medium; polish = caution. `record_qa_findings` takes `costSize` and
  `scheduleImpact`. The 1,920 findings recorded before that date have no size
  (the user chose not to have them sized by estimate), so their level comes
  from the kind alone. A row mirrored from a CA review follows the review
  rule (not ours = never above medium). The QA tab shows the level on open
  findings (`qaRisk` in `renderFinding`, colours from `CA_RISK_STYLE`); it
  does not sort or hide by it. Changing the rule means a new migration that
  drops and re-adds the column.
- The reviewer does not read the Claude chat (the user, 2026-12-28): the chat
  is usually the person who logged the item, and the reviewing engineer sees
  only the saved review, in the item window, the Tracker panel and the
  assignment email. A review's questions for the reviewer are therefore a
  saved field, `aiReview.reviewerQuestions` (`save_ca_review`, at most 8;
  `reviewerQuestions.test.mjs`), shown first in the review panel
  (`CaReviewerQuestions`) and in the INTERNAL assignment emails only, never
  in a forward to an outside firm. The tool description, the packet's
  `nextSteps`, the skill and both "Send to Claude" requests
  (`CA_REVIEWER_QUESTIONS_ASK`, same words in both pages) say so. A new thing
  the reviewer must see goes in the saved block, not in the chat reply. The
  Outlook pane shows them too, first in its review panel (setty-pms-addin,
  since 2026-12-28).
- A submittal review also saves a spec check, requirement by requirement:
  `aiReview.compliance` (`caCompliance.ts`, `complianceMatrix.test.mjs`; since
  2026-12-31), at most 60 rows of {requirement, specRef, submitted, status},
  status one of complies, does-not-comply, cannot-verify, not-submitted.
  Submittals only; `save_ca_review` refuses it on an RFI. It lives on the
  item, not in a table of its own, so the next round reads it: the packet's
  `resubmittal.rounds[].openRequirements` are the rows an earlier round left
  open, and the new review marks each `earlier: resolved | still-open`. Those
  rows are Claude's, not the reviewer's: the comments the office returned
  still govern. `caReviewEmail.js` draws the table (`complianceHtml`) for the
  PMS item window (`CaComplianceMatrix`) and the Tracker; the INTERNAL
  assignment email carries one summary line and an outside forward nothing
  (`complianceMatrixPages.test.mjs`). It rates nothing and picks no stamp;
  a stamp that disagrees with it only gets a `complianceWarning` back.
- A review also saves the ONE call it was least sure of, argued the other
  way: `aiReview.hardestCall {call, counter, held, change}`
  (`caHardestCall.ts`, `hardestCall.test.mjs`; since 2026-12-31), RFIs and
  submittals. It is the same model checking itself, NOT a second model or a
  second reviewer (the connector holds no key to call one): the panels
  (`CaHardestCall`, the Tracker) and the internal email say "Claude checking
  its own review", and the test fails wording that calls it a second opinion.
  Do not relabel it.
- The reviewer's assignment email is built in ONE place, `caReviewEmail.js`
  (`assignEmail`, `caReviewEmail.test.mjs`; a plain `<script src>`, bump
  `CA_REVIEW_EMAIL_VERSION` and the `?v=` in `SettyPMS.html` and the Tracker
  together), so the PMS and the Tracker make the same email. Neither page
  keeps its own copy (the test fails one that does). The same file lays out a
  review's long texts (`textHtml`: numbered items, bullets, heading lines,
  bold lead-ins) for the email, the PMS item window (`CaReviewText`) and the
  Tracker panel. It only reads the shape the text already has: it must never
  change, drop or reorder a word, and "Copy into Response" still copies the
  plain text. The Tracker puts the email in Outlook Drafts through Graph
  (`outlookDraft`), with the Microsoft sign-in the PMS made in the same
  browser: it asks for a token silently and never opens a sign-in window, so
  no new redirect address is needed in Azure. With no token it makes the old
  plain-text `mailto` email and says why. The Tracker has no office-drive
  lookup, so its email always offers the SharePoint folder button.
- The firm's design task lists (what each discipline does per phase, and a PM's
  start-up tasks) are rows in `pms_design_tasks`, read by the connector's
  `get_design_tasks` (`designTasks.ts`, `designTasks.test.mjs`; since
  2026-12-29). Do not add a status or a tick box: the user expects nobody to
  keep a checklist. A chat compares the tasks with what is on file and names
  the few gaps, as "nothing found on file", never "not done".
  "Run a Readiness check" on the Schedule tab (each open milestone row) opens
  that chat: the request is `readinessCheck.js` (`readinessCheck.test.mjs`;
  bump `READINESS_CHECK_VERSION` and the `?v=` in `SettyPMS.html` together).
  It stores nothing. The phase is read from the milestone's NAME, never its
  phase code: PMs rename phases and keep the code ("100% CD" sits on DD).
- The packet's steps are timed in the connector's log (`packetTiming.ts`,
  `packetTiming.test.mjs`; since 2026-12-30): `[ca-packet] start <step>` and
  `end <step> <ms> <MB>`, names only, never a file name or text. A worker the
  platform kills ("Memory limit exceeded", "CPU Time exceeded": 256 MB and 2 s
  of CPU) logs nothing itself, so the last `start` with no `end` is the step
  that was running. That day four reviews started at once and three packet
  calls were cut off; each kill came 1 to 3 s after the meaning-search model
  ran. The packet's one embedding therefore runs in its own function,
  `pms-embed` (`embedTextForPacket`; only the service key may call it), and a
  failed call means words only plus a line in `coverage.gaps`, never the
  model in the packet's worker. `CA_PACKET_EMBED=local` (function secret) puts
  it back. `pms-embed` must name the same model as `CA_EMBED_MODEL`. The other
  meaning searches still run the model in the connector's worker.
- `projectThread.openItemsLog` is the project's Open Items & Design
  Assumptions Log (`pickOpenItemsLog`, `openItemsLogStamp`): the newest
  WORKBOOK named like one, read with the same reader as `read_document`. On
  2026-12-23 only about ten projects had one (20 workbooks), all in design, so
  on most construction jobs the section is absent and that is not a gap. Do
  not match Word or PDF files by the word "assumptions": those are calc inputs
  and printed copies. Read-only, like the QA review's Step 1c.
- The submittal review packet also carries `issuedPrecedent`: returns Setty
  issued on OTHER projects for the same spec section, found on the office
  drive by file name (`issuedReturnName`, `pickIssuedReturns` in
  `caReviewPacket.ts`; "<section>-<n>-<rev> Response MMDDYYYY.pdf", about
  55,000 such PDFs on 2026-12-23, most on projects with no log in the PMS).
  Only projects with a live record the caller may see, two per project, the
  first three read (two pages each). It is a lead, never the answer, and the
  note says so: do not have a review copy one, and do not widen it to RFIs by
  file name (an RFI's file name carries no subject).
- Encode Graph paths per segment with `encodeSpPath`, not one
  `encodeURIComponent` over the whole path.

## Drawings the connector could not read

- The drawing tools' answers carry `unreadDrawings` (`withUnreadDrawings`,
  `unreadDrawings.ts`): files and pages the indexer skipped or gave up on, with
  an instruction to tell the person. A new tool that answers from
  `pms_drawing_index_files` / `pms_drawing_text` is wrapped too (the test
  lists them). Keep it INSIDE `withRelatedDrawings` /
  `withDriveFolderProject`, so each project searched names its own. The Overview tab lists the same files (`UnreadDrawingsField`,
  `pms_project_unread_drawings`, migration 20261231190000): one rule, in both.

## Add services (Setty's own fee with the client)

- An add service is one entry in `project.changeOrders`, and its tab is still
  NAMED "Change Orders" (a key: deep links, `tab === "..."`). On screen it reads
  "Add Services" through `TAB_LABELS`; the top-bar page (view key `pendingcos`,
  `PendingCOsView`) is "Add Services" too. Relabel, never rename. The numbers
  stay `CO-n`, and the printed form still says CHANGE ORDER.
- The project tab lists each add service as a card (name, stage, total, fee
  lines, status, notes in full, scope and actions), not a table: a nine-column
  table clipped the name and notes. A star on the Fee section and on the tab
  says the project has open ones (`openCount`: possible, draft, or sent with
  no answer).
- When a billable base-contract milestone reaches 100% the page asks once, in
  the same place the construction cost check is raised
  (`costCheckOnComplete`): did the client ask for anything outside the scope
  since the last deliverable? (`ScopeCheckNotice` on the Schedule and Add
  Services tabs, and a row on the PM's My Projects card.) "Nothing" is kept on
  the milestone (`scopeCheck {at, by, answer}`); the other button opens the
  possible-add-service form. It never creates an add service by itself and is
  not asked again for an answered milestone.
- Construction cost check (`costGrowth` in `addServices.js`): when the newest
  entry of `project.constructionCostLog` is `COST_GROWTH_PCT` (10) or more
  above the figure the fee was set on (the Fee Calculator's
  `manualConstructionCost`, else the first entry of the history), the Schedule
  and Add Services tabs, the PM's My Projects card and the Add Services page
  ask whether our scope grew with it (`CostGrowthNotice`). It is computed, not
  stored, and it only asks: "Flag a possible add service" or "Not an add
  service", and either answer is kept as a lead carrying `costAt`, so the
  question returns only when the cost grows 10% past that. Lump-sum and
  not-to-exceed fees on awarded projects only. The user confirmed the
  10% on 2026-12-29: do not change it without asking.
- The construction cost on the project card, the Construction Costs tab and its
  history is `latestConstructionCost` (`constructionCost.js`): the history's
  newest entry, else what a person entered in the Fee Calculator
  (`feeCalculatorCost`: a typed total, or square footage x a TYPED cost per SF).
  The built-in average per building category is never shown as a cost on record.
  The calculator's figure is the history's "At proposal" line, read live and not
  stored. The RFIs-per-$1M measure leaves the SF figure out (`costForRfiRate`).
- "✨ Scope review: send to Claude" on the Add Services tab opens a Claude chat
  with `scopeReviewPrompt(project)`. Since 2026-12-29 the request covers
  more than added scope items (the user: "as much as possible including
  durations, schedule, other factors that would warrant an add fee"): it
  first writes down what the fee was based on, then compares scope,
  redesign, schedule and duration, counts (submissions, meetings, site
  visits), size and cost growth, and delivery or standards changes. A longer
  schedule or a higher count is flagged only where the scope states the
  figure it was based on. A single RFI or submittal is still never an item;
  a construction period or site-visit count beyond the scope's is. The chat puts what it finds under
  Possible with the connector's `flag_possible_add_service` (rules in
  `addReviewLead`: sources `scope`, `cost-estimate`, `email`, `minutes`,
  `review-comments` only; never the
  same title twice, never one a person dismissed; at most
  `REVIEW_LEADS_OPEN_MAX` (15) open per project; signed-in caller with
  `projects.edit`). Called with only a project it lists what is on record,
  without fees. It never writes `changeOrders`. `record_construction_cost` and
  `save_cost_estimate_review` answer with `possibleAddService` when the cost
  check trips. The connector runs a byte-identical copy of `addServices.js`
  (`addServicesDrift.test.mjs`): `cp addServices.js supabase/functions/pms-mcp/`
  after every change.
- A Claude chat that drafts an add service logs it with the connector's
  `log_add_service_draft` (rule `addDraftFromChat`): a DRAFT entry in
  `changeOrders` with `loggedBy.via = "connector"`, never sent or approved, so
  no contract total or billing milestone moves. It needs `fees.view` and
  `projects.edit`, refuses a title already on the project (a declined one may
  be drafted again), takes the fee only from the caller, and marks the possible
  add service named in `fromPossible` started. Called with only a project it
  lists what is on record. `get_add_service_template` tells the chat to call
  it (`afterDrafting`). With `pmsNumber` it FILLS a draft already on the
  project in place (same id and number, so its lead and own-record link
  stay), and only a draft: a sent, approved or declined one is refused.
  "✨ Create add service in Claude" on a possible add service and "✨ Draft in
  Claude" on a draft's card open the chat with `draftPrompt` (lead: saves
  with `fromPossible`; draft: saves with `pmsNumber`). The chat asks the
  person for the fee and never estimates one. The page shows what was saved
  after a refresh.
- Several possible add services become ONE (since 2026-12-29): a person ticks
  two or more on the SAME project (`AddServiceLeadRows`, none ticked to
  start; at most `COMBINE_LEADS_MAX`, 10) and presses "✨ Create one add
  service in Claude" (`draftPrompt` with `leads`; the chat saves once with
  `fromPossible` + `alsoFromPossible`) or "Start one add service"
  (`startFromLeads`). Every ticked one is marked started and points at the
  one draft, which carries `leadIds`. Nothing combines without the ticks.
  The Add Services page lists them under one heading per project, with "Tick all"
  and the combine buttons in the heading (since 2026-12-30). `CO-n` is the PMS's own count; the number on the
  agreement lives in the title ("ASR 3 - ...").
- The connector's `get_project_billing` (`billingView.ts`) reports add services
  by the page's stages (`stageOf`; `billingView.test.mjs` compares the two): a
  declined one is `declined`, in neither fee total and not in `openOnly`, and
  the open possible ones are listed under `additionalServices.possible`.
  A line with `co.linkedProjectId` carries `ownRecord` (number, name, status of
  that record, and whether its fee is counted nowhere): the handler reads those few
  records by id and names only the ones the caller may see (`ownRecordIds`).
  The connector reads the link both ways from the portfolio read it already
  caches (which carries every project's `changeOrders`), through
  `getProjects()` so a hidden project is never named: `get_project` and
  `get_project_billing` on a record answer `addServiceOf` (the parent project
  and line), and the lists of `flag_possible_add_service` and
  `log_add_service_draft` name a line's `ownRecord`.
- Two more places raise a possible add service, both through
  `flag_possible_add_service` and both only a line under Possible (since
  2026-12-29): `file_meeting_minutes` answers with `possibleAddService`
  (`MINUTES_ADD_SERVICE_ASK`, source `minutes`; not after a `site` meeting)
  and `save_comment_responses` does too (`COMMENTS_ADD_SERVICE_ASK`, source
  `review-comments`; never for a fix to Setty's own error). The words live in
  `addServices.js`; the two skills repeat the steps.
- Add services are a DESIGN matter (the user, 2026-12-28). The contractor's
  change orders are the Construction Changes tab, a different record. Do not
  raise a possible add service from an RFI or submittal review.
- Stages, like the pipeline: possible, draft, sent, then approved or declined.
  Rules in `addServices.js` (`window.AddServices`, `addServices.test.mjs`; bump
  `ADD_SERVICES_VERSION` and the `?v=` in `SettyPMS.html` together).
  A POSSIBLE one is a line in `project.addServiceLeads` ("+ Flag possible add
  service" on the page or the tab): a person presses "Start add service" (a
  draft, never sent or approved) or "Not an add service" (kept on the record
  as dismissed so it is not raised twice). Nothing becomes an add service
  without that press. `co.declined {at, by, reason}` takes one out of the
  pending list; approving clears it. `LEAD_SOURCES`: `manual` and `email` come from a
  person, `cost-estimate` and `scope` from the checks below; `rule` is unused.
- Follow-up reminders: a sent add service is due a follow-up `NUDGE_DAYS` (7)
  after it was sent or last followed up, and overdue past `FOLLOW_UP_DAYS`
  (14); a draft is due to be sent after `DRAFT_STALE_DAYS` (5); a possible one
  is due a decision at once (`dueActions`). My Projects shows them in "Add
  services to act on" (`MyAddServicesCard`) to the project's PM and Deputy
  only, with no fees because everyone opens that page. No email is sent.
- The Add Services page filters by project manager (`pmChoices`, `pmOf`,
  `projectsOfPM`): only PMs with something on the page are offered, the pick is
  kept in the browser (`pmsAddServicesPM`), and the totals follow the filter.
- The page's "Status" button opens a follow-up to the client's PM contacts
  (`followUpEmail`, mailto like the pipeline's check-in) and stamps
  `co.statusCheckSentAt`: it records that the email was opened, not sent.
- Most add services are a line under the parent project, billed under their
  own number with no folders (`co.subNumber`, for example `.01`). One that
  needs its own set-up is a separate project record tied to the parent with
  the Related Projects group. The line can name that record
  (`co.linkedProjectId`, "Own record" on the card; `recordChoices`,
  `setCoRecord`, `linkedRecord` in `addServices.js`): records in the same
  related group or under the same base number are offered, and the record's
  own Add Services tab says which line it is (`parentAddServices`). It is a
  pointer: no fee moves. Since 2026-12-29 a line with its own record is NOT
  added to the parent's contract total (`countsInContract`: approved and not
  linked; the user's choice), because the record carries the fee. Every
  contract total asks that one rule: `coCountsInContract` in `SettyPMS.html`
  (the test counts the call sites), `approvedFee` in the connector's billing
  view (linked ones are summed apart as `approvedOnOwnRecordFee`) and the
  SETTYfy feed (`contractValuePMS`; the feed is deployed on its own, so it
  repeats the rule between two `contract-rule` marks and `addServices.test.mjs`
  runs that copy against `countsInContract`). Until 2026-12-29 the feed also
  counted drafts, sent and declined ones. A new total must use it too. The rule never reads the other
  record, so a linked line whose record carries NO fee is counted nowhere:
  the card and the page say so (`linkedFeeNote`, kind `nowhere`).
  The Add Services page shows the same link and warning under the number
  (`ownRecord` in `PendingCOsView`).

## Fee lock and billing milestones

- An invoice points at its billing milestone by id (`invoice.milestoneId`), and
  "invoiced so far" on a phase is the sum of the invoices with that id. Locking
  the fee schedule (`doLock`) goes through `feeLockMilestones`
  (`feeLockKeepsMilestones.test.mjs`), which KEEPS a phase's existing milestone
  (id, percent, notes, dates, pin) and only updates its name and fee. Until
  2026-12-29 every lock made new milestones at 0%, so an unlock and re-lock cut
  the invoices loose and the phases were billed again (67 invoices dated
  2026-07-16; 39 repeats removed and 56 invoices re-tied by SQL that day).
  Never replace a billable milestone that has an invoice or progress; change
  it in place.
- The same holds for an add service: every edit on its card goes through
  `addServiceMilestones` (`addServiceKeepsBilling.test.mjs`), which finds each
  fee line's milestone and changes it in place. Until 2026-12-30 an edit to a
  note replaced any milestone with no `coMilestoneId` (124 billed ones on 78
  projects, many entered by SQL). Unticking "Approved" keeps billed lines.
  Entering one by SQL: set `coMilestoneId` to the line's id in
  `changeOrders[].milestones`.

## Term contracts (the list, and pursuits that are for one)

- A term contract (IDIQ, on-call, master agreement) is one entry in
  `pms_meta.data.termContracts`, not a project; the jobs under it are projects
  with `isTaskOrder` and `taskOrderTermContractId`. On 2026-12-28 about 80
  that had been logged as empty project records by the bulk drive import were
  moved to the list (Setty number kept in the entry's notes). Do not create a
  project record to stand for a contract.
- Search, the expiry filter and "expiring soon" (90 days, `SOON_DAYS`) are
  rules in `termContractPursuit.js` (`matches`, `expiry`, `inExpiryFilter`,
  `expiringSoon`), used by the Term Contracts page and the dashboard's card
  (`TermContractsDashCard`). An entry with no `expirationDate` is "no end
  date": "Hide expired" keeps it, and nothing guesses a date for it (96 of 112
  had none on 2026-12-29).
- The Term Contracts page has the project list's region selector. An entry's
  region is its own `region`, else the regions (`project.team`) of its task
  orders (`termContractRegions`). Edit and New open in the page's `Modal`.
- Who an entry is with (since 2026-12-29): `settyRole` is "prime" (direct with
  the agency) or "sub" (under another prime). `client` is always the firm our
  contract is with: the agency when we are prime, the prime when we are a sub,
  and then `agency` holds the agency. Rules in `termContractPursuit.js`
  (`parties`, `withRole`) and, for the connector, `termContractParties`. An
  entry with no role was saved before this: show its client unlabelled, do not
  guess.
- The page groups contracts by agency (`agencyGroups`; the pick is kept in the
  browser, `pmsTermContractGroup`). The agency is `agency` for a sub, `client`
  for a prime; with no role set, `client` counts only if the company directory
  types it "Agency". Anything else goes under "Agency not set", never guessed
  from the title. Two spellings meet through the directory's other names.
- Hourly rates of a term contract: `rateLists` on the entry, one list per start
  date (`termContractRates.js`, `termContractRates.test.mjs`; bump
  `TERM_CONTRACT_RATES_VERSION` and the `?v=` together). An escalation is a NEW
  list made by a person ("Add escalation"); the old one stays, and nothing
  raises a rate by itself. A task order READS its contract's list in force
  today, awarded or not (the user's choice, 2026-12-29), so do not copy the
  list into the project. What does not move: `project.ratesOwn`, and a
  finalized proposal, which prints the rates it was finalized with. Every page
  use goes through `projectRates(project, proposal)`; `contractRateSchedule`
  stays the record at award. Rates show only with `fees.view`. The connector's
  `get_project_billing` still returns `project.hourlyRates` and does not know
  about the contract's list yet.
- Contract extractor reviews (since 2026-12-29) open in a pop-up
  (`ContractReviewModal`) on a project's Contract tab and on a term contract;
  no OneNote page is written any more, and links to the old pages stay in the
  "Contract reviews" list. Rules in `contractReview.js`
  (`contractReview.test.mjs`; loaded by `SettyPMS.html` AND
  `ContractExtractor.html`: bump `CONTRACT_REVIEW_VERSION` and both `?v=`).
  The review is drawn in a sandboxed frame because its text comes out of
  someone else's PDF: do not put it in the page with `innerHTML`.
  Hourly rates found in the PDFs (`findRates`) are only offered: a person
  checks them and presses the button (a new unsaved rate list on a term
  contract; `hourlyRates`, plus `contractRateSchedule` once awarded, on a
  project). Never apply them by themselves: a contract often prints pay rates
  that need its multiplier. Rates printed in two columns are split into one row
  each (`crSplit`); a title with an amount still inside it is never offered.
  People named in the files (`findContacts`: an email address with a name that
  fits it, "Attn:", the signature block; never Setty staff) are offered ticked.
  On a press they go to the project's Directory (or the term contract's
  contacts, kept when it is saved) AND to their firm in the company directory;
  the firm is guessed from the email domain (`firmFor`), and a person with no
  firm picked goes to the record only.
  A contract and its attachments are dropped together and make one review
  (`merge`): an attachment fills only what the contract leaves blank, never the
  contract date, and an insurance certificate, prime agreement, rate sheet or
  proposal fills no field. A different date or number is reported (`differs`),
  not applied. On "Apply and Save" the PMS saves every file in the record's
  Contract Folder (`fileContractFiles`) and a `Contract files <date>.md` saying
  what each one is; nothing there is ever replaced. No folder set: nothing is
  saved and the pop-up says so. "Create Contract Folder" uses the region's
  contract library (`contractSpDrive`, "Regional sites").
- While a term contract is being PURSUED it is an ordinary pipeline record,
  marked `project.termContractPursuit` (a tick box on the Overview tab; the
  user took the button off the pipeline board on 2026-12-29). Rules in `termContractPursuit.js`
  (`window.TermContractPursuit`, `termContractPursuit.test.mjs`; bump
  `TERM_CONTRACT_PURSUIT_VERSION` and the `?v=` in `SettyPMS.html` together).
  The Term Contracts page lists marked pursuits under "Being pursued" with
  their award status; that list is read from the projects and stores nothing.
  On award a person is offered "Move to Term Contracts" (`moveToTermContracts`,
  the only caller of `entryFromPursuit`): it makes the entry
  (`fromProjectId`) and archives the pursuit record, which keeps its emails.
  The entry's Points of Contact (`contacts`, edited in the entry's form with
  `POCSection`) start as the pursuit's `projectContacts`, each person once
  (`contactsFromPursuit`). The connector's `list_term_contracts` returns them
  and matches its `query` on a contact's name or email
  (`termContractShape.ts`, `termContractShape.test.mjs`).
  Nothing moves without that press (the user's choice, 2026-12-28).
- `pms_meta` is saved whole with no version check: a PMS tab left open from
  before a change to the list can overwrite it on its next save.

## Staff photos

- A staff record holds only `photoPath`; the picture is a 256px JPEG in the
  public `staff-photos` Storage bucket (uploads need `projects.edit`). Never
  store an image in the record: `pms_meta.data.staff` is one JSON document with
  every person in it.
- Show a person with `<StaffAvatar person={...} />`. Team rows have no
  `photoPath`; the avatar finds the directory entry by email, then name
  (`staffPhotos.test.mjs`).
- "Import photos from Microsoft 365" (Staff tab) reads Outlook/Teams profile
  pictures through Graph with `User.ReadBasic.All`, requested only when the
  button is pressed (not in `GRAPH_SCOPES`). It fills people with no photo and
  never replaces one; the Outlook add-in shows the same photos.

## Debugging "it still doesn't work"

- Check production actually deployed (`main` → GitHub Pages; see the
  "pages build and deployment" run in Actions) and then check the
  data: `pms_projects.project` (jsonb) and `pms_projects_history` show what
  the client really saved. No new field written after a deploy usually means
  the client is still running the old cached build (rule 1 above).
- `pms_projects_history` keeps every save for 30 days. Older than that the
  nightly `pms-history-thin` job keeps one copy per project per day (the first
  of the day, plus every DELETE row), so save-by-save detail is gone after a
  month. `select public.pms_projects_history_thin(30, true)` is a dry run.
  A row holds the project as it was BEFORE a save; `changed_by` is who made
  that save (email from the sign-in token, `service_role` for the connector,
  a database role for SQL; null before 2026-12-01).
  `pms-cron-log-prune` keeps 14 days of `cron.job_run_details`.
- `pms_projects.project_number` is a generated column (the trimmed
  `project->>'projectNumber'`, null when blank): use it in SQL and joins, never
  write it. Two ACTIVE projects cannot share a number, compared without case
  (unique index `pms_projects_project_number_live_uniq`; archived records are
  exempt, which is how a merged duplicate keeps its number). The Project
  Number field and the New Project dialog check first; `saveProjectV2` turns
  the database's refusal into a readable message.
- A filed email is one row in `pms_project_emails`; that is its only record.
  The project document has no `emails` list since 2026-12-01: a trigger
  (`pms_projects_slim_email_bodies`) removes the key from every save, so an
  old Outlook pane cannot put it back. Do not add code that reads or writes
  `project.emails`. The old lists are in
  `backups.pms_projects_inline_emails_20261201`.
  A project with filed emails cannot be deleted (foreign key
  `pms_project_emails_project_id_fkey`, ON DELETE RESTRICT, NOT VALID because
  three April emails already point at deleted projects). The PMS save loop
  keeps a refused project and tells the user (`isProjectDeleteRefused`).
  `attachment_names` leaves out email-signature pictures (`image001.png`,
  `image.png`, `Outlook-xxxxxxxx.png`): the Outlook pane skips them
  (`SIGNATURE_IMAGE_NAME_RE`) and migration 20261202100000 removed the ones
  stored before (old values in
  `backups.pms_project_emails_attachment_names_20261202`).
- Supabase edge logs show the browser's PostgREST calls; the connector logs
  are under `function_edge_logs`.
- Scheduled jobs: `pms-cron-alert` (pg_cron, every 15 min) calls
  `pms-user-emails/cron-alert`, which emails `CRON_ALERT_TO` when a job's last
  run failed, the nightly backup is stale, or background calls fail in bulk
  (`public.pms_cron_problems()`; one email per problem per 20 h, remembered in
  `pms_cron_alerts`). An admin call to `/cron-alert?dryRun=1` shows what it
  sees and sends nothing. pg_cron marks an HTTP job "succeeded" once the call
  is queued, so a job's own status says nothing about the function's answer.
- Off-site backup: the "Off-site backup" workflow (`.github/workflows/backup.yml`,
  nightly 08:41 UTC) runs `.github/scripts/backup.sh`: `pg_dump` of `public`
  plus monthly CSV files of emails and project history. Since 2026-12-21 each
  file is gpg-encrypted with the `BACKUP_PASSPHRASE` repo secret and uploaded
  to the private Cloudflare R2 bucket `setty-pms-backups` (`backup-r2.sh`,
  `BACKUP_TARGET=r2`; it also prunes old copies and has `fetch` for a restore).
  The older SharePoint route through pms-mcp `/admin/backup/*`
  (`BACKUP_TARGET=sharepoint`, `backupExport.ts`) is still there but never
  completed a run: the connector's Sites.Selected grant is read-only.
  Runs are logged in `pms_backup_runs`; a missing night alerts as
  `backup-offsite-stale`, and so does an empty table in production (a run that
  cannot reach the database cannot record itself: from 2026-11-22 to 11-29
  every run failed on a missing `SUPABASE_DB_URL` repo secret, silently). Restore: `docs/RESTORE.md` and
  `.github/scripts/restore.sh` (refuses a non-empty database). The "Restore
  test" workflow (`restore-test.yml`, by hand or the 5th of each month) restores
  the newest backup into a throwaway database inside the run and compares row
  counts with production; a change to `restore.sh` or `backup-r2.sh` runs it on
  the PR. A new big table
  with rebuildable data belongs in the `--exclude-table-data` list.
- "The Outlook pane is slow / hung": read `pms_addin_telemetry` (one row per
  pane save: `total_ms`, `steps`, per-request `calls`). The migration that
  creates it carries the two queries worth running first.

## Timesheet hours (sent by SETTYfy, or loaded from its export)

- SETTYfy can push hours to `POST /pms-billing-feed/v1/pms/timesheet-hours`
  (same bearer token as the billing feed, `pms_integration_secrets`
  'settyfy_feed'). The body is `{ from?, to?, entries: [...] }`;
  `timesheetFeed.js` in the function's folder reads it (`timesheetFeed.test.mjs`
  at the repo root) and refuses the whole post if one entry is wrong. With
  `from`/`to` the post replaces that whole period, so an entry deleted in
  SETTYfy goes away; `?dryRun=1` writes nothing; GET lists the last loads. As
  of 2026-12-21 SETTYfy has not started sending.
- The other way in: SETTYfy has no API of its own for timesheets. An admin uploads its
  export (CSV or Excel, one row per entry) on the Admin console's Integration
  tab. `timesheetImport.js` (`timesheetImport.test.mjs`) finds the columns by
  header name, so a new export layout usually needs only a name added to its
  `FIELDS` lists. The page previews the file and writes nothing until "Load".
- `pms_timesheet_load(rows, file_name, from, to)` (a PMS admin or the service
  role) puts a whole file or post in or none of it and
  records the load in `pms_timesheet_loads`. `pms_timesheet_hours` holds one
  row per project number, date, person and SOV line; loading a period again
  REPLACES those hours, never adds to them. Without `from`/`to` an entry
  deleted in SETTYfy stays until its period is deleted here and reloaded.
- Both tables are admin-only (hours by named person). `project_number` is
  stored upper case and is not a foreign key: SETTYfy has projects the PMS
  does not. No PMS page reads the hours yet.

## RFI / submittal intake from portal emails

- Two automatic syncs exist. The one to keep is the connector's
  `POST /pms-mcp/admin/ca-items-intake` (pg_cron `pms-ca-items-intake`, every
  15 minutes; `caIntake.js` + `caIntakeRun.ts`; README "Portal email intake").
  It is a dry run until the `CA_INTAKE_LIVE=1` function secret is set, and was
  still a dry run on 2026-12-14 until that evening, when production was set to
  `CA_INTAKE_LIVE=updates`. The older `rfi-submittal-autosync` edge function
  (its own cruder parsers) lost its nightly schedule the same day (migration
  20261214130000); it is still deployed but nothing calls it.
- `PortalIntake.html` is the read-only status page for the connector intake:
  it calls the route with `{"dryRun":true}` (admins only), lists items a sync
  already added from `pms_ca_items.raw`, and shows which portal each CA project
  reads (`project.caPortal.platform`). Since 2026-12-14 it is also the queue
  for NEW items: the page asks the route for `{"dryRun":true,"queue":true}`
  and an admin presses "Add to log" (`{"action":"accept"}`) or "Not ours"
  (`"dismiss"`, remembered in `project.caPortalDismissed`; `"restore"` undoes
  it). `CA_INTAKE_LIVE=updates` makes the 15-minute job write only status
  updates on logged items and leave new items for that queue; `=1` still adds
  everything unattended. Editing an item belongs to the Tracker
  (`RFISubmittalSync_Preview.html`).
- The unattended intake logs only submittals in Setty's scope
  (`isOtherTradeSubmittal` in `caIntake.js`: spec divisions 01, 21, 22, 23, 25,
  26, 27, 28; no division known = only a confident Architectural / Structural /
  Civil guess is left out). Others are counted in `skipped.otherTrade`. RFIs
  are not filtered, and the Tracker's manual import still offers every trade.
  `caIntake.js` exists twice (repo root and `supabase/functions/pms-mcp/`) and
  the two must be byte-identical (`caIntakeDrift.test.mjs`).
- A Claude fallback for emails the rules cannot read was built against the
  OLD nightly function and not merged (closed PR #710). If the connector
  intake's rules miss too much, port that idea to `caIntake.js`.

## The review loop, read off the record (since 2026-12-31)

- The Admin console's first tab is "Telemetry" (key `reviewloop`, do not
  rename it), in five sections (`TELEMETRY_VIEWS`): Overview (headline numbers
  and "Needs a look"), RFI & submittal reviews, Claude usage, Outlook & filing
  (the add-in's actions and the Filing Log) and People (Sign-ins). Filing Log
  and Sign-ins are no longer tabs of their own. Every read is made once per
  period and fails on its own; a new measure goes in the section it belongs to,
  with its explanation folded under a `<details>`. The usage card's 7-day
  totals come from `pms_mcp_audit_summary` (migration 20261231180000): never
  add them up from fetched rows, the API returns at most 1,000.

- Every stage of a Claude review already stamps the item: `aiReviewStarted`,
  `aiReview.at`, `assignEmailed`, `answerReady`, the dates. So timing and
  "where did it stop" are READ from `pms_ca_items`, never logged somewhere
  else: `pms_ca_review_loops(days)` (migration 20261231100000, SECURITY
  INVOKER, 150 ms) and the rules in `caReviewLoops.js`
  (`caReviewLoops.test.mjs`; bump `CA_REVIEW_LOOPS_VERSION` and the `?v=` in
  `SettyAdmin.html` together). The Admin console's "Review loop" tab shows
  the medians and the open loops (started and never saved; saved and not
  sent; with the reviewer; response written or handed to CA and still open).
  Do not add a table of review runs: a second record has to be reconciled
  with the log, which is what the PMS exists to avoid. On 2026-12-31, 111
  reviews had a start and a save: median 6 minutes, 9 in 10 within 16.
- There is no cost per review to show: reviews run in a chat on a seat. The
  nearest measure is the connector's own call log, `pms_mcp_telemetry` (one
  row per tool call since 2026-08, written in the background by the tool
  wrapper). Since 2026-12-31 a row also carries `result_chars` and
  `result_images` (`answerSize.ts`, `answerSize.test.mjs`; migration
  20261231110000 has the two queries): the size of the answer, numbers only.
  A chat re-reads every earlier answer on each step, so calls x size is the
  cost; that day a review made about 42 calls (median). Do not add a SECOND
  write per call, and never store an answer's text there.
  The tab's "What a review uses" card turns that into a rough range
  (`pms_ca_review_usage`, migration 20261231120000; `USAGE`, `usageOf`,
  `usageReport` in `caReviewLoops.js`): calls per review, tokens, and what the
  same work would cost at API list prices, low (Sonnet, skill only) to high
  (Opus, every tool description too). Every figure in `USAGE` is an
  assumption shown on the card, with the date of the prices: update them
  there, never in the page. It is not a bill. A review whose window overlaps
  another on the same project is left out (calls are matched by project and
  time), and one with an unsized call is counted but not priced.
  "Connector calls by tool" on the same tab (`pms_mcp_tool_usage`, migration
  20261231130000; `toolReport`, `toolFlags`, `TOOL_LIMITS`) lists every tool:
  calls, answer size, time, failed, empty and asked twice. It returns counts
  only: do not add a person, a project or a question's text to it.
  Its "Rough cost" column (`toolCost`) is one typical answer read once and
  then again on later steps (`rereadStepsLow` 10, `rereadStepsHigh` 40 in
  `USAGE`), low to high, and that range times the period's calls.
  "Rough cost per day and per month" (`pms_mcp_usage_daily`, migration
  20261231160000; `dailyReport`, `groupCost`, `usageMarkers`) is the whole
  connector and each kind of work in `WORK`, low to high, at the same list
  prices. The log does not say which chat a call came from: a call is filed
  under the skill whose own tool the same person last used in that sitting
  (no gap over 30 minutes), and an answer is counted as read again on at
  most `rereadStepsLow` / `rereadStepsHigh` later calls. Do not drop that
  cap or split sittings by project: one person's day read as a single chat
  of 2,400 calls, and most of a review's calls carry no project number. The
  second row leaves out the ONE person with the most calls (81% of them on
  2026-12-31, the person who builds the PMS); the function marks those calls
  `heaviest` and never says who. It is not a bill: the office runs on seats.
  "Skills and Claude work" above it reads the same rows (`WORK`,
  `UNSEEN_SKILLS`, `skillReport`): the connector is never told which skill a
  chat loaded, so a skill is counted by the tool only it uses. A new skill
  with its own save tool gets a line in `WORK`; one without goes in
  `UNSEEN_SKILLS`, never guessed from shared tools.
  "Outlook add-in" below them is the pane's own log by action
  (`pms_addin_usage`, migration 20261231140000; `ADDIN_OPS`, `addinReport`):
  times, people, failed, partly done. A new `operation` the pane records gets
  a label in `ADDIN_OPS`; without one it shows under its own name.
- Check 6 of `pms_cron_problems()` emails `CRON_ALERT_TO` when three or more
  reviews started in a day and never saved (key `ca-reviews-stalled`). One
  abandoned chat is normal and is only on the tab.
- The PMS does not see a send on a Procore or Newforma job, so "response
  written, still open" can be an item that went out and was never closed.

## Resubmittals (since 2026-12-30)

- A submittal with `resubNumber` > 0 gets `project.resubmittalDueDays` (default
  5) working days: the portal intake, the Outlook pane and the PMS item window
  (which only OFFERS the date; a due date may be one agreed with the owner).
  `addWD` does not skip holidays.
- The review packet's `resubmittal` block names the earlier rounds, including
  ones on Related Projects, matched by spec section + sequence
  (`caSpecSeqKeys`), because a portal row can be "SUB-203" with the spec number
  in its subject. The review lists each earlier comment as addressed or not.

## "Answer ready" email to the CA group

- "Answer ready - hand to CA" (PMS item window) and "Ready to issue" (Tracker)
  set `answerReady {at, by}` on the item. Since 2026-12-23 two triggers on
  `pms_ca_items` (`pms_answer_ready_notify()`, pg_net; migration
  20261223100000) call `pms-user-emails/answer-ready-notify`, which emails
  settyca@setty.com once per hand-off (`pms_answer_ready_notices`; its `error`
  column says why one did not send). The pages send nothing themselves.
- Rules are in `answerReadyNotice.ts` (`answerReadyNotice.test.mjs`): open
  items only, a hand-off older than 24 h is ignored, at most
  `READY_NOTICE_DAILY_MAX` (30) in 24 h because the Resend free plan allows
  100 emails a day for everything the PMS sends.
- Off switch or another address: the `ANSWER_READY_TO` function secret ("off",
  or a comma list). An admin call with `?dryRun=1` and
  `{"project_row_id","item_type","item_id"}` previews one and sends nothing.

## Milestone dates and the connector's own entries (NY)

- In the NY office a milestone date is real only when it is synced to the NYC
  Shared Calendar (`calendarEventId`); any other date is a placeholder until
  the schedule comes in (the user, 2026-12-30). The connector never calls a
  placeholder overdue: `scheduleDates.ts`, `list_placeholder_dates`.
  The Team Dashboard uses the same rule (`isPlaceholderDate`,
  `dashPlaceholder.test.mjs`): a "Placeholder" tag in place of red, and a
  "Waiting on schedule (NY)" choice in the Due filter. A construction phase
  (CA, told by the milestone's NAME) with no confirmed date is tagged "Get
  construction schedule" instead, at any distance: the PM has to get one and
  confirm it (the user, 2026-12-30). `needsConstructionSchedule` exists in the
  page and in `scheduleDates.ts`; the test compares them.
- `sync_milestones_to_calendar` (`calendarSync.ts`) moves NY milestone dates,
  billable too, to match that calendar (the user, 2026-12-30). It stores
  `calendarMatch`, not an event id: Outlook search ids are not the ids the page
  looks events up by, and a wrong one reads as "removed in Outlook".
- `sync_milestones_to_calendar` refuses an ON-HOLD project unless `allowOnHold`
  is passed: on-hold dates are stale on purpose (the user, 2026-12-30).
  `list_calendar_milestones` is the read-only list of on-calendar milestones.
- `list_unlogged_outgoing` compares last week's Outgoing folders (SharePoint and
  the N: drive, through `pms_documents`) with the milestones, NY projects only.
- `list_unlogged_site_photos` (`sitePhotoFolders.ts`) does the same for site
  visit photos saved on the drive in a folder named by date and initials. The
  file index holds no pictures, so the drive walk keeps one row per DATED
  picture folder in `pms_drive_photo_folders`. It never logs a visit itself.
  Its `folder_id` column came in its own migration (20261230120000): never
  edit a migration file that has merged, even minutes ago. Add a new file.
- A milestone the connector logs from a drive folder keeps it as
  `sourceFolder {label, drive, path}` (`log_completed_milestones` `folderId`,
  checked by `docLinksForProject`). `MilestoneFolderLink` in `SettyPMS.html`
  opens it through drive-browse. Never render it any other way.
- What the connector adds, renames, completes or moves carries `loggedBy`,
  `renamedBy`, `completedBy` or `dateSyncedBy`. The
  Monday "Your week ahead" email lists the past 7 days of them to the project's
  PM (`connectorLog.ts`, `connectorLog.test.mjs`), NY projects only.

## End-of-day "high risk" email to the PM

- Once a day (pg_cron `pms-high-risk-digest`, 22:07 UTC = 5:07 pm New York in
  winter, 6:07 pm in summer; migration 20261228100000)
  `pms-user-emails/high-risk-digest` sends each project manager ONE email
  listing the open RFIs and submittals whose saved Claude review is CRITICAL
  or HIGH (`DIGEST_LEVELS`; the two `loud` levels of the pages)
  and not yet announced (`pms_high_risk_notices`, once per review time; its
  `error` column says why one did not send). The user asked for one email at
  the end of the day, not one per item: do not make it instant.
- A level exists only after a review is saved, so the email follows the
  review, not the moment an item is logged. It reads the saved level; it
  rates nothing.
- Rules are in `highRiskDigest.ts` (`highRiskDigest.test.mjs`): the PM is the
  team member whose role is "Project Manager" (own email, else the staff
  directory by name; deputies are not included), a project with no PM address
  goes to settyca@setty.com, a review older than 48 h is ignored, at most
  `HIGH_RISK_MAX_EMAILS` (20) a run because of the 100-a-day Resend limit.
- Off switch or another fallback address: the `HIGH_RISK_DIGEST_TO` function
  secret ("off", or a comma list). An admin call with `?dryRun=1` shows who
  would get what and sends nothing.

## "Emailed to the reviewers" mark

- `item.assignEmailed {at, by, to}` is written after "Assign to the team" makes
  the Outlook draft (PMS item window, Tracker, Outlook pane). The PMS cannot
  see Send; it records that the email was made.
- Since 2026-12-23 the PMS page also keeps the mark in the browser
  (`pmsAssignMarkPending:<project id>`, helpers `caPendingMark*`,
  `assignMarkKept.test.mjs`) until `saveProjectV2` saves a project that carries
  it. An item loaded without it shows "You made this assignment email ..., but
  the PMS did not save that" with a "Mark as emailed" button, and the list
  shows "Emailed ..., not saved" in place of the Email reviewer button. Nothing
  is restored without that press. It is per browser: another computer does not
  know. That day four emails went out while the database refused saves.

## Claude's read of an email's attachments

- The Outlook pane's "Have Claude read the attachments" (saved-email card,
  awarded projects) ends with the chat calling the connector's
  `save_email_read`, which stores the read in `pms_email_reads` (migration
  20261227130000; `emailRead.ts`). The pane then writes it into the email's
  SharePoint folder as "Claude read - <date>.md" with the person's own access
  and marks the row filed (it may write only the four `filed_*` columns).
- Do not point this back at `upload_document`: the connector's SharePoint
  consent is read-only in production (Graph 403 on 2026-12-27). A connector
  feature that needs a file in SharePoint saves to the database and lets a
  page write the file.

## OneNote (the connector reads the file, not the API)

- Graph's OneNote API refuses the connector's app-only token, so pms-mcp reads
  a section's `.one` FILE from SharePoint (`oneNoteSection.ts`; README "OneNote
  sections"). `search_notes` lists a project's sections, `read_document` returns
  their pages. Notes saved in the PMS Notes tab are a separate thing
  (`project.notes[]`).
- The parser's tests build their own section bytes. Never commit a real `.one`
  file: notebooks hold privileged correspondence.

## Outlook .msg files (the connector reads them)

- `read_document` reads an email saved out of Outlook (`msgFile.ts`; README
  "Outlook emails"): the message as text, and each attachment under its own id
  (`<email id>#msg:<name>`), which travels the same route as a file inside a
  zip (`parseZipMemberId` returns `kind: "msg"`; `zipMemberBytes` takes it out).
  Pictures pasted into the body all come back as images after the text (up to
  20 per call, tiny icons left out), and any picture in the email opens by its id.
- The tests build their own files. Never commit a real `.msg`: project
  correspondence.

## Skills (`.claude/skills/`)

- A skill's `description` may be at most 1,024 characters, or Claude's skill
  upload refuses it (`skillDescriptions.test.mjs`).
- The QA review skill is `pms-checker` ("PMS Checker"; `qa-coordination-review`
  until 2026-12-30). Its description says to use it ONLY when a request names
  the PMS Checker or comes from the PMS "Run QA Review" button, which names
  it. Do not widen it back to any "QA review" request: other people at Setty
  run their own QA process (the user, 2026-12-30), and a broad description
  made Claude load this skill in place of theirs. The PMS tab and button keep
  their "QA" labels.

## Git / PR conventions

- Merge commits (no squash) into `main`; PR titles are short imperative
  summaries of the change.
- Keep PRs to one concern; a version bump rides with the JSX change it
  belongs to.

## Proposal pipeline (Word export + AI drafting)

- `setty-docx.js` renders the proposal .docx from the SharePoint tokenized
  template and REPAIRS template defects at render time (numbering restarts,
  heading spacing, stale office address/FPID, fee fill, trailing blank
  pages). Its contract lives in `setty-docx.proposal.test.mjs` — a
  self-contained fixture reproducing the real template's structures
  (split runs, pPr paragraph-mark rPr, CRLF-era quirks). Run it on any
  change; extend the fixture when a new template structure bites.
- Word paragraph properties are ORDER-SENSITIVE inside `<w:pPr>`: insert via
  `withPPr`/`pPrInsert`, never by appending before `</w:pPr>` (elements after
  the paragraph-mark `<w:rPr>` are silently ignored by Word).
- Template text is fragmented across runs (rsid splits): replace values via
  `replaceInParagraph` (character-stream mapping), never by writing into
  runs by position.
- Scope boxes hold stamped clause HTML with `data-clause`, `data-discipline`,
  `data-phase` and prime tags; filters re-run at BOTH stamp time and Word
  export (`assembleProposalDocx`), so toggling disciplines/phases after
  import still adjusts the document.
- The drafting rules live in TWO places that must stay in sync:
  `buildClaudeDraftPrompt` (SettyPMS.html) and
  `supabase/functions/proposal-draft/index.ts`.
- Facts the draft reads from the RFP for the project record (`draft.project`:
  address, area, category, type, construction cost, and since 2026-12-22
  owner, prime, client, `rfpReference`, `rfpDate`, `proposalDueDate`, `anticipatedStartDate`,
  `scheduleDates`) are offered as tick boxes in the import preview
  (`buildRecordFields`); nothing is written unticked. A start date goes through
  `projectWithRebuiltSchedule`, never as a bare field. A firm not in the
  company directory starts unticked. `scheduleDates` land in the Internal
  Notes box; one that names the `phase` it ends is offered as a pin on that
  phase's end (`projectWithSyncedPhaseEnd`), only before the fee schedule is
  locked. `buildSchedule` keeps a pinned end (`endDateManual`). `proposalRecordFacts.test.mjs` fails if the two prompts differ.
- Step 1 of every proposal is "Set up from the request" (since 2026-12-27),
  fee or no fee: the request email and its attachments are filed to the
  project, Claude reads them and STAGES the facts on `project.rfpIntake`
  (connector tool `save_proposal_intake`, or the same JSON pasted), and a
  person ticks them in `ProposalIntakePanel` (Scope page) and presses Apply.
  The tool sets no record field; Apply is the only path to the record, through
  the same `buildRecordFields` / `applyRecordFields` as the draft import. The
  read also carries contacts (project directory, Proposal Contact),
  disciplines, phases (only DROPPED, only on a project still on the untouched
  default phases), fee type, the prime's project number, submission
  requirements and open questions. `project.proposalFeeRequested = "no"` is
  the RFQ case: the Fee step reads "not asked for yet". The field rules and the
  prompt live in `proposalIntake.js` (`proposalIntake.test.mjs`); the connector
  runs a byte-identical copy (`proposalIntakeDrift.test.mjs`). Bump
  `PROPOSAL_INTAKE_VERSION` and the `?v=` in `SettyPMS.html` together.
  The read stays on the record after award: `ScopeReference` shows it under
  "From the request" (`RequestReadFlags`, `RequestReadDetails`, both read-only
  and shared with the step 1 panel). A request that states no construction
  budget is a red flag (`intakeRedFlags`), shown in both places until the
  record carries a construction cost; the prompt tells Claude to make it the
  first open question, never to estimate one.
- The Marketing Suite's pipeline table (`SettyMarketing.html`) shows each
  pursuit's proposal step and the request read's flags (`pursuitStage.js`,
  `pursuitStage.test.mjs`; a plain `<script src>`, bump `PURSUIT_STAGE_VERSION`
  and the `?v=` together). It stores nothing and must never select
  `scopeContent` (up to 240 KB a pursuit): "has a scope" is a second, id-only
  query. Its red flag is `intakeRedFlags`' rule; the test compares the two.
  The same table shows the proposal contact (not the PM) and, on a submitted
  proposal, the PMS pipeline board's "Status" check-in: `statusCheckEmail.js`
  is a copy of `buildStatusCheckEmail` / `buildStatusCheckMailto` in
  `SettyPMS.html` (`statusCheckEmail.test.mjs` fails if they differ; change
  both, and bump `STATUS_CHECK_EMAIL_VERSION` with the `?v=`). A press records
  `project.statusCheckSentAt` through `pms_mark_status_check` (migration
  20261227120000, SECURITY INVOKER so the table's own edit rule applies).
  The page has a light theme like `Newsletter.html` (`pms-theme`).
- One job pursued with more than one prime is one pursuit record PER prime,
  tied by `project.pursuitGroup` (since 2026-12-27). "＋ Prime" on the PMS
  pipeline board, "＋ Add another prime" on a pursuit's Overview (Contracting
  chain) and "＋ Prime" on the Marketing Suite's pipeline (a link to
  `#project:<id>:addprime`, so the copy is always made in the PMS) open
  `AddPrimeDialog`. The copy rule is `copyPursuitForPrime` in
  `pursuitPrimes.js` (`pursuitPrimes.test.mjs`; a plain `<script src>`, bump
  `PURSUIT_PRIMES_VERSION` and the `?v=` in both pages together): a WHITELIST
  of facts about the job plus, when ticked, the scope text. The first prime's
  contacts, project number, fee, proposal status, folders, notes and emails
  never travel, and a field added to the PMS later stays behind unless it is
  added to that list. Do NOT use `relatedGroup` for this: the connector
  searches a related group's emails and files together, and one prime's
  teaming email must not surface in another prime's proposal. The pipeline
  totals count a linked job ONCE (`pursuitValueTotals`: the group's highest
  fee, and its highest fee x probability, since only one prime can win), on
  the PMS pipeline board and the Marketing Suite; each row still shows its
  own fee. When one of them is awarded (any save that takes a pursuit
  out of the pipeline statuses, caught in `updateProject`), `ClosePrimesDialog`
  offers to close the others as Lost with the reason "Won with another
  prime" (`pursuitClosedForAward`); nothing closes without the press. That
  reason is not a loss: `pursuitWonElsewhere` keeps its fee out of "Fee value
  lost".
- The Outlook pane can create a pursuit ("New opportunity" in setty-pms-addin).
  Its record carries `createdVia: "outlook"` and an empty `phases`;
  `withOutlookPursuitDefaults` (SettyPMS.html) fills the default schedule and
  any missing `newProject()` field on load. A field added to `newProject()`
  that other code reads without a guard also belongs in the pane's
  `newOpportunityRecord`.
- Company names: compare them with `sameCompany` / `findCompanyByName`
  (SettyPMS.html), never letter for letter. "&" and "+" read as "and", and
  punctuation and legal suffixes are ignored. A directory company can carry
  `legalName` and `aka` (a list, e.g. "SCA"); `companyOtherNames` returns
  both, the directory form edits them, and the directory search, the company
  typeahead and the New Project firm list search them. A project stores the
  directory name, not the AKA.
  The connector reads them through `companyNames.js` (pms-mcp): search_companies
  and find_contact match a firm by legal name or AKA, and search_projects
  reads every directory name of a project's owner, prime and client
  (`companyAliasLookup`, projectSearch.ts). A company named in a project
  search is matched as one phrase first (`companyPhrases`), then word by word.
- Clause library = `pms_proposal_clauses` (Supabase). UPDATEs auto-archive
  and bump `version` via trigger; the Admin Console PATCHes rows directly,
  so targeted SQL edits are equivalent. Per-phase deliverables clauses are
  `inc-deliv-*`; the combined `inc-deliverables` bullets filter by phase
  codes from `project.phases` (PMs rename/reuse codes, so selection-by-key
  is the intent signal, tags are only guards).
- `pms_projects` rows use optimistic concurrency (`version` column): any
  direct SQL edit must bump `version` and the user must refresh open PMS
  tabs afterward or they'll hit save conflicts.

## Scope reconstructed from the records (connector)

- A record with no scope can get one from a Claude run: the connector's
  `save_scope_record` (`scopeRecord.ts`, `scopeRecord.test.mjs`; since
  2026-12-30) writes a description to the Project Description box and locks
  the scope. The text opens by saying it was reconstructed and is NOT the
  contract scope; keep that line, because the add-service review reads
  `scopeContent` as the scope. Included Services stays empty.
- It never replaces a person's scope and writes no fee field. Square footage
  and construction cost live in the text and in `pms_project_comps` (one row
  per project, read by `search_project_comps`), not in the Fee Calculator,
  where they would move a calculated fee and the cost-growth check.
- The audit entry's action is `locked`: the Scope tab's audit table shows any
  action it does not know as "Unlocked". `project.scopeReconstructed
  {at, by, via}` marks such a record.

## Edge function deploys

- **A merge to `main` deploys to production.** Supabase's GitHub integration
  ("Deploy to production") runs on every merge: it applies new files in
  `supabase/migrations/`, then deploys the functions listed in
  `supabase/config.toml` (`pms-mcp`, `proposal-draft`, `pms-user-emails`,
  `unsubscribe`, since 2026-12-01 `rfi-submittal-autosync` and
  `pms-billing-feed`, which were dashboard-only until then, and since
  2026-12-30 `pms-embed`). Three unused
  dashboard functions are archived, undeployed, in `supabase/functions-retired/`. PR previews build the same functions (the "Supabase
  Preview" check). Working since 2026-11-20: PR #533 merged at 17:05:31 UTC
  and all four functions redeployed at 17:06:15.
- **That path has no health check.** After merging a change to `pms-mcp`,
  confirm
  `https://khxmgjilwhdguuepbhne.supabase.co/functions/v1/pms-mcp/health`
  reports a new `build` (allow a couple of minutes): it reads `deploy-<n>`,
  and `n` goes up by one with every deploy, so note it before merging. If it doesn't, run the
  "Deploy pms-mcp" workflow (Actions tab, `main` selected), which redeploys
  and verifies. The other "Deploy ..." workflows do the same for
  `proposal-draft` and `pms-user-emails`.
- `pms-user-emails` sends real email (welcome, and the Monday digest from
  pg_cron). The "Deploy pms-user-emails" workflow redeploys it and checks it
  answers, but cannot check the email itself: after changing it, test with an
  admin call to `/digest?dryRun=1` before Monday.
- **Database changes go in as files in `supabase/migrations/`, and production
  records them under the file's own timestamp.** On merge, Supabase compares
  the folder with production's `supabase_migrations.schema_migrations` and
  applies only new files; if the two lists disagree it applies nothing and
  shows the `main` branch as "migrations failed". That happened from
  2026-09-30 to 2026-11-20 because changes were applied by hand: the Supabase
  MCP `apply_migration` tool and the dashboard SQL editor record their OWN
  timestamp (or none), not the file's. The list was rewritten to match the
  folder on 2026-11-20; the old rows are in `backups.schema_migrations_20261120`.
  A new file's timestamp must sort after every migration already in
  `supabase/migrations/` (some are dated ahead, e.g. `20261121100000`):
  Supabase rejects a file older than the last one applied.
  The Tests workflow (`check-source.mjs`) fails a PR when two files share a
  14-digit version or a new file does not sort after the newest on `main`:
  Supabase silently skips the second file of a pair (PRs #564 and #565).
  So: never apply a migration by hand. Merge the file and let the integration
  apply it. If one truly must go in by hand, record it under the file's
  version afterwards:
  `insert into supabase_migrations.schema_migrations(version, name, statements)
  values ('<14-digit prefix>', '<rest of file name>', '{}');`
- The "project updated elsewhere" banner (`subscribePmsProjectUpdates` in
  `SettyPMS.html`) is driven by `20261121110000_pms_projects_broadcast_enable.sql`:
  an UPDATE trigger on `pms_projects` sends `{ record: { id, version,
  updated_by } }` to the private topic `pms_projects:<id>`, and a policy on
  `realtime.messages` lets signed-in users read `pms_projects:*` topics. It
  sends only those three fields on purpose (rows reach ~1 MB). The older
  `20260918210000_pms_projects_broadcast_changes.sql` is recorded as applied
  but was never run in production; the 20261121110000 migration supersedes it.
- **An edge function cannot serve an HTML page.** Supabase returns its
  responses as `text/plain` in a CSP sandbox, so the browser shows raw source.
  Put the page in the repo (`Unsubscribe.html`) and have it call the function
  for JSON (`unsubscribe`; `?health=1` reports its `BUILD`).
- The connector's two portfolio reads (`getProjectsUnfiltered`,
  `loadProjectRefs`) go through `pms_projects_slim()` and `pms_project_refs()`
  (migration 20261223140000), which unpack each project document once: 54 ms
  against 854 ms for the same fields as `project->>x` per field. A new field
  goes in the function AND in `SLIM` (`projectsSlimRead.test.mjs`). Most tool
  calls land on a cold isolate and run both reads, so never add a per-field
  read of every project document to the connector: on 2026-12-23 several
  Claude reviews at once ran the old read 468 times in ten minutes, the
  database restarted and PMS saves failed while it did.
- `get_project` answers with the scope ONCE, as its words (`projectDetailTrim.ts`,
  `projectDetailTrim.test.mjs`; since 2026-12-31): the stored scope is page
  markup (43,000 characters on average, 8,400 as words) and `scopeContent` is
  the six scope boxes joined, so the boxes are left out when it is present.
  `feeAuditLog`, `scopeAuditLog`, `costDocFlags` and `shortcutsFingerprint`
  are left out too; `_shaped` names what was. A tool that needs the markup or
  a box reads the record itself (`getProjectById`), not this answer.
- `search_rfis_submittals` says each thing once (`trimCaSearchRows` in
  `caItems.ts`, `caItems.test.mjs`; since 2026-12-31): a field with no value
  is left out, the note about linked items is one line for the answer, and a
  plain list (no query) carries 120 characters of each item where a row found
  by a question keeps 300. An 86-row list went from 54,000 to 35,000
  characters. `caRowToItem` is unchanged: the review packet reads its rows.
  `read_document` was looked at the same day and left alone: its size is the
  document the chat asked for, already capped at 50,000 characters.
- A tool asked for a project NUMBER the PMS has no record of, when the office
  drive has a folder under it (`pms_project_candidates`, status `new`),
  answers with `driveFolderNoRecord` and a note that the job was never set up
  in the PMS (`driveFolderForMissingNumber` in `projectSearch.ts`, added in
  the tool wrapper for every tool; since 2026-12-31). It names the number the
  caller typed and the office, never the folder's name. On that date 39
  Charlottesville folders (numbers `SAP[QX]2y9nnn`, on the DC drive) had no
  record, and "No project matching" read as a broken connector. Making the
  records is a person's job in Drive discovery.
  The same answer, and `search_projects`' `notSetUpInPms`, carry
  `withoutARecord` (`NO_RECORD_WORK_NOTE`): where the files are, which skills
  can still work from them with the result in chat only, and what cannot work
  until the record exists. A new skill goes in one of its two lists; the test
  checks the names against `.claude/skills/`.
- An empty or not-found answer that carries no next step of its own gets one
  field, `ifNothingFound`, from `missDirection.ts` (`MISS_DIRECTIONS`,
  `missDirection.test.mjs`; added in the tool wrapper, since 2026-12-31): what
  the PMS holds for that tool, what to try, and where else the thing may be
  (the office drive, the mailbox, the portal). The user's rule that day: we
  cannot choose which connector a chat uses, so the PMS says what to do when
  it has nothing. A new search tool gets a line there, at most 600 characters;
  it says "nothing on file in the PMS", never that a thing does not exist.
  On the same miss, a signed-in person with no PMS activity (no sign-in or
  Outlook add-in action in 60 days, no page save in 30:
  `pms_caller_uses_pms`, migration 20261231190000, asked only on a miss and
  kept ten minutes) also gets `notAPmsUser` (`NOT_A_PMS_USER_NOTE`): direct
  access to the office drives may suit them better, and they can turn the
  connector off. Never say it on a hit (35 such people got an answer on 82%
  of their calls that day), and never let it promise every file: SharePoint
  files, filed emails, the logs and saved reviews are in the PMS alone.
- Do NOT edit `BUILD` in `pms-mcp/index.ts`. Since 2026-11-25 it names itself
  from the deployment (`deploy-<n>`, `buildLabel.ts`), because a hand-bumped
  string made every two changes in flight conflict on that one line. To tell
  whether a change is live: the number on `/health` went up after the merge,
  and for certainty compare the deployed source with `get_edge_function`.
  `proposal-draft` and `unsubscribe` still carry hand-written `BUILD` strings.

## Accolades.html (the Accolade-O-Meter)

- The page imports `accolades.js` with a `?v=` query. **Bump `VERSION` in
  `accolades.js` and the two matching values in `Accolades.html` (the import
  URL and `NEEDS_VERSION`) whenever `accolades.js` changes.** Browsers cache the
  module separately from the page; a stale copy once left the page calling
  functions the old module lacked and blanked half of it.
- Counting rules are in `accolades.js` (`accolades.test.mjs`). The page reaches
  Supabase tables `pms_accolade*`; later migrations are optional for it, and it
  hides the features whose tables or columns are missing.
- **Points are never stored.** Standings are recomputed on every load from the
  rows and the rules in `accolades.js`, so changing what an existing rule pays
  rewrites every past day. A new rule needs a start date, the way the daily
  spin's 20-point jackpot has `JACKPOT_FROM`.
- Instant emails: insert triggers on `pms_accolades` and `pms_accolade_cheers`
  (`pms_accolade_notify()`, pg_net) call `pms-user-emails/accolade-notify`,
  which emails the @setty.com people an accolade names, once each
  (`pms_accolade_notices`; its `error` column says why one did not send). Off
  switch: `update pms_accolade_settings set instant_emails = false`. Turn it
  off before loading accolades in bulk by SQL. An admin call with `?dryRun=1`
  and `{"kind":"accolade","accolade_id":N}` previews one and sends nothing.

## One job, two records: where the CA log lives

- `project.caLogProjectId` (Overview tab, "RFIs and submittals logged on a
  related project?") names the record that holds the log for both (Homeport II
  Warehouse .01 logs on Upland .00, since 2026-12-30). The Outlook pane's Log
  RFI / Submittal and the connector's `backload_ca_item` switch to it.
  `assignedTo` holds TEAM ROW ids, which differ per record: moving an item to
  another record by SQL must remap them.
