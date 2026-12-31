-- Retry the drawing PDFs the indexer gave up on because a read cut off its
-- worker three times. The indexer now reads such a file one page at a time and
-- skips a page that kills two runs (pms-mcp drawingCrashPlan.ts). The note
-- below is what tells it to start that way. Rows marked failed (a damaged or
-- moved file) are left alone, and pages already read are kept.
update public.pms_drawing_index_files
set attempts = 0,
    error = 'reading in ranges after a whole-file read died; one page at a time after a crash'
where status = 'pending' and attempts >= 3;
