-- Drive ghost rows: read a small summary, not pms_documents itself.
--
-- pms_ca_drive_files and pms_project_drive_folders (20261221120000, ...130000,
-- ...140000) summarised pms_documents on every call. That table is 845 MB and
-- one project's rows are scattered across it (16,700 pages for SAPX196006.00),
-- so a call took 2.5 s warm and, on 2026-12-21 at 19:34 UTC, ran into the 8 s
-- statement timeout that signed-in users have ("canceling statement due to
-- statement timeout" in pms_client_errors). The panel then showed nothing.
--
-- Now two materialized views hold the summaries for every project (about
-- 20,000 and 40,000 small rows), refreshed every hour by pg_cron
-- (pms-drive-summaries-refresh). The two functions return the same JSON as
-- before, read from the views. The drive index itself is only refreshed a few
-- times a day, so an hour adds little staleness. A refresh reads the whole
-- index twice (about 20 s), which is why it is not more often.
--
-- A materialized view has no row level security, and Supabase grants new
-- objects in public to anon and authenticated by default: both views are
-- revoked below and are reachable only through the two functions.
--
-- Queries worth running first:
--   select count(*), max(modified) from public.pms_drive_ca_summary;
--   select status, start_time, return_message from cron.job_run_details d
--     join cron.job j using (jobid) where j.jobname = 'pms-drive-summaries-refresh'
--     order by start_time desc limit 5;
--   select public.pms_drive_summaries_refresh();   -- refresh now

-- ── RFI / submittal files, one row per item per drive ───────────────────────
create materialized view if not exists public.pms_drive_ca_summary as
  with f as (
    select d.project_prefix,
           d.record_kind as kind,
           d.record_number as number,
           substring(d.item_id from '^az:[^.:]*\.([^:]*):') as drive,
           substring(d.item_id from '^az:[^:]*:(.*)/[^/]*$') as folder,
           d.name, d.size_bytes, d.modified_at
    from public.pms_documents d
    where d.deleted_at is null
      and d.item_id like 'az:%'
      and coalesce(d.project_prefix, '') <> ''
      and d.record_kind in ('RFI', 'Submittal')
      and coalesce(d.record_number, '') <> ''
      and lower(d.name) not in ('_pms-metadata.json', 'thumbs.db', 'desktop.ini', '.ds_store')
  )
  select project_prefix, kind, number, drive,
         (array_agg(folder order by length(folder), folder))[1] as folder,
         count(*)::int as files,
         coalesce(sum(size_bytes), 0)::bigint as bytes,
         max(modified_at) as modified,
         (array_agg(left(name, 120) order by name))[1:6] as names
  from f
  where drive is not null and folder is not null
  group by project_prefix, kind, number, drive;

create unique index if not exists pms_drive_ca_summary_key
  on public.pms_drive_ca_summary (project_prefix, kind, number, drive);

-- ── Outgoing / Incoming / Emails folders, newest 150 per project and area ───
-- Outgoing is ranked by folder name (20261221140000), the rest by newest file.
create materialized view if not exists public.pms_drive_folder_summary as
  with f as (
    select d.project_prefix, d.area,
           substring(d.item_id from '^az:[^.:]*\.([^:]*):') as drive,
           substring(d.item_id from '^az:[^:]*:(.*)/[^/]*$') as full_folder,
           d.folder_path,
           string_to_array(d.folder_path, '/') as parts,
           case d.area when 'Outgoing' then 'outgoing' when 'Incoming' then 'incoming' else 'mail' end as word,
           d.size_bytes, d.modified_at
    from public.pms_documents d
    where d.deleted_at is null
      and d.item_id like 'az:%'
      and coalesce(d.project_prefix, '') <> ''
      and d.area in ('Outgoing', 'Incoming', 'Emails')
      and coalesce(d.folder_path, '') <> ''
      and lower(d.name) not in ('_pms-metadata.json', 'thumbs.db', 'desktop.ini', '.ds_store')
  ), k as (
    select f.*,
           coalesce((select min(i) from generate_subscripts(f.parts, 1) i where f.parts[i] ilike '%' || f.word || '%'), 1) as at
    from f
    where f.drive is not null and f.full_folder is not null
      and right(f.full_folder, length(f.folder_path)) = f.folder_path
  ), p as (
    select project_prefix, area, drive,
           left(full_folder, length(full_folder) - length(folder_path)) as root,
           array_to_string(parts[1:least(at + 1, array_length(parts, 1))], '/') as path,
           size_bytes, modified_at
    from k
  ), g as (
    select project_prefix, area, drive, path, min(root) || path as folder,
           count(*)::int as files,
           coalesce(sum(size_bytes), 0)::bigint as bytes,
           max(modified_at) as modified
    from p
    group by project_prefix, area, drive, path
  ), r as (
    select g.*,
           row_number() over (partition by project_prefix, area order by
             case when area = 'Outgoing' then (regexp_replace(path, '^.*/', '') ~ '^[0-9]') end desc nulls last,
             case when area = 'Outgoing' and regexp_replace(path, '^.*/', '') ~ '^[0-9]' then regexp_replace(path, '^.*/', '') end desc nulls last,
             case when area = 'Outgoing' then lower(regexp_replace(path, '^.*/', '')) end asc nulls last,
             modified desc nulls last, path desc)::int as rn,
           count(*) over (partition by project_prefix, area)::int as total
    from g
  )
  select project_prefix, area, drive, path, folder, files, bytes, modified, rn, total
  from r
  where rn <= 150;

create unique index if not exists pms_drive_folder_summary_key
  on public.pms_drive_folder_summary (project_prefix, area, drive, path);

revoke all on public.pms_drive_ca_summary from public, anon, authenticated;
revoke all on public.pms_drive_folder_summary from public, anon, authenticated;

-- ── The two functions, same JSON as before, now from the views ──────────────
create or replace function public.pms_ca_drive_files(p_project_number text)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(to_jsonb(g) - 'project_prefix' order by g.kind, g.number, g.drive), '[]'::jsonb)
  from public.pms_drive_ca_summary g
  where g.project_prefix = lower(btrim(coalesce(p_project_number, '')));
$$;

create or replace function public.pms_project_drive_folders(p_project_number text)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(to_jsonb(r) - 'project_prefix' - 'rn' order by r.area, r.rn), '[]'::jsonb)
  from public.pms_drive_folder_summary r
  where r.project_prefix = lower(btrim(coalesce(p_project_number, '')));
$$;

revoke all on function public.pms_ca_drive_files(text) from public, anon;
grant execute on function public.pms_ca_drive_files(text) to authenticated, service_role;
revoke all on function public.pms_project_drive_folders(text) from public, anon;
grant execute on function public.pms_project_drive_folders(text) to authenticated, service_role;

-- ── Refresh ─────────────────────────────────────────────────────────────────
-- CONCURRENTLY: readers are never blocked and never see an empty view.
create or replace function public.pms_drive_summaries_refresh()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
set statement_timeout = '5min'
as $$
begin
  refresh materialized view concurrently public.pms_drive_ca_summary;
  refresh materialized view concurrently public.pms_drive_folder_summary;
end
$$;

revoke all on function public.pms_drive_summaries_refresh() from public, anon, authenticated;
grant execute on function public.pms_drive_summaries_refresh() to service_role;

-- A preview branch has no pg_cron.
do $cron$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    raise notice 'pg_cron not installed: pms-drive-summaries-refresh not scheduled.';
    return;
  end if;

  perform cron.schedule(
    'pms-drive-summaries-refresh',
    '7 * * * *',
    $cmd$select public.pms_drive_summaries_refresh();$cmd$
  );
end
$cron$;
