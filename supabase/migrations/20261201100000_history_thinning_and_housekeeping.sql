-- Storage housekeeping (2026-12-01). Four changes, all found by reading
-- production table sizes; none changes what the PMS pages or the connector do.
--
--   1. pms_projects_history is thinned after 30 days (new nightly job).
--   2. pg_cron's run log is pruned after 14 days (new nightly job).
--   3. Five indexes that have never been used are dropped.
--   4. Nine old one-off backup tables move from `public` to `backups`.
--
-- Idempotent: safe to re-run, and a no-op where an object does not exist
-- (preview branches are built from this folder and lack the hand-made tables).

-- ── 1. Thin the project save history ─────────────────────────────────────────
--
-- trg_pms_projects_history copies the WHOLE project document into
-- pms_projects_history on every save and nothing ever removed a row: 16,349
-- rows / 786 MB between 2026-07-16 and 2026-12-01, growing 220-280 MB a month.
-- One project alone had 1,324 copies (184 MB).
--
-- Rule: every save is kept for p_keep_days (30). Older than that, one copy per
-- project per day is kept: the FIRST one recorded that day (America/New_York).
-- A history row holds the project as it was just BEFORE a save, so the first
-- row of a day is the project as it stood when that day's work began, i.e.
-- the finished state of the previous day it was edited. Keeping the first row
-- of each day therefore keeps every end-of-day state; what goes is the
-- save-by-save detail inside a day. DELETE rows (the last copy of a deleted
-- project) are never removed.
--
-- On 2026-12-01 a dry run of this rule selected 9,378 of the 11,410 rows older
-- than 30 days (about 470 MB) and kept 2,032. Deleted rows are gone for good:
-- they are in no other backup unless the off-site backup has exported them.
--
-- Side effect: the view pms_milestone_regressions compares consecutive history
-- rows. For changes older than 30 days it now compares day to day instead of
-- save to save, so a percent-complete that dropped and was corrected within
-- the same day no longer shows there.
--
-- Freed space is reused by new rows; the table's files on disk do not shrink
-- (that needs VACUUM FULL, which locks the table and is not done here).
--
-- Preview what a run would remove, without removing anything:
--   select public.pms_projects_history_thin(30, true);

create or replace function public.pms_projects_history_thin(
  p_keep_days integer default 30,
  p_dry_run   boolean default false
)
returns jsonb
language plpgsql
set search_path = public, pg_catalog
as $$
declare
  cutoff       timestamptz;
  n_candidates bigint := 0;
  n_deleted    bigint := 0;
begin
  -- A typo here would delete recent history, so refuse anything under a week.
  if p_keep_days is null or p_keep_days < 7 then
    raise exception 'pms_projects_history_thin: p_keep_days must be 7 or more (got %)', p_keep_days;
  end if;
  if to_regclass('public.pms_projects_history') is null then
    return jsonb_build_object('skipped', 'pms_projects_history does not exist');
  end if;

  cutoff := now() - make_interval(days => p_keep_days);

  -- Only rows older than the cutoff are ranked. The first row of a day is the
  -- oldest, so it is still ranked 1 while later rows of that day age past the
  -- cutoff on the following night.
  create temporary table _pms_history_thin on commit drop as
    select hist_id
      from (
        select h.hist_id,
               row_number() over (
                 partition by h.id, (h.recorded_at at time zone 'America/New_York')::date
                 order by h.recorded_at, h.hist_id) as rn
          from public.pms_projects_history h
         where h.op = 'UPDATE'
           and h.recorded_at < cutoff
      ) ranked
     where ranked.rn > 1;

  select count(*) into n_candidates from _pms_history_thin;

  if not p_dry_run and n_candidates > 0 then
    delete from public.pms_projects_history h
     using _pms_history_thin t
     where h.hist_id = t.hist_id;
    get diagnostics n_deleted = row_count;
    raise log '[pms-history-thin] removed % history row(s) older than % days', n_deleted, p_keep_days;
  end if;

  drop table _pms_history_thin;

  return jsonb_build_object(
    'keep_days', p_keep_days, 'cutoff', cutoff, 'dry_run', p_dry_run,
    'candidates', n_candidates, 'deleted', n_deleted);
end
$$;

-- Functions in `public` are callable through the API unless revoked.
revoke all on function public.pms_projects_history_thin(integer, boolean) from public, anon, authenticated;
grant execute on function public.pms_projects_history_thin(integer, boolean) to service_role;

-- ── 1b + 2. Schedules ────────────────────────────────────────────────────────
--
-- cron.job_run_details gets one row per job run and pg_cron never removes
-- them: 256,173 rows (144 MB) since 2026-06-24, about 3,300 new rows a day.
-- pms_cron_problems() reads the last 8 days, so 14 days leaves a margin.
--
-- Both jobs run after the nightly in-database backup (07:00 UTC) and the
-- off-site backup workflow (08:41 UTC). pms-cron-alert reports them like any
-- other job if they fail. cron.schedule by name replaces a job of that name.

do $cron$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    raise notice 'pg_cron not installed: housekeeping jobs not scheduled.';
    return;
  end if;

  perform cron.schedule(
    'pms-history-thin',
    '23 9 * * *',
    $cmd$set statement_timeout = '5min'; select public.pms_projects_history_thin(30);$cmd$
  );

  perform cron.schedule(
    'pms-cron-log-prune',
    '53 9 * * *',
    $cmd$set statement_timeout = '5min'; delete from cron.job_run_details where start_time < now() - interval '14 days';$cmd$
  );
end
$cron$;

-- ── 3. Drop indexes that have never been used ────────────────────────────────
--
-- pg_stat_user_indexes showed 0 scans for each of these on 2026-12-01, on
-- counters old enough that pms_documents_pkey showed 4.3 million. No query in
-- this repo (pages, connector, SQL functions) filters in a way that could use
-- them; searches go through the other indexes (search_tsv on emails, the name
-- trigram and the scope / filters indexes on documents). Together they were
-- about 211 MB and were updated on every email filed and every documents-sync
-- write. Each can be brought back with the `create index` line shown.

-- create index pms_project_emails_body_text_trgm_idx on public.pms_project_emails using gin (body_text gin_trgm_ops);  -- 122 MB
drop index if exists public.pms_project_emails_body_text_trgm_idx;
-- create index pms_project_emails_from_name_trgm_idx on public.pms_project_emails using gin (from_name gin_trgm_ops);  -- 6 MB
drop index if exists public.pms_project_emails_from_name_trgm_idx;
-- create index pms_documents_search_idx on public.pms_documents using gin (search_tsv);                                -- 34 MB
drop index if exists public.pms_documents_search_idx;
-- create index pms_documents_record_idx on public.pms_documents (project_prefix, record_kind, record_number) where deleted_at is null;  -- 25 MB
drop index if exists public.pms_documents_record_idx;
-- create index pms_documents_set_idx on public.pms_documents (project_prefix, set_date desc) where deleted_at is null;  -- 24 MB
drop index if exists public.pms_documents_set_idx;

-- ── 4. Move old one-off backup tables out of `public` ────────────────────────
--
-- Safety copies made by hand before past clean-ups (about 50 MB). Nothing
-- reads them: no page, function, view or foreign key refers to any of them.
-- In `public` they clutter the table list and the API schema. `backups` is not
-- exposed through the API (anon, authenticated and service_role have no USAGE
-- on it). The nightly snapshot retention there only drops tables named
-- snap_*, so these are left alone. Nothing is deleted.
--
-- pms_data (the pre-V2 singleton) stays in `public`: five pages still fall
-- back to it when the per-project tables cannot be read.

create schema if not exists backups;

do $move$
declare
  t text;
begin
  foreach t in array array[
    'pms_projects_pre_v6',
    'pms_projects_bak_nf_20260623',
    'pms_projects_dedup_backup',
    'pms_clients_dedup_backup',
    'pms_clients_backup_20261113',
    'pms_inline_emails_backup',
    'pms_site_reports_backup',
    'pms_project_emails_dedup_backup',
    'pms_rfi_cleanup_backup'
  ] loop
    if to_regclass(format('public.%I', t)) is null then
      continue;
    end if;
    if to_regclass(format('backups.%I', t)) is not null then
      raise notice 'backups.% already exists: public.% left where it is.', t, t;
      continue;
    end if;
    execute format('alter table public.%I set schema backups', t);
  end loop;
end
$move$;
