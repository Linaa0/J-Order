#!/bin/sh
# Daily backup: database dump + uploaded files (proof-of-delivery photos, logo, product images).
# Install with:  crontab -e   →   30 2 * * * cd /opt/jibu-gas-one && sh deploy/backup.sh >> backups/backup.log 2>&1
# Copy the backups folder off the server regularly (another machine or cloud storage).
set -eu
KEEP_DAYS=${KEEP_DAYS:-14}
STAMP=$(date +%Y%m%d-%H%M)
mkdir -p backups

docker compose exec -T db pg_dump -U jibugas -d jibugas --format=custom > "backups/db-$STAMP.dump"
docker compose run --rm --no-deps -v "$(pwd)/backups:/backup" --entrypoint sh app \
  -c "tar czf /backup/uploads-$STAMP.tar.gz -C /app/server uploads"

find backups -name 'db-*.dump' -mtime +"$KEEP_DAYS" -delete
find backups -name 'uploads-*.tar.gz' -mtime +"$KEEP_DAYS" -delete
echo "$(date) backup ok: db-$STAMP.dump uploads-$STAMP.tar.gz"
