-- A QA finding gets the same six risk levels as an RFI or submittal review
-- (critical, high, elevated, medium, caution, low; caRisk.ts).
--
-- The level is a generated column, so there is one rule and no page or tool
-- can drift from it. It answers "what would this cost us if it went out
-- uncaught" (the user's choice, 2026-12-28):
--   critical  life safety, or a large cost
--   high      a moderate cost, or a delay to the job
--   elevated  a small cost, or a code or owner (agency) rejection
--   medium    would draw an RFI
--   caution   polish
--   low       no kind recorded
-- A QA finding is in our own drawings, so it counts as ours. A row mirrored
-- from an RFI or submittal review (source 'rfi' / 'submittal') is the
-- contractor's unless the review marked it designError: those follow the
-- rule for reviews, where a problem that is not ours is never above medium.
--
-- cost_size and schedule_impact are stated by the review that records the
-- finding. Findings recorded before this have neither, so their level comes
-- from the kind alone and a cost finding counts as small (the user chose not
-- to have 1,639 open findings sized by estimate).

alter table public.pms_qa_findings
  add column if not exists cost_size text,
  add column if not exists schedule_impact boolean not null default false,
  add column if not exists design_error boolean;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'pms_qa_findings_cost_size_check') then
    alter table public.pms_qa_findings
      add constraint pms_qa_findings_cost_size_check check (cost_size is null or cost_size in ('small', 'moderate', 'large'));
  end if;
end $$;

alter table public.pms_qa_findings
  add column if not exists risk_level text generated always as (
    case
      when source in ('rfi', 'submittal') and design_error is not true then
        case
          when severity = 'life-safety' or (severity = 'cost' and cost_size in ('moderate', 'large')) or schedule_impact then 'medium'
          when severity is null then 'low'
          else 'caution'
        end
      when severity = 'life-safety' or (severity = 'cost' and cost_size = 'large') then 'critical'
      when (severity = 'cost' and cost_size = 'moderate') or schedule_impact then 'high'
      when severity in ('cost', 'agency') then 'elevated'
      when severity = 'rfi-bait' then 'medium'
      when severity = 'polish' then 'caution'
      else 'low'
    end
  ) stored;

comment on column public.pms_qa_findings.risk_level is
  'critical | high | elevated | medium | caution | low. Generated from severity, cost_size, schedule_impact, source and design_error; never written.';
