-- Dated picture folders on the office drive.
--
-- The file index (pms_documents) leaves pictures out, so a folder that holds
-- only photos has no row there and nothing could tell that someone filed site
-- visit photos last week. The daily drive walk already reads those files and
-- drops them; it now keeps one row per DATED folder under a project's photos
-- folder ("05-<number>_PHOTOS/01-Pictures/2026-11-23_JT"), with how many
-- pictures the walk saw there. Read by the connector's
-- list_unlogged_site_photos (NY). No picture, name or thumbnail is stored.
--
-- first_seen_at is set once, on insert: the walk never sends it.
-- pictures is the count from the latest walk segment that met the folder, so
-- for a very large folder it can be a part of the whole.

create table if not exists public.pms_drive_photo_folders (
  project_prefix text not null,
  folder_path    text not null,
  pictures       integer not null default 0,
  -- The folder's id on the drive (az:<region>.<drive>:<path>), so a milestone
  -- logged from it can link to it.
  folder_id      text,
  first_seen_at  timestamptz not null default now(),
  last_seen_at   timestamptz not null default now(),
  primary key (project_prefix, folder_path)
);

create index if not exists pms_drive_photo_folders_first_seen
  on public.pms_drive_photo_folders (first_seen_at);

alter table public.pms_drive_photo_folders enable row level security;

revoke all on public.pms_drive_photo_folders from public, anon, authenticated;
grant all on public.pms_drive_photo_folders to service_role;
