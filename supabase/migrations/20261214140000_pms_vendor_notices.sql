-- What the nightly RFI/submittal sync read from each vendor notification email.
--
-- rfi-submittal-autosync reads the Procore / Autodesk Forma / Kahua emails
-- filed on projects in Construction Administration. Until now it kept nothing:
-- every night it re-read every email with fixed text patterns and showed
-- nobody what it could not read (204 of 291 emails on 2026-12-14). From this
-- migration on, each email is read once and the result is one row here:
--
--   reader  'rules'   the fixed patterns read it
--           'claude'  the patterns could not; Claude returned the fields
--   kind    'rfi' / 'submittal'   the email is about that one item
--           'other'   it is not (weekly summary, overdue reminder, ...)
--
-- The sync builds project records from these rows. Rows are rebuildable:
-- deleting one makes the next run read that email again, and raising
-- READER_VERSION in notices.ts re-reads everything.
--
-- Worth running first:
--   -- what the sync has read, by vendor and reader
--   select vendor, reader, kind, count(*) from pms_vendor_notices group by 1,2,3 order by 1,2,3;
--   -- emails it could not use, and why
--   select n.vendor, n.error, e.subject from pms_vendor_notices n
--     join pms_project_emails e using (record_id) where n.error <> '' order by n.read_at desc;

create table if not exists public.pms_vendor_notices (
  record_id      text primary key references public.pms_project_emails(record_id) on delete cascade,
  project_id     text not null,
  vendor         text not null check (vendor in ('procore', 'forma', 'kahua')),
  kind           text not null check (kind in ('rfi', 'submittal', 'other')),
  reader         text not null check (reader in ('rules', 'claude')),
  reader_version integer not null,
  model          text not null default '',
  ext_number     text not null default '',
  human_number   text not null default '',
  revision       integer not null default 0,
  status         text not null default '',
  title          text not null default '',
  spec_section   text not null default '',
  due_date       text not null default '',
  ball_in_court  text not null default '',
  asked_by       text not null default '',
  question       text not null default '',
  date_initiated text not null default '',
  error          text not null default '',
  read_at        timestamptz not null default now()
);

create index if not exists pms_vendor_notices_project_idx
  on public.pms_vendor_notices (project_id);

alter table public.pms_vendor_notices enable row level security;

-- The sync writes with the service role, which bypasses these policies.
-- Administrators may read; nobody else can see or change the rows.
drop policy if exists vendor_notices_admin_read on public.pms_vendor_notices;
create policy vendor_notices_admin_read on public.pms_vendor_notices
  for select to authenticated using (is_pms_admin());

revoke all on public.pms_vendor_notices from anon, authenticated;
grant select on public.pms_vendor_notices to authenticated;
