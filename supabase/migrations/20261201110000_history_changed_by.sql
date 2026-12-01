-- Record WHO made each project save in pms_projects_history (2026-12-01).
--
-- A project was renamed "nat" by accident on 2026-11-16 and stayed that way
-- for two weeks. The history showed when, but not who: pms_projects.updated_by
-- holds only the latest saver and is overwritten by the next save, and the
-- connector's writes (updateProjectRecord) do not set it at all, so the row
-- keeps naming whoever saved before.
--
-- New column pms_projects_history.changed_by. A history row holds the project
-- as it was just BEFORE a save (or a delete); changed_by is who made that
-- save, i.e. who replaced the version in the row, at recorded_at. It is read
-- from the request's sign-in token, not from anything the page sends:
--   a person's email      a save from a PMS page (signed-in user)
--   'service_role'        the connector or another server-side write
--   a database role       a change made in SQL (dashboard, migration, cron)
-- Rows written before this migration have changed_by null.
--
-- Who changed a project's name, and when:
--   select recorded_at, changed_by, version, project->>'name' as name_before
--     from pms_projects_history where id = '<project id>' order by hist_id;
--
-- The function below is the production trigger function (it was created by
-- hand and had no file here) with the one column added. Recording who must
-- never block a save, so reading the token is wrapped and falls back to null.
-- The table and its trigger were also made by hand: where the table does not
-- exist (preview branches) only the function is created and nothing calls it.
-- The off-site backup exports history columns by name, so it picks this up.
--
-- Idempotent: add column if not exists, create or replace.

do $$
begin
  if to_regclass('public.pms_projects_history') is not null then
    alter table public.pms_projects_history add column if not exists changed_by text;
    comment on column public.pms_projects_history.changed_by is
      'Who made the save (or delete) that replaced this version, at recorded_at: email from the sign-in token, service_role for server-side writes, or the database role for SQL. Null before 2026-12-01.';
  end if;
end
$$;

create or replace function public.pms_projects_history_fn()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  who text;
  claims jsonb;
begin
  begin
    claims := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
    who := coalesce(nullif(claims->>'email', ''), nullif(claims->>'role', ''), session_user::text);
  exception when others then
    who := null;
  end;

  if tg_op = 'UPDATE' then
    -- Only record when the blob actually changed (skips no-op touches)
    if new.project is distinct from old.project then
      insert into pms_projects_history (id, version, project, updated_at, op, changed_by)
      values (old.id, old.version, old.project, old.updated_at, 'UPDATE', who);
    end if;
    return new;
  elsif tg_op = 'DELETE' then
    insert into pms_projects_history (id, version, project, updated_at, op, changed_by)
    values (old.id, old.version, old.project, old.updated_at, 'DELETE', who);
    return old;
  end if;
  return new;
end $function$;
