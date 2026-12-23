-- The connector's two portfolio reads, unpacked once per project.
--
-- Nearly every connector tool call starts by reading a few fields out of EVERY
-- project document (getProjectsUnfiltered and loadProjectRefs in
-- pms-mcp/index.ts). Written as `project->>'x'` per field, Postgres fetches and
-- unpacks the whole stored document again for each field: 31 times per project
-- for the wide read. Timed on production on 2026-12-23 (677 projects):
-- 854 ms that way, 54 ms with the document unpacked once (jsonb_to_record).
--
-- That afternoon several Claude reviews ran at once, the wide read ran 468
-- times in ten minutes, other statements timed out behind it and the database
-- restarted (20:58 UTC). Saves from the PMS pages failed while it did.
--
-- Output columns carry the SAME names the connector's PostgREST aliases had, so
-- the code that maps a row is unchanged. The connector falls back to the old
-- query when these functions are missing.
--
-- Keep the column list in step with SLIM in index.ts
-- (projectsSlimRead.test.mjs fails when they differ).

create or replace function public.pms_projects_slim()
returns table (
  pid text, name text, "projectNumber" text, status text, owner text, archived jsonb,
  prime text, "clientName" text, "projectType" text, "projectCity" text, "projectState" text,
  "buildingCategory" text, "contractNumber" text, "primeProjectNumber" text, "driveNumber" text,
  "projectAddress" text, "projectManager" text, "deputyProjectManager" text, "drivePath" text,
  directory jsonb, "teamMembers" jsonb, "isTaskOrder" jsonb, "taskOrderTermContractId" text,
  "relatedGroup" text, "relatedRole" text, team text,
  milestones jsonb, rfis jsonb, submittals jsonb, notes jsonb, "changeOrders" jsonb
)
language sql
stable
security invoker
set search_path = public, pg_temp
as $fn$
  select r.id, r.name, r."projectNumber", r.status, r.owner, r.archived,
         r.prime, r."clientName", r."projectType", r."projectCity", r."projectState",
         r."buildingCategory", r."contractNumber", r."primeProjectNumber", r."driveNumber",
         r."projectAddress", r."projectManager", r."deputyProjectManager", r."createdFrom"->>'drivePath',
         r.directory, r."teamMembers", r."isTaskOrder", r."taskOrderTermContractId",
         r."relatedGroup", r."relatedRole", p.team::text,
         r.milestones, r.rfis, r.submittals, r.notes, r."changeOrders"
  from public.pms_projects p,
       lateral jsonb_to_record(p.project) as r(
         id text, name text, "projectNumber" text, status text, owner text, archived jsonb,
         prime text, "clientName" text, "projectType" text, "projectCity" text, "projectState" text,
         "buildingCategory" text, "contractNumber" text, "primeProjectNumber" text, "driveNumber" text,
         "projectAddress" text, "projectManager" text, "deputyProjectManager" text, "createdFrom" jsonb,
         directory jsonb, "teamMembers" jsonb, "isTaskOrder" jsonb, "taskOrderTermContractId" text,
         "relatedGroup" text, "relatedRole" text,
         milestones jsonb, rfis jsonb, submittals jsonb, notes jsonb, "changeOrders" jsonb)
  order by p.id;
$fn$;

create or replace function public.pms_project_refs()
returns table (pid text, pn text, nm text, team text)
language sql
stable
security invoker
set search_path = public, pg_temp
as $fn$
  select r.id, r."projectNumber", r.name, p.team::text
  from public.pms_projects p,
       lateral jsonb_to_record(p.project) as r(id text, name text, "projectNumber" text)
  order by p.id;
$fn$;

-- Only the connector (service role) calls these. They run as the caller, so
-- row security would still apply, but nobody else needs the whole portfolio.
revoke all on function public.pms_projects_slim() from public, anon, authenticated;
revoke all on function public.pms_project_refs() from public, anon, authenticated;
grant execute on function public.pms_projects_slim() to service_role;
grant execute on function public.pms_project_refs() to service_role;
