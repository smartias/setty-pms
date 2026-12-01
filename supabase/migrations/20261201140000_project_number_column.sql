-- Project number as a real column, and one active project per number
-- (2026-12-01).
--
-- The project number lived only inside the project document
-- (project->>'projectNumber'). Dozens of tables refer to a project by that
-- number, but the database knew nothing about it: nothing stopped two active
-- projects from carrying the same number, in which case every lookup by
-- number (the connector, documents, drawings, RFIs) would pick one of them
-- arbitrarily.
--
-- 1. pms_projects.project_number: a generated column, always equal to the
--    trimmed number in the document, null when the project has none (91
--    pursuits and proposals have no number yet). The document stays the source
--    of truth; pages keep reading and writing project.projectNumber and never
--    send this column. It exists so SQL, joins and constraints can use the
--    number without digging into the document.
--
-- 2. A unique index: two ACTIVE (not archived) projects cannot have the same
--    number, compared without regard to case. This is the rule the PMS "New
--    Project" dialog already applies (findDuplicateProjects: same number on an
--    active project is a hard block); the database now backs it for every
--    other path (editing a number, un-archiving, SQL, the connector).
--    Archived projects are left out on purpose: on 2026-12-01 three numbers
--    were each held by one active project and one archived record of the same
--    job (two merged duplicates, one cancelled), which is legitimate.
--
-- If two active projects do share a number when this runs, the unique index is
-- NOT created and a warning names them, rather than failing the migration
-- (a failed migration blocks every later one). There were none on 2026-12-01.
--
-- Not done here, on purpose: foreign keys from the tables that point at a
-- project (pms_project_emails.project_id and others). A foreign key has to say
-- what happens to those rows when a project is deleted: delete them too, or
-- refuse the delete. Today they are left behind, and the PMS deletes a project
-- with a plain DELETE. That is a decision about losing data, not a tidy-up.
--
-- Idempotent.

alter table public.pms_projects
  add column if not exists project_number text
  generated always as (nullif(btrim(project->>'projectNumber'), '')) stored;

comment on column public.pms_projects.project_number is
  'Generated from project->>''projectNumber'' (trimmed; null when blank). Read-only: change the number in the document.';

create index if not exists pms_projects_project_number_col_idx
  on public.pms_projects (project_number);

do $$
declare
  clashes text;
begin
  select string_agg(n || ' (' || ids || ')', '; ')
    into clashes
    from (select lower(project_number) as n, string_agg(id, ', ' order by id) as ids
            from public.pms_projects
           where project_number is not null
             and (project->>'archived') is distinct from 'true'
           group by 1
          having count(*) > 1) d;

  if clashes is not null then
    raise warning 'pms_projects_project_number_live_uniq NOT created: active projects share a number: %', clashes;
    return;
  end if;

  create unique index if not exists pms_projects_project_number_live_uniq
    on public.pms_projects (lower(project_number))
    where project_number is not null
      and (project->>'archived') is distinct from 'true';
end
$$;
