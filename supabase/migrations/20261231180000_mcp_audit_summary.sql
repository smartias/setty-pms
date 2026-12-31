-- pms_mcp_audit_summary(days): who called the connector and which tools, for
-- the Admin console's "Telemetry" tab.
--
-- The page used to add these up from the rows it could fetch, and the API
-- returns at most 1,000: one busy person pushed everyone else out of a
-- "7 days" total. Adding up here reads the whole period. One jsonb value, so
-- the row cap cannot cut it either.
--
-- A call with no signed-in caller (the shared secret, or from before identity)
-- is caller null. SECURITY INVOKER: the log is readable by PMS admins only.

create or replace function public.pms_mcp_audit_summary(p_days integer default 7)
 returns jsonb
 language sql
 stable
 security invoker
 set search_path to 'public', 'pg_catalog'
as $function$
  with t as (
    select nullif(m.caller_email, '(shared-secret)') as caller, m.tool, m.outcome
      from public.pms_mcp_telemetry m
     where m.created_at > now() - make_interval(days => greatest(1, least(coalesce(p_days, 7), 400)))),
  g as (
    select caller, tool, grouping(caller) as by_tool, grouping(tool) as by_caller,
           count(*)::int as calls,
           (count(*) filter (where outcome = 'empty'))::int as empty,
           (count(*) filter (where outcome = 'error'))::int as error,
           (count(*) filter (where outcome = 'hidden'))::int as hidden
      from t
     group by grouping sets ((caller), (tool), ()))
  select jsonb_build_object(
    'total', (select to_jsonb(x) from (select calls, empty, error, hidden from g where by_tool = 1 and by_caller = 1) x),
    'callers', coalesce((select jsonb_agg(to_jsonb(x) order by x.calls desc)
                           from (select caller, calls, empty, error, hidden from g where by_tool = 0) x), '[]'::jsonb),
    'tools', coalesce((select jsonb_agg(to_jsonb(x) order by x.calls desc)
                         from (select tool, calls, empty, error, hidden from g where by_caller = 0
                                order by calls desc limit 10) x), '[]'::jsonb))
$function$;

revoke all on function public.pms_mcp_audit_summary(integer) from public, anon;
grant execute on function public.pms_mcp_audit_summary(integer) to authenticated, service_role;
