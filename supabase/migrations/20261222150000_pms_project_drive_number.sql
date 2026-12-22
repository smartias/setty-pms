-- A project can keep its files on the network drive under ANOTHER number.
--
-- The drive panels look a project's folders up by its own number. A project
-- with a task suffix often has no folder of its own: on 2026-12-22
-- SAPX256010.01 (Public Restroom Package A) showed no drive folders because
-- its 79 RFI and submittal folders are under SAPX256010.00, and SAPX256009.03
-- (MADE Bush Terminal Task 4) likewise under SAPX256009.00.
--
-- project.driveNumber (Overview tab, "Network drive folder number") names the
-- number the drive uses. Empty, which is every project until someone sets it,
-- means the project's own number. The three functions the pages call resolve
-- it here, so no page has to know. Nothing is moved or renamed on the drive,
-- and the connector's own document search still goes by the project's number.
--
-- Check one: select public.pms_project_drive_number('SAPX256010.01');

create or replace function public.pms_project_drive_number(p_project_number text)
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select lower(coalesce(
    (select nullif(btrim(p.project->>'driveNumber'), '')
       from public.pms_projects p
      where lower(p.project_number) = lower(btrim(coalesce(p_project_number, '')))
      order by (coalesce(p.project->>'archived', 'false') = 'true'), p.updated_at desc
      limit 1),
    btrim(coalesce(p_project_number, ''))));
$$;

revoke all on function public.pms_project_drive_number(text) from public, anon;
grant execute on function public.pms_project_drive_number(text) to authenticated, service_role;

create or replace function public.pms_ca_drive_files(p_project_number text)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(to_jsonb(g) - 'project_prefix' order by g.kind, g.number, g.drive), '[]'::jsonb)
  from public.pms_drive_ca_summary g
  where g.project_prefix = public.pms_project_drive_number(p_project_number);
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
  where r.project_prefix = public.pms_project_drive_number(p_project_number);
$$;

-- Same body as 20261222110000; only the first line of the declare block changed.
create or replace function public.pms_project_drive_search(p_project_number text, p_query text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_prefix text := public.pms_project_drive_number(p_project_number);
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
  $q$ || v_where || $q$
      order by d.modified_at desc nulls last, d.name
      limit 61
    ) r
    where r.drive is not null and r.folder is not null
  $q$ into v_out using v_prefix;
  return v_out;
end
$fn$;
