-- The project's PM folder and PHOTOS folder on the network drive, for the PMS
-- Overview and Photos tabs.
--
-- pms_drive_folder_summary (20261221160000) lists a project's Outgoing,
-- Incoming and Emails folders on the drive. Two more areas of the file index
-- join it:
--   Project Management  "02-<number>_PM" (537 projects, about 40,000 files on
--                       2026-12-21): one row per subfolder, in name order
--                       ("01-SOW-Contracts-COs", "03-Correspondences", ...).
--   Photos              "05-<number>_PHOTOS" (234 projects): ONE row, the
--                       folder itself. The index holds no pictures (0 jpg, png
--                       or heic rows), so a per-subfolder list would miss a
--                       folder of pictures only and its file counts would be
--                       wrong. The page lists the folder live instead.
--
-- A materialized view's query cannot be replaced, so it is dropped and built
-- again here. Nothing depends on it but the two SQL functions below it, which
-- name it in their text and are untouched. The hourly refresh
-- (pms_drive_summaries_refresh) carries on as before.

drop materialized view if exists public.pms_drive_folder_summary;

create materialized view public.pms_drive_folder_summary as
  with f as (
    select d.project_prefix, d.area,
           substring(d.item_id from '^az:[^.:]*\.([^:]*):') as drive,
           substring(d.item_id from '^az:[^:]*:(.*)/[^/]*$') as full_folder,
           d.folder_path,
           string_to_array(d.folder_path, '/') as parts,
           case d.area when 'Outgoing' then 'outgoing' when 'Incoming' then 'incoming'
                       when 'Project Management' then 'pm' when 'Photos' then 'photo' else 'mail' end as word,
           d.size_bytes, d.modified_at
    from public.pms_documents d
    where d.deleted_at is null
      and d.item_id like 'az:%'
      and coalesce(d.project_prefix, '') <> ''
      and d.area in ('Outgoing', 'Incoming', 'Emails', 'Project Management', 'Photos')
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
           array_to_string(parts[1:least(at + case when area = 'Photos' then 0 else 1 end, array_length(parts, 1))], '/') as path,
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
             case when area = 'Project Management' then lower(path) end asc nulls last,
             modified desc nulls last, path desc)::int as rn,
           count(*) over (partition by project_prefix, area)::int as total
    from g
  )
  select project_prefix, area, drive, path, folder, files, bytes, modified, rn, total
  from r
  where rn <= 150;

create unique index pms_drive_folder_summary_key
  on public.pms_drive_folder_summary (project_prefix, area, drive, path);

revoke all on public.pms_drive_folder_summary from public, anon, authenticated;
