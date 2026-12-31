-- pms_mcp_telemetry: how big each tool answer was.
--
-- A Claude chat re-reads every earlier tool answer on each later step, so what
-- a review costs is the number of answers and their size. The connector
-- already writes one row per call; these two columns ride on that same write
-- (no extra write per call). Numbers only: no text of an answer is stored.
--
--   result_chars   characters of text in the answer (about 4 to a token)
--   result_images  pictures in the answer (view_drawing, view_photos); their
--                  encoded size is not in result_chars
--
-- Both are null on rows written before this, and on a call that threw.
--
-- The size of each saved review, largest first:
--   select i.project_number, i.number,
--          count(*) as calls, sum(t.result_chars) as chars, sum(t.result_images) as pictures
--     from public.pms_ca_review_loops(30) i
--     join public.pms_mcp_telemetry t
--       on upper(t.project_number) = upper(i.project_number)
--      and t.created_at between i.started_at and i.saved_at
--    where i.saved_at between i.started_at and i.started_at + interval '3 hours'
--    group by 1, 2 order by chars desc nulls last;
--   (Two reviews running at once on one project count each other's calls.)
--
-- Which tools send the most text:
--   select tool, count(*) as calls, round(avg(result_chars)) as avg_chars,
--          max(result_chars) as max_chars, sum(result_chars) as total_chars
--     from public.pms_mcp_telemetry
--    where created_at > now() - interval '7 days' and result_chars is not null
--    group by 1 order by total_chars desc;

alter table public.pms_mcp_telemetry
  add column if not exists result_chars integer,
  add column if not exists result_images integer;

comment on column public.pms_mcp_telemetry.result_chars is
  'Characters of text in the tool answer as sent to the caller. Numbers only; the text is not stored.';
comment on column public.pms_mcp_telemetry.result_images is
  'Pictures in the tool answer (their size is not counted in result_chars).';
