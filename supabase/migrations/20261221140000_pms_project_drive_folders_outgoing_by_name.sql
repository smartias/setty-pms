-- Outgoing packages on the drive: order by folder NAME, not by newest file.
--
-- pms_project_drive_folders (20261221130000) ordered every area by the newest
-- file's date. Outgoing packages are named with their date
-- ("2026-08-11-Bulletin#2R2"), and an old package that someone copied last
-- month has new file dates, so it sorted to the top ("2025-07-08_Bulletin #1
-- _Resubmission - Copy" above everything from 2026 on SAPX196006.00).
--
-- Outgoing now sorts: folders whose name starts with a digit first, by name
-- descending (newest date first); then the rest (e.g. "outgoing" under
-- transfers/) by name. The same order picks which 150 are sent. Incoming and
-- Emails keep the newest-file order. Nothing else in the function changes.

create or replace function public.pms_project_drive_folders(p_project_number text)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with f as (
    select d.area,
           substring(d.item_id from '^az:[^.:]*\.([^:]*):') as drive,
           substring(d.item_id from '^az:[^:]*:(.*)/[^/]*$') as full_folder,
           d.folder_path,
           string_to_array(d.folder_path, '/') as parts,
           case d.area when 'Outgoing' then 'outgoing' when 'Incoming' then 'incoming' else 'mail' end as word,
           d.size_bytes, d.modified_at
    from public.pms_documents d
    where d.project_prefix = lower(btrim(coalesce(p_project_number, '')))
      and d.deleted_at is null
      and d.item_id like 'az:%'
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
    select area, drive,
           left(full_folder, length(full_folder) - length(folder_path)) as root,
           array_to_string(parts[1:least(at + 1, array_length(parts, 1))], '/') as path,
           size_bytes, modified_at
    from k
  ), g as (
    select area, drive, path, min(root) || path as folder,
           count(*)::int as files,
           coalesce(sum(size_bytes), 0)::bigint as bytes,
           max(modified_at) as modified
    from p
    group by area, drive, path
  ), r as (
    select g.*,
           row_number() over (partition by area order by
             case when area = 'Outgoing' then (regexp_replace(path, '^.*/', '') ~ '^[0-9]') end desc nulls last,
             case when area = 'Outgoing' and regexp_replace(path, '^.*/', '') ~ '^[0-9]' then regexp_replace(path, '^.*/', '') end desc nulls last,
             case when area = 'Outgoing' then lower(regexp_replace(path, '^.*/', '')) end asc nulls last,
             modified desc nulls last, path desc) as rn,
           count(*) over (partition by area)::int as total
    from g
  )
  select coalesce(jsonb_agg(to_jsonb(r) - 'rn' order by r.area, r.rn), '[]'::jsonb) from r where r.rn <= 150;
$$;

revoke all on function public.pms_project_drive_folders(text) from public, anon;
grant execute on function public.pms_project_drive_folders(text) to authenticated, service_role;
