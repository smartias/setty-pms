-- Browser error reporting: one row each time a PMS page breaks in someone's
-- browser.
--
-- Why: a JavaScript error, or a library that failed to load, left a user with
-- a blank or half-working page and nothing anywhere recorded it. The connector
-- has pms_mcp_telemetry and the Outlook pane has pms_addin_telemetry; the pages
-- themselves had nothing.
--
-- Writer: errorReport.js, loaded first by every page that signs in. It sends at
-- most 10 rows per page load, one per distinct error, and only for a signed-in
-- user. The page treats a missing table as "reporting off", so this migration
-- and the page change can ship in either order.
--
--   kind     error      an uncaught JavaScript error
--            rejection  a promise that failed with nothing handling it
--            resource   a <script> or stylesheet that did not load (a CDN
--                       outage, or an integrity hash that no longer matches)
--            manual     window.settyReportError(err, "what failed") from a catch
--   page     the file name, e.g. SettyPMS.html
--   source   the script the error came from, without its query or hash
--
-- Nothing the user typed is stored. The page strips tokens, email addresses and
-- URL queries from the message and stack before sending.
--
-- This file also:
--   - schedules pms-client-errors-prune (30 days kept);
--   - adds check 5 to pms_cron_problems(), so pms-cron-alert emails
--     CRON_ALERT_TO when a page is failing for several people.

create table if not exists public.pms_client_errors (
  id          bigint generated always as identity primary key,
  created_at  timestamptz not null default now(),
  user_email  text default nullif(auth.jwt() ->> 'email', ''),
  page        text not null check (char_length(page) <= 80),
  app_version text check (char_length(app_version) <= 120),
  kind        text not null check (kind in ('error', 'rejection', 'resource', 'manual')),
  message     text not null check (char_length(message) between 1 and 500),
  source      text check (char_length(source) <= 300),
  line_no     integer,
  col_no      integer,
  stack       text check (char_length(stack) <= 4000),
  user_agent  text check (char_length(user_agent) <= 300)
);

create index if not exists pms_client_errors_created_idx
  on public.pms_client_errors (created_at desc);
create index if not exists pms_client_errors_page_idx
  on public.pms_client_errors (page, created_at desc);

alter table public.pms_client_errors enable row level security;

-- Any signed-in user may append a row (same gate as pms_addin_telemetry).
-- user_email must be the caller's own: the column default fills it in, and a
-- client that sends another address is refused.
drop policy if exists client_errors_insert on public.pms_client_errors;
create policy client_errors_insert on public.pms_client_errors
  for insert to authenticated
  with check (
    coalesce(auth.jwt() ->> 'email', '') <> ''
    and user_email = (auth.jwt() ->> 'email')
  );

-- Reading, editing and pruning are admin-only.
drop policy if exists client_errors_admin_all on public.pms_client_errors;
create policy client_errors_admin_all on public.pms_client_errors
  for all using (is_pms_admin()) with check (is_pms_admin());

-- Useful reads:
--
--   -- what is breaking, last 7 days, most people affected first
--   select page, kind, message, count(*) as times,
--          count(distinct user_email) as people,
--          max(app_version) as newest_version, max(created_at) as last_seen
--     from public.pms_client_errors
--    where created_at > now() - interval '7 days'
--    group by page, kind, message
--    order by people desc, times desc;
--
--   -- one person's bad afternoon
--   select created_at, page, app_version, kind, message, source, line_no, stack
--     from public.pms_client_errors
--    where user_email = 'someone@setty.com'
--    order by created_at desc limit 50;

-- ── Pruning ──────────────────────────────────────────────────────────────────
do $cron$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    raise notice 'pg_cron not installed: pms-client-errors-prune not scheduled.';
    return;
  end if;

  perform cron.schedule(
    'pms-client-errors-prune',
    '37 9 * * *',
    $cmd$delete from public.pms_client_errors where created_at < now() - interval '30 days';$cmd$
  );
end
$cron$;

-- ── Alert: a page failing for several people ─────────────────────────────────
-- pms_cron_problems() as of 20261130100000, with check 5 added. Checks 1 to 4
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

  return out;
end;
$function$;

revoke all on function public.pms_cron_problems() from public, anon, authenticated;
grant execute on function public.pms_cron_problems() to service_role;
