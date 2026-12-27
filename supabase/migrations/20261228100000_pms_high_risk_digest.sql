-- End-of-day "high risk" email to the project manager (2026-12-27).
--
-- A Claude review of an RFI or submittal carries a risk level
-- (raw->aiReview->risk->>level, set by save_ca_review in pms-mcp). Once a day
-- pms-user-emails/high-risk-digest finds the OPEN items whose review was saved
-- as HIGH and that nobody has been told about, and sends each project's
-- manager ONE email listing them (the user asked for one email at the end of
-- the day, not one per item). A project with no PM address on its team goes
-- to the CA group instead.
--
-- pms_high_risk_notices is the "already told" list: one row per item and
-- review time, so a review is announced once and a re-review that is still
-- high is announced again. The function ignores a review older than 48 hours,
-- so the first run and a rebuild of pms_ca_items do not announce old ones.
--
-- When: 22:07 UTC every day, which is 5:07 pm in New York in winter and
-- 6:07 pm in summer (pg_cron runs on UTC).
--
-- Off switch: set the function secret HIGH_RISK_DIGEST_TO to "off", or
--   select cron.unschedule('pms-high-risk-digest');
-- The same secret set to an address (comma list) replaces the CA group as the
-- place an item with no PM goes.
--
-- What went out, and why one did not:
--   select created_at, item_type, item_id, recipients, sent_at, error
--     from public.pms_high_risk_notices order by created_at desc limit 20;
-- Preview without sending (admin): POST pms-user-emails/high-risk-digest?dryRun=1
--
-- Idempotent.

create table if not exists public.pms_high_risk_notices (
  id             bigint generated always as identity primary key,
  project_row_id text not null references public.pms_projects (id) on delete cascade,
  item_type      text not null,
  item_id        text not null,
  review_at      text not null,            -- aiReview.at as stored on the item
  recipients     text[] not null default '{}',
  created_at     timestamptz not null default now(),
  sent_at        timestamptz,
  error          text,
  constraint pms_high_risk_notices_type_chk check (item_type in ('rfi', 'submittal')),
  constraint pms_high_risk_notices_once unique (project_row_id, item_type, item_id, review_at)
);

alter table public.pms_high_risk_notices enable row level security;
revoke all on public.pms_high_risk_notices from anon, authenticated;
grant select, insert, update on public.pms_high_risk_notices to service_role;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron')
     and exists (select 1 from pg_extension where extname = 'pg_net')
     and to_regclass('public.pms_integration_secrets') is not null then
    if exists (select 1 from public.pms_integration_secrets where name = 'user-emails-cron') then
      perform cron.schedule(
        'pms-high-risk-digest',
        '7 22 * * *',
        $cmd$
        select net.http_post(
          url := 'https://khxmgjilwhdguuepbhne.supabase.co/functions/v1/pms-user-emails/high-risk-digest',
          headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'x-pms-cron', (select token from public.pms_integration_secrets where name = 'user-emails-cron')
          ),
          body := '{}'::jsonb,
          timeout_milliseconds := 60000
        );
        $cmd$
      );
    else
      raise notice 'user-emails-cron secret not present: pms-high-risk-digest not scheduled.';
    end if;
  else
    raise notice 'pg_cron / pg_net / pms_integration_secrets missing: pms-high-risk-digest not scheduled.';
  end if;
end $$;
