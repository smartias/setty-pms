-- A filed email belongs to a project that exists (2026-12-01).
--
-- pms_project_emails is a filed email's only record (the project document has
-- had no `emails` list since 20261201120000). Nothing tied its project_id to
-- pms_projects, so deleting a project left its emails pointing at nothing:
-- three already do, from April 2026, before save history was kept (project ids
-- 0sunfs44, 2iwnpjoc, lz2977yi; one email each).
--
-- A project that still has filed emails can no longer be deleted: the delete
-- fails with 23503 and the PMS keeps the project (archived) and says why.
-- Deleting the emails along with the project (ON DELETE CASCADE) was the other
-- choice; refusing was chosen because a filed email is correspondence the firm
-- may need, and the PMS only ever deletes archived projects in bulk ("Clean up
-- archived projects"), where one misjudged cutoff would take their emails too.
--
-- NOT VALID: the rule applies to every new row and every delete from now on,
-- without checking the three existing orphans (which would make this fail).
-- To check them later: alter table ... validate constraint ..., after dealing
-- with those three rows.
--
-- Rollback: alter table public.pms_project_emails drop constraint pms_project_emails_project_id_fkey;

do $$
begin
  if to_regclass('public.pms_project_emails') is null or to_regclass('public.pms_projects') is null then
    raise notice 'pms_project_emails or pms_projects missing: foreign key not added.';
    return;
  end if;
  if exists (select 1 from pg_constraint where conname = 'pms_project_emails_project_id_fkey'
             and conrelid = 'public.pms_project_emails'::regclass) then
    return;
  end if;
  alter table public.pms_project_emails
    add constraint pms_project_emails_project_id_fkey
    foreign key (project_id) references public.pms_projects(id)
    on delete restrict
    not valid;
end
$$;
