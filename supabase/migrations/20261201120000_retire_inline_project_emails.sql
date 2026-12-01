-- Retire the emails[] list inside each project document (2026-12-01).
--
-- A filed email used to be stored twice: a row in pms_project_emails (subject,
-- body, search text) and an entry in pms_projects.project->'emails'. Since the
-- slim-load change the PMS pages no longer read the list (they load
-- pms_projects_slim, which leaves it out, and read the table); the Outlook
-- add-in kept writing it. On 2026-12-01 it held 19,410 entries across 319
-- projects against 31,600 table rows, so it was a partial duplicate, and it
-- was the largest thing in the document (14 MB in all, 1.4 MB on one project).
-- Every save of such a project rewrote it, and pms_projects_history copied it
-- again with every save.
--
-- What this does, in order:
--   1. Copies every project's list to backups.pms_projects_inline_emails_20261201.
--      Nothing is thrown away.
--   2. Changes the guard trigger function. It used to PUT THE LIST BACK when a
--      save arrived without one; it now removes the key from every insert and
--      update. That is what stops an Outlook pane still running the old add-in
--      (which sends the list with each email it files) from re-creating it;
--      that pane still writes the table row, so the email is not lost.
--   3. Removes the key from every project row.
--
-- 80 entries in the list have no row in pms_project_emails for their project
-- (21 of them are filed under another project). They are NOT copied into the
-- table: deleting or moving an email in the PMS removes its table row and
-- leaves the list entry behind, so these are most likely emails that were
-- removed on purpose, and the entries carry no body in any case. They are in
-- the backup table. To list them:
--   select b.project_number, e->>'subject' as subject, e->>'date' as email_date,
--          e->>'savedBy' as saved_by, e->>'spFolderUrl' as sharepoint_folder
--     from backups.pms_projects_inline_emails_20261201 b,
--          jsonb_array_elements(b.emails) e
--    where not exists (select 1 from public.pms_project_emails t
--                       where t.project_id = b.project_id
--                         and (t.record_id = e->>'id' or t.msg_id = e->>'msgId'));
--
-- `version` is deliberately NOT bumped by step 3, an exception to the rule for
-- SQL edits of pms_projects. That rule protects an edit from being overwritten
-- by an open tab holding the old document. No client holds this key (pages and
-- the add-in load the document without it), so nothing can write it back, and
-- bumping 618 versions would give every open tab a save conflict for nothing.
-- updated_at and updated_by are left alone for the same reason. The "updated
-- elsewhere" banner stays quiet because it compares versions.
--
-- Side effect: the history trigger records each changed row once, as it does
-- for any change (changed_by is the migration's database role). Those rows
-- hold the document WITH its list, a second copy of what step 1 saved.
--
-- pms_projects_slim (project - 'emails') is left as it is; it is now the same
-- as the table and both clients keep using it. pms_candidate_project_blob and
-- the PMS new-project template still put an empty `emails` key in a new
-- document; the trigger drops it.
--
-- Idempotent: the backup is taken only if its table does not exist yet, and
-- steps 2 and 3 are no-ops the second time.

create schema if not exists backups;

-- ── 1. Keep a copy ───────────────────────────────────────────────────────────
do $$
begin
  if to_regclass('backups.pms_projects_inline_emails_20261201') is null then
    create table backups.pms_projects_inline_emails_20261201 as
      select p.id                          as project_id,
             p.project->>'projectNumber'   as project_number,
             p.version                     as project_version,
             p.project->'emails'           as emails,
             now()                         as copied_at
        from public.pms_projects p
       where jsonb_typeof(p.project->'emails') = 'array'
         and jsonb_array_length(p.project->'emails') > 0;
    alter table backups.pms_projects_inline_emails_20261201 enable row level security;
    comment on table backups.pms_projects_inline_emails_20261201 is
      'project->emails of every pms_projects row as it was when the inline list was retired (migration 20261201120000). Bodies were never in it; they are in public.pms_project_emails.';
  end if;
end
$$;

-- ── 2. The guard now removes the key instead of restoring it ─────────────────
-- Same function name: production's trigger trg_pms_projects_slim_email_bodies
-- (made by hand) already calls it. It fires BEFORE the row is written, after
-- trg_pms_projects_history (triggers run in name order), so history still sees
-- what the client sent.
create or replace function public.pms_projects_slim_email_bodies()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
begin
  if new.project ? 'emails' then
    new.project := new.project - 'emails';
  end if;
  return new;
end $function$;

-- A database built only from this folder (preview branches) has the function
-- but not the hand-made trigger; give it one so it behaves like production.
do $$
begin
  if not exists (select 1 from pg_trigger
                  where tgrelid = 'public.pms_projects'::regclass
                    and tgname = 'trg_pms_projects_slim_email_bodies') then
    create trigger trg_pms_projects_slim_email_bodies
      before insert or update on public.pms_projects
      for each row execute function public.pms_projects_slim_email_bodies();
  end if;
end
$$;

-- ── 3. Remove the key from every project ─────────────────────────────────────
update public.pms_projects
   set project = project - 'emails'
 where project ? 'emails';
