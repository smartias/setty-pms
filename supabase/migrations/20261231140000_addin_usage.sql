-- pms_addin_usage(days): the Outlook pane's own log, one row per kind of
-- action, for the Admin console's "Review loop" tab.
--
-- pms_addin_telemetry already holds one row per pane action (filing an email,
-- logging an RFI or submittal, saving attachments ...); this adds no
-- recording. Per action: how many, how many people, failed, partly done,
-- typical and slow time, the last day it was used and the newest pane
-- version that ran it.
--
-- It returns counts only: no person, project or message. SECURITY INVOKER:
-- the log is readable by PMS admins only. 20 ms on 3,600 rows (2026-12-31).

create or replace function public.pms_addin_usage(p_days integer default 30)
 returns table (
   operation text, uses integer, people integer, failed integer, partial integer,
   ms_median integer, ms_p90 integer, last_day date, newest_version text)
 language sql
 stable
 security invoker
 set search_path to 'public', 'pg_catalog'
as $function$
  select t.operation, count(*)::int, count(distinct t.user_email)::int,
         (count(*) filter (where t.outcome = 'failed'))::int,
         (count(*) filter (where t.outcome = 'partial'))::int,
         round(percentile_cont(0.5) within group (order by t.total_ms))::int,
         round(percentile_cont(0.9) within group (order by t.total_ms))::int,
         (max(t.created_at) at time zone 'America/New_York')::date,
         max(t.client_version)
    from public.pms_addin_telemetry t
   where t.created_at > now() - make_interval(days => greatest(1, least(coalesce(p_days, 30), 400)))
   group by t.operation
$function$;

revoke all on function public.pms_addin_usage(integer) from public, anon;
grant execute on function public.pms_addin_usage(integer) to authenticated, service_role;
