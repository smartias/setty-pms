-- QA reviews: what the set was checked against BESIDES the checklist, so the
-- QA Reviews tab can show it.
--
-- A review reads the firm's knowledge layer (lessons, best practices, agency
-- preferences, engineering standards, open action items) and, from
-- 2026-12-02, the project's own record: the decisions and commitments in its
-- emails and meeting minutes, and its scope of work. The skill already asked
-- for a disposition per applicable entry, but there was nowhere to keep it, so
-- the tab could not tell an entry that was checked and found clean from one
-- nobody looked at. On the Skyport marina re-run (review #120) the two best
-- catches came from an email and a vendor quote, not from the checklist.
--
--   pms_qa_reviews.knowledge_results
--     [{ kind, ref, title, disposition, note?, source? }]
--     kind        lesson / practice / preference / standard / action /
--                 decision (email or meeting minutes) / scope
--     ref         a reference the reader can follow ('practice:5b86257d',
--                 'email:2026-11-06 Dirscherl', 'scope:ASR 2')
--     disposition clean / finding / flag / partial / not attempted / n/a
--     NULL on rows recorded before this.
--
-- Written by record_qa_findings (the connector, service role). Read by the
-- tab under the existing qa_reviews_read policy; no new policy is needed.

alter table public.pms_qa_reviews
  add column if not exists knowledge_results jsonb;
