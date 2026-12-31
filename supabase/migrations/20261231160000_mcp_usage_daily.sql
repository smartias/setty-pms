-- pms_mcp_usage_daily(days, markers, steps_low, steps_high): the connector's
-- call log by day and by kind of work, for the Admin console's "Rough cost
-- per day and per month" card (Review loop tab).
--
-- Everything here is already in pms_mcp_telemetry; this adds no recording.
--
-- The log does not say which chat a call came from. A SITTING is one person's
-- calls with no gap longer than 30 minutes; it can hold several chats (one
-- person's day came out as a single sitting of 2,400 calls), so it is used
-- for two things only:
--
-- 1. Which work a call belongs to. `markers` is the list of tools that only
--    one kind of work uses (a skill's own start and save tools; the page
--    sends them from WORK in caReviewLoops.js). A call is filed under the
--    marker the same person last used in that sitting, or, before the first
--    one, under the first one that follows. A sitting with no marker is
--    `marker` null. Splitting by project was tried and dropped: opening a
--    document or a drawing carries no project number, so most of a review's
--    calls fell out of the review.
-- 2. How often an answer is read again. Each answer is read once when it
--    arrives and again on the later calls of the chat, which is where most
--    of the cost is. The count of later calls in the sitting is capped, low
--    and high (`reread_low_*`, `reread_high_*`; the page sends the two caps
--    from USAGE), because a chat does not carry an answer for ever.
--
-- A call with no size on record (before 2026-12-31) takes the average size of
-- that tool's sized answers in the last 120 days, else the average over all
-- tools; `sized_calls` says how many needed no such guess.
--
-- `heaviest` is true on the calls of the ONE person with the most calls in
-- the period, so the page can show the connector with and without them (the
-- person who builds the PMS is an outlier). It does not say who that is.
--
-- It returns counts only: no person, no project, no question text.
-- SECURITY INVOKER: the log is readable by PMS admins only. About 300 ms on
-- 27,600 calls (2026-12-31).

create or replace function public.pms_mcp_usage_daily(
   p_days integer default 30, p_markers text[] default '{}',
   p_steps_low integer default 10, p_steps_high integer default 40)
 returns table (
   day date, marker text, heaviest boolean, calls integer, sized_calls integer,
   chars numeric, images numeric,
   reread_low_chars numeric, reread_low_images numeric,
   reread_high_chars numeric, reread_high_images numeric)
 language sql
 stable
 security invoker
 set search_path to 'public', 'pg_catalog'
as $function$
  with t as materialized (
    select m.id, m.tool, coalesce(m.caller_email, '') as who, m.created_at, m.result_chars, m.result_images,
           (m.tool = any(coalesce(p_markers, '{}'))) as is_marker
      from public.pms_mcp_telemetry m
     where m.created_at > now() - make_interval(days => greatest(1, least(coalesce(p_days, 30), 400)))),
  top as materialized (
    select t.who from t group by t.who order by count(*) desc, t.who limit 1),
  a as materialized (
    select m.tool, avg(m.result_chars) as c, avg(coalesce(m.result_images, 0)) as i
      from public.pms_mcp_telemetry m
     where m.result_chars is not null and m.created_at > now() - interval '120 days'
     group by m.tool),
  o as materialized (select avg(a.c) as c, avg(a.i) as i from a),
  e as (
    select t.id, t.tool, t.who, t.created_at, t.is_marker,
           coalesce(t.result_chars, a.c, o.c, 0)::numeric as chars,
           coalesce(t.result_images, a.i, o.i, 0)::numeric as imgs,
           (t.result_chars is not null) as sized,
           case when t.created_at - lag(t.created_at) over (partition by t.who order by t.created_at, t.id)
                     <= interval '30 minutes' then 0 else 1 end as starts
      from t left join a on a.tool = t.tool cross join o),
  g as (
    select e.*, sum(e.starts) over (partition by e.who order by e.created_at, e.id) as sit from e),
  r as (
    select g.*,
           count(*) over (partition by g.who, g.sit)
             - row_number() over (partition by g.who, g.sit order by g.created_at, g.id) as later,
           count(*) filter (where g.is_marker)
             over (partition by g.who, g.sit order by g.created_at, g.id) as run_no
      from g),
  w as (
    select r.*,
           coalesce(max(r.tool) filter (where r.is_marker) over (partition by r.who, r.sit, r.run_no),
                    max(r.tool) filter (where r.is_marker and r.run_no = 1) over (partition by r.who, r.sit)) as marker
      from r)
  select (w.created_at at time zone 'America/New_York')::date, w.marker,
         coalesce(w.who = (select top.who from top), false),
         count(*)::int, (count(*) filter (where w.sized))::int,
         round(sum(w.chars)), round(sum(w.imgs), 1),
         round(sum(w.chars * least(w.later, greatest(0, coalesce(p_steps_low, 10))))),
         round(sum(w.imgs * least(w.later, greatest(0, coalesce(p_steps_low, 10)))), 1),
         round(sum(w.chars * least(w.later, greatest(0, coalesce(p_steps_high, 40))))),
         round(sum(w.imgs * least(w.later, greatest(0, coalesce(p_steps_high, 40)))), 1)
    from w group by 1, 2, 3
$function$;

revoke all on function public.pms_mcp_usage_daily(integer, text[], integer, integer) from public, anon;
grant execute on function public.pms_mcp_usage_daily(integer, text[], integer, integer) to authenticated, service_role;
