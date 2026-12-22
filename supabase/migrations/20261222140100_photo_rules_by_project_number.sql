-- Photo previews and photo tags: check the project's permissions by its NUMBER.
--
-- Both are stored under the project's record id (the first folder of a
-- preview's path in the drive-photo-thumbs bucket; pms_photo_tags.project_id).
-- Their read rules handed that id straight to pms_has_cap(), but the
-- permission tables are keyed by project NUMBER (pms_has_cap_for compares
-- pms_project_permissions.project_number = p_project). So a rule written for
-- one project (a grant or a denial) never matched, and only the person's
-- general permission counted.
--
-- pms_can_view_project_id() looks the number up from the id and asks with
-- that. An id that names no project answers false. It is SECURITY DEFINER so
-- the lookup does not depend on which pms_projects rows the caller can read;
-- pms_has_cap still decides from the caller's own sign-in.

create or replace function public.pms_can_view_project_id(p_project_id text)
returns boolean
language sql
stable security definer
set search_path to 'public', 'pg_catalog'
as $function$
  select exists (
    select 1
    from public.pms_projects p
    where p.id::text = p_project_id
      and public.pms_has_cap('projects.view', p.project ->> 'projectNumber')
  );
$function$;

revoke all on function public.pms_can_view_project_id(text) from public, anon;
grant execute on function public.pms_can_view_project_id(text) to authenticated, service_role;

drop policy if exists "pms_photo_tags select" on public.pms_photo_tags;
create policy "pms_photo_tags select" on public.pms_photo_tags
  for select to authenticated
  using (public.pms_can_view_project_id(project_id));

drop policy if exists "drive_photo_thumbs select" on storage.objects;
create policy "drive_photo_thumbs select" on storage.objects
  for select to authenticated
  using (bucket_id = 'drive-photo-thumbs'
         and public.pms_can_view_project_id((storage.foldername(name))[1]));

drop policy if exists "drive_photo_thumbs insert" on storage.objects;
create policy "drive_photo_thumbs insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'drive-photo-thumbs'
              and public.pms_can_view_project_id((storage.foldername(name))[1]));
