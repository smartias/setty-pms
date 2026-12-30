-- Comps facts for a project whose scope was reconstructed from its records,
-- and the list of projects that still have no scope.
--
-- Most records brought in from the office drives have no scope (496 of 608 on
-- 2026-12-30: every DC and Baltimore project, 142 in NY). A Claude run reads
-- the RFP, filed emails and issued drawings and saves a description to the
-- project record through the connector's save_scope_record, which locks it.
-- The facts marketing and fee comps ask for (size, facility, type of work,
-- agency, systems, construction cost, location, dates) are kept HERE as one
-- row per project, so search_project_comps can filter them without reading
-- every project document. A project the records say too little about gets a
-- row with status 'insufficient' and no change to its record, so the next run
-- does not read it again.
--
-- The connector writes these rows (service role). Nothing here feeds a fee:
-- square footage and construction cost on the project record are untouched.
--
-- Worth running first:
--   how far the run has got, by office
--     select team, status, count(*) from public.pms_project_comps group by 1, 2 order by 1, 2;
--   what is still to do
--     select team, count(*) from public.pms_projects_missing_scope() group by 1;
--
-- To undo: drop function public.pms_projects_missing_scope();
--          drop table public.pms_project_comps;
create table if not exists public.pms_project_comps (
  project_id        text        primary key,
  project_number    text        not null default '',
  project_name      text        not null default '',
  team              text,
  status            text        not null check (status in ('recorded', 'insufficient')),
  summary           text        not null default '' check (char_length(summary) <= 4000),
  facts             jsonb       not null default '{}'::jsonb,
  search_text       text        not null default '',
  construction_cost numeric,
  size_sf           numeric,
  created_by        text        not null default '',
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index if not exists pms_project_comps_status_idx on public.pms_project_comps (status, team);

alter table public.pms_project_comps enable row level security;

-- Read: anyone who may open the project. The cost figure is the project's
-- construction cost, not a fee; the project card already shows it.
drop policy if exists "pms_project_comps select" on public.pms_project_comps;
create policy "pms_project_comps select" on public.pms_project_comps
  for select to authenticated
  using (public.pms_can_view_project_id(project_id));

revoke all on public.pms_project_comps from anon, authenticated;
grant select on public.pms_project_comps to authenticated;
grant all on public.pms_project_comps to service_role;

-- Projects with no scope text and no scope lock. Each project document is
-- unpacked once (jsonb_to_record), as pms_projects_slim() does: reading
-- project->>'x' per field fetches the stored document again for every field.
create or replace function public.pms_projects_missing_scope()
returns table (pid text, pn text, nm text, status text, team text, archived boolean)
language sql
stable
security invoker
set search_path = public, pg_temp
as $fn$
  select p.id::text, btrim(coalesce(r."projectNumber", '')), coalesce(r.name, ''), coalesce(r.status, ''),
         p.team::text, coalesce(r.archived = 'true'::jsonb, false)
  from public.pms_projects p,
       lateral jsonb_to_record(p.project) as r(
         name text, "projectNumber" text, status text, archived jsonb,
         "scopeContent" text, "scopeLocked" jsonb, "proposalFinalized" jsonb)
  where not coalesce(r."scopeLocked" = 'true'::jsonb, false)
    and (r."proposalFinalized" is null or r."proposalFinalized" = 'null'::jsonb)
    and char_length(btrim(regexp_replace(regexp_replace(coalesce(r."scopeContent", ''), '<[^>]+>', ' ', 'g'), '&nbsp;|\s+', ' ', 'g'))) < 40
  order by p.id;
$fn$;

revoke all on function public.pms_projects_missing_scope() from public, anon, authenticated;
grant execute on function public.pms_projects_missing_scope() to service_role;
