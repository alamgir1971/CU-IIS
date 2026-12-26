#!/usr/bin/env bash
# Backs up the database, gets the newest code and restarts the site.
set -euo pipefail
cd "$(dirname "$0")/.."
bash deploy/backup.sh
git pull --ff-only
docker compose build app
docker compose run --rm -T app node db/updates.js
docker compose up -d --wait app
echo "Updated."
