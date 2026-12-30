-- pms_drive_photo_folders.folder_id: the folder's id on the drive
-- (az:<region>.<drive>:<path>), so a milestone logged from it can link to it.
--
-- The column was added to 20261230110000 after that file had already been
-- applied (two pull requests merged minutes apart), so production never got
-- it. A migration that is already applied is never edited: this file adds it.
-- "if not exists" keeps a fresh database, which gets it from 20261230110000,
-- working too.

alter table public.pms_drive_photo_folders add column if not exists folder_id text;
