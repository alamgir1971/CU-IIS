#!/usr/bin/env bash
# Saves the database to backups/ and deletes backups older than 14 days.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
mkdir -p backups
file="backups/cu-iis-$(date +%Y%m%d-%H%M%S).sql.gz"
trap 'rm -f "$file.part"' EXIT
docker compose exec -T db sh -c 'mariadb-dump --single-transaction -u"$MARIADB_USER" -p"$MARIADB_PASSWORD" "$MARIADB_DATABASE"' | gzip > "$file.part"
mv "$file.part" "$file"
find backups -name 'cu-iis-*.sql.gz' -mtime +14 -delete
echo "Saved $file"
