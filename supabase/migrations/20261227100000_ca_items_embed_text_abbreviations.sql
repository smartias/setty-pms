-- Spell out equipment abbreviations in the text the RFI / submittal meaning
-- search reads (2026-12-27).
--
-- An engineer asks about "condensing units"; the contractor wrote "ACCU" and
-- never the words. Measured on production that day with the 20 questions in
-- docs/rfi-search-eval.md: RFI 116 on SAPX206004.00 ("ACCU location
-- Discrepancy") was 58th for the question as asked and 1st when the question
-- said "ACCU". Nothing else differed: the record was indexed, current and
-- clean. Counted the same day over the indexed text: 181 of 1,058 RFIs and 243
-- of 2,637 submittals use one of the abbreviations below WITHOUT the full name.
--
-- The rule: when the indexed text holds an abbreviation (upper case, whole
-- word) and not its full name, one line "Equipment: <full names>" goes in
-- after the subject. After the subject, not at the end, so the 1,500-character
-- cut cannot remove it. Two-letter marks (EF, CU, HX, UH) count only as an
-- equipment tag (EF-1, CU 2): alone they are also ordinary words.
-- Abbreviations with more than one common meaning are left out on purpose
-- (AC, FA, FP, HW, EM, RCP, PD, SD).
--
-- Only the indexed text changes. The records are not touched. The cleanup
-- rules 1 to 10 are those of 20261223150000, unchanged.
create or replace function public.pms_ca_items_embed_text(p_subject text, p_body text)
returns text
language sql immutable parallel safe
set search_path = ''
as $$
  with base as (
    select nullif(btrim(coalesce(p_subject, '')), '') as s,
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
    ), '') as b
  ), named as (
    select string_agg(distinct a.full_name, '; ') as x
    from base, (values
      ('\mACCUs?\M', 'air-cooled condensing unit', 'condensing unit'),
      ('\mAHUs?\M', 'air handling unit', 'air[- ]handl'),
      ('\mFCUs?\M', 'fan coil unit', 'fan[- ]coil'),
      ('\mRTUs?\M', 'rooftop unit', 'roof ?top unit'),
      ('\mVAVs?\M', 'variable air volume box', 'variable air volume'),
      ('\mCAVs?\M', 'constant air volume box', 'constant air volume'),
      ('\mDOASs?\M', 'dedicated outdoor air system', 'dedicated outdoor air'),
      ('\mVRFs?\M', 'variable refrigerant flow system', 'variable refrigerant'),
      ('\mVFDs?\M', 'variable frequency drive', 'variable frequency'),
      ('\mATSs?\M', 'automatic transfer switch', 'transfer switch'),
      ('\mBMSs?\M', 'building management system', 'building management'),
      ('\mBASs?\M', 'building automation system', 'building automation'),
      ('\mDDCs?\M', 'direct digital controls', 'direct digital'),
      ('\mCRACs?\M', 'computer room air conditioner', 'computer room air'),
      ('\mEUHs?\M', 'electric unit heater', 'unit heater'),
      ('\mCUHs?\M', 'cabinet unit heater', 'unit heater'),
      ('\mMAUs?\M', 'makeup air unit', 'make-?up air'),
      ('\mERVs?\M', 'energy recovery ventilator', 'energy recovery'),
      ('\mHTHWs?\M', 'high temperature hot water', 'high temperature hot water'),
      ('\mCHWs?\M', 'chilled water', 'chilled water'),
      ('\mCHWPs?\M', 'chilled water pump', 'chilled water pump'),
      ('\mHWPs?\M', 'hot water pump', 'hot water pump'),
      ('\mGSHPs?\M', 'ground source heat pump', 'ground source'),
      ('\mFSDs?\M', 'fire smoke damper', 'smoke damper'),
      ('\mGFCIs?\M', 'ground fault circuit interrupter receptacle', 'ground[- ]fault'),
      ('\mGFIs?\M', 'ground fault circuit interrupter receptacle', 'ground[- ]fault'),
      ('\mMCCs?\M', 'motor control center', 'motor control'),
      ('\mEMTs?\M', 'electrical metallic tubing conduit', 'metallic tubing'),
      ('\mFTRs?\M', 'finned tube radiation', 'fin(ned)?[- ]tube'),
      ('\mFACPs?\M', 'fire alarm control panel', 'fire alarm control'),
      ('\mMSBs?\M', 'main switchboard', 'switchboard'),
      ('\mEF[- ]?\d', 'exhaust fan', 'exhaust fan'),
      ('\mCU[- ]?\d', 'condensing unit', 'condensing unit'),
      ('\mHX[- ]?\d', 'heat exchanger', 'heat exchanger'),
      ('\mUH[- ]?\d', 'unit heater', 'unit heater')
    ) as a(re, full_name, has)
    where left(concat_ws(E'\n', base.s, base.b), 1500) ~ a.re
      and left(concat_ws(E'\n', base.s, base.b), 1500) !~* a.has
  )
  select nullif(left(btrim(concat_ws(E'\n', base.s, 'Equipment: ' || named.x, base.b
  )), 1500), '')
  from base, named
$$;

-- Postgres does not recompute a stored generated column when a function it
-- calls is replaced (see 20261125190000). Touch only the rows whose text
-- changes, about 420; pms-ca-items-embed then re-reads them. It handles about
-- 25 rows an hour in practice (measured 2026-12-24), so allow a day. A row not
-- yet re-read is still found from its old text. The update fires no email: the
-- answer-ready trigger needs a changed answerReady time.
update public.pms_ca_items c
set subject = c.subject
where c.embed_src_hash is distinct from md5(public.pms_ca_items_embed_text(c.subject, c.body_text));
