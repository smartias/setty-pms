-- Timesheet hours from SETTYfy, loaded from a file.
--
-- SETTYfy (the intranet) owns timesheets. Until it serves them over an API,
-- an admin uploads its export (CSV or Excel) on the Admin console's
-- Integration tab; timesheetImport.js reads the file and calls
-- pms_timesheet_load() with the rows. Nothing else writes these tables.
--
-- One row per project, date, person and SOV line. Loading a file again, or a
-- later file that overlaps it, REPLACES the hours for the same key instead of
-- adding to them, so a re-run never doubles anything. An entry deleted in
-- SETTYfy after it was loaded stays here: an export cannot say what is gone.
-- To start a period over, delete it by date and load it again:
--   delete from public.pms_timesheet_hours where work_date between '2026-12-01' and '2026-12-31';
--
-- project_number is the firm's number as SETTYfy shows it, stored the way
-- pms_projects.project_number is (trimmed, upper case), and is NOT a foreign
-- key: SETTYfy carries projects the PMS has no record for. Join with
--   join public.pms_projects p on upper(p.project_number) = h.project_number
--
-- Hours by named person are personnel data: both tables are admin-only.
-- Nothing in the PMS pages reads them yet.

create table if not exists public.pms_timesheet_loads (
  id          bigint generated always as identity primary key,
  loaded_at   timestamptz not null default now(),
  loaded_by   text,
  file_name   text check (char_length(file_name) <= 300),
  row_count   integer not null default 0,   -- rows in the file after adding up duplicates
  inserted    integer not null default 0,   -- new keys
  updated     integer not null default 0,   -- keys that were already loaded (hours replaced)
  hours_total numeric(12,2) not null default 0,
  date_from   date,
  date_to     date
);

create table if not exists public.pms_timesheet_hours (
  id             bigint generated always as identity primary key,
  project_number text not null check (project_number <> '' and project_number = upper(btrim(project_number))),
  work_date      date not null,                -- the day, or the week/period date the export gives
  employee       text not null default '',     -- name as exported
  employee_email text,                         -- lower case, when the export has it
  employee_key   text not null default '',     -- lower(email, else name): who, for the key
  sov_line       text not null default '',     -- SOV line / phase / task as exported; '' when none
  hours          numeric(8,2) not null check (hours <> 0 and abs(hours) <= 1000),
  note           text,
  load_id        bigint references public.pms_timesheet_loads(id) on delete set null,
  loaded_at      timestamptz not null default now()
);

create unique index if not exists pms_timesheet_hours_key
  on public.pms_timesheet_hours (project_number, work_date, employee_key, lower(sov_line));
create index if not exists pms_timesheet_hours_date_idx
  on public.pms_timesheet_hours (work_date);

alter table public.pms_timesheet_loads enable row level security;
alter table public.pms_timesheet_hours enable row level security;

drop policy if exists timesheet_loads_admin_all on public.pms_timesheet_loads;
create policy timesheet_loads_admin_all on public.pms_timesheet_loads
  for all using (is_pms_admin()) with check (is_pms_admin());

drop policy if exists timesheet_hours_admin_all on public.pms_timesheet_hours;
create policy timesheet_hours_admin_all on public.pms_timesheet_hours
  for all using (is_pms_admin()) with check (is_pms_admin());

-- Load one file's rows in a single transaction: all of it goes in or none.
-- p_rows: [{ project_number, work_date (YYYY-MM-DD), hours, employee,
--            employee_email, sov_line, note }, ...]
-- Returns { load_id, rows, inserted, updated, hours, date_from, date_to }.
create or replace function public.pms_timesheet_load(p_rows jsonb, p_file_name text default null)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'pg_catalog'
as $$
declare
  v_load  bigint;
  v_rows  integer;
  v_ins   integer;
  v_upd   integer;
  v_hours numeric;
  v_from  date;
  v_to    date;
  v_bad   integer;
begin
  if not is_pms_admin() then
    raise exception 'Only a PMS admin can load timesheet hours.' using errcode = '42501';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'There are no rows to load.';
  end if;
  if jsonb_array_length(p_rows) > 20000 then
    raise exception 'This file has % rows; load at most 20000 at a time (split it by month).', jsonb_array_length(p_rows);
  end if;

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

  insert into pms_timesheet_loads (loaded_by, file_name)
  values (nullif(auth.jwt() ->> 'email', ''), left(nullif(btrim(coalesce(p_file_name, '')), ''), 300))
  returning id into v_load;

  with agg as (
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
    having sum(hours) <> 0
  ), up as (
    insert into pms_timesheet_hours
      (project_number, work_date, employee, employee_email, employee_key, sov_line, hours, note, load_id)
    select project_number, work_date, employee, employee_email, employee_key, sov_line, hours, note, v_load
      from agg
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
     set row_count = v_rows, inserted = v_ins, updated = v_upd,
         hours_total = v_hours, date_from = v_from, date_to = v_to
   where id = v_load;

  return jsonb_build_object('load_id', v_load, 'rows', v_rows, 'inserted', v_ins, 'updated', v_upd,
                            'hours', v_hours, 'date_from', v_from, 'date_to', v_to);
end;
$$;

revoke all on function public.pms_timesheet_load(jsonb, text) from public, anon;
grant execute on function public.pms_timesheet_load(jsonb, text) to authenticated;

-- Useful reads (as an admin, or in the SQL editor):
--
--   -- hours per project, with the PMS name where there is a record
--   select h.project_number, p.project->>'name' as name, sum(h.hours) as hours,
--          count(distinct h.employee_key) as people, min(h.work_date), max(h.work_date)
--     from public.pms_timesheet_hours h
--     left join public.pms_projects p on upper(p.project_number) = h.project_number
--    group by 1, 2 order by hours desc;
--
--   -- numbers in the hours that match no PMS project
--   select h.project_number, sum(h.hours) as hours
--     from public.pms_timesheet_hours h
--    where not exists (select 1 from public.pms_projects p where upper(p.project_number) = h.project_number)
--    group by 1 order by 2 desc;
--
--   -- what was loaded, newest first
--   select * from public.pms_timesheet_loads order by id desc limit 20;
