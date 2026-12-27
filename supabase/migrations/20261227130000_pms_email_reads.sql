-- Claude's read of an email's attachments, kept in the database.
--
-- "Have Claude read the attachments" (Outlook pane, saved-email card) asked
-- Claude to save its read as "Claude read - <date>.md" beside the attachments
-- through the connector's upload_document. In production SharePoint refuses
-- that write: the connector's app registration has read-only consent (Graph
-- 403 on 2026-12-27, SAPX266031.00). So the read is saved HERE by the
-- connector (save_email_read), and the Outlook pane, which has the person's
-- own SharePoint access, writes the .md file into the email's folder and
-- marks the row filed. Until then the read is still found: read_email returns
-- the reads saved for that email.
--
-- Worth running first:
--   reads waiting to be filed to SharePoint
--     select email_record_id, created_by, created_at from public.pms_email_reads
--      where filed_at is null order by created_at desc;
--   reads per person per day
--     select created_by, created_at::date, count(*) from public.pms_email_reads group by 1, 2 order by 2 desc;
--
-- To undo: drop table public.pms_email_reads;
create table if not exists public.pms_email_reads (
  id              uuid        primary key default gen_random_uuid(),
  project_id      text        not null,
  email_record_id text        not null,
  sp_folder_url   text        not null default '',
  subject         text        not null default '',
  body            text        not null check (char_length(body) between 1 and 60000),
  created_by      text        not null default '',
  created_at      timestamptz not null default now(),
  filed_at        timestamptz,
  filed_by        text        not null default '',
  file_name       text        not null default '',
  file_url        text        not null default ''
);
create index if not exists pms_email_reads_email_idx on public.pms_email_reads (email_record_id, created_at desc);
create index if not exists pms_email_reads_folder_idx on public.pms_email_reads (sp_folder_url) where filed_at is null;

alter table public.pms_email_reads enable row level security;

-- Read: anyone who may open the project. Asked by project id, which resolves
-- to the project NUMBER the permission tables are keyed by.
drop policy if exists "pms_email_reads select" on public.pms_email_reads;
create policy "pms_email_reads select" on public.pms_email_reads
  for select to authenticated
  using (public.pms_can_view_project_id(project_id));

-- The pane marks a read as filed. Only the four "filed" columns can be
-- written by a signed-in person (column grant below): the read's text and who
-- it belongs to are the connector's.
drop policy if exists "pms_email_reads mark filed" on public.pms_email_reads;
create policy "pms_email_reads mark filed" on public.pms_email_reads
  for update to authenticated
  using (public.pms_can_view_project_id(project_id))
  with check (public.pms_can_view_project_id(project_id));

revoke all on public.pms_email_reads from anon, authenticated;
grant select on public.pms_email_reads to authenticated;
grant update (filed_at, filed_by, file_name, file_url) on public.pms_email_reads to authenticated;
grant all on public.pms_email_reads to service_role;
