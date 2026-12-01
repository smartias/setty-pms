-- Run the background drawing sweep every 5 minutes instead of every 15
-- (2026-12-01).
--
-- pms-drawings-index calls pms-mcp /admin/drawings-index, which reads drawing
-- PDFs ahead of search_drawings. Each run is held to a 6-second indexing budget
-- because PDF parsing is CPU-bound and longer runs died on the edge runtime's
-- CPU limit (see DRAWINGS_SWEEP_BUDGET_MS in index.ts). On 2026-12-01 a run
-- reached about 2 projects and indexed 0-1 files, while one project people use
-- (SIPX252020.00) had 183 drawings waiting. The CPU limit is per request, so
-- more frequent short runs are the safe way to get more done: three times the
-- runs, the same size each.
--
-- Minutes 3, 8, 13, ...: pms-documents-sync runs at 0, 5, 10, ... and takes up
-- to ~75 s, so the two never start together (they share function workers).
--
-- Only the schedule changes: cron.alter_job keeps the job's command, which
-- carries the x-pms-cron secret and is not written in this repo.
-- Rollback: select cron.alter_job((select jobid from cron.job where jobname = 'pms-drawings-index'), schedule => '2,17,32,47 * * * *');

do $$
declare
  v_job bigint;
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    raise notice 'pg_cron not installed: schedule unchanged.';
    return;
  end if;
  select jobid into v_job from cron.job where jobname = 'pms-drawings-index';
  if v_job is null then
    raise notice 'No pms-drawings-index job (a preview branch has none): schedule unchanged.';
    return;
  end if;
  perform cron.alter_job(v_job, schedule => '3-59/5 * * * *');
end
$$;
