-- Ghost rows, part 2: Outgoing packages, incoming files and archived emails
-- that are on a regional network drive (part 1, RFIs and submittals, is
-- 20261221120000_pms_ca_drive_files.sql; read its header first).
--
-- These files belong to no single PMS record, so the summary is per FOLDER:
--   Outgoing  99-<number>_OUTGOING/<dated package>      one row per package
--   Incoming  01-<number>_INCOMING/<dated folder>       one row per folder
--   Emails    email/<YYYY-MM>                           one row per month
-- A row is the folder one level under the first path segment that names the
-- area ("...outgoing...", "...incoming...", "...mail..."), with everything
-- below it counted in. Files directly in the area folder are one row for the
-- area folder itself. Newest 150 rows per area; "total" is how many there are.
--
-- Same reach as part 1: signed-in users, one project per call, folder names
-- and counts only, no file names, no ids.
--
-- Query worth running first:
--   select t.* from jsonb_to_recordset(public.pms_project_drive_folders('SAPX196006.00'))
--     as t(area text, drive text, path text, files int, modified timestamptz, total int) limit 30;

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
           row_number() over (partition by area order by modified desc nulls last, path desc) as rn,
           count(*) over (partition by area)::int as total
    from g
  )
  select coalesce(jsonb_agg(to_jsonb(r) - 'rn' order by r.area, r.rn), '[]'::jsonb) from r where r.rn <= 150;
$$;

comment on function public.pms_project_drive_folders(text) is
  'One project''s Outgoing, Incoming and Emails folders on the regional drives, one row per package / dated folder / month (drive, folder, file count, newest file). For the PMS ghost rows; signed-in users.';

revoke all on function public.pms_project_drive_folders(text) from public, anon;
grant execute on function public.pms_project_drive_folders(text) to authenticated, service_role;
