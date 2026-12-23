-- "Answer ready" tells the CA group (2026-12-23).
--
-- An engineer who finishes an RFI response or a submittal review presses
-- "Answer ready - hand to CA" (PMS item window) or "Ready to issue" (Tracker).
-- That only set a flag on the item (answerReady {at, by}); nobody was told, so
-- the CA coordinator found out by looking at the log. Now one email goes to
-- the CA group (settyca@setty.com) for each hand-off.
--
-- How it works. RFIs and submittals live in the project document;
-- pms_ca_items is the live copy, one row per item, kept by a trigger on
-- pms_projects. A trigger on pms_ca_items fires when an OPEN item's
-- answerReady time appears or changes, and asks pg_net to POST the item's key
-- to the pms-user-emails edge function (route /answer-ready-notify), which
-- reads the item and sends the email. It is on pms_ca_items, not in the pages,
-- so the PMS page, the Tracker and anything else that sets the flag are all
-- covered, and an old cached page cannot skip it.
--
-- pg_net queues the call and sends it after the save commits, so saving never
-- waits on email, and the trigger swallows every error: a broken email path
-- must not stop anyone saving a project. Where pg_net or the cron key row is
-- missing (preview branches) the trigger does nothing.
--
-- pms_answer_ready_notices is the "already told" list: one row per item and
-- answerReady time. Clearing the flag and setting it again is a new hand-off
-- and emails again. The function ignores a hand-off older than 24 hours, so
-- rebuilding pms_ca_items (pms_ca_items_reconcile) does not announce old ones.
--
-- Off switch: set the function secret ANSWER_READY_TO to "off" (or to another
-- address), or: alter table public.pms_ca_items disable trigger pms_ca_items_answer_ready_ins;
--               alter table public.pms_ca_items disable trigger pms_ca_items_answer_ready_upd;
--
-- What went out, and why one did not:
--   select created_at, item_type, item_id, recipients, sent_at, error
--     from public.pms_answer_ready_notices order by created_at desc limit 20;
--
-- Idempotent.

create table if not exists public.pms_answer_ready_notices (
  id             bigint generated always as identity primary key,
  project_row_id text not null references public.pms_projects (id) on delete cascade,
  item_type      text not null,
  item_id        text not null,
  ready_at       text not null,            -- answerReady.at as stored on the item
  recipients     text[] not null default '{}',
  created_at     timestamptz not null default now(),
  sent_at        timestamptz,
  error          text,
  constraint pms_answer_ready_notices_type_chk check (item_type in ('rfi', 'submittal')),
  constraint pms_answer_ready_notices_once unique (project_row_id, item_type, item_id, ready_at)
);

alter table public.pms_answer_ready_notices enable row level security;
revoke all on public.pms_answer_ready_notices from anon, authenticated;
grant select, insert, update on public.pms_answer_ready_notices to service_role;

create or replace function public.pms_answer_ready_notify()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_catalog'
as $$
declare
  v_token text;
begin
  begin
    if not exists (select 1 from pg_extension where extname = 'pg_net')
       or to_regclass('public.pms_integration_secrets') is null then
      return null;
    end if;
    execute 'select token from public.pms_integration_secrets where name = $1'
      into v_token using 'user-emails-cron';
    if v_token is null then
      return null;
    end if;
    perform net.http_post(
      url := 'https://khxmgjilwhdguuepbhne.supabase.co/functions/v1/pms-user-emails/answer-ready-notify',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-pms-cron', v_token),
      body := jsonb_build_object('project_row_id', new.project_row_id, 'item_type', new.item_type, 'item_id', new.item_id),
      timeout_milliseconds := 30000
    );
  exception when others then
    raise warning 'pms_answer_ready_notify: email not queued: %', sqlerrm;
  end;
  return null;
end;
$$;

revoke all on function public.pms_answer_ready_notify() from public, anon, authenticated;

-- Two triggers because a WHEN clause on INSERT cannot read OLD. The WHEN
-- clauses keep the function from running for the other items of a project,
-- which are all rewritten on every save.
drop trigger if exists pms_ca_items_answer_ready_ins on public.pms_ca_items;
create trigger pms_ca_items_answer_ready_ins
  after insert on public.pms_ca_items
  for each row
  when (new.is_open and (new.raw -> 'answerReady' ->> 'at') is not null)
  execute function public.pms_answer_ready_notify();

drop trigger if exists pms_ca_items_answer_ready_upd on public.pms_ca_items;
create trigger pms_ca_items_answer_ready_upd
  after update on public.pms_ca_items
  for each row
  when (new.is_open
        and (new.raw -> 'answerReady' ->> 'at') is not null
        and (new.raw -> 'answerReady' ->> 'at') is distinct from (old.raw -> 'answerReady' ->> 'at'))
  execute function public.pms_answer_ready_notify();
