# Restoring the PMS database from the off-site backup

The "Off-site backup" GitHub Actions workflow (`.github/workflows/backup.yml`)
copies the database to a private Cloudflare R2 bucket (`setty-pms-backups`)
every night at 08:41 UTC. This page says what is in that bucket and how to get
a working database back from it.

Every file is encrypted before it leaves GitHub (gpg, AES-256) with the
`BACKUP_PASSPHRASE` repo secret, and is stored with `.gpg` on the end of the
names below. **Without that passphrase the backup cannot be read**, and GitHub
never shows a secret again once it is saved: keep a copy of it somewhere else
(a password manager two people can open).

## What is backed up, and what is not

| In the bucket | What it is |
|---|---|
| `core/YYYY-MM-DD/pms-core-HHMMSS.dump` | A `pg_dump` (custom format) of the `public` schema: every table, view, function, trigger and RLS policy, and the data of every table except the four below. One per run, never overwritten. |
| `core/YYYY-MM-DD/manifest-HHMMSS.json` | The list of files that run wrote, their sizes, and the SHA-256 of the dump. |
| `emails/emails-YYYY-MM.csv.gz` | Filed emails (`pms_project_emails`), one file per month of filing. |
| `history/history-YYYY-MM.csv.gz` | Every saved version of every project (`pms_projects_history`), per month. |

Monthly files are rewritten for the current and previous month every night,
and for every month on the 1st. R2 keeps no file versions, so the copy a
rewrite replaces is first kept as `previous/<folder>/<name>.gpg.<date>`.
Each run then deletes `previous/` copies older than 35 days and `core/<day>/`
folders older than 90 days.

**Not in the backup, on purpose:**

- `pms_documents` and `pms_drawing_text`: search indexes the connector rebuilds
  from SharePoint (the `pms-documents-sync` and `pms-drawings-index` jobs).
- Email `embedding` / `search_tsv` columns: rebuilt by the `pms-emails-embed`
  job and the table's insert trigger.
- The `backups` schema (the older in-database copies) and the `auth`, `cron`
  and `storage` schemas. Sign-in is Microsoft-only, so users reappear when they
  next sign in; roles are in `public.pms_user_roles`, which IS backed up.
  Scheduled jobs (`cron.job`) must be recreated; their definitions are in the
  migration files and in `CLAUDE.md`.
- **Files in Supabase Storage** (e.g. site report photos). These live outside
  the database and need their own copy.
- The SharePoint documents themselves, which Microsoft 365 already protects.

## Restoring

Always restore into a **new, empty** database (a new Supabase project, or a
scratch Postgres to look at the data). Never restore over production. The
script refuses a database that already has tables.

1. On a computer with PostgreSQL 17 client tools (`pg_restore`, `psql`), the
   AWS CLI and `gpg` installed, download and decrypt the backup. This fetches
   the newest `core/<day>/` folder and the whole `emails/` and `history/`
   folders (create an R2 API token for it, or reuse the backup's):

   ```bash
   export R2_ACCOUNT_ID=... R2_ACCESS_KEY_ID=... R2_SECRET_ACCESS_KEY=...
   export R2_BUCKET=setty-pms-backups BACKUP_PASSPHRASE='...'
   bash .github/scripts/backup-r2.sh fetch ./pms-backup
   ```
2. On a new Supabase project, enable the same extensions first
   (Dashboard → Database → Extensions): at least `vector`, `pg_trgm`, `pg_net`
   and `pg_cron`.
3. Run, with the new project's **Session pooler** connection string:

   ```bash
   bash .github/scripts/restore.sh ./pms-backup "postgresql://postgres.<ref>:<password>@<pooler-host>:5432/postgres"
   ```

   It restores the dump, loads every monthly email and history file, and
   prints the row count of each table.
4. Compare those counts with production (or with the numbers in the newest
   `manifest-*.json`), and open a few projects in the PMS against the restored
   database before trusting it.
5. Then, on the restored project: refresh the materialized views
   (`refresh materialized view pms_project_index;` and the others), redeploy
   the edge functions, recreate the cron jobs, and let the embedding and
   documents-sync jobs rebuild their tables.

## Testing it

A backup that has never been restored is not yet a backup. The restore path
was tested end to end on 2026-11-20 against a sample database: every table's
rows and content came back identical, including emails whose subjects contain
quotes, commas and line breaks. The R2 path (encrypt, upload, download,
decrypt, restore) was tested the same way on 2026-12-21 against a local
S3-compatible server, not against R2 itself.

The **"Restore test"** workflow (`.github/workflows/restore-test.yml`) repeats
that proof against the real bucket. It downloads the newest backup, decrypts
it, checks it against its checksum, restores it with `restore.sh` into an
empty throwaway database inside the run, and compares row counts with
production (which it only counts). Start it from Actions -> "Restore test" ->
Run workflow; it also runs on the 5th of every month. The table is on the
run's Summary page. It fails when the restore fails or when projects, filed
emails or project history come back more than 5% short. Run it after any large
schema change.

Two things it does not prove: that the passphrase is written down somewhere
outside GitHub (the run uses the stored secret), and that a brand-new Supabase
project accepts the restore exactly as the throwaway database does. The
throwaway one is Supabase's database image with production's extensions and a
stand-in for `auth.jwt()` added (`restore-test-prep.sql`).

## When the backup fails

`pms-cron-alert` emails "No off-site backup has reached SharePoint in the last
30 hours" (`backup-offsite-stale`; the wording predates the move to R2), or, when `pms_backup_runs` has no rows at
all, "The off-site backup has never recorded a run" (same key; production only,
since 2026-11-30). The second means the workflow stopped before it could reach
the database, almost always because a repo secret (`SUPABASE_DB_URL`, the
three `R2_*` ones or `BACKUP_PASSPHRASE`) is missing or wrong: read the latest run's log in GitHub Actions. Each run is recorded in
`public.pms_backup_runs` with the files it wrote, or the error it stopped on,
and a link to the GitHub Actions run:

```sql
select started_at, ok, bytes, note, run_url
  from pms_backup_runs order by started_at desc limit 5;
```
