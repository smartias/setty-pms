-- The Drive folders report timed out for a signed-in admin.
--
-- pms_admin_drive_mapping (20261222160000, 20261222160100) read
-- pms_projects.project once per field: every `project->>'x'` unpacks the whole
-- stored document, about 1 MB on a busy project, and the report asked for nine
-- fields on 584 projects. The shares_with count then read every OTHER
-- project's document for each row. It ran about 4 s as the database owner in
-- a dry run and passed the 8 s statement limit of a signed-in user on
-- 2026-12-22 ("canceling statement due to statement timeout" on the Admin
-- console's Drive folders tab).
--
-- Now each project's document is unpacked once (jsonb_to_record), the result
-- is kept for the whole statement, and the per-row lookups read that copy.
-- About 0.3 s on the same data. The output is unchanged. With p_project_id it
-- still works out every project, so shares_with and used_is_project are right
-- for the one row it returns.

create or replace function public.pms_admin_drive_mapping(p_project_id text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_out jsonb;
begin
  if not public.is_pms_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  with pr as materialized (
    select p.id, p.project_number as num, lower(p.project_number) as pn, p.team,
           x.name, x.status,
           nullif(btrim(x."driveNumber"), '') as dn,
           nullif(btrim(x."driveFolderFilter"), '') as ff,
           coalesce(x."driveHideUnlogged" = 'true'::jsonb, false) as hide,
           nullif(btrim(x."projectFolderUrl"), '') is not null as sp,
           case when jsonb_typeof(x.rfis) = 'array' then jsonb_array_length(x.rfis) else 0 end
             + case when jsonb_typeof(x.submittals) = 'array' then jsonb_array_length(x.submittals) else 0 end as log_items
    from public.pms_projects p,
         jsonb_to_record(p.project) as x(name text, status text, archived text, "driveNumber" text, "driveFolderFilter" text,
                                         "driveHideUnlogged" jsonb, "projectFolderUrl" text, rfis jsonb, submittals jsonb)
    where p.project_number is not null
      and coalesce(x.archived, 'false') <> 'true'
  ),
  tot as materialized (
    select coalesce(f.project_prefix, c.project_prefix) as prefix, coalesce(f.n, 0) as folders, coalesce(c.n, 0) as ca
    from (select project_prefix, count(*) as n from public.pms_drive_folder_summary group by 1) f
    full join (select project_prefix, count(*) as n from public.pms_drive_ca_summary group by 1) c using (project_prefix)
  ),
  rows as materialized (
    select pr.*,
           lower(coalesce(pr.dn, pr.num)) as used,
           public.pms_drive_filter_patterns(pr.ff) as pats
    from pr
  ),
  uc as materialized (select used, count(*) as n from rows group by 1)
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'number', r.num, 'name', r.name, 'team', r.team, 'status', r.status,
      'drive_number', r.dn, 'folder_filter', r.ff, 'hide_unlogged', r.hide, 'sharepoint', r.sp, 'log_items', r.log_items,
      -- Files on the drive under the project's OWN number. The two summaries
      -- only cover the named areas, so a project with no row in them is
      -- checked against the index itself.
      'own_folders', coalesce(o.folders, 0), 'own_ca', coalesce(o.ca, 0),
      'own_files', own.yes,
      -- What the pages use: the drive number when one is set.
      'used_folders', coalesce(u.folders, 0), 'used_ca', coalesce(u.ca, 0),
      'used_files', case when u.prefix is not null then true when r.used = r.pn then own.yes else exists (
          select 1 from public.pms_documents d
          where d.project_prefix = r.used and d.deleted_at is null and d.item_id like 'az:%') end,
      'used_is_project', exists (select 1 from pr x where x.pn = r.used),
      -- How many other live projects use the same drive folder.
      'shares_with', coalesce((select uc.n - 1 from uc where uc.used = r.used), 0),
      'shown_folders', case when r.pats is null then coalesce(u.folders, 0) else
          (select count(*) from public.pms_drive_folder_summary s where s.project_prefix = r.used and s.folder ilike any (r.pats)) end,
      'shown_ca', case when r.pats is null then coalesce(u.ca, 0) else
          (select count(*) from public.pms_drive_ca_summary s where s.project_prefix = r.used and s.folder ilike any (r.pats)) end,
      -- Other numbers with the same base that have folders: the usual fix.
      'same_base', coalesce((
          select jsonb_agg(jsonb_build_object('number', upper(t.prefix), 'folders', t.folders, 'ca', t.ca,
                   'is_project', exists (select 1 from pr x where x.pn = t.prefix))
                 order by t.folders + t.ca desc, t.prefix)
          from tot t
          where split_part(t.prefix, '.', 1) = split_part(r.pn, '.', 1) and t.prefix <> r.pn), '[]'::jsonb)
    ) order by r.team, r.num), '[]'::jsonb)
  into v_out
  from rows r
  left join tot o on o.prefix = r.pn
  left join tot u on u.prefix = r.used
  cross join lateral (
    select case when o.prefix is not null then true else exists (
      select 1 from public.pms_documents d
      where d.project_prefix = r.pn and d.deleted_at is null and d.item_id like 'az:%') end as yes
  ) own
  where p_project_id is null or r.id = p_project_id;
  return v_out;
end
$fn$;
