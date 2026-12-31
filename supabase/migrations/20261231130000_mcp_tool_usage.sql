-- pms_mcp_tool_usage(days): the connector's call log, one row per tool, for
-- the Admin console's "Review loop" tab.
--
-- Everything here is already in pms_mcp_telemetry; this adds no recording.
-- Per tool: calls, how many failed (outcome 'error'), how many came back with
-- nothing (outcome 'empty'), how many were asked twice (same tool, person,
-- project and question within the same hour; only calls that record a
-- question), typical and slow time, and the size of the answers (text and
-- pictures, recorded since migration 20261231110000).
--
-- `people` is how many different people called the tool and `sessions` how
-- many person + project + day combinations (New York days): the page reads
-- those two off a skill's own tool to say how much a skill is used.
--
-- It returns counts only: no person, no project, no question text.
-- SECURITY INVOKER: the log is readable by PMS admins only. 135 ms on 19,800
-- calls (2026-12-31).

create or replace function public.pms_mcp_tool_usage(p_days integer default 30)
 returns table (
   tool text, calls integer, failed integer, empty integer, repeated integer,
   ms_median integer, ms_p90 integer,
   sized integer, chars_avg integer, chars_max integer, chars_total bigint, images integer,
   people integer, sessions integer)
 language sql
 stable
 security invoker
 set search_path to 'public', 'pg_catalog'
as $function$
  with t as (
    select m.tool, m.outcome, m.latency_ms, m.result_chars, m.result_images, m.caller_email,
           upper(m.project_number) as pn, (m.created_at at time zone 'America/New_York')::date as day,
           (m.query is not null
            and count(*) over (partition by m.tool, m.caller_email, upper(m.project_number),
                                            md5(coalesce(m.query, '')), date_trunc('hour', m.created_at)) > 1) as repeated
      from public.pms_mcp_telemetry m
     where m.created_at > now() - make_interval(days => greatest(1, least(coalesce(p_days, 30), 400))))
  select t.tool, count(*)::int,
         (count(*) filter (where t.outcome = 'error'))::int,
         (count(*) filter (where t.outcome = 'empty'))::int,
         (count(*) filter (where t.repeated))::int,
         round(percentile_cont(0.5) within group (order by t.latency_ms))::int,
         round(percentile_cont(0.9) within group (order by t.latency_ms))::int,
         count(t.result_chars)::int, round(avg(t.result_chars))::int, max(t.result_chars),
         sum(t.result_chars)::bigint, coalesce(sum(t.result_images), 0)::int,
         count(distinct t.caller_email)::int, count(distinct (t.caller_email, t.pn, t.day))::int
    from t group by t.tool
$function$;

revoke all on function public.pms_mcp_tool_usage(integer) from public, anon;
grant execute on function public.pms_mcp_tool_usage(integer) to authenticated, service_role;
