-- The site-report-photos bucket accepted uploads and overwrites from anyone,
-- signed in or not (two policies "TO public" from June 2026, before the suite
-- had a sign-in). SiteReport.html has sent the user's sign-in token with every
-- upload since then, so this only closes the door nobody should be using.
--
-- Uploads now need a sign-in and the field.report capability, the same test
-- pms_site_reports rows carry. The bucket stays public for READING: a saved
-- report holds plain image URLs, and the Word export fetches them.
--
-- Mirrors 20261125170000_staff_photos_bucket.sql. The select policy is what
-- lets an upload with x-upsert replace an existing object.

drop policy if exists "site_report_photos anon insert" on storage.objects;
drop policy if exists "site_report_photos anon update" on storage.objects;

drop policy if exists "site_report_photos select" on storage.objects;
create policy "site_report_photos select" on storage.objects
  for select to authenticated
  using (bucket_id = 'site-report-photos');

drop policy if exists "site_report_photos insert" on storage.objects;
create policy "site_report_photos insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'site-report-photos' and public.pms_has_cap('field.report', null));

drop policy if exists "site_report_photos update" on storage.objects;
create policy "site_report_photos update" on storage.objects
  for update to authenticated
  using (bucket_id = 'site-report-photos' and public.pms_has_cap('field.report', null))
  with check (bucket_id = 'site-report-photos' and public.pms_has_cap('field.report', null));

-- To undo (as a new migration): drop the three policies above and recreate
--   create policy "site_report_photos anon insert" on storage.objects for insert to public
--     with check (bucket_id = 'site-report-photos');
--   create policy "site_report_photos anon update" on storage.objects for update to public
--     using (bucket_id = 'site-report-photos') with check (bucket_id = 'site-report-photos');
