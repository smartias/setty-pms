-- Does this person use the PMS itself, or only the connector in a Claude chat?
--
-- The connector asks this ONLY when it has just found nothing for someone
-- (missDirection.ts, NOT_A_PMS_USER_NOTE), to tell a person who never opens
-- the PMS that direct access to the office drives may suit them better. On
-- 2026-12-31, 35 of the 81 people who used the connector in 60 days had no
-- PMS activity; they still got an answer on 82% of their 1,532 calls, so
-- nothing is said to them on a hit.
--
-- "Uses the PMS" is any one of: a PMS sign-in in the period, an Outlook add-in
-- action in the period, or a save on the PMS page in the last 30 days (the
-- history keeps save-by-save rows for 30 days). A person who only reads the
-- page and stays signed in past the period can read as not using it; the
-- note is worded as "it looks like" for that reason.
--
-- 20 ms as the owner on 2026-12-31 (two sequential scans of small tables).
-- SECURITY DEFINER because it reads auth.users; the service role only.
-- pms_projects_history was made by hand in production and no migration creates
-- it, so a database built from this folder (a PR preview) could not check the
-- body and stopped here. The check is off for this one function only.
set check_function_bodies = off;

create or replace function public.pms_caller_uses_pms(p_email text, p_days integer default 60)
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select coalesce(nullif(trim(p_email), ''), '') <> '' and (
    exists (select 1 from auth.users u
             where lower(u.email) = lower(trim(p_email))
               and u.last_sign_in_at > now() - make_interval(days => greatest(coalesce(p_days, 60), 1)))
    or exists (select 1 from public.pms_addin_telemetry t
                where lower(t.user_email) = lower(trim(p_email))
                  and t.created_at > now() - make_interval(days => greatest(coalesce(p_days, 60), 1)))
    or exists (select 1 from public.pms_projects_history h
                where h.recorded_at > now() - interval '30 days'
                  and lower(h.changed_by) = lower(trim(p_email)))
  );
$$;

reset check_function_bodies;

revoke all on function public.pms_caller_uses_pms(text, integer) from public, anon, authenticated;
grant execute on function public.pms_caller_uses_pms(text, integer) to service_role;
