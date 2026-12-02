-- QA reviews: the sheets and schedules of the set that the review could NOT
-- read, so the QA Reviews tab can show them in a red box.
--
-- Until now an unread sheet was mentioned only inside the coverage note, a
-- paragraph at the bottom of the review card. On the Skyport marina review
-- (2026-12-02) four of six sheets and every schedule on EM-601 were not read
-- at a legible size, and that was the eighth sentence of the coverage note.
--
--   pms_qa_reviews.unread_sheets  [{ sheet, what?, reason? }]
--       sheet   the sheet number of the set under review ("EM-601")
--       what    the part not read, when only part was ("Panel schedule");
--               absent = the whole sheet
--       reason  why ("zoomed render failed 5 times", "no text layer")
--       NULL = the review did not say (rows recorded before this);
--       []   = the review says every sheet was read.
--
-- Written by record_qa_findings (the connector, service role). Read by the
-- tab under the existing qa_reviews_read policy; no new policy is needed.

alter table public.pms_qa_reviews
  add column if not exists unread_sheets jsonb;
