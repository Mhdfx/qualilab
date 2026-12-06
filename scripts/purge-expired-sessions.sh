#!/usr/bin/env bash
# Deletes the expired login sessions (audit 06/12: Better Auth never removes
# them — thousands of dead rows pile up in `Session`). An expired session can
# no longer sign anyone in, so nothing a user sees changes.
#
# Run from cron on the VPS, from the project directory (the cron line sources
# .env for DB_PASSWORD), e.g. once a week after the backup:
#   30 2 * * 0  cd /path/to/qualilab && set -a && . ./.env && set +a && scripts/purge-expired-sessions.sh
#
# Dockerised database (docker-compose.yml), as backup-db.sh.
set -euo pipefail

cd "$(dirname "$0")/.."
: "${DB_PASSWORD:?DB_PASSWORD not set}"

docker compose exec -T db mysql -u qualilab -p"${DB_PASSWORD}" qualilab \
  -e "DELETE FROM \`Session\` WHERE expiresAt < UTC_TIMESTAMP(); SELECT ROW_COUNT() AS sessions_supprimees;"
