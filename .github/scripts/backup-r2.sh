#!/usr/bin/env bash
# Storage side of the off-site backup when it goes to Cloudflare R2
# (BACKUP_TARGET=r2 in .github/scripts/backup.sh). Same commands as
# backup-upload.mjs, so backup.sh calls either one the same way.
#
#   backup-r2.sh put <local file> <remote path>   encrypt, upload, verify
#   backup-r2.sh list <emails|history|core>       print file names (no .gpg)
#   backup-r2.sh prune                            delete expired copies
#   backup-r2.sh fetch <local folder>             download and decrypt, laid
#                                                 out as restore.sh expects
#
# Env:
#   R2_ACCOUNT_ID          Cloudflare account id (the bucket's S3 endpoint)
#   R2_BUCKET              bucket name
#   R2_ACCESS_KEY_ID       R2 API token: "Object Read & Write" on that bucket
#   R2_SECRET_ACCESS_KEY
#   BACKUP_PASSPHRASE      encrypts every file before it leaves this machine
#   R2_ENDPOINT            optional: overrides the endpoint (tests)
#
# Every file is stored as <remote path>.gpg (gpg symmetric, AES-256). The
# bucket never holds readable data, and the passphrase is not stored there:
# WITHOUT THE PASSPHRASE THE BACKUP CANNOT BE READ, so keep a copy of it
# somewhere other than GitHub.
#
# R2 keeps no file versions, so before a monthly file is replaced the copy it
# replaces is kept as previous/<remote path>.gpg.<YYYY-MM-DD>. prune deletes
# those after PREVIOUS_KEEP_DAYS and core/<day>/ folders after CORE_KEEP_DAYS.
set -Eeuo pipefail

: "${R2_BUCKET:?R2_BUCKET is not set}"
: "${R2_ACCESS_KEY_ID:?R2_ACCESS_KEY_ID is not set (repo secret)}"
: "${R2_SECRET_ACCESS_KEY:?R2_SECRET_ACCESS_KEY is not set (repo secret)}"
: "${BACKUP_PASSPHRASE:?BACKUP_PASSPHRASE is not set (repo secret)}"
if [ -z "${R2_ENDPOINT:-}" ]; then
  : "${R2_ACCOUNT_ID:?R2_ACCOUNT_ID is not set (repo secret)}"
  R2_ENDPOINT="https://$R2_ACCOUNT_ID.r2.cloudflarestorage.com"
fi
if [ "${#BACKUP_PASSPHRASE}" -lt 20 ]; then
  echo "BACKUP_PASSPHRASE is shorter than 20 characters: use a long random one." >&2
  exit 2
fi
CORE_KEEP_DAYS="${CORE_KEEP_DAYS:-90}"
PREVIOUS_KEEP_DAYS="${PREVIOUS_KEEP_DAYS:-35}"

export AWS_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID" AWS_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY"
export AWS_DEFAULT_REGION=auto AWS_EC2_METADATA_DISABLED=true AWS_PAGER=""
# Newer AWS CLIs add a checksum header that R2 has not always accepted.
export AWS_REQUEST_CHECKSUM_CALCULATION=when_required AWS_RESPONSE_CHECKSUM_VALIDATION=when_required
s3() { aws --endpoint-url "$R2_ENDPOINT" "$@"; }
gpg_() { gpg --batch --yes --quiet --no-tty --pinentry-mode loopback --passphrase-fd 3 "$@" 3<<<"$BACKUP_PASSPHRASE"; }

# Size in bytes of an object, or nothing when it does not exist.
remote_size() {
  s3 s3api head-object --bucket "$R2_BUCKET" --key "$1" --query ContentLength --output text 2>/dev/null || true
}
# Every key under a prefix, one per line.
keys() {
  local out
  # Listed first, so a refused or failed listing stops the run instead of reading as "empty".
  out="$(s3 s3api list-objects-v2 --bucket "$R2_BUCKET" --prefix "$1" --query 'Contents[].Key' --output text)"
  tr '\t' '\n' <<<"$out" | grep -v -x -e None -e '' || true
}

put() { # <local file> <remote path>
  local local_file="$1" remote="$2.gpg" enc size have
  [ -s "$local_file" ] || { echo "$local_file is missing or empty" >&2; exit 1; }
  enc="$local_file.gpg"
  # The dump and the .csv.gz files are already compressed.
  gpg_ --symmetric --cipher-algo AES256 --compress-algo none --output "$enc" "$local_file"
  size="$(stat -c %s "$enc")"
  case "$remote" in
    emails/*|history/*)
      if [ -n "$(remote_size "$remote")" ]; then
        # --copy-props none: without it the copy first asks for the file's
        # tags, which R2 does not support ("GetObjectTagging not implemented").
        s3 s3 cp --only-show-errors --copy-props none "s3://$R2_BUCKET/$remote" "s3://$R2_BUCKET/previous/$remote.$(date -u +%F)"
      fi ;;
  esac
  s3 s3 cp --only-show-errors "$enc" "s3://$R2_BUCKET/$remote"
  have="$(remote_size "$remote")"
  rm -f "$enc"
  if [ "$have" != "$size" ]; then
    echo "upload of $remote: the bucket has '${have:-nothing}' bytes, expected $size" >&2
    exit 1
  fi
  printf '{"path":"%s","bytes":%s}\n' "$remote" "$size"
}

list() { # <folder>
  keys "$1/" | sed -e 's#.*/##' -e 's#\.gpg$##'
}

prune() {
  local core_cut prev_cut key day n=0
  core_cut="$(date -u -d "-$CORE_KEEP_DAYS days" +%F)"
  prev_cut="$(date -u -d "-$PREVIOUS_KEEP_DAYS days" +%F)"
  while IFS= read -r key; do
    [[ "$key" =~ ^core/([0-9]{4}-[0-9]{2}-[0-9]{2})/ ]] || continue
    day="${BASH_REMATCH[1]}"
    if [[ "$day" < "$core_cut" ]]; then s3 s3 rm --only-show-errors "s3://$R2_BUCKET/$key"; n=$((n + 1)); fi
  done < <(keys core/)
  while IFS= read -r key; do
    [[ "$key" =~ \.([0-9]{4}-[0-9]{2}-[0-9]{2})$ ]] || continue
    day="${BASH_REMATCH[1]}"
    if [[ "$day" < "$prev_cut" ]]; then s3 s3 rm --only-show-errors "s3://$R2_BUCKET/$key"; n=$((n + 1)); fi
  done < <(keys previous/)
  echo "pruned $n expired files (core older than $core_cut, replaced monthly files older than $prev_cut)"
}

fetch() { # <local folder>
  local dest="$1" newest f
  mkdir -p "$dest"
  newest="$(keys core/ | sed -n 's#^core/\([0-9-]*\)/pms-core-.*#\1#p' | sort | tail -1)"
  [ -n "$newest" ] || { echo "No core/<day>/pms-core-* file in the bucket" >&2; exit 1; }
  echo "Newest core backup: $newest"
  s3 s3 sync --only-show-errors "s3://$R2_BUCKET/core/$newest/" "$dest/core/$newest/"
  s3 s3 sync --only-show-errors "s3://$R2_BUCKET/emails/" "$dest/emails/"
  s3 s3 sync --only-show-errors "s3://$R2_BUCKET/history/" "$dest/history/"
  while IFS= read -r f; do
    gpg_ --decrypt --output "${f%.gpg}" "$f"
    rm -f "$f"
  done < <(find "$dest" -type f -name '*.gpg')
  echo "Downloaded and decrypted into $dest: $(find "$dest" -type f | wc -l) files"
}

case "${1:-}" in
  put)   [ $# -eq 3 ] || { echo "usage: backup-r2.sh put <file> <remote path>" >&2; exit 2; }; put "$2" "$3" ;;
  list)  [ $# -eq 2 ] || { echo "usage: backup-r2.sh list <folder>" >&2; exit 2; }; list "$2" ;;
  prune) prune ;;
  fetch) [ $# -eq 2 ] || { echo "usage: backup-r2.sh fetch <local folder>" >&2; exit 2; }; fetch "$2" ;;
  *) echo "usage: backup-r2.sh put <file> <remote path> | list <folder> | prune | fetch <local folder>" >&2; exit 2 ;;
esac
