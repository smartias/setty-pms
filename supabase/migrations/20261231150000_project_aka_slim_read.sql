-- The short names people use for a project ("DSAI", "SCIC").
--
-- project.aka is a list of texts a person types on the Overview tab ("Also
-- known as"). The connector's project search reads it, so the portfolio read
-- returns one more column. On 2026-12-31 a third of the project searches found
-- nothing, and some were a job's nickname that is only in its scope text.
--
-- A function's return columns cannot be changed in place, so pms_projects_slim
-- is dropped and made again (in this one transaction); its grants are repeated
-- below. pms_project_refs is unchanged and repeated so the two stay in one
-- file. The connector deployed before this file reads the extra column as
-- nothing; the one deployed after it falls back to the per-field read only
-- when the function is missing.
--
-- Keep the column list in step with SLIM in index.ts
-- (projectsSlimRead.test.mjs fails when they differ).

drop function if exists public.pms_projects_slim();

create function public.pms_projects_slim()
returns table (
  pid text, name text, "projectNumber" text, status text, owner text, archived jsonb,
  prime text, "clientName" text, "projectType" text, "projectCity" text, "projectState" text,
  "buildingCategory" text, "contractNumber" text, "primeProjectNumber" text, "driveNumber" text, aka jsonb,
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
         r."buildingCategory", r."contractNumber", r."primeProjectNumber", r."driveNumber", r.aka,
         r."projectAddress", r."projectManager", r."deputyProjectManager", r."createdFrom"->>'drivePath',
         r.directory, r."teamMembers", r."isTaskOrder", r."taskOrderTermContractId",
         r."relatedGroup", r."relatedRole", p.team::text,
         r.milestones, r.rfis, r.submittals, r.notes, r."changeOrders"
  from public.pms_projects p,
       lateral jsonb_to_record(p.project) as r(
         id text, name text, "projectNumber" text, status text, owner text, archived jsonb,
         prime text, "clientName" text, "projectType" text, "projectCity" text, "projectState" text,
         "buildingCategory" text, "contractNumber" text, "primeProjectNumber" text, "driveNumber" text, aka jsonb,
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
