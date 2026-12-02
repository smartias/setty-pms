-- Remove email-signature pictures from filed emails' attachment names
-- (2026-12-02).
--
-- Outlook attaches signature pictures as ordinary files, and the Outlook pane
-- recorded them as attachments: on 2026-12-02 they were 40,768 of the 50,776
-- names in pms_project_emails.attachment_names (80%), on about 9,940 emails, and
-- 6,727 emails were marked has_attachments only because of them. The pane
-- stops recording them in setty-pms-addin PR 93 (SIGNATURE_IMAGE_NAME_RE);
-- this removes the ones already stored, with the same pattern:
--   image.png, image001.png, image12.jpg ... (png, jpg, jpeg, gif, bmp)
--   Outlook-<6 to 12 letters/digits>.png (Outlook's own signature files)
--   either one with " (2)", " (3)" ... before the extension (the pane's
--   rename of a second picture with the same name)
--
-- Only names change. has_attachments becomes false only where EVERY stored
-- name was a signature picture. The files themselves are untouched (an email
-- filed to SharePoint keeps them in its folder). No trigger on the table
-- fires for these two columns; search_tsv is recomputed for the changed rows.
--
-- The old values are kept in backups.pms_project_emails_attachment_names_20261202.
-- Rollback:
--   update public.pms_project_emails e
--      set attachment_names = b.attachment_names, has_attachments = b.has_attachments
--     from backups.pms_project_emails_attachment_names_20261202 b
--    where b.record_id = e.record_id;
--
-- Idempotent: a second run finds nothing to change.

do $$
declare
  v_re constant text := '^(image\d{0,4}|outlook-[a-z0-9]{6,12})( \(\d+\))?\.(png|jpe?g|gif|bmp)$';
  n_rows bigint;
begin
  if to_regclass('public.pms_project_emails') is null then
    raise notice 'pms_project_emails missing: nothing to clean.';
    return;
  end if;

  create schema if not exists backups;
  create table if not exists backups.pms_project_emails_attachment_names_20261202 (
    record_id text primary key,
    has_attachments boolean,
    attachment_names jsonb,
    saved_at timestamptz default now()
  );

  insert into backups.pms_project_emails_attachment_names_20261202 (record_id, has_attachments, attachment_names)
  select e.record_id, e.has_attachments, e.attachment_names
    from public.pms_project_emails e
   where jsonb_typeof(e.attachment_names) = 'array'
     and exists (select 1 from jsonb_array_elements_text(e.attachment_names) n where n ~* v_re)
  on conflict (record_id) do nothing;

  with cleaned as (
    select e.record_id,
           coalesce((select jsonb_agg(n) from jsonb_array_elements_text(e.attachment_names) n where not (n ~* v_re)), '[]'::jsonb) as names
      from public.pms_project_emails e
     where jsonb_typeof(e.attachment_names) = 'array'
       and exists (select 1 from jsonb_array_elements_text(e.attachment_names) n where n ~* v_re)
  )
  update public.pms_project_emails e
     set attachment_names = c.names,
         has_attachments = case when jsonb_array_length(c.names) = 0 then false else e.has_attachments end
    from cleaned c
   where c.record_id = e.record_id;
  get diagnostics n_rows = row_count;
  raise notice 'signature pictures removed from % email(s)', n_rows;
end
$$;
