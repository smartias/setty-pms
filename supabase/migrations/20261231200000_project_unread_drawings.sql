-- pms_project_unread_drawings(number): the drawings of one project the indexer
-- could not read, for the project's Overview tab.
--
-- A page too heavy for the server is skipped and a file that keeps cutting off
-- its worker is given up, so a search that finds nothing is not proof. The
-- index table is admin-only, so this hands out file names only, to someone who
-- may view the project. Same rule as the connector's unreadDrawings.ts
-- (3 attempts; 400 MB = 419430400 bytes).

create or replace function public.pms_project_unread_drawings(p_project_number text)
 returns table (file_name text, folder_path text, web_url text, not_read text)
 language sql
 stable
 security definer
 set search_path to 'public', 'pg_catalog'
as $function$
  select f.file_name, f.folder_path, f.web_url,
         case when f.status = 'skipped' then 'the whole file (too large)'
              when f.status <> 'done' and f.attempts >= 3 then 'the whole file'
              else 'page(s) ' || trim(both ', ' from substring(f.error from 'skipped pages? ([0-9, ]+)'))
         end
    from public.pms_drawing_index_files f
   where public.pms_has_cap('projects.view', p_project_number)
     and f.project_prefix = lower(trim(p_project_number))
     and ((f.status = 'skipped' and f.size_bytes > 419430400)
       or (f.status not in ('done', 'skipped') and f.attempts >= 3)
       or (f.status <> 'skipped' and f.error ~ 'skipped pages? [0-9]'))
   order by f.folder_path desc, f.file_name
   limit 100
$function$;

revoke all on function public.pms_project_unread_drawings(text) from public, anon;
grant execute on function public.pms_project_unread_drawings(text) to authenticated, service_role;
