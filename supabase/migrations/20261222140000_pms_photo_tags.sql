-- Photo tags: what Claude says one project photo shows.
--
-- The PMS Photos tab's "Tag photos" button sends one small copy of a picture
-- at a time to the connector (POST /pms-mcp/photo-tags), which asks Claude for
-- a one-line description, a few tags from a fixed list, a discipline and any
-- nameplate text, and writes ONE row here. The pictures themselves are not
-- changed: the connector cannot write to SharePoint or to the drive.
--
-- photo_key names the picture without holding it:
--   sp:<SharePoint item id>                       a photo in the project's SharePoint folder
--   drive:<folder hash>/<picture hash>            a photo on the network drive, the same
--                                                 two hashes as its kept preview
--                                                 (drivePhotoThumbPath, without the project id)
--
-- Who: reading needs projects.view on the row's project, the same rule as the
-- project itself. Nobody signed in can write: only the connector does (service
-- role), after it has checked the caller may EDIT the project.
--
-- Queries worth knowing:
--   how many photos are tagged per project
--     select project_id, count(*) from public.pms_photo_tags group by 1 order by 2 desc;
--   what one day of tagging was (each row is one paid Claude call)
--     select tagged_by, count(*) from public.pms_photo_tags
--      where tagged_at > now() - interval '1 day' group by 1;
--
-- To undo: drop table public.pms_photo_tags;
create table if not exists public.pms_photo_tags (
  project_id  text        not null,
  photo_key   text        not null,
  source      text        not null check (source in ('sharepoint', 'drive')),
  folder      text        not null default '',
  name        text        not null default '',
  description text        not null default '',
  tags        text[]      not null default '{}',
  discipline  text        not null default '',
  nameplate   text        not null default '',
  model       text        not null default '',
  tagged_by   text        not null default '',
  tagged_at   timestamptz not null default now(),
  constraint pms_photo_tags_pkey primary key (project_id, photo_key)
);
create index if not exists pms_photo_tags_tags_idx on public.pms_photo_tags using gin (tags);
create index if not exists pms_photo_tags_recent_idx on public.pms_photo_tags (project_id, tagged_at desc);

alter table public.pms_photo_tags enable row level security;

drop policy if exists "pms_photo_tags select" on public.pms_photo_tags;
create policy "pms_photo_tags select" on public.pms_photo_tags
  for select to authenticated
  using (public.pms_has_cap('projects.view', project_id));

revoke all on public.pms_photo_tags from anon, authenticated;
grant select on public.pms_photo_tags to authenticated;
grant all on public.pms_photo_tags to service_role;
