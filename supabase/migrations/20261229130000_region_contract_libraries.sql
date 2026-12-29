-- A region's own library for signed contracts (2026-12-29).
--
-- "Create Contract Folder" used the NY site's Contract Library for every
-- region. DC and Baltimore now have a "Contracts" library on their own sites,
-- so a region row carries that library too, next to its project library
-- (20261203100000). Empty: the region's contract folders go to NY.
-- The Admin console looks both libraries up again on every "Save region".
-- Existing contract folders and links are not touched.
--
-- Rollback: alter table public.pms_regions drop column sp_contracts_drive_id,
--   drop column sp_contracts_library_url; re-apply pms_region_save from
--   20261203100000_region_library_ids.sql.

alter table public.pms_regions
  add column if not exists sp_contracts_drive_id text,
  add column if not exists sp_contracts_library_url text;

comment on column public.pms_regions.sp_contracts_drive_id is
  'Graph drive id of the region''s contract library, where the PMS creates contract folders. Empty: the NY Contract Library.';
comment on column public.pms_regions.sp_contracts_library_url is
  'webUrl of the region''s contract library.';

update public.pms_regions r
set sp_contracts_drive_id = v.drive_id, sp_contracts_library_url = v.url
from (values
  ('NY', 'b!ZARYqukTtE6K1Mpv9bngAehneskb-yNKopp1Ol1X1BDwTLUC_kC6TYDhC8BfQTMb', 'https://setty.sharepoint.com/sites/NYCProjects/Contract%20Library'),
  ('DC', 'b!Jh9rvvjfh02vqhNFw7QR1-avNJnJTKBNiFUwYZyUCGhoos5iYaozRLDhFZaEIdDc', 'https://setty.sharepoint.com/sites/DCProjects/Contracts'),
  ('BT', 'b!-SmEWX0HH0-Gtlk0UiStv-avNJnJTKBNiFUwYZyUCGgUZsMJiVcrQK2QkjzFRgyX', 'https://setty.sharepoint.com/sites/BaltimoreProjects/Contracts')
) as v(team, drive_id, url)
where r.team = v.team and r.sp_contracts_drive_id is null;

-- As 20261203100000, plus the two contract fields under the same rule: a
-- payload without them keeps what is stored, an empty string clears it.
create or replace function public.pms_region_save(p_region jsonb, p_shares jsonb default '[]'::jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_team text := upper(trim(coalesce(p_region->>'team', '')));
  v_has_lib boolean := (p_region ? 'sp_drive_id') or (p_region ? 'sp_library_url');
  v_has_con boolean := (p_region ? 'sp_contracts_drive_id') or (p_region ? 'sp_contracts_library_url');
begin
  if not is_pms_admin() then
    raise exception 'pms_region_save: admin only' using errcode = '42501';
  end if;
  if v_team = '' then
    raise exception 'pms_region_save: team is required';
  end if;

  insert into public.pms_regions (team, region_name, sharepoint_site_id, doc_library, storage_kind,
                                  notes, enabled, sp_drive_id, sp_library_url,
                                  sp_contracts_drive_id, sp_contracts_library_url, updated_at)
  values (v_team,
          coalesce(nullif(trim(p_region->>'region_name'), ''), v_team),
          p_region->>'sharepoint_site_id',
          coalesce(nullif(trim(p_region->>'doc_library'), ''), 'Project Document Library'),
          case when p_region->>'storage_kind' = 'azure_files' then 'azure_files' else 'sharepoint' end,
          nullif(trim(coalesce(p_region->>'notes', '')), ''),
          coalesce((p_region->>'enabled')::boolean, true),
          nullif(trim(coalesce(p_region->>'sp_drive_id', '')), ''),
          nullif(trim(coalesce(p_region->>'sp_library_url', '')), ''),
          nullif(trim(coalesce(p_region->>'sp_contracts_drive_id', '')), ''),
          nullif(trim(coalesce(p_region->>'sp_contracts_library_url', '')), ''),
          now())
  on conflict (team) do update set
    region_name = excluded.region_name, sharepoint_site_id = excluded.sharepoint_site_id,
    doc_library = excluded.doc_library, storage_kind = excluded.storage_kind,
    notes = excluded.notes, enabled = excluded.enabled,
    sp_drive_id = case when v_has_lib then excluded.sp_drive_id else pms_regions.sp_drive_id end,
    sp_library_url = case when v_has_lib then excluded.sp_library_url else pms_regions.sp_library_url end,
    sp_contracts_drive_id = case when v_has_con then excluded.sp_contracts_drive_id else pms_regions.sp_contracts_drive_id end,
    sp_contracts_library_url = case when v_has_con then excluded.sp_contracts_library_url else pms_regions.sp_contracts_library_url end,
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
