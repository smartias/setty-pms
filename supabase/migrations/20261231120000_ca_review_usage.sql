-- pms_ca_review_usage(days): what each saved Claude review asked of the
-- connector, for the Admin console's "Review loop" tab.
--
-- One row per review that has a start and a save within three hours: how many
-- connector calls fell inside that window on that project, how much text and
-- how many pictures they sent back (result_chars / result_images, recorded
-- since migration 20261231110000), and how much of that the chat read AGAIN on
-- later steps (reread_*: for each call, the size of every earlier answer; a
-- chat re-reads its whole history on each step).
--
-- It stores nothing and is not a bill: reviews run in a chat on a seat. The
-- page turns these counts into a rough token and API-price range
-- (caReviewLoops.js, `usage`). Calls are matched by project and time, so two
-- reviews running at once on one project count each other's calls:
-- shared_window marks those, and the page leaves them out of its medians.
--
-- SECURITY INVOKER: pms_mcp_telemetry is readable by PMS admins only, so
-- anyone else gets no rows. 0.4 s on 111 reviews and 11,500 calls (2026-12-31);
-- the three MATERIALIZED steps matter (without them the overlap check ran once
-- per call and it took 2.1 s).

create or replace function public.pms_ca_review_usage(p_days integer default 60)
 returns table (
   project_number text, item_type text, number text, started_at timestamptz, saved_at timestamptz,
   shared_window boolean, review_chars integer,
   calls integer, sized_calls integer, chars bigint, images integer, reread_chars bigint, reread_images bigint)
 language sql
 stable
 security invoker
 set search_path to 'public', 'pg_catalog'
as $function$
  with r as materialized (
    select l.project_number, l.item_type, l.number, l.started_at, l.saved_at, l.review_chars
      from public.pms_ca_review_loops(p_days) l
     where l.started_at is not null
       and l.saved_at between l.started_at and l.started_at + interval '3 hours'),
  ro as materialized (
    select r.*, exists (
             select 1 from r o
              where upper(o.project_number) = upper(r.project_number)
                and (o.item_type, o.number) is distinct from (r.item_type, r.number)
                and o.started_at < r.saved_at and o.saved_at > r.started_at) as shared_window
      from r),
  tel as materialized (
    select upper(t.project_number) as pn, t.created_at, t.id, t.result_chars, t.result_images
      from public.pms_mcp_telemetry t
     where t.project_number is not null
       and t.created_at > now() - make_interval(days => greatest(1, least(coalesce(p_days, 60), 400)) + 1)),
  t as (
    select ro.project_number, ro.item_type, ro.number,
           tt.result_chars is not null as sized,
           coalesce(tt.result_chars, 0) as c, coalesce(tt.result_images, 0) as im,
           sum(coalesce(tt.result_chars, 0)) over w - coalesce(tt.result_chars, 0) as before_c,
           sum(coalesce(tt.result_images, 0)) over w - coalesce(tt.result_images, 0) as before_im
      from ro join tel tt on tt.pn = upper(ro.project_number) and tt.created_at between ro.started_at and ro.saved_at
    window w as (partition by ro.project_number, ro.item_type, ro.number
                 order by tt.created_at, tt.id rows between unbounded preceding and current row)),
  g as (
    select t.project_number, t.item_type, t.number,
           count(*)::int as calls, (count(*) filter (where t.sized))::int as sized_calls,
           sum(t.c)::bigint as chars, sum(t.im)::int as images,
           sum(t.before_c)::bigint as reread_chars, sum(t.before_im)::bigint as reread_images
      from t group by 1, 2, 3)
  select ro.project_number, ro.item_type, ro.number, ro.started_at, ro.saved_at, ro.shared_window, ro.review_chars,
         g.calls, g.sized_calls, g.chars, g.images, g.reread_chars, g.reread_images
    from ro join g using (project_number, item_type, number)
$function$;

revoke all on function public.pms_ca_review_usage(integer) from public, anon;
grant execute on function public.pms_ca_review_usage(integer) to authenticated, service_role;
