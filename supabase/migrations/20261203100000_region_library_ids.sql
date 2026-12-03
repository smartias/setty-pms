-- A region's own SharePoint library, for the PMS pages and the Outlook add-in
-- (2026-12-03).
--
-- Until now every PMS page and the add-in wrote every project folder into one
-- hardcoded library (NYCProjects / Project Document Library). Each region is
-- to get its own site, so a region row now also carries its library's
-- Graph drive id and its address. The Admin console (Regions tab) fills both
-- in when an admin saves the region, from the site and library name.
--
--   sp_drive_id     the library's Graph drive id ("b!…")
--   sp_library_url  the library's webUrl, e.g.
--                   https://setty.sharepoint.com/sites/NYCProjects/Project%20Document%20Library
--
-- Both empty means "not set up": the pages keep using the NY library for that
-- region's projects. A project with an existing folder keeps using the library
-- the folder is in (spRegionDrive.js). Only NY is filled in here; DC and BT
-- stay empty until their sites exist.
--
-- The connector (pms-mcp) does not read these columns yet; it routes by
-- sharepoint_site_id + doc_library as before.
--
-- Rollback: alter table public.pms_regions drop column sp_drive_id,
--   drop column sp_library_url; re-apply
--   20260915130000_drop_legacy_share_columns.sql (its pms_region_save).

alter table public.pms_regions
  add column if not exists sp_drive_id text,
  add column if not exists sp_library_url text;

comment on column public.pms_regions.sp_drive_id is
  'Graph drive id of the region''s project library, used by the PMS pages and the Outlook add-in to create and file into project folders. Empty: the region uses the NY library. Filled in by the Admin console when the region is saved.';
comment on column public.pms_regions.sp_library_url is
  'webUrl of the region''s project library (matched against project folder URLs, so an existing folder keeps its library). Empty: the region uses the NY library.';

update public.pms_regions
set sp_drive_id = 'b!ZARYqukTtE6K1Mpv9bngAehneskb-yNKopp1Ol1X1BBnJPKsNGM-TaGmbGiL3ZaU',
    sp_library_url = 'https://setty.sharepoint.com/sites/NYCProjects/Project%20Document%20Library'
where team = 'NY' and sp_drive_id is null;

-- pms_region_save writes the two new fields. A payload WITHOUT them (an Admin
-- console tab opened before this change) keeps the stored values instead of
-- wiping them; an explicit empty string clears them.
create or replace function public.pms_region_save(p_region jsonb, p_shares jsonb default '[]'::jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_team text := upper(trim(coalesce(p_region->>'team', '')));
  v_has_lib boolean := (p_region ? 'sp_drive_id') or (p_region ? 'sp_library_url');
begin
  if not is_pms_admin() then
    raise exception 'pms_region_save: admin only' using errcode = '42501';
  end if;
  if v_team = '' then
    raise exception 'pms_region_save: team is required';
  end if;

  insert into public.pms_regions (team, region_name, sharepoint_site_id, doc_library, storage_kind,
                                  notes, enabled, sp_drive_id, sp_library_url, updated_at)
  values (v_team,
          coalesce(nullif(trim(p_region->>'region_name'), ''), v_team),
          p_region->>'sharepoint_site_id',
          coalesce(nullif(trim(p_region->>'doc_library'), ''), 'Project Document Library'),
          case when p_region->>'storage_kind' = 'azure_files' then 'azure_files' else 'sharepoint' end,
          nullif(trim(coalesce(p_region->>'notes', '')), ''),
          coalesce((p_region->>'enabled')::boolean, true),
          nullif(trim(coalesce(p_region->>'sp_drive_id', '')), ''),
          nullif(trim(coalesce(p_region->>'sp_library_url', '')), ''),
          now())
  on conflict (team) do update set
    region_name = excluded.region_name, sharepoint_site_id = excluded.sharepoint_site_id,
    doc_library = excluded.doc_library, storage_kind = excluded.storage_kind,
    notes = excluded.notes, enabled = excluded.enabled,
    sp_drive_id = case when v_has_lib then excluded.sp_drive_id else pms_regions.sp_drive_id end,
    sp_library_url = case when v_has_lib then excluded.sp_library_url else pms_regions.sp_library_url end,
    updated_at = now();

  -- Replace the share set in the same transaction as the upsert above.
  delete from public.pms_region_shares where team = v_team;
  insert into public.pms_region_shares (team, label, share_url, sas_env, enabled, sort_order, notes)
  select v_team, s->>'label', s->>'share_url', s->>'sas_env',
         coalesce((s->>'enabled')::boolean, true),
         coalesce((s->>'sort_order')::int, (ord - 1)::int),
         nullif(trim(coalesce(s->>'notes', '')), '')
  from jsonb_array_elements(coalesce(p_shares, '[]'::jsonb)) with ordinality as t(s, ord);

  return jsonb_build_object(
    'team', v_team,
    'shares', (select count(*) from public.pms_region_shares where team = v_team));
end $$;

revoke all on function public.pms_region_save(jsonb, jsonb) from public;
grant execute on function public.pms_region_save(jsonb, jsonb) to authenticated;
