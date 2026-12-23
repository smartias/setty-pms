-- Drive file search: match folder names as well as file names.
--
-- pms_project_drive_search (20261222110000, last replaced in 20261222160000)
-- looked for every word in the FILE NAME only, so a file inside a folder
-- called "Submittal 23 05 00" was not found by searching for that folder.
-- Each word must now be in the file name OR in the folder path below the
-- project folder (pms_documents.folder_path, which leaves out the project
-- folder itself, so a word in the project's own name does not match every
-- file). Nothing else changes: same words rule, same 61 newest rows, same
-- "show only folders containing" filter, same grants.
--
-- Cost: an OR across two columns cannot use the name's trigram index, so the
-- search reads all of one project's drive rows. Measured 2026-12-23 on the
-- five largest projects (17,000 to 25,000 files each): 1.5 to 3.4 s. The
-- signed-in limit is 8 s. A project of a few thousand files is well under a
-- second.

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
  v_pat text;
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
    v_pat := '%' || replace(replace(replace(v_word, '\', '\\'), '%', '\%'), '_', '\_') || '%';
    v_where := v_where || format(' and (d.name ilike %L or d.folder_path ilike %L)', v_pat, v_pat);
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

revoke all on function public.pms_project_drive_search(text, text) from public, anon;
grant execute on function public.pms_project_drive_search(text, text) to authenticated;
