#!/usr/bin/env bash
# Daily database backup — run from cron on the VPS:
#   0 2 * * *  /path/to/qualilab/scripts/backup-db.sh
#
# Keeps RETENTION_DAYS (30) days of compressed dumps on this machine and, when
# BACKUP_REMOTE is set, a copy off it. The database holds the laboratory's
# results and invoices: this file is the difference between an incident and a
# catastrophe. Test the restore (restore-db.sh) after setting this up.
#
# Off-site copy — opt-in (DEPLOY.md « Backups »), read from the environment
# (the cron line sources .env):
#   BACKUP_REMOTE         unset → « offsite skipped (BACKUP_REMOTE not set) ».
#                         Either an rclone remote:path (e.g. qualilab-crypt:
#                         or qualilab-crypt:dumps) — recommended with an rclone
#                         *crypt* remote, which encrypts names and content —
#                         or user@host:/path for rsync over SSH (path without
#                         spaces, directory created beforehand).
#   BACKUP_SSH_KEY        rsync form only: the dedicated private key
#                         (default ~/.ssh/qualilab_backup).
#   BACKUP_GPG_RECIPIENT  optional: encrypt the dump for this gpg recipient
#                         (public key imported for the cron user) before it
#                         leaves; the private key never lives on this server.
# The copy is checked (remote size = local size). A failed copy logs
# « offsite FAILED: … » and exits 1 so cron and the log show it; the local
# dump is kept either way.
#
# Only the dated dumps (qualilab_AAAA-MM-JJ_HHMM.sql.gz) rotate, here and
# off-site: a dump named by hand — qualilab_avant-phase-9.sql.gz, the phase 9
# restore point — is never pruned.
#
# Journal of the runs (RETOUR-LABO-28-10.md L2 — Q97 « Est-ce qu'on peut
# récupérer un fichier de suivi de la sauvegarde ? »): every run, failed or
# not, appends ONE line to $BACKUP_DIR/journal/backup-journal.csv
# (BACKUP_JOURNAL_DIR to move it), separated by « ; »:
#   date (UTC, ISO 8601) ; statut (ok | echec) ; fichier ; octets ; sha256 ;
#   copie hors site (ok | ignoree | echec | non-tentee) ; message
# The app mounts that directory read-only (docker-compose.yml) and shows the
# last runs in Administration → « Sauvegardes », with a warning when the last
# run failed or is older than 26 h; the file is downloadable there. The line
# is written by the EXIT trap, so a run killed by `set -e` is journalled too.
#
# « Photos du prélèvement » (lot 8, B4) — the photo files live on disk, not
# in the database: each run also snapshots SAMPLE_PHOTO_HOST_DIR (default
# /var/lib/qualilab/photos, the folder docker-compose.yml mounts in the app)
# into $BACKUP_DIR/photos/AAAA-MM-JJ_HHMM/ with `rsync --link-dest` on the
# previous snapshot: a photo already saved is a hard link, not a copy, so
# thirty daily snapshots cost about one copy of the folder. Snapshots older
# than RETENTION_DAYS go (by their name's date). The run's journal line
# carries « photos : N photo(s), X Ko (photos/<stamp>) » as its message. A
# failed snapshot (rsync missing, folder or file unreadable) is a failed run
# — journalled « echec » with its reason, exit 1 — but it never stops the
# night's dump from going off-site: only the snapshot and its off-site copy
# are skipped. Off-site (BACKUP_REMOTE set), the snapshot is copied to
# <remote>/photos — new files only, a photo deleted here stays there. The cron user must be able to READ the folder
# (owned by the container's uid 997): put it in group 997 (DEPLOY.md).
# Restore: scripts/restore-photos.sh <snapshot>.

set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-/var/backups/qualilab}"
RETENTION_DAYS="${RETENTION_DAYS:-30}"
STAMP="$(date +%Y-%m-%d_%H%M)"
ROTATING="qualilab_????-??-??_????.sql.gz"

mkdir -p "$BACKUP_DIR"

# ---- Journal of the run (L2) -------------------------------------------------

JOURNAL_DIR="${BACKUP_JOURNAL_DIR:-$BACKUP_DIR/journal}"
JOURNAL="$JOURNAL_DIR/backup-journal.csv"
JOURNAL_HEADER="date;statut;fichier;octets;sha256;copie_hors_site;message"
STARTED="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
RESULT_FILE=""
RESULT_SIZE=""
RESULT_SHA=""
OFFSITE="non-tentee"
MESSAGE=""
CLEANUP=()
CLEANUP_DIRS=()

# A field never carries the separator nor a line break.
journal_field() {
  printf '%s' "$1" | tr ';\r\n' ',  '
}

finish() {
  local code=$?
  # The trap runs under `set -e`: a journal that cannot be written (a
  # directory Docker created as root) must never change the run's exit code
  # nor stop the trap before `exit "$code"`.
  set +e
  local file
  for file in "${CLEANUP[@]}"; do rm -f "$file"; done
  for file in "${CLEANUP_DIRS[@]}"; do rm -rf "$file"; done
  local status="ok"
  if [ "$code" -ne 0 ]; then
    status="echec"
    [ -n "$MESSAGE" ] || MESSAGE="échec inattendu (code $code)"
  fi
  if mkdir -p "$JOURNAL_DIR" 2>/dev/null; then
    # Header then line, each write guarded: one warning when either fails.
    if ! { { [ -s "$JOURNAL" ] || echo "$JOURNAL_HEADER" > "$JOURNAL"; } 2>/dev/null \
      && printf '%s;%s;%s;%s;%s;%s;%s\n' "$STARTED" "$status" "$(journal_field "$RESULT_FILE")" "$RESULT_SIZE" "$RESULT_SHA" "$OFFSITE" \
        "$(journal_field "$MESSAGE")" 2>/dev/null >> "$JOURNAL"; }; then
      echo "backup journal not written: $JOURNAL" >&2
    fi
  else
    echo "backup journal not written: cannot create $JOURNAL_DIR" >&2
  fi
  exit "$code"
}
trap finish EXIT

# Stop the run with a message the journal keeps.
fail() {
  MESSAGE="$*"
  echo "$*" >&2
  exit 1
}

# The photo snapshot's failure, when it failed: kept for the end of the run.
PHOTO_FAILED=""

# The end of a run whose dump is safe: failed when the photo snapshot did.
end_run() {
  [ -z "$PHOTO_FAILED" ] || fail "$PHOTO_FAILED"
  exit 0
}

if ! [[ "$RETENTION_DAYS" =~ ^[0-9]+$ ]] || [ "$RETENTION_DAYS" -lt 1 ]; then
  fail "RETENTION_DAYS must be a whole number of days ≥ 1 (got: $RETENTION_DAYS)"
fi

# Dockerised database (docker-compose.yml). For a bare-metal MySQL, replace
# the docker exec with a plain mysqldump using ~/.my.cnf credentials.
# --no-tablespaces: dumping tablespace metadata needs the PROCESS privilege
# the app user rightly lacks; without the flag every run logs a scary
# access-denied warning.
FINAL="$BACKUP_DIR/qualilab_${STAMP}.sql.gz"
TMP="$BACKUP_DIR/.qualilab_${STAMP}.partial.gz"
CLEANUP+=("$TMP")
[ -n "${DB_PASSWORD:-}" ] || fail "DB_PASSWORD not set"
MESSAGE="mysqldump a échoué (base injoignable ?)"

# Dump to a temporary file: a mysqldump that dies halfway (db container down,
# connection lost) must never leave a truncated-but-valid gzip under the
# final name for restore-db.sh to trust.
docker compose exec -T db   mysqldump --single-transaction --routines --triggers --no-tablespaces   -u qualilab -p"${DB_PASSWORD:?DB_PASSWORD not set}" qualilab   | gzip > "$TMP"

# Verify: valid gzip, real content, and mysqldump's own completion marker
# on the last line — the proof the dump reached the end.
gzip -t "$TMP" || fail "backup is not a valid gzip — not kept"
MESSAGE=""
SIZE=$(stat -c%s "$TMP")
if [ "$SIZE" -lt 1024 ]; then
  fail "backup suspiciously small (${SIZE} bytes) — investigate"
fi
if ! gunzip -c "$TMP" | tail -c 300 | grep -q "Dump completed"; then
  fail "backup incomplete: no 'Dump completed' marker — not kept"
fi
mv "$TMP" "$FINAL"
RESULT_FILE="$(basename "$FINAL")"
RESULT_SIZE="$SIZE"
RESULT_SHA="$(sha256sum "$FINAL" | cut -d' ' -f1)"

find "$BACKUP_DIR" -maxdepth 1 -name "$ROTATING" -mtime "+${RETENTION_DAYS}" -delete

echo "backup ok: $(basename "$FINAL") (${SIZE} bytes)"

# ---- Photo snapshot (lot 8, B4) ---------------------------------------------

PHOTO_DIR="${SAMPLE_PHOTO_HOST_DIR:-/var/lib/qualilab/photos}"
PHOTO_BACKUPS="$BACKUP_DIR/photos"
PHOTO_SNAPSHOT=""
# Never `fail` in this block: a photo problem must not cost the dump its
# off-site copy. PHOTO_FAILED is reported (journal « echec », exit 1) at the end.
if [ ! -d "$PHOTO_DIR" ]; then
  # Before the first deploy of lot 8 the folder does not exist yet: said, not failed.
  MESSAGE="photos : dossier $PHOTO_DIR absent, aucune photo sauvegardée"
  echo "$MESSAGE" >&2
elif ! command -v rsync >/dev/null 2>&1; then
  PHOTO_FAILED="photos : rsync n'est pas installé (apt install rsync)"
elif ! { [ -r "$PHOTO_DIR" ] && [ -x "$PHOTO_DIR" ]; }; then
  PHOTO_FAILED="photos : le dossier $PHOTO_DIR n'est pas lisible par $(id -un) (groupe 997, DEPLOY.md)"
elif ! mkdir -p "$PHOTO_BACKUPS" 2>/dev/null; then
  PHOTO_FAILED="photos : impossible de créer $PHOTO_BACKUPS"
else
  PREVIOUS="$(find "$PHOTO_BACKUPS" -mindepth 1 -maxdepth 1 -type d -name '????-??-??_????' | sort | tail -n 1)"
  PARTIAL="$PHOTO_BACKUPS/.${STAMP}.partial"
  rm -rf "$PARTIAL"
  CLEANUP_DIRS+=("$PARTIAL")
  LINK=()
  [ -n "$PREVIOUS" ] && LINK=("--link-dest=$PREVIOUS")
  # The app's temporary files (« *.tmp », a write in progress) are not photos.
  if rsync -a --delete --exclude '*.tmp' "${LINK[@]}" "$PHOTO_DIR/" "$PARTIAL/"; then
    rm -rf "$PHOTO_BACKUPS/$STAMP"
    mv "$PARTIAL" "$PHOTO_BACKUPS/$STAMP"
    PHOTO_SNAPSHOT="$PHOTO_BACKUPS/$STAMP"
    PHOTO_COUNT="$(find "$PHOTO_SNAPSHOT" -type f -name '*.jpg' ! -name '*.thumb.jpg' | wc -l)"
    PHOTO_KB="$(du -sk "$PHOTO_SNAPSHOT" | cut -f1)"
    MESSAGE="photos : $PHOTO_COUNT photo(s), $PHOTO_KB Ko (photos/$STAMP)"
    # Rotation by the snapshot's NAME: rsync -a gives a snapshot the source
    # folder's date, so -mtime would read the last photo's day, not the run's.
    CUTOFF="$(date -d "-${RETENTION_DAYS} days" +%Y-%m-%d_%H%M)"
    find "$PHOTO_BACKUPS" -mindepth 1 -maxdepth 1 -type d -name '????-??-??_????' -print0     | while IFS= read -r -d '' SNAPSHOT; do
          [[ "$(basename "$SNAPSHOT")" < "$CUTOFF" ]] && rm -rf "$SNAPSHOT"
          true
        done
    echo "$MESSAGE"
  else
    # rsync 23: a file or sub-folder it could not read (permissions).
    PHOTO_FAILED="photos : la copie du dossier $PHOTO_DIR a échoué (rsync code $?) — la base est sauvegardée"
  fi
fi
if [ -n "$PHOTO_FAILED" ]; then
  MESSAGE="$PHOTO_FAILED"
  echo "$PHOTO_FAILED" >&2
fi

# ---- Off-site copy (opt-in) ------------------------------------------------

offsite_fail() {
  OFFSITE="echec"
  fail "offsite FAILED: $*${PHOTO_FAILED:+ — $PHOTO_FAILED}"
}

if [ -z "${BACKUP_REMOTE:-}" ]; then
  OFFSITE="ignoree"
  echo "offsite skipped (BACKUP_REMOTE not set)"
  end_run
fi

case "$BACKUP_REMOTE" in
  *@*:/*) MODE="rsync" ;;
  *:*) MODE="rclone" ;;
  *) offsite_fail "BACKUP_REMOTE must be an rclone remote:path or user@host:/path (got: $BACKUP_REMOTE)" ;;
esac
REMOTE="${BACKUP_REMOTE%/}"

UPLOAD="$FINAL"
if [ -n "${BACKUP_GPG_RECIPIENT:-}" ]; then
  command -v gpg >/dev/null 2>&1 || offsite_fail "gpg is not installed (apt install gnupg)"
  UPLOAD="$FINAL.gpg"
  # The encrypted copy only exists to travel: removed whatever happens.
  CLEANUP+=("$UPLOAD")
  # --trust-model always: the recipient's key was imported on purpose by
  # the operator; there is no web of trust on a server.
  gpg --batch --yes --trust-model always --recipient "$BACKUP_GPG_RECIPIENT" \
    --output "$UPLOAD" --encrypt "$FINAL" \
    || offsite_fail "gpg encryption for $BACKUP_GPG_RECIPIENT"
fi
NAME="$(basename "$UPLOAD")"
LOCAL_SIZE="$(stat -c%s "$UPLOAD")"

if [ "$MODE" = "rclone" ]; then
  command -v rclone >/dev/null 2>&1 || offsite_fail "rclone is not installed (apt install rclone)"
  # A remote given as « name: » (its root) must not become « name:/file ».
  case "$REMOTE" in *:) TARGET="$REMOTE$NAME" ;; *) TARGET="$REMOTE/$NAME" ;; esac
  rclone copyto "$UPLOAD" "$TARGET" || offsite_fail "rclone copy to $TARGET"
  # On a crypt remote, rclone reports the decrypted size: the local one.
  REMOTE_SIZE="$(rclone lsf --format s "$TARGET" 2>/dev/null | head -n 1 || true)"
  if [ "$REMOTE_SIZE" != "$LOCAL_SIZE" ]; then
    offsite_fail "$NAME: remote size ${REMOTE_SIZE:-absent} ≠ local size $LOCAL_SIZE"
  fi
  # --max-depth 1: only the dumps this script wrote, never a sub-folder of
  # the remote (same as `find -maxdepth 1` on the rsync side).
  rclone delete --max-depth 1 --min-age "${RETENTION_DAYS}d" --include "$ROTATING" --include "$ROTATING.gpg" "$REMOTE" \
    || offsite_fail "pruning $REMOTE (the copy itself succeeded: $NAME)"
else
  command -v rsync >/dev/null 2>&1 || offsite_fail "rsync is not installed (apt install rsync)"
  HOST="${REMOTE%%:*}"
  RPATH="${REMOTE#*:}"
  KEY="${BACKUP_SSH_KEY:-$HOME/.ssh/qualilab_backup}"
  [ -r "$KEY" ] || offsite_fail "SSH key $KEY is not readable"
  # BatchMode: never wait for a password or a host-key prompt in cron (the
  # operator accepts the host key once by hand, see DEPLOY.md).
  SSH=(ssh -i "$KEY" -o BatchMode=yes -o IdentitiesOnly=yes -o ConnectTimeout=30)
  # --times: the remote copy keeps the dump's date, which the pruning reads.
  rsync --times --partial -e "$(printf '%q ' "${SSH[@]}")" "$UPLOAD" "$HOST:$RPATH/" \
    || offsite_fail "rsync to $HOST:$RPATH"
  REMOTE_SIZE="$("${SSH[@]}" "$HOST" "stat -c%s $(printf '%q' "$RPATH/$NAME")" 2>/dev/null || true)"
  if [ "$REMOTE_SIZE" != "$LOCAL_SIZE" ]; then
    offsite_fail "$NAME: remote size ${REMOTE_SIZE:-absent} ≠ local size $LOCAL_SIZE"
  fi
  "${SSH[@]}" "$HOST" "find $(printf '%q' "$RPATH") -maxdepth 1 \\( -name $(printf '%q' "$ROTATING") -o -name $(printf '%q' "$ROTATING.gpg") \\) -mtime +$RETENTION_DAYS -delete" \
    || offsite_fail "pruning $HOST:$RPATH (the copy itself succeeded: $NAME)"
fi

# The photo snapshot, new files only (a photo is never rewritten; one
# deleted here stays off-site). Checked one way: every local file is there.
if [ -n "$PHOTO_SNAPSHOT" ]; then
  if [ "$MODE" = "rclone" ]; then
    case "$REMOTE" in *:) PHOTO_TARGET="${REMOTE}photos" ;; *) PHOTO_TARGET="$REMOTE/photos" ;; esac
    rclone copy "$PHOTO_SNAPSHOT" "$PHOTO_TARGET" || offsite_fail "photos : rclone copy to $PHOTO_TARGET"
    rclone check --one-way --size-only "$PHOTO_SNAPSHOT" "$PHOTO_TARGET" >/dev/null 2>&1       || offsite_fail "photos : $PHOTO_TARGET incomplete after the copy"
  else
    "${SSH[@]}" "$HOST" "mkdir -p $(printf '%q' "$RPATH/photos")" || offsite_fail "photos : mkdir $HOST:$RPATH/photos"
    rsync -a -e "$(printf '%q ' "${SSH[@]}")" "$PHOTO_SNAPSHOT/" "$HOST:$RPATH/photos/"       || offsite_fail "photos : rsync to $HOST:$RPATH/photos"
  fi
  echo "offsite ok: photos → $REMOTE"
fi

OFFSITE="ok"
echo "offsite ok: $NAME ($LOCAL_SIZE bytes → $REMOTE)"
end_run
