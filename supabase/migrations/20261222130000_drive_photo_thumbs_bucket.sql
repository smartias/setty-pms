-- Previews of pictures that stay on the office drive (Field Photos page,
-- "Pictures on the office drive" and the Gallery's "Office drive" button).
--
-- A project's PHOTOS folder on the network drive can hold hundreds of phone
-- pictures (400 is about 1.5 GB). The page lists the folder through the
-- connector and shows it as thumbnails without copying anything to SharePoint.
-- SharePoint makes its own thumbnails; the drive does not. So the first person
-- to see a picture makes a JPEG of at most 320 px in their browser and it is
-- kept here for everyone after:
--   <project id>/<hash of drive and folder>/<hash of name, size, date>.jpg
-- (drivePhotoThumbPath in drivePhotoImport.js). About 15 KB each. The picture
-- itself never leaves the drive.
--
-- PRIVATE bucket: a preview is read with the person's sign-in, never by a
-- public address. The first part of the path is the project id, and both
-- rules below ask the same question the project list asks: may this person
-- see that project (projects.view)? pms_has_cap answers no to anyone who is
-- not signed in with a @setty.com account.
--
-- There is no update or delete rule on purpose: a preview is written once.
-- A picture replaced on the drive gets a new name here (its size or date
-- changed) and the old preview is simply never asked for again. Old previews
-- can be removed by the service role; nothing depends on them, the page makes
-- a missing one again.
--
-- The 256 KB cap and the JPEG-only list are enforced by Storage itself,
-- whatever a page sends.
--
-- Undo (as a new migration): drop the two policies, then delete the bucket's
-- objects and the bucket through the Storage API or dashboard (Storage refuses
-- a plain SQL delete of objects). The page falls back to making each preview
-- every time; nothing else reads this bucket.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('drive-photo-thumbs', 'drive-photo-thumbs', false, 262144, array['image/jpeg'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "drive_photo_thumbs select" on storage.objects;
create policy "drive_photo_thumbs select" on storage.objects
  for select to authenticated
  using (bucket_id = 'drive-photo-thumbs'
         and public.pms_has_cap('projects.view', (storage.foldername(name))[1]));

drop policy if exists "drive_photo_thumbs insert" on storage.objects;
create policy "drive_photo_thumbs insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'drive-photo-thumbs'
              and public.pms_has_cap('projects.view', (storage.foldername(name))[1]));
