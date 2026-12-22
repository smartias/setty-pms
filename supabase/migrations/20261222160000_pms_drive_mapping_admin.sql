-- Network drive folders: a maintenance report, and narrowing a shared folder.
--
-- 1. project.driveFolderFilter ("show only drive folders containing"). Several
--    PMS projects can point at ONE drive folder through project.driveNumber
--    (20261222150000): the six Public Restroom packages all use
--    SAPX256010.00. Each then lists every folder of that job. The filter is a
--    list of texts separated by commas, semicolons or new lines; a drive
--    folder is shown for the project only when its path contains at least one
--    of them (case ignored). Empty, which is every project until an admin
--    sets it, shows everything.
--    It can only tell folders apart by their NAMES. On 2026-12-22 one of the
--    79 RFI and submittal folders under SAPX256010.00 named a package, so on
--    that job it narrows the Incoming and Outgoing folders, not the CA ones.
--    The three functions the pages call apply it; the connector does not.
--
-- 2. pms_admin_drive_mapping(): one row per active project with a number,
--    saying whether the drive index has a folder for it, what it is mapped
--    to, and which numbers with the same base have folders (the usual fix).
--    Admin console, "Drive folders" tab. Admins only.
--
-- 3. pms_admin_set_project_drive(): sets driveNumber and driveFolderFilter on
--    one project, in place, and bumps version so open PMS tabs are told.
--
-- Check: select public.pms_drive_filter_patterns('Package A; 50%_x');
--        select jsonb_array_length(public.pms_admin_drive_mapping());  -- as an admin

create or replace function public.pms_drive_filter_patterns(p_text text)
returns text[]
language sql
immutable
set search_path = public, pg_temp
as $$
  select array_agg('%' || replace(replace(replace(t.x, '\', '\\'), '%', '\%'), '_', '\_') || '%' order by t.i)
  from (
    select btrim(u.x) as x, u.i
    from unnest(regexp_split_to_array(coalesce(p_text, ''), '[,;\n\r]+')) with ordinality as u(x, i)
  ) t
  where length(t.x) >= 2;
$$;

-- The patterns for one project, null when it has no filter. Same record choice
-- as pms_project_drive_number: the live record before an archived one.
create or replace function public.pms_project_drive_filter(p_project_number text)
returns text[]
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select public.pms_drive_filter_patterns(
    (select p.project->>'driveFolderFilter'
       from public.pms_projects p
      where lower(p.project_number) = lower(btrim(coalesce(p_project_number, '')))
      order by (coalesce(p.project->>'archived', 'false') = 'true'), p.updated_at desc
      limit 1));
$$;

revoke all on function public.pms_project_drive_filter(text) from public, anon;
grant execute on function public.pms_project_drive_filter(text) to authenticated, service_role;
grant execute on function public.pms_drive_filter_patterns(text) to authenticated, service_role;

-- Bodies as in 20261222150000, plus the filter.
create or replace function public.pms_ca_drive_files(p_project_number text)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(to_jsonb(g) - 'project_prefix' order by g.kind, g.number, g.drive), '[]'::jsonb)
  from public.pms_drive_ca_summary g,
       (select public.pms_project_drive_filter(p_project_number) as pats) f
  where g.project_prefix = public.pms_project_drive_number(p_project_number)
    and (f.pats is null or g.folder ilike any (f.pats));
$$;

create or replace function public.pms_project_drive_folders(p_project_number text)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(to_jsonb(r) - 'project_prefix' - 'rn' order by r.area, r.rn), '[]'::jsonb)
  from public.pms_drive_folder_summary r,
       (select public.pms_project_drive_filter(p_project_number) as pats) f
  where r.project_prefix = public.pms_project_drive_number(p_project_number)
    and (f.pats is null or r.folder ilike any (f.pats));
$$;

create or replace function public.pms_project_drive_search(p_project_number text, p_query text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_prefix text := public.pms_project_drive_number(p_project_number);
  v_pats text[] := public.pms_project_drive_filter(p_project_number);
  v_words text[];
  v_where text := '';
  v_word text;
  v_out jsonb;
begin
  select array_agg(s.x order by s.i) into v_words
  from (
    select t.x, t.i
    from unnest(regexp_split_to_array(btrim(coalesce(p_query, '')), '\s+')) with ordinality as t(x, i)
    where length(t.x) >= 2
    order by t.i
    limit 5
  ) s;
  if v_prefix = '' or v_words is null
     or not exists (select 1 from unnest(v_words) as u(x) where length(u.x) >= 3) then
    return '[]'::jsonb;
  end if;
  foreach v_word in array v_words loop
    v_where := v_where || format(' and d.name ilike %L',
      '%' || replace(replace(replace(v_word, '\', '\\'), '%', '\%'), '_', '\_') || '%');
  end loop;
  execute $q$
    select coalesce(jsonb_agg(to_jsonb(r) order by r.modified desc nulls last, r.name), '[]'::jsonb)
    from (
      select d.name,
             substring(d.item_id from '^az:[^.:]*\.([^:]*):') as drive,
             substring(d.item_id from '^az:[^:]*:(.*)/[^/]*$') as folder,
             d.size_bytes as size,
             d.modified_at as modified
      from public.pms_documents d
      where d.project_prefix = $1
        and d.deleted_at is null
        and d.item_id like 'az:%'
        and lower(d.name) not in ('_pms-metadata.json', 'thumbs.db', 'desktop.ini', '.ds_store')
        and ($2::text[] is null or substring(d.item_id from '^az:[^:]*:(.*)/[^/]*$') ilike any ($2::text[]))
  $q$ || v_where || $q$
      order by d.modified_at desc nulls last, d.name
      limit 61
    ) r
    where r.drive is not null and r.folder is not null
  $q$ into v_out using v_prefix, v_pats;
  return v_out;
end
$fn$;

-- ── The maintenance report ──────────────────────────────────────────────────
-- p_project_id null = every active project with a number; otherwise that one
-- record (what the save function returns).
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
      'drive_number', r.dn, 'folder_filter', r.ff, 'sharepoint', r.sp, 'log_items', r.log_items,
      -- Files on the drive under the project's OWN number. The two summaries
      -- only cover the named areas, so a project whose files sit elsewhere
      -- (9 DC projects on 2026-12-22) is checked against the index itself.
      'own_folders', coalesce(o.folders, 0), 'own_ca', coalesce(o.ca, 0),
      'own_files', (o.prefix is not null or exists (
          select 1 from public.pms_documents d
          where d.project_prefix = r.pn and d.deleted_at is null and d.item_id like 'az:%')),
      -- What the pages use: the drive number when one is set.
      'used_folders', coalesce(u.folders, 0), 'used_ca', coalesce(u.ca, 0),
      'used_files', (u.prefix is not null or exists (
          select 1 from public.pms_documents d
          where d.project_prefix = r.used and d.deleted_at is null and d.item_id like 'az:%')),
      'used_is_project', exists (select 1 from public.pms_projects x where lower(x.project_number) = r.used),
      'shown_folders', case when r.pats is null then coalesce(u.folders, 0) else
          (select count(*) from public.pms_drive_folder_summary s where s.project_prefix = r.used and s.folder ilike any (r.pats)) end,
      'shown_ca', case when r.pats is null then coalesce(u.ca, 0) else
          (select count(*) from public.pms_drive_ca_summary s where s.project_prefix = r.used and s.folder ilike any (r.pats)) end,
      -- Other numbers with the same base that have folders: the usual fix.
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

revoke all on function public.pms_admin_drive_mapping(text) from public, anon;
grant execute on function public.pms_admin_drive_mapping(text) to authenticated;

-- ── Save one project's drive settings ───────────────────────────────────────
-- Empty text clears a setting. The drive number is stored upper case; the
-- project's own number is the same as empty. Returns the project's report row.
create or replace function public.pms_admin_set_project_drive(p_project_id text, p_drive_number text, p_folder_filter text)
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
begin
  if not public.is_pms_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  select p.project_number, p.project into v_num, v_doc
    from public.pms_projects p where p.id = p_project_id for update;
  if not found then raise exception 'No PMS record with id %', p_project_id; end if;
  if v_num is null then raise exception 'This record has no project number, so it has no drive folder to map'; end if;
  if length(v_dn) > 40 then raise exception 'That is too long to be a project number'; end if;
  if length(v_ff) > 300 then raise exception 'Keep the folder text under 300 characters'; end if;
  if v_dn = upper(v_num) then v_dn := ''; end if;

  v_doc := case when v_dn = '' then v_doc - 'driveNumber' else jsonb_set(v_doc, '{driveNumber}', to_jsonb(v_dn)) end;
  v_doc := case when v_ff = '' then v_doc - 'driveFolderFilter' else jsonb_set(v_doc, '{driveFolderFilter}', to_jsonb(v_ff)) end;

  update public.pms_projects p
     set project = v_doc, version = p.version + 1, updated_at = now(), updated_by = v_by
   where p.id = p_project_id
     and (coalesce(p.project->>'driveNumber', '') <> coalesce(v_doc->>'driveNumber', '')
       or coalesce(p.project->>'driveFolderFilter', '') <> coalesce(v_doc->>'driveFolderFilter', ''));

  return public.pms_admin_drive_mapping(p_project_id)->0;
end
$fn$;

revoke all on function public.pms_admin_set_project_drive(text, text, text) from public, anon;
grant execute on function public.pms_admin_set_project_drive(text, text, text) to authenticated;
