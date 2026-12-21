#!/usr/bin/env bash
# Restore test: proves the off-site backup can be read back.
#
#   restore-test.sh <backup folder> <throwaway database URL>
#
# <backup folder> is what `backup-r2.sh fetch` wrote. The script
#   1. checks the database copy against the checksum recorded with it,
#   2. restores everything with restore.sh, the same script a real restore uses,
#   3. counts the rows of every restored table and, when SUPABASE_DB_URL is set,
#      compares them with production (read-only: it only counts).
# It fails when the restore fails, or when projects, filed emails or project
# history come back more than 5% short of production. Other tables are listed
# for a person to read: production keeps changing after the backup was taken,
# so small differences are normal.
#
# The target must be on this machine (localhost). It is never production.
set -Eeuo pipefail

SRC="${1:?usage: restore-test.sh <backup folder> <throwaway database URL>}"
DB="${2:?usage: restore-test.sh <backup folder> <throwaway database URL>}"
HERE="$(cd "$(dirname "$0")" && pwd)"
OUT="${GITHUB_STEP_SUMMARY:-/dev/stdout}"
KEY_TABLES="pms_projects pms_project_emails pms_projects_history"
NOT_BACKED_UP="pms_documents pms_drawing_text pms_mcp_tree_cache"   # rebuilt from SharePoint

case "$DB" in
  *@localhost[:/]*|*@127.0.0.1[:/]*) ;;
  *) echo "Refusing: the restore test only writes to a database on this machine (localhost)." >&2; exit 1 ;;
esac

# ── 1. Checksum ─────────────────────────────────────────────────────────────
# A backup writes its manifest last, so the newest manifest names the newest
# backup that finished. A database copy without one is from a run that stopped
# partway: it is set aside so restore.sh uses the checked copy.
MANIFEST="$(ls -1 "$SRC"/core/*/manifest-*.json 2>/dev/null | sort | tail -1 || true)"
[ -n "$MANIFEST" ] || { echo "No core/*/manifest-*.json under $SRC" >&2; exit 1; }
stamp="$(basename "$MANIFEST" .json)"; stamp="${stamp#manifest-}"
CORE="$(dirname "$MANIFEST")/pms-core-$stamp.dump"
[ -s "$CORE" ] || { echo "The manifest $MANIFEST has no database copy next to it" >&2; exit 1; }
for f in "$SRC"/core/*/pms-core-*.dump; do
  if [[ "$f" > "$CORE" ]]; then
    mkdir -p "$SRC/unfinished"
    mv "$f" "$SRC/unfinished/"
    echo "Set aside $(basename "$f"): its backup run did not finish (no manifest)."
  fi
done
want="$(jq -r '.core_sha256 // empty' "$MANIFEST")"
got="$(sha256sum "$CORE" | cut -d' ' -f1)"
[ -n "$want" ] || { echo "The manifest has no core_sha256" >&2; exit 1; }
[ "$want" = "$got" ] || { echo "Checksum mismatch: the database copy is not the file the backup wrote." >&2; exit 1; }
DAY="$(jq -r '.day // "?"' "$MANIFEST")"
echo "Checksum matches the manifest (backup of $DAY)."

# ── 2. Restore ──────────────────────────────────────────────────────────────
start=$(date +%s)
bash "$HERE/restore.sh" "$SRC" "$DB"
took=$(( $(date +%s) - start ))

# ── 3. Count and compare ────────────────────────────────────────────────────
# One query per database: every table in public with its exact row count.
COUNTS="select c.relname, (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from public.%I', c.relname), false, true, '')))[1]::text
          from pg_class c join pg_namespace s on s.oid = c.relnamespace
         where s.nspname = 'public' and c.relkind = 'r' order by 1"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
psql "$DB" -X -q -At -F $'\t' -v ON_ERROR_STOP=1 -c "$COUNTS" > "$WORK/restored.tsv"
tables="$(wc -l < "$WORK/restored.tsv")"
[ "$tables" -gt 0 ] || { echo "The restore left no tables in public." >&2; exit 1; }

have_prod=false
if [ -n "${SUPABASE_DB_URL:-}" ]; then
  PGOPTIONS="-c default_transaction_read_only=on -c statement_timeout=600000" \
    psql "$SUPABASE_DB_URL" -X -q -At -F $'\t' -v ON_ERROR_STOP=1 -c "$COUNTS" > "$WORK/prod.tsv"
  have_prod=true
fi

fail=0
{
  echo "## Restore test: backup of $DAY"
  echo
  echo "The newest off-site backup was downloaded, decrypted, checked against its checksum and restored into an empty throwaway database in $took seconds. $tables tables came back."
  echo
  if $have_prod; then
    echo "| Table | Restored rows | Production now | Note |"
    echo "|---|---:|---:|---|"
  else
    echo "Production was not compared (SUPABASE_DB_URL is not set)."
    echo
    echo "| Table | Restored rows |"
    echo "|---|---:|"
  fi
} >> "$OUT"

while IFS=$'\t' read -r table restored; do
  if ! $have_prod; then
    echo "| $table | $restored |" >> "$OUT"
    for k in $KEY_TABLES; do
      if [ "$k" = "$table" ] && [ "$restored" -eq 0 ]; then fail=1; echo "FAILED: $table came back empty" >&2; fi
    done
    continue
  fi
  prod="$(awk -F'\t' -v t="$table" '$1 == t { print $2 }' "$WORK/prod.tsv")"
  note=""
  if [[ " $NOT_BACKED_UP " == *" $table "* ]]; then
    note="not backed up (rebuilt from SharePoint)"
  elif [ -z "$prod" ]; then
    prod="-"; note="no longer in production"
  elif [[ " $KEY_TABLES " == *" $table "* ]]; then
    # Short by more than 5% of production = the backup is missing data.
    if [ $(( restored * 100 )) -lt $(( prod * 95 )) ]; then note="**FAILED: more than 5% short**"; fail=1; echo "FAILED: $table restored $restored of $prod" >&2
    else note="checked"; fi
  elif [ "$restored" != "$prod" ]; then
    note="differs (changed since the backup?)"
  fi
  echo "| $table | $restored | $prod | $note |" >> "$OUT"
done < "$WORK/restored.tsv"

if $have_prod; then
  missing="$(awk -F'\t' 'NR == FNR { seen[$1] = 1; next } !($1 in seen) { print $1 }' "$WORK/restored.tsv" "$WORK/prod.tsv" | paste -sd, -)"
  if [ -n "$missing" ]; then
    echo >> "$OUT"; echo "In production but not in the backup (created after it was taken?): $missing" >> "$OUT"
  fi
fi

{
  echo
  if [ "$fail" = 0 ]; then echo "**Result: passed.**"; else echo "**Result: FAILED.** See the rows marked above."; fi
} >> "$OUT"
[ "$fail" = 0 ] || exit 1
echo "Restore test passed: $tables tables restored from the backup of $DAY."
