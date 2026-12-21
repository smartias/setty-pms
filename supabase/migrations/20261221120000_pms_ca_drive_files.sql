-- "Ghost" rows in the PMS for RFI and submittal files that are on a regional
-- network drive and not in SharePoint.
--
-- pms_documents already lists every file the connector has seen on the drives
-- (NY N:, DC I: and W:, Baltimore SAOP) and tags the ones under a project's
-- CA folders with the item they belong to (record_kind, record_number). The
-- table is readable by PMS admins only, so the RFIs and Submittals tabs could
-- not say "these files are on the drive". On 2026-12-21 three open RFIs on
-- SAPX196006.00 had an empty SharePoint folder and their documents on N:, and
-- nothing in the PMS said so.
--
-- This function gives any signed-in user a SUMMARY for one project: one row
-- per item with its drive, folder, file count and the first few file names.
-- It does not open pms_documents itself: no other area (Design, Proposals,
-- Contracts), no file contents, no ids that could be used to fetch a file.
-- pms_projects and pms_ca_items are already readable by every signed-in user,
-- so this shows nobody a project they could not already see.
--
-- item_id for a drive file is "az:<TEAM>.<label>:<path on the share>/<name>".
--
-- Queries worth running first:
--   select jsonb_array_length(public.pms_ca_drive_files('SAPX196006.00'));
--   select * from jsonb_to_recordset(public.pms_ca_drive_files('SAPX196006.00'))
--     as t(kind text, number text, drive text, folder text, files int) limit 20;

create or replace function public.pms_ca_drive_files(p_project_number text)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with f as (
    select d.record_kind as kind,
           d.record_number as number,
           substring(d.item_id from '^az:[^.:]*\.([^:]*):') as drive,
           substring(d.item_id from '^az:[^:]*:(.*)/[^/]*$') as folder,
           d.name, d.size_bytes, d.modified_at
    from public.pms_documents d
    where d.project_prefix = lower(btrim(coalesce(p_project_number, '')))
      and d.deleted_at is null
      and d.item_id like 'az:%'
      and d.record_kind in ('RFI', 'Submittal')
      and coalesce(d.record_number, '') <> ''
      and lower(d.name) not in ('_pms-metadata.json', 'thumbs.db', 'desktop.ini', '.ds_store')
  ), g as (
    select kind, number, drive,
           (array_agg(folder order by length(folder), folder))[1] as folder,
           count(*)::int as files,
           coalesce(sum(size_bytes), 0)::bigint as bytes,
           max(modified_at) as modified,
           (array_agg(left(name, 120) order by name))[1:6] as names
    from f
    where drive is not null and folder is not null
    group by kind, number, drive
  )
  select coalesce(jsonb_agg(to_jsonb(g) order by g.kind, g.number, g.drive), '[]'::jsonb) from g;
$$;

comment on function public.pms_ca_drive_files(text) is
  'One project''s RFI and submittal files on the regional drives, summarised per item (drive, folder, count, first names). For the PMS ghost rows; signed-in users.';

revoke all on function public.pms_ca_drive_files(text) from public, anon;
grant execute on function public.pms_ca_drive_files(text) to authenticated, service_role;
