-- Alert when the off-site backup has never recorded a run (2026-11-30).
--
-- Check 4 of pms_cron_problems() ('backup-offsite-stale') stayed silent until
-- the first row in pms_backup_runs, so that a database without the job set up
-- would not alert. In production that hid a job that had never worked: the
-- "Off-site backup" workflow failed every night from 2026-11-22 to 2026-11-29
-- at its first step because the repo secret SUPABASE_DB_URL was never set, and
-- a run that cannot reach the database cannot record itself.
--
-- Now an EMPTY table alerts too, but only where the nightly in-database backup
-- job (pms-nightly-backup) is scheduled, the same production marker check 2
-- uses. Preview branches have no such job and stay silent. Same key as before,
-- so pms-cron-alert's one-email-per-20-hours memory applies unchanged.
--
-- Only check 4 changes; checks 1-3 are copied from 20261121100000.
-- Idempotent (create or replace).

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

  return out;
end;
$function$;

revoke all on function public.pms_cron_problems() from public, anon, authenticated;
grant execute on function public.pms_cron_problems() to service_role;
