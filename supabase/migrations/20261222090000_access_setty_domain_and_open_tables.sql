-- Access hardening after the 2026-12-21 access review.
--
-- Before this, the database rules said "any signed-in user": they never
-- checked WHO had signed in. That was safe only while Supabase's sign-in
-- settings let nobody but Setty's Microsoft tenant in, and on 2026-12-21 the
-- Email provider turned out to be on (now off). This makes the rules
-- themselves require a @setty.com sign-in, so one dashboard setting is no
-- longer the only lock.
--
--   1. is_setty_user(): true when the sign-in token's email ends @setty.com.
--   2. A RESTRICTIVE policy "setty_domain_only" on every table in public that
--      has row level security. Restrictive = it is ANDed with the existing
--      policies, so nothing a Setty person can do today changes, and nobody
--      gains anything. The service role (connector, edge functions, cron)
--      bypasses row level security and is unaffected.
--   3. pms_has_cap_for(): a non-Setty email has no capabilities. It used to
--      fall through to the "staff" role, which may edit projects; this also
--      covers the Storage policies and functions that ask pms_has_cap().
--   4. pms_person_aliases (names and emails): no longer readable without
--      signing in. Only SettyIntelligence.html reads it, signed in.
--   5. pms_ar_invoices: reading needs financials.view; loading and deleting
--      is admin-only. No page reads or writes this table directly (it is
--      loaded by SQL and read by the heatmap's cached computation, which runs
--      as the table owner).
--
-- NOT covered here, on purpose: about a dozen SECURITY DEFINER lookups with no
-- role check, the other tables any signed-in person can write, and the
-- site-report-photos bucket.
--
-- A table created AFTER this migration needs the same policy:
--   select public.pms_apply_setty_domain_policy();   -- safe to run again
--
-- To undo everything: see the block at the end of this file.

-- 1 ---------------------------------------------------------------------------
create or replace function public.is_setty_user()
returns boolean
language sql
stable
set search_path to 'public', 'pg_catalog'
as $$
  select lower(coalesce(auth.jwt()->>'email', '')) like '%@setty.com';
$$;
revoke all on function public.is_setty_user() from public, anon;
grant execute on function public.is_setty_user() to authenticated, service_role;

-- 2 ---------------------------------------------------------------------------
create or replace function public.pms_apply_setty_domain_policy()
returns integer
language plpgsql
set search_path to 'public', 'pg_catalog'
as $$
declare
  t record;
  n integer := 0;
begin
  for t in
    select c.relname
    from pg_class c
    join pg_namespace ns on ns.oid = c.relnamespace
    where ns.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity
      and not exists (
        select 1 from pg_policy p
        where p.polrelid = c.oid and p.polname = 'setty_domain_only')
  loop
    execute format(
      'create policy setty_domain_only on public.%I as restrictive for all to authenticated '
      'using ((select public.is_setty_user())) with check ((select public.is_setty_user()))',
      t.relname);
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke all on function public.pms_apply_setty_domain_policy() from public, anon, authenticated;

select public.pms_apply_setty_domain_policy();

-- 3 ---------------------------------------------------------------------------
-- The live definition (read from production 2026-12-21) with one line added:
-- the @setty.com test right after the empty-email test.
create or replace function public.pms_has_cap_for(p_email text, p_cap text, p_project text default null::text)
returns boolean
language plpgsql
stable security definer
set search_path to 'public', 'pg_catalog'
as $function$
declare
  v_email text := lower(coalesce(p_email,''));
  v_role  text;
  v_over  boolean;
  v_kind  text;
  v_staffed boolean;
begin
  if v_email = '' then return false; end if;
  if v_email not like '%@setty.com' then return false; end if;
  select role into v_role from pms_user_roles where lower(email) = v_email limit 1;
  v_role := coalesce(v_role, 'staff');
  if v_role = 'admin' then return true; end if;

  if p_project is not null then
    select allowed, subject_kind into v_over, v_kind
    from pms_project_permissions
    where project_number = p_project
      and (capability = p_cap or capability = '*')
      and ( (subject_kind = 'user' and lower(subject) = v_email)
         or (subject_kind = 'role' and subject = v_role)
         or subject_kind = 'everyone' )
    order by case subject_kind when 'user' then 0 when 'role' then 1 else 2 end,
             case when capability = p_cap then 0 else 1 end
    limit 1;
    if found then
      v_staffed := v_over = false and v_kind = 'everyone' and exists (
        select 1
        from pms_projects pr, jsonb_array_elements(coalesce(pr.project->'teamMembers', '[]'::jsonb)) tm
        where pr.project ->> 'projectNumber' = p_project
          and ( lower(tm ->> 'email') = v_email
             or lower(tm ->> 'name') = (
                  select lower(s ->> 'name')
                  from pms_meta m, jsonb_array_elements(coalesce(m.data->'staff', '[]'::jsonb)) s
                  where m.id = 'app_meta' and lower(s ->> 'email') = v_email
                  limit 1
                ) )
      );
      if not v_staffed then
        return v_over;
      end if;
    end if;
  end if;

  select allowed into v_over
  from pms_project_permissions
  where project_number is null
    and subject_kind = 'user' and lower(subject) = v_email
    and (capability = p_cap or capability = '*')
  order by case when capability = p_cap then 0 else 1 end
  limit 1;
  if found then return v_over; end if;

  return coalesce((select allowed from pms_role_permissions
                   where role = v_role and capability = p_cap), false);
end;
$function$;

-- 4 and 5 ---------------------------------------------------------------------
-- pms_ar_invoices was made by hand in production and has no CREATE TABLE in
-- this folder, so a fresh replay (the Supabase Preview check) skips it.
do $$
begin
  if to_regclass('public.pms_person_aliases') is not null then
    drop policy if exists person_aliases_read on public.pms_person_aliases;
    create policy person_aliases_read on public.pms_person_aliases
      for select to authenticated using (true);
    revoke all on public.pms_person_aliases from anon;
  end if;

  if to_regclass('public.pms_ar_invoices') is not null then
    drop policy if exists pms_ar_invoices_select_anon on public.pms_ar_invoices;
    drop policy if exists pms_ar_invoices_insert_anon on public.pms_ar_invoices;
    drop policy if exists pms_ar_invoices_delete_anon on public.pms_ar_invoices;
    drop policy if exists pms_ar_invoices_select on public.pms_ar_invoices;
    drop policy if exists pms_ar_invoices_insert_admin on public.pms_ar_invoices;
    drop policy if exists pms_ar_invoices_delete_admin on public.pms_ar_invoices;
    create policy pms_ar_invoices_select on public.pms_ar_invoices
      for select to authenticated using ((select public.pms_has_cap('financials.view')));
    create policy pms_ar_invoices_insert_admin on public.pms_ar_invoices
      for insert to authenticated with check ((select public.is_pms_admin()));
    create policy pms_ar_invoices_delete_admin on public.pms_ar_invoices
      for delete to authenticated using ((select public.is_pms_admin()));
  end if;
end $$;

-- To undo (as a NEW migration file, never by hand):
--   do $$ declare t record; begin
--     for t in select tablename from pg_policies
--              where schemaname = 'public' and policyname = 'setty_domain_only' loop
--       execute format('drop policy setty_domain_only on public.%I', t.tablename);
--     end loop; end $$;
--   -- pms_has_cap_for: remove the "not like '%@setty.com'" line.
--   -- pms_person_aliases: create policy person_aliases_read ... to anon, authenticated using (true);
--   --                     grant select on public.pms_person_aliases to anon;
--   -- pms_ar_invoices: three policies (select/insert/delete) to authenticated with "true".
