#!/bin/sh
# Restore a backup made by backup.sh.  Usage:  sh deploy/restore.sh backups/db-YYYYMMDD-HHMM.dump [backups/uploads-....tar.gz]
# WARNING: replaces the current database contents.
set -eu
DUMP=${1:?Give the .dump file to restore}
UPLOADS=${2:-}
printf 'This will REPLACE the live database with %s. Type RESTORE to continue: ' "$DUMP"
read -r answer
[ "$answer" = "RESTORE" ] || { echo "Cancelled."; exit 1; }

docker compose stop app
docker compose exec -T db pg_restore -U jibugas -d jibugas --clean --if-exists < "$DUMP"
if [ -n "$UPLOADS" ]; then
  docker compose run --rm --no-deps -v "$(pwd)/$(dirname "$UPLOADS"):/backup" --entrypoint sh app \
    -c "rm -rf /app/server/uploads/* && tar xzf /backup/$(basename "$UPLOADS") -C /app/server"
fi
docker compose start app
echo "Restore complete."
