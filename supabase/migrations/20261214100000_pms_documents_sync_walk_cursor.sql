-- documents-sync: let a big project's walk pick up where it left off.
--
-- One sync run reads at most 600 folders of a project (so one project cannot
-- run a call long enough to take the worker down). Until now the next run
-- started that project again from the top and stopped at the same place, so on
-- 2026-12-14, 69 project scopes had complete = false for good: their files past
-- the cap were never indexed and nothing was ever tombstoned.
--
-- pms-mcp now saves the folders still to read and continues from them on the
-- project's next run (docsWalkCursor.ts). These columns hold that place.
--
--   walk_cursor      the pass in flight: its roots, the folders still to read
--                    and its running counts. Null when no pass is in flight.
--   pass_started_at  when that pass began. Files not seen since then are
--                    tombstoned when the pass ends with every folder read.
--                    Also how the rotation knows a walk is part-way through.
--   walk_errors      folders that could not be read (after a retry) in the last
--                    pass that ended. Above 0, that pass tombstoned nothing.
--
-- Additive and nullable: the previous function version does not name these
-- columns and keeps working. Nothing is backfilled; each project starts a
-- fresh pass on its next turn.
--
-- To see how it is going:
--   select scope, pass_started_at, (walk_cursor->>'segments')::int segments,
--          jsonb_array_length(walk_cursor->'queue') folders_left,
--          (walk_cursor->>'files')::int files_so_far
--   from public.pms_documents_sync where pass_started_at is not null;
--   select count(*) filter (where complete is false) incomplete,
--          count(*) filter (where walk_errors > 0) with_unreadable_folders
--   from public.pms_documents_sync where scope not like 'lib:%';

alter table public.pms_documents_sync
  add column if not exists walk_cursor jsonb,
  add column if not exists pass_started_at timestamptz,
  add column if not exists walk_errors integer;

comment on column public.pms_documents_sync.walk_cursor is
  'The project walk in flight (pms-mcp docsWalkCursor.ts): folders still to read. Null when none.';
comment on column public.pms_documents_sync.pass_started_at is
  'When the walk in flight began; files not seen since are tombstoned when it ends whole.';
comment on column public.pms_documents_sync.walk_errors is
  'Folders that could not be read in the last finished pass. Above 0, nothing was tombstoned.';
