-- Keep the PMS-logged rows in pms_rfis current (2026-12-01).
--
-- What the tables are. RFIs and submittals logged in the PMS live in the
-- project document (project->'rfis' / 'submittals'); pms_ca_items is a live
-- copy of those, kept by a trigger. pms_rfis and pms_submittals are something
-- else: the Newforma REGISTER SNAPSHOT, loaded from report files in June, July
-- and October 2026, with fields the PMS log does not have (reviewer, review
-- days, the event tables). About half their rows exist nowhere else. The
-- Intelligence page reads them: pms_person_work and pms_contractor_stats parse
-- Newforma's response text, the heatmap uses them for projects with no PMS
-- log, and pms_register_asof labels how old the snapshot is. They are an
-- archive, not a duplicate to drop.
--
-- What was wrong. A nightly job (pg_cron "rfi-json-to-table-sync") copies
-- PMS-logged RFIs into pms_rfis so the heatmap's RFI-frequency signal sees
-- recent ones. The copy was insert-only:
--   - A row was never updated. On 2026-12-01, 16 of the 243 copied rows had a
--     different status from the PMS (4 still open after being closed) and 2
--     had no answer although the RFI had been answered.
--   - 66 rows no longer matched any RFI: 57 sat under a project number the
--     project no longer has, so the same RFIs were counted twice (once under
--     the old number, once under the new).
--   - project_id was never filled (all 243 null).
--   - Two RFIs sharing a number in one project would have hit the unique key
--     on (project_number, rfi_id) and failed the whole run.
--
-- Now each run makes the copied rows match the PMS: removes the ones with no
-- RFI behind them, updates the ones that changed, inserts the new ones, and
-- fills project_id. It only ever touches rows it created itself (source_file
-- starting 'json-'); rows loaded from a Newforma report are never changed or
-- deleted. Same name, arguments and return type (the number inserted), so the
-- existing cron job calls it unchanged.
--
-- Not changed: which RFIs are copied (a number and a question are required,
-- as before; 99 PMS RFIs have no question text), and submittals, which were
-- never copied.
--
-- The function was created by hand in production and had no file here. It
-- calls pms_rfi_themes(), also production-only, so a database built only from
-- this folder gets the function but cannot run it; nothing schedules it there.
-- Idempotent (create or replace).

create or replace function public.pms_sync_rfis_from_json()
 returns integer
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  n_deleted integer := 0;
  n_updated integer := 0;
  n_inserted integer := 0;
begin
  -- The PMS-logged RFIs worth copying, one per (project number, RFI number).
  -- When a project has two RFIs with the same number the newest by position
  -- in the list wins, so the unique key cannot fail the run.
  create temporary table _pms_json_rfis on commit drop as
    select distinct on (project_number, rfi_id) *
      from (
        select p.id                               as project_id,
               p.project->>'projectNumber'        as project_number,
               p.project->>'name'                 as project_name,
               r.item->>'number'                  as rfi_id,
               r.item->>'title'                   as subject,
               nullif(r.item->>'discipline', '')  as discipline,
               nullif(r.item->>'status', '')      as status,
               nullif(r.item->>'description', '') as question,
               nullif(r.item->>'response', '')    as answer,
               (substring(r.item->>'dateReceived'  from '^\d{4}-\d{2}-\d{2}'))::date as received,
               (substring(r.item->>'dateResponded' from '^\d{4}-\d{2}-\d{2}'))::date as response_date,
               (substring(r.item->>'dueDate'       from '^\d{4}-\d{2}-\d{2}'))::date as due_date,
               r.ord
          from public.pms_projects p
          cross join lateral jsonb_array_elements(
            case when jsonb_typeof(p.project->'rfis') = 'array' then p.project->'rfis' else '[]'::jsonb end
          ) with ordinality as r(item, ord)
         where coalesce(p.project->>'projectNumber', '') <> ''
           and coalesce(r.item->>'number', '') <> ''
           and coalesce(r.item->>'description', '') <> ''
      ) j
     order by project_number, rfi_id, ord desc;

  -- 1) Copied rows with no RFI behind them any more (deleted or renumbered in
  --    the PMS, or the project's number changed). Never a Newforma row, and
  --    never one that has review events attached.
  delete from public.pms_rfis t
   where t.source_file like 'json-%'
     and not exists (select 1 from _pms_json_rfis j
                      where j.project_number = t.project_number and j.rfi_id = t.rfi_id)
     and not exists (select 1 from public.pms_rfi_events e
                      where e.project_number = t.project_number and e.rfi_id = t.rfi_id);
  get diagnostics n_deleted = row_count;

  -- 2) Copied rows that no longer say what the PMS says.
  update public.pms_rfis t
     set project_id    = j.project_id,
         project_name  = j.project_name,
         subject       = j.subject,
         discipline    = j.discipline,
         status        = j.status,
         question      = j.question,
         answer        = j.answer,
         received      = j.received,
         response_date = j.response_date,
         due_date      = j.due_date,
         review_days   = case when j.response_date is not null and j.received is not null
                              then greatest(j.response_date - j.received, 0) end,
         themes        = public.pms_rfi_themes(coalesce(j.subject, '') || ' ' || coalesce(j.question, ''))
    from _pms_json_rfis j
   where t.source_file like 'json-%'
     and t.project_number = j.project_number and t.rfi_id = j.rfi_id
     and (t.project_id, t.project_name, t.subject, t.discipline, t.status, t.question, t.answer,
          t.received, t.response_date, t.due_date)
         is distinct from
         (j.project_id, j.project_name, j.subject, j.discipline, j.status, j.question, j.answer,
          j.received, j.response_date, j.due_date);
  get diagnostics n_updated = row_count;

  -- 3) New ones. A number a Newforma row already holds is left to that row.
  insert into public.pms_rfis (id, project_id, project_number, project_name, rfi_id, subject, discipline, status,
     question, answer, received, response_date, due_date, review_days, themes, source_file, loaded_at)
  select gen_random_uuid(), j.project_id, j.project_number, j.project_name, j.rfi_id, j.subject, j.discipline, j.status,
         j.question, j.answer, j.received, j.response_date, j.due_date,
         case when j.response_date is not null and j.received is not null
              then greatest(j.response_date - j.received, 0) end,
         public.pms_rfi_themes(coalesce(j.subject, '') || ' ' || coalesce(j.question, '')),
         'json-autosync', now()
    from _pms_json_rfis j
   where not exists (select 1 from public.pms_rfis t
                      where t.project_number = j.project_number and t.rfi_id = j.rfi_id);
  get diagnostics n_inserted = row_count;

  drop table _pms_json_rfis;

  if n_deleted + n_updated + n_inserted > 0 then
    raise log '[rfi-json-to-table-sync] inserted %, updated %, removed %', n_inserted, n_updated, n_deleted;
  end if;
  return n_inserted;
end;
$function$;

revoke all on function public.pms_sync_rfis_from_json() from public, anon, authenticated;
grant execute on function public.pms_sync_rfis_from_json() to service_role;
