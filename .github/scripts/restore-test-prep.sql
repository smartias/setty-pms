-- Run once, as supabase_admin, on the throwaway database of the restore test
-- (.github/workflows/restore-test.yml). It adds what a real Supabase project
-- has before any of our own tables exist and the bare database image lacks:
-- the extensions production uses, in the same schemas, and auth.jwt(), which
-- Supabase's sign-in service creates and our column defaults and policies call.
-- Never run this on a real project.
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema public;
create extension if not exists pg_trgm with schema public;
create extension if not exists vector with schema extensions;

create or replace function auth.jwt() returns jsonb language sql stable
  as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
grant execute on function auth.jwt() to public;
