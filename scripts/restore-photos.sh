#!/usr/bin/env bash
# Restore the « Photos du prélèvement » (lot 8, B4) from a daily snapshot.
#   ./scripts/restore-photos.sh /var/backups/qualilab/photos/2026-12-07_0200
#
# The snapshots are written by scripts/backup-db.sh (one folder per run,
# AAAA-MM-JJ_HHMM, hard links between days). Restore the photos of the SAME
# night as the database dump (restore-db.sh): a photo row points at its file
# by `storageKey`, so a database and a photo folder from different days give
# rows without a file (or files without a row) — scripts/sweep-sample-photos.ts
# lists both afterwards.
#
# DESTRUCTIVE: the photo folder becomes exactly the snapshot (photos taken
# since are removed). It asks for confirmation, stops the app during the copy,
# and gives the files back to the container's user (uid / gid 997, Dockerfile)
# — run it as root (sudo), from the repository folder on the VPS.
# Off-site copy: fetch <remote>/photos first (rclone copy / rsync) into a
# local folder, then pass that folder.

set -euo pipefail
cd "$(dirname "$0")/.."

SNAPSHOT="${1:?usage: restore-photos.sh <snapshot folder>}"
SNAPSHOT="${SNAPSHOT%/}"
[ -d "$SNAPSHOT" ] || { echo "no such folder: $SNAPSHOT" >&2; exit 1; }
command -v rsync >/dev/null 2>&1 || { echo "rsync is not installed (apt install rsync)" >&2; exit 1; }

if [ -z "${SAMPLE_PHOTO_HOST_DIR:-}" ] && [ -f .env ]; then
  SAMPLE_PHOTO_HOST_DIR="$(grep '^SAMPLE_PHOTO_HOST_DIR=' .env | cut -d= -f2- | tr -d '"' || true)"
fi
PHOTO_DIR="${SAMPLE_PHOTO_HOST_DIR:-/var/lib/qualilab/photos}"

COUNT="$(find "$SNAPSHOT" -type f -name '*.jpg' ! -name '*.thumb.jpg' | wc -l)"
echo "This will REPLACE the photo folder $PHOTO_DIR with $SNAPSHOT ($COUNT photo(s))."
read -r -p "Type 'restaurer' to continue: " CONFIRM
[ "$CONFIRM" = "restaurer" ] || { echo "aborted"; exit 1; }

echo "== 1/3 Stopping the app =="
docker compose stop app

echo "== 2/3 Copying the snapshot =="
mkdir -p "$PHOTO_DIR"
rsync -a --delete "$SNAPSHOT/" "$PHOTO_DIR/"
chown -R 997:997 "$PHOTO_DIR"
chmod 2750 "$PHOTO_DIR"

echo "== 3/3 Restarting the app =="
docker compose up -d app

echo "restore complete — run the orphan sweep (dry run) before telling anyone it is done:"
echo "  docker compose run --rm -v $PHOTO_DIR:/app/storage/photos -e SAMPLE_PHOTO_DIR=/app/storage/photos migrate npx tsx scripts/sweep-sample-photos.ts"
