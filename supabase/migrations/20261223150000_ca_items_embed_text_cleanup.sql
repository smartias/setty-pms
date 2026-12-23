-- Index the question and the answer of an RFI, not the filler around them
-- (2026-12-23).
--
-- pms_ca_items_embed_text is the text the meaning search reads: subject plus
-- body, cut at 1,500 characters. Measured on production that day, over 1,058
-- RFIs:
--   * 168 still carried Setty's General Notations paragraph. The old rule
--     removed the FIRST copy only (regexp_replace without the g flag), and a
--     response imported from Newforma holds the paragraph twice. 177 of the
--     texts with it were cut at 1,500 characters, so the answer itself was
--     often not indexed at all.
--   * 663 carried routing text: the "Response (Answered) from: ... Remarks:"
--     line, the CA coordinator's "Please Note: Provide your response directly
--     to this email ..." block, the empty reply-form header, a "Warm Regards"
--     signature, the Procore "Received N files" note.
-- With the rules below, tried read-only on the same rows: routing text in 6,
-- the paragraph in 0, cut at 1,500 down from 267 to 93, no text emptied.
--
-- Only the indexed text changes. The RFI records (pms_projects.project,
-- pms_ca_items.body_text, .response) are not touched.
--
-- Regex notes. A Postgres ARE takes its greediness from the FIRST quantifier,
-- so each pattern that must stop at the nearest end marker starts with a
-- non-greedy one (\s*?, \W*?, {0,250}?). The per-character lookahead loop the
-- first version used is avoided for the new rules: nine of them over every row
-- did not finish in 60 s; these take about 3 s for all RFIs.
create or replace function public.pms_ca_items_embed_text(p_subject text, p_body text)
returns text
language sql immutable parallel safe
set search_path = ''
as $$
  select nullif(left(btrim(concat_ws(E'\n',
    nullif(btrim(coalesce(p_subject, '')), ''),
    nullif(btrim(
      -- 10. a "Response:" label left with nothing after it
      regexp_replace(
      -- 9. several "Response:" labels in a row (an empty first reply) become one
      regexp_replace(
      -- 8. "Response (Answered) from: <name> (<firm>) Remarks:" -> "Response:"
      regexp_replace(
      -- 7. the CA coordinator's signature, up to the next reply or the end
      regexp_replace(
      -- 6. the assignment note pasted under the question
      regexp_replace(
      -- 5. the empty reply-form header
      regexp_replace(
      -- 4. the Procore-to-Newforma note that opens a question, with its "Question:"
      --    label when there is one (two rules: in a non-greedy pattern an optional
      --    tail never matches)
      regexp_replace(
      regexp_replace(
      -- 3. the placeholder a transcribed response carries in place of the paragraph
      regexp_replace(
      -- 2. RFI boilerplate, EVERY copy: "General Notations: This RFI, RFI response ..." up to "Response:"
      regexp_replace(
      -- 1. submittal boilerplate (unchanged): NOTATIONS item 1, up to item 2
      regexp_replace(coalesce(p_body, ''),
        'NOTATIONS:\s*1\.\s*Comments, corrections, approvals, or provisional acceptance((?!\s2\.\s).)*', 'NOTATIONS:', 'i'),
        'General Notations:\s*?This RFI, RFI response, and related correspondence.*?Response:', 'Response:', 'gi'),
        '\[Setty standard General Notations, as issued\]', '', 'gi'),
        'NOTE:\s*?Received \d+ files? from Procore.{0,200}?not shown in Newforma\.\s*?Question:', '', 'gi'),
        'NOTE:\s*?Received \d+ files? from Procore.{0,200}?not shown in Newforma\.', '', 'gi'),
        'PROJECT NAME:\s*PROJECT NO:\s*(SA\s+)?RFI Subject:\s*RFI NO:\s*Date:', '', 'gi'),
        '(Team,\s*)?(Please review by\s+[0-9/.-]+\.?\s*)?Please Note:\W*?Provide your response directly to this email.*?final response\.?', '', 'gi'),
        'Warm Regards,.{0,250}?(?=Response \(Answered\) from|Response:|$)', '', 'gi'),
        'Response \(Answered\) from:.{0,160}?(Remarks:|Response:)', 'Response:', 'gi'),
        '(Response:\s*)+Response:', 'Response:', 'gi'),
        '\s*Response:\s*$', '', 'i')
    ), '')
  )), 1500), '')
$$;

-- Postgres does not recompute a stored generated column when a function it
-- calls is replaced (see 20261125190000). Touch only the rows whose text
-- changes; pms-ca-items-embed (every 5 minutes, 200 rows a run) then re-reads
-- them, about 700 rows, done within half an hour. The update fires no email:
-- the answer-ready trigger needs a changed answerReady time.
update public.pms_ca_items c
set subject = c.subject
where c.embed_src_hash is distinct from md5(public.pms_ca_items_embed_text(c.subject, c.body_text));
