-- Switch off the old nightly RFI / submittal sync (2026-12-14).
--
-- pg_cron job rfi-submittal-autosync-nightly called the rfi-submittal-autosync
-- edge function with ?apply=1 at 06:00 UTC and appended what its own parsers
-- read from portal emails straight into project logs. The connector's intake
-- (pms-ca-items-intake, every 15 minutes) replaced it on 2026-12-14: status
-- updates are automatic (CA_INTAKE_LIVE=updates) and new items wait in the
-- Portal Intake queue for a person. Left running, the nightly job would add
-- those same items overnight, unseen, and without the Setty-trades filter.
--
-- Only the schedule is removed. The edge function stays deployed (an admin can
-- still call it by hand without ?apply=1 for a dry run), and the items it
-- already wrote (autoSynced:true) are untouched.
--
-- To bring it back, add a new migration that calls cron.schedule for
-- '0 6 * * *' with a net.http_post to the function's URL plus ?apply=1.
-- A preview branch has no pg_cron. The check and the unschedule are separate
-- statements on purpose: one "if A and exists (select ... from cron.job)" is
-- parsed whole, and fails there on the missing table.
do $cron$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    raise notice 'pg_cron not installed: nothing to unschedule.';
    return;
  end if;

  if exists (select 1 from cron.job where jobname = 'rfi-submittal-autosync-nightly') then
    perform cron.unschedule('rfi-submittal-autosync-nightly');
  end if;
end
$cron$;
