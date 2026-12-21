-- Search one project's network-drive files by file name, for the PMS page.
--
-- pms_documents (the file index the connector keeps, about 811,000 drive rows)
-- is admin-only, so the page reaches it through this function, the way the
-- ghost rows use pms_ca_drive_files and pms_project_drive_folders. It returns
-- what those already show any signed-in person: a file's name, drive, folder,
-- size and date. Opening a file still goes through the connector's
-- /pms-mcp/drive-browse, which checks the person can see the project.
--
-- The query: up to 5 words, each at least 2 characters and one at least 3;
-- every word must be in the FILE NAME (any order, any case). Folder names are
-- not searched: only the name has a trigram index (pms_documents_name_trgm_idx),
-- and reading one project's 20,000 scattered rows takes seconds (see
-- 20261221160000). Measured 2026-12-21 on SAPX196006.00: "seismic joint" 44 ms,
-- "pdf" (9,000 matches) 340 ms.
--
-- The words are put into the statement as literals (format %L) so the planner
-- can use the trigram index; a parameter would get a generic plan.
-- Returns the newest 61 matches: the page shows 60 and uses the 61st to say
-- "more than 60".

create or replace function public.pms_project_drive_search(p_project_number text, p_query text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_prefix text := lower(btrim(coalesce(p_project_number, '')));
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

revoke all on function public.pms_project_drive_search(text, text) from public, anon;
grant execute on function public.pms_project_drive_search(text, text) to authenticated, service_role;
