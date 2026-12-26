#!/usr/bin/env bash
# First installation on a server: sudo bash deploy/install.sh iis.example.com
# It does not change any web server or site that is already there.
set -euo pipefail
cd "$(dirname "$0")/.."

domain=${1:-}
[[ $domain =~ ^[a-z0-9-]+(\.[a-z0-9-]+)+$ ]] || { echo "Usage: sudo bash deploy/install.sh iis.example.com"; exit 1; }
docker compose version >/dev/null 2>&1 || { echo "Docker with Compose is missing. See step 2 in docs/HOSTING.md."; exit 1; }
docker info >/dev/null 2>&1 || { echo "Cannot reach Docker. Run this with sudo, and check that Docker is running."; exit 1; }

secret() { od -An -N"$1" -tx1 /dev/urandom | tr -d ' \n'; }
# Reads the kernel's list of listening ports, so it needs no extra tool.
in_use() { grep -Eqs "^ *[0-9]+: [0-9A-F]+:$(printf %04X "$1") [0-9A-F:]+ 0A " /proc/net/tcp /proc/net/tcp6; }

if [[ -e .env ]]; then
  echo "Keeping the existing .env file."
else
  port=3100
  while in_use "$port"; do port=$((port + 1)); done
  profile=
  if ! in_use 80 && ! in_use 443; then profile=https; fi
  (umask 077; cat > .env <<EOF
SITE_DOMAIN=$domain
# Port on this server only, for the web server in front
APP_PORT=$port
# "https" runs the included web server. Empty when this server already has one.
COMPOSE_PROFILES=$profile
DB_USER=cu_iis
DB_PASS=$(secret 24)
DB_NAME=cu_iis
JWT_SECRET=$(secret 48)
COOKIE_SECURE=1
TRUST_PROXY=1
UNIVERSITY_NAME=University of Chittagong
EOF
  )
fi
setting() { sed -n "s/^$1=//p" .env; }

docker compose build app
docker compose up -d --wait db

tables=$(docker compose exec -T db sh -c 'mariadb -N -u"$MARIADB_USER" -p"$MARIADB_PASSWORD" "$MARIADB_DATABASE" -e "SHOW TABLES"')
password=
if [[ -z $tables ]]; then
  password=$(secret 8)
  ADMIN_PASSWORD=$password docker compose run --rm -T -e ADMIN_PASSWORD app node db/setup.js
  # Shown before the site starts, so a later failure cannot hide it.
  printf '\nFirst sign-in\n  ID:       admin\n  Password: %s\nYou will be asked to change it. It is not shown again.\n\n' "$password"
else
  echo "The database already has data, so it was left as it is."
fi

docker compose up -d --wait app
[[ $(setting COMPOSE_PROFILES) != https ]] || docker compose up -d caddy

echo "The system is running at http://127.0.0.1:$(setting APP_PORT) inside this server."
if [[ $(setting COMPOSE_PROFILES) == https ]]; then
  echo "Open https://$(setting SITE_DOMAIN) in a minute or two."
else
  echo "This server already has a web server, and it was not changed."
  echo "Connect $(setting SITE_DOMAIN) to port $(setting APP_PORT): see step 4 in docs/HOSTING.md."
fi
