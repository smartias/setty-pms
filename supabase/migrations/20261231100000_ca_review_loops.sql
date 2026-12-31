-- The review loop of an RFI or submittal, read off its own record.
--
-- Every stage of a review already leaves a stamp on the item: received, Claude's
-- review started (aiReviewStarted) and saved (aiReview.at), emailed to the
-- reviewers (assignEmailed), handed to CA (answerReady), closed. So how long a
-- review takes, and where one has stopped, can be read from pms_ca_items with
-- no new table and nothing to reconcile. On 2026-12-31, 111 reviews had both a
-- start and a save: median 6 minutes, 9 in 10 within 16 minutes.
--
--   - pms_ca_review_loops(days): one row per item whose review started or was
--     saved in the period. SECURITY INVOKER, so the table's own read rule
--     applies. The Admin console's "Review loop" tab reads it; the rules for
--     what counts as an open loop are caReviewLoops.js (caReviewLoops.test.mjs).
--   - check 6 of pms_cron_problems(): three or more reviews started in a day
--     and never saved.
--
-- Run first, as a signed-in user:
--   select * from public.pms_ca_review_loops(30) order by started_at desc nulls last;

create or replace function public.pms_ca_review_loops(p_days integer default 60)
 returns table (
   project_number text, item_type text, number text, subject text, status text, is_open boolean,
   discipline text, due_date date, date_received date, date_closed date,
   started_at timestamptz, saved_at timestamptz, emailed_at timestamptz, ready_at timestamptz,
   has_response boolean, stamp text, risk_level text, review_chars integer)
 language sql
 stable
 security invoker
 set search_path to 'public', 'pg_catalog'
as $function$
  with x as (
    select i.*,
           case when i.raw->'aiReviewStarted'->>'at' ~ '^\d{4}-\d{2}-\d{2}T' then (i.raw->'aiReviewStarted'->>'at')::timestamptz end as started_ts,
           case when i.raw->'aiReview'->>'at' ~ '^\d{4}-\d{2}-\d{2}T' then (i.raw->'aiReview'->>'at')::timestamptz end as saved_ts,
           case when i.raw->'assignEmailed'->>'at' ~ '^\d{4}-\d{2}-\d{2}T' then (i.raw->'assignEmailed'->>'at')::timestamptz end as emailed_ts,
           case when i.raw->'answerReady'->>'at' ~ '^\d{4}-\d{2}-\d{2}T' then (i.raw->'answerReady'->>'at')::timestamptz end as ready_ts
      from public.pms_ca_items i
     where i.raw ? 'aiReview' or i.raw ? 'aiReviewStarted'
  )
  select x.project_number, x.item_type, x.number, left(coalesce(nullif(x.subject, ''), x.description, ''), 160), x.status, x.is_open,
         x.discipline, x.due_date, x.date_received, x.date_closed,
         x.started_ts, x.saved_ts, x.emailed_ts, x.ready_ts,
         (btrim(regexp_replace(coalesce(x.response, '') || coalesce(x.raw->>'comments', ''), '<[^>]+>|&nbsp;', '', 'g')) <> ''
            or coalesce(x.stamp, '') not in ('', '—')),
         x.stamp, x.raw->'aiReview'->'risk'->>'level',
         case when x.raw ? 'aiReview' then length((x.raw->'aiReview')::text) end
    from x
   where greatest(x.started_ts, x.saved_ts) > now() - make_interval(days => greatest(1, least(coalesce(p_days, 60), 400)))
$function$;

revoke all on function public.pms_ca_review_loops(integer) from public, anon;
grant execute on function public.pms_ca_review_loops(integer) to authenticated, service_role;

-- ── Alert: Claude reviews being cut off ──────────────────────────────────────
-- pms_cron_problems() as of 20261214120000, with check 6 added. Checks 1 to 5
-- are unchanged.
create or replace function public.pms_cron_problems()
 returns jsonb
 language plpgsql
 stable
 security definer
 set search_path to 'public', 'pg_catalog'
as $function$
declare
  out jsonb := '[]'::jsonb;
  snap text;
  bad bigint;
  total bigint;
  kinds text;
begin
  -- 1) Jobs whose most recent finished run failed.
  if to_regclass('cron.job_run_details') is not null then
    select coalesce(jsonb_agg(jsonb_build_object(
             'key', 'job:' || x.jobname,
             'title', 'Scheduled job "' || x.jobname || '" is failing',
             'detail', x.msg,
             'since', x.start_time,
             'schedule', x.schedule,
             'fails_24h', x.fails_24h) order by x.jobname), '[]'::jsonb)
      into out
    from (
      select j.jobname, j.schedule, l.start_time, left(coalesce(l.return_message, ''), 600) as msg,
             (select count(*) from cron.job_run_details f
               where f.jobid = j.jobid and f.status = 'failed'
                 and f.start_time > now() - interval '24 hours') as fails_24h
      from (
        select distinct on (d.jobid) d.jobid, d.status, d.start_time, d.return_message
        from cron.job_run_details d
        where d.start_time > now() - interval '8 days'
          and d.status in ('succeeded', 'failed')
        order by d.jobid, d.start_time desc
      ) l
      join cron.job j on j.jobid = l.jobid
      where j.active and l.status = 'failed'
    ) x;
  end if;

  -- 2) Backup freshness: newest dated snapshot of pms_projects. Only where the
  --    nightly backup is scheduled (a preview branch has no such job).
  -- (Nested IFs, not "and": PL/pgSQL plans the whole condition, so naming
  -- cron.job in the same expression errors where pg_cron is not installed.)
  if to_regclass('cron.job') is not null then
   if exists (select 1 from cron.job where jobname = 'pms-nightly-backup') then
    select max(substring(tablename from '(\d{8})$')) into snap
    from pg_tables
    where schemaname = 'backups' and tablename like 'snap\_pms\_projects\_%';
    if snap is null or snap < to_char((now() at time zone 'utc')::date - 1, 'YYYYMMDD') then
      out := out || jsonb_build_object(
        'key', 'backup-stale',
        'title', 'The nightly backup has not produced a snapshot since ' || coalesce(snap, 'ever'),
        'detail', 'Newest backups.snap_pms_projects_<date> table: ' || coalesce(snap, 'none')
                  || '. Expected one from yesterday or today (UTC). Check the pms-nightly-backup job in cron.job and backups.snapshot_daily().');
    end if;
   end if;
  end if;

  -- 3) Background HTTP calls (pg_net keeps about 6 hours of answers).
  if to_regclass('net._http_response') is not null then
    select count(*) filter (where r.status_code >= 400 or r.timed_out or r.error_msg is not null), count(*)
      into bad, total
    from net._http_response r
    where r.created > now() - interval '1 hour';
    if bad >= 20 then
      select string_agg(s, ', ') into kinds from (
        select coalesce(r.status_code::text, 'no answer / timeout') || ' x' || count(*) as s
        from net._http_response r
        where r.created > now() - interval '1 hour'
          and (r.status_code >= 400 or r.timed_out or r.error_msg is not null)
        group by r.status_code
        order by count(*) desc
      ) q;
      out := out || jsonb_build_object(
        'key', 'http-calls',
        'title', bad || ' of ' || total || ' background calls to the edge functions failed in the last hour',
        'detail', 'By answer: ' || kinds || '. pg_cron still marks these jobs "succeeded" because the call was queued. '
                  || 'Check the edge function logs (pms-mcp, pms-user-emails) for the same hour.');
    end if;
  end if;

  -- 4) Off-site backup: the GitHub Actions job records each run in
  --    pms_backup_runs. Where the nightly in-database backup is scheduled
  --    (production; the same marker as check 2), a table with NO rows alerts
  --    too (changed 2026-11-30): the workflow stops before recording a run when
  --    it cannot reach the database, which is how it failed silently every
  --    night from 2026-11-22 to 2026-11-29 (repo secret SUPABASE_DB_URL never
  --    set). Elsewhere (preview branches) an empty table stays silent.
  if to_regclass('public.pms_backup_runs') is not null then
    if exists (select 1 from public.pms_backup_runs) then
      if not exists (select 1 from public.pms_backup_runs
                     where ok and finished_at > now() - interval '30 hours') then
        out := out || jsonb_build_object(
          'key', 'backup-offsite-stale',
          'title', 'No off-site backup has reached SharePoint in the last 30 hours',
          'detail', coalesce((
            select 'Last run: started ' || to_char(started_at, 'YYYY-MM-DD HH24:MI') || ' UTC, '
                   || case when finished_at is null then 'never finished'
                           when ok then 'succeeded'
                           else 'failed: ' || left(coalesce(note, ''), 400) end
            from public.pms_backup_runs order by started_at desc limit 1), 'no runs')
            || '. Check the "Off-site backup" workflow in GitHub Actions; docs/RESTORE.md explains the files.');
      end if;
    elsif to_regclass('cron.job') is not null then
     if exists (select 1 from cron.job where jobname = 'pms-nightly-backup') then
      out := out || jsonb_build_object(
        'key', 'backup-offsite-stale',
        'title', 'The off-site backup has never recorded a run',
        'detail', 'public.pms_backup_runs is empty, so no copy of the database has reached SharePoint. '
                  || 'The "Off-site backup" workflow in GitHub Actions stops before recording a run when it cannot '
                  || 'reach the database: check that the repo secret SUPABASE_DB_URL is set (Settings -> Secrets and '
                  || 'variables -> Actions) and read the latest run''s log. Setup steps: the header of '
                  || '.github/workflows/backup.yml.');
     end if;
    end if;
  end if;

  -- 5) Pages breaking in people's browsers (errorReport.js writes
  --    pms_client_errors). One problem per page when, in the last hour, three
  --    or more people hit an error on it, or two or more had a script or
  --    stylesheet fail to load (that usually means the page is unusable for
  --    everyone: a CDN outage or a wrong integrity hash). One person's error
  --    stays out of the inbox; read the table for those.
  if to_regclass('public.pms_client_errors') is not null then
    out := out || coalesce((
      select jsonb_agg(jsonb_build_object(
               'key', 'page-errors:' || x.page,
               'title', x.page || ' is failing in the browser for ' || x.people || ' people',
               'detail', x.times || ' errors in the last hour'
                         || case when x.res_people > 0
                                 then ' (' || x.res_people || ' people had a script or stylesheet fail to load)'
                                 else '' end
                         || '. Most common: ' || coalesce(x.top_message, '?')
                         || '. Newest version seen: ' || coalesce(x.newest_version, 'not set')
                         || '. Read public.pms_client_errors for the stack; the migration that creates it '
                         || 'carries the queries to run first.') order by x.page)
      from (
        select e.page,
               count(*) as times,
               count(distinct e.user_email) as people,
               count(distinct e.user_email) filter (where e.kind = 'resource') as res_people,
               max(e.app_version) as newest_version,
               (select left(m.message, 200)
                  from public.pms_client_errors m
                 where m.page = e.page and m.created_at > now() - interval '1 hour'
                 group by m.message
                 order by count(distinct m.user_email) desc, count(*) desc, m.message
                 limit 1) as top_message
        from public.pms_client_errors e
        where e.created_at > now() - interval '1 hour'
        group by e.page
        having count(distinct e.user_email) >= 3
            or count(distinct e.user_email) filter (where e.kind = 'resource') >= 2
      ) x), '[]'::jsonb);
  end if;


  -- 6) Claude reviews that started and never saved. A review stamps
  --    aiReviewStarted on its RFI or submittal when the packet is read and
  --    aiReview when it is saved. One abandoned chat is normal and stays out
  --    of the inbox (the Admin console's Review loop tab lists it). Three or
  --    more in a day, each started over two hours ago, means reviews are
  --    being cut off: on 2026-12-30 three packet calls were killed by the
  --    platform's memory limit and nobody was told.
  if to_regclass('public.pms_ca_items') is not null then
    out := out || coalesce((
      select jsonb_agg(jsonb_build_object(
               'key', 'ca-reviews-stalled',
               'title', x.n || ' Claude reviews started in the last day and never saved',
               'detail', 'Each started over two hours ago and has no saved review after it: ' || x.items
                         || case when x.n > 8 then ', and ' || (x.n - 8) || ' more' else '' end
                         || '. Read the connector log for "[ca-packet] start" lines with no "end" '
                         || '(the step that was running when the worker was stopped), then ask the '
                         || 'people who started them to run the review again.'))
      from (
        select count(*) as n,
               (select string_agg(y.label, ', ')
                  from (select s.project_number || ' ' || s.number as label
                          from public.pms_ca_items s
                         where s.raw ? 'aiReviewStarted'
                           and s.raw->'aiReviewStarted'->>'at' ~ '^\d{4}-\d{2}-\d{2}T'
                           and (s.raw->'aiReviewStarted'->>'at')::timestamptz > now() - interval '24 hours'
                           and (s.raw->'aiReviewStarted'->>'at')::timestamptz < now() - interval '2 hours'
                           and coalesce(s.raw->'aiReview'->>'at', '') < s.raw->'aiReviewStarted'->>'at'
                         order by s.raw->'aiReviewStarted'->>'at'
                         limit 8) y) as items
        from public.pms_ca_items i
        where i.raw ? 'aiReviewStarted'
          and i.raw->'aiReviewStarted'->>'at' ~ '^\d{4}-\d{2}-\d{2}T'
          and (i.raw->'aiReviewStarted'->>'at')::timestamptz > now() - interval '24 hours'
          and (i.raw->'aiReviewStarted'->>'at')::timestamptz < now() - interval '2 hours'
          and coalesce(i.raw->'aiReview'->>'at', '') < i.raw->'aiReviewStarted'->>'at'
        having count(*) >= 3
      ) x), '[]'::jsonb);
  end if;

  return out;
end;
$function$;

revoke all on function public.pms_cron_problems() from public, anon, authenticated;
grant execute on function public.pms_cron_problems() to service_role;
