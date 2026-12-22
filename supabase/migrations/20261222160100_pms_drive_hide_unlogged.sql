-- project.driveHideUnlogged: hide "On the network drive, not in this log".
--
-- A project that shares its drive folder with others (the six Public Restroom
-- packages all use SAPX256010.00) lists every other package's RFI and
-- submittal folders as "not in this log". The folder names do not say which
-- package an item belongs to, so driveFolderFilter (20261222160000) cannot
-- separate them. This switch hides that list on the project's RFI and
-- Submittals tabs; drive badges on LOGGED items are unchanged, and the page
-- still says how many folders are hidden. Set on the Admin console's Drive
-- folders tab.
--
-- The two admin functions of 20261222160000 gain the field. The save function
-- takes a fourth argument, so the three-argument one is dropped: with both,
-- PostgREST cannot choose between them.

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
  with pr as (
    select p.id, p.project_number as num, lower(p.project_number) as pn, p.team,
           p.project->>'name' as name, p.project->>'status' as status,
           nullif(btrim(p.project->>'driveNumber'), '') as dn,
           nullif(btrim(p.project->>'driveFolderFilter'), '') as ff,
           coalesce(p.project->'driveHideUnlogged' = 'true'::jsonb, false) as hide,
           nullif(btrim(p.project->>'projectFolderUrl'), '') is not null as sp,
           case when jsonb_typeof(p.project->'rfis') = 'array' then jsonb_array_length(p.project->'rfis') else 0 end
             + case when jsonb_typeof(p.project->'submittals') = 'array' then jsonb_array_length(p.project->'submittals') else 0 end as log_items
    from public.pms_projects p
    where p.project_number is not null
      and coalesce(p.project->>'archived', 'false') <> 'true'
      and (p_project_id is null or p.id = p_project_id)
  ),
  tot as (
    select coalesce(f.project_prefix, c.project_prefix) as prefix, coalesce(f.n, 0) as folders, coalesce(c.n, 0) as ca
    from (select project_prefix, count(*) as n from public.pms_drive_folder_summary group by 1) f
    full join (select project_prefix, count(*) as n from public.pms_drive_ca_summary group by 1) c using (project_prefix)
  ),
  rows as (
    select pr.*,
           lower(coalesce(pr.dn, pr.num)) as used,
           public.pms_drive_filter_patterns(pr.ff) as pats
    from pr
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'number', r.num, 'name', r.name, 'team', r.team, 'status', r.status,
      'drive_number', r.dn, 'folder_filter', r.ff, 'hide_unlogged', r.hide, 'sharepoint', r.sp, 'log_items', r.log_items,
      'own_folders', coalesce(o.folders, 0), 'own_ca', coalesce(o.ca, 0),
      'own_files', (o.prefix is not null or exists (
          select 1 from public.pms_documents d
          where d.project_prefix = r.pn and d.deleted_at is null and d.item_id like 'az:%')),
      'used_folders', coalesce(u.folders, 0), 'used_ca', coalesce(u.ca, 0),
      'used_files', (u.prefix is not null or exists (
          select 1 from public.pms_documents d
          where d.project_prefix = r.used and d.deleted_at is null and d.item_id like 'az:%')),
      'used_is_project', exists (select 1 from public.pms_projects x where lower(x.project_number) = r.used),
      -- How many live projects use the same drive folder: more than one is
      -- when hiding the unlogged list is worth it.
      'shares_with', (select count(*) from public.pms_projects x
          where x.project_number is not null and coalesce(x.project->>'archived', 'false') <> 'true' and x.id <> r.id
            and lower(coalesce(nullif(btrim(x.project->>'driveNumber'), ''), x.project_number)) = r.used),
      'shown_folders', case when r.pats is null then coalesce(u.folders, 0) else
          (select count(*) from public.pms_drive_folder_summary s where s.project_prefix = r.used and s.folder ilike any (r.pats)) end,
      'shown_ca', case when r.pats is null then coalesce(u.ca, 0) else
          (select count(*) from public.pms_drive_ca_summary s where s.project_prefix = r.used and s.folder ilike any (r.pats)) end,
      'same_base', coalesce((
          select jsonb_agg(jsonb_build_object('number', upper(t.prefix), 'folders', t.folders, 'ca', t.ca,
                   'is_project', exists (select 1 from public.pms_projects x where lower(x.project_number) = t.prefix))
                 order by t.folders + t.ca desc, t.prefix)
          from tot t
          where split_part(t.prefix, '.', 1) = split_part(r.pn, '.', 1) and t.prefix <> r.pn), '[]'::jsonb)
    ) order by r.team, r.num), '[]'::jsonb)
  into v_out
  from rows r
  left join tot o on o.prefix = r.pn
  left join tot u on u.prefix = r.used;
  return v_out;
end
$fn$;

drop function if exists public.pms_admin_set_project_drive(text, text, text);

-- p_hide_unlogged null leaves the switch as it is.
create or replace function public.pms_admin_set_project_drive(
  p_project_id text, p_drive_number text, p_folder_filter text, p_hide_unlogged boolean default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_by   text := lower(coalesce(auth.jwt()->>'email', ''));
  v_num  text;
  v_dn   text := upper(regexp_replace(coalesce(p_drive_number, ''), '\s', '', 'g'));
  v_ff   text := btrim(regexp_replace(coalesce(p_folder_filter, ''), '[\n\r]+', '; ', 'g'));
  v_doc  jsonb;
  v_old  jsonb;
begin
  if not public.is_pms_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  select p.project_number, p.project into v_num, v_doc
    from public.pms_projects p where p.id = p_project_id for update;
  if not found then raise exception 'No PMS record with id %', p_project_id; end if;
  if v_num is null then raise exception 'This record has no project number, so it has no drive folder to map'; end if;
  if length(v_dn) > 40 then raise exception 'That is too long to be a project number'; end if;
  if length(v_ff) > 300 then raise exception 'Keep the folder text under 300 characters'; end if;
  if v_dn = upper(v_num) then v_dn := ''; end if;
  v_old := v_doc;

  v_doc := case when v_dn = '' then v_doc - 'driveNumber' else jsonb_set(v_doc, '{driveNumber}', to_jsonb(v_dn)) end;
  v_doc := case when v_ff = '' then v_doc - 'driveFolderFilter' else jsonb_set(v_doc, '{driveFolderFilter}', to_jsonb(v_ff)) end;
  if p_hide_unlogged is not null then
    v_doc := case when p_hide_unlogged then jsonb_set(v_doc, '{driveHideUnlogged}', 'true'::jsonb) else v_doc - 'driveHideUnlogged' end;
  end if;

  update public.pms_projects p
     set project = v_doc, version = p.version + 1, updated_at = now(), updated_by = v_by
   where p.id = p_project_id
     and (coalesce(v_old->>'driveNumber', '') <> coalesce(v_doc->>'driveNumber', '')
       or coalesce(v_old->>'driveFolderFilter', '') <> coalesce(v_doc->>'driveFolderFilter', '')
       or coalesce(v_old->>'driveHideUnlogged', '') <> coalesce(v_doc->>'driveHideUnlogged', ''));

  return public.pms_admin_drive_mapping(p_project_id)->0;
end
$fn$;

revoke all on function public.pms_admin_set_project_drive(text, text, text, boolean) from public, anon;
grant execute on function public.pms_admin_set_project_drive(text, text, text, boolean) to authenticated;
