-- Proposal status check-in, recorded from the Marketing Suite.
--
-- The PMS pipeline board's "Status" button opens a check-in email to the
-- proposal contact and writes today's date to project.statusCheckSentAt by
-- saving the whole project. The Marketing Suite's pipeline (SettyMarketing.html)
-- never loads whole projects, so it records the same field through this
-- function: one key set in place, version bumped so an open PMS tab is told.
--
-- SECURITY INVOKER on purpose: the caller's own rights apply, so the update
-- goes through the table's row rules (projects.edit on that project, Setty
-- sign-in) exactly as a save from the PMS does. A person who may not edit the
-- project gets "not recorded" and the page says so.
--
-- Returns the date written (YYYY-MM-DD, UTC, as the PMS writes it).
create or replace function public.pms_mark_status_check(p_project_id text)
returns text
language plpgsql
security invoker
set search_path = public, pg_temp
as $fn$
declare
  v_day text := to_char((now() at time zone 'utc')::date, 'YYYY-MM-DD');
  v_by  text := lower(coalesce(auth.jwt()->>'email', ''));
  v_n   integer;
begin
  update public.pms_projects p
     set project = jsonb_set(p.project, '{statusCheckSentAt}', to_jsonb(v_day)),
         version = p.version + 1, updated_at = now(), updated_by = v_by
   where p.id = p_project_id;
  get diagnostics v_n = row_count;
  if v_n = 0 then
    raise exception 'This project was not found, or you may not edit it' using errcode = '42501';
  end if;
  return v_day;
end
$fn$;

revoke all on function public.pms_mark_status_check(text) from public, anon;
grant execute on function public.pms_mark_status_check(text) to authenticated;
