-- Timesheet hours: let SETTYfy send them, and let a load replace a whole period.
--
-- 20261221150000 made the tables and pms_timesheet_load() for a file an admin
-- uploads. This lets the pms-billing-feed function call the same loader for
-- POST /pms-billing-feed/v1/pms/timesheet-hours (SETTYfy pushes hours on a
-- schedule; the function checks the 'settyfy_feed' bearer token and calls the
-- database with the service key).
--
-- Two changes to pms_timesheet_load():
--   1. The service role may call it, as well as a PMS admin.
--   2. p_from / p_to (both or neither). With them the rows are the WHOLE truth
--      for that period: hours already stored inside it that the rows do not
--      repeat are removed, so an entry deleted in SETTYfy goes away here on the
--      next post. An empty list with a period clears it. Without a period the
--      load only adds and replaces, as before.
--
-- The old two-argument function is dropped so there is one function, not an
-- overload PostgREST has to choose between. The Admin console calls it with
-- named arguments (p_rows, p_file_name), which the new one still takes.

alter table public.pms_timesheet_loads
  add column if not exists removed integer not null default 0;   -- rows deleted by a period replace

drop function if exists public.pms_timesheet_load(jsonb, text);

create or replace function public.pms_timesheet_load(
  p_rows jsonb,
  p_file_name text default null,
  p_from date default null,
  p_to date default null
)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'pg_catalog'
as $$
declare
  v_service boolean := coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') = 'service_role';
  v_load  bigint;
  v_rows  integer;
  v_ins   integer;
  v_upd   integer;
  v_del   integer := 0;
  v_hours numeric;
  v_from  date;
  v_to    date;
  v_bad   integer;
begin
  if not (v_service or is_pms_admin()) then
    raise exception 'Only a PMS admin can load timesheet hours.' using errcode = '42501';
  end if;
  if (p_from is null) <> (p_to is null) then
    raise exception 'Give both ends of the period, or neither.';
  end if;
  if p_from > p_to then
    raise exception 'The period starts after it ends.';
  end if;
  if p_to - p_from > 366 then
    raise exception 'The period is longer than a year; load it in smaller pieces.';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'There are no rows to load.';
  end if;
  if jsonb_array_length(p_rows) = 0 and p_from is null then
    raise exception 'There are no rows to load.';
  end if;
  if jsonb_array_length(p_rows) > 20000 then
    raise exception 'This file has % rows; load at most 20000 at a time (split it by month).', jsonb_array_length(p_rows);
  end if;

  drop table if exists _ts_in;
  drop table if exists _ts_agg;
  create temporary table _ts_in on commit drop as
  select upper(btrim(coalesce(r->>'project_number', '')))                    as project_number,
         case when r->>'work_date' ~ '^\d{4}-\d{2}-\d{2}$'
              then (r->>'work_date')::date end                               as work_date,
         btrim(coalesce(r->>'employee', ''))                                 as employee,
         nullif(lower(btrim(coalesce(r->>'employee_email', ''))), '')        as employee_email,
         btrim(coalesce(r->>'sov_line', ''))                                 as sov_line,
         case when r->>'hours' ~ '^-?\d+(\.\d+)?$'
              then round((r->>'hours')::numeric, 2) end                      as hours,
         nullif(btrim(coalesce(r->>'note', '')), '')                         as note
    from jsonb_array_elements(p_rows) as r;

  select count(*) into v_bad from _ts_in
   where project_number = '' or work_date is null or hours is null or hours = 0 or abs(hours) > 1000;
  if v_bad > 0 then
    raise exception '% of the rows have no project number, no date or no usable hours. Nothing was loaded.', v_bad;
  end if;
  if p_from is not null then
    select count(*) into v_bad from _ts_in where work_date < p_from or work_date > p_to;
    if v_bad > 0 then
      raise exception '% of the rows are dated outside % to %. Nothing was loaded.', v_bad, p_from, p_to;
    end if;
  end if;

  create temporary table _ts_agg on commit drop as
  select project_number, work_date,
         lower(coalesce(employee_email, employee))        as employee_key,
         lower(sov_line)                                  as sov_key,
         max(employee)                                    as employee,
         max(employee_email)                              as employee_email,
         max(sov_line)                                    as sov_line,
         sum(hours)                                       as hours,
         string_agg(distinct note, '; ')                  as note
    from _ts_in
   group by 1, 2, 3, 4
  having sum(hours) <> 0;

  insert into pms_timesheet_loads (loaded_by, file_name)
  values (coalesce(nullif(auth.jwt() ->> 'email', ''), case when v_service then 'service_role' end),
          left(nullif(btrim(coalesce(p_file_name, '')), ''), 300))
  returning id into v_load;

  -- A period replace: what is stored inside the period and not sent again goes.
  if p_from is not null then
    delete from pms_timesheet_hours h
     where h.work_date between p_from and p_to
       and not exists (
         select 1 from _ts_agg a
          where a.project_number = h.project_number and a.work_date = h.work_date
            and a.employee_key = h.employee_key and a.sov_key = lower(h.sov_line));
    get diagnostics v_del = row_count;
  end if;

  with up as (
    insert into pms_timesheet_hours
      (project_number, work_date, employee, employee_email, employee_key, sov_line, hours, note, load_id)
    select project_number, work_date, employee, employee_email, employee_key, sov_line, hours, note, v_load
      from _ts_agg
    on conflict (project_number, work_date, employee_key, lower(sov_line)) do update
      set hours = excluded.hours, note = excluded.note, employee = excluded.employee,
          employee_email = coalesce(excluded.employee_email, pms_timesheet_hours.employee_email),
          sov_line = excluded.sov_line, load_id = excluded.load_id, loaded_at = now()
    returning (xmax = 0) as is_new, hours, work_date
  )
  select count(*), count(*) filter (where is_new), count(*) filter (where not is_new),
         coalesce(sum(hours), 0), min(work_date), max(work_date)
    into v_rows, v_ins, v_upd, v_hours, v_from, v_to
    from up;

  update pms_timesheet_loads
     set row_count = v_rows, inserted = v_ins, updated = v_upd, removed = v_del,
         hours_total = v_hours, date_from = coalesce(p_from, v_from), date_to = coalesce(p_to, v_to)
   where id = v_load;

  return jsonb_build_object('load_id', v_load, 'rows', v_rows, 'inserted', v_ins, 'updated', v_upd,
                            'removed', v_del, 'hours', v_hours,
                            'date_from', coalesce(p_from, v_from), 'date_to', coalesce(p_to, v_to));
end;
$$;

revoke all on function public.pms_timesheet_load(jsonb, text, date, date) from public, anon;
grant execute on function public.pms_timesheet_load(jsonb, text, date, date) to authenticated, service_role;
