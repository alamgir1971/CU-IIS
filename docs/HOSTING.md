# Hosting on your own server

These steps put the system at `iis.mdalamgir.com`. For another address, use it in place of this one everywhere.

The system runs in Docker, apart from everything else on the server. The installer does not change any website, web server or database that is already there.

**You need** a Linux server that you can sign in to with `sudo`, and about 1 GB of free memory and 3 GB of free disk space.

## 1. Point the subdomain to the server

Sign in where the DNS of `mdalamgir.com` is managed and add one record. Do not change the others.

| Type | Name | Value |
|---|---|---|
| A | `iis` | The server's IPv4 address |

If the DNS is at Cloudflare, set the record to "DNS only".

Check it from any computer. The answer must be your server's address:

```
nslookup iis.mdalamgir.com
```

## 2. Install Docker and Git

Sign in to the server and check what it already has:

```
docker compose version
git --version
```

If Docker is missing, open Docker's page for the server's system and follow "Install using the repository": [Ubuntu](https://docs.docker.com/engine/install/ubuntu/), [Debian](https://docs.docker.com/engine/install/debian/), or [others](https://docs.docker.com/engine/install/).

If Git is missing, run `sudo apt install git` on Ubuntu or Debian, or `sudo dnf install git` on AlmaLinux or Rocky Linux.

## 3. Install the system

```
sudo git clone https://github.com/alamgir1971/CU-IIS.git /opt/cu-iis
cd /opt/cu-iis
sudo bash deploy/install.sh iis.mdalamgir.com
```

This makes the passwords, an empty database with CU's faculties, departments and halls, and the first administrator. **Write down the administrator password it prints.** It is shown once.

The last lines tell you what to do next:

- **"Open https://iis.mdalamgir.com"**: the server had no web server, so the installer started one that gets the HTTPS certificate itself. Ports 80 and 443 must be open in your provider's firewall. Go to step 5.
- **"This server already has a web server"**: do step 4. Note the port it names, normally 3100.

## 4. Connect your existing web server

Use the part that matches your server. If the installer named another port, use it instead of 3100.

**A control panel (CloudPanel, Plesk, cPanel and others).** Add a site of the type "reverse proxy" for `iis.mdalamgir.com` with the target `http://127.0.0.1:3100`. Then issue a Let's Encrypt certificate for that site in the panel. Do not edit the web server's files by hand, because the panel can overwrite them.

**A web server that itself runs in Docker** (`sudo docker ps` shows a container on ports 80 and 443). It cannot reach `127.0.0.1:3100`, so put the system on its Docker network. Find the network's name:

```
sudo docker ps --filter publish=443 --format '{{.Names}}: {{.Networks}}'
```

Create `/opt/cu-iis/compose.override.yaml` with this, using that name in the last line:

```yaml
services:
  app:
    networks:
      default:
      proxy:
        aliases: [cu-iis]
networks:
  proxy:
    external: true
    name: NETWORK_NAME
```

Run `sudo docker compose up -d app`. Then add `iis.mdalamgir.com` to that web server with the target `http://cu-iis:3000` and an HTTPS certificate. It must pass on the `Host` and `X-Forwarded-For` headers. If it is nginx, reload it after each update of this system, because it remembers the old container's address.

**nginx without a panel, on Ubuntu or Debian:**

```
sudo cp deploy/nginx.conf /etc/nginx/sites-available/cu-iis
sudo ln -s /etc/nginx/sites-available/cu-iis /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d iis.mdalamgir.com
```

**Apache without a panel, on Ubuntu or Debian:**

```
sudo cp deploy/apache.conf /etc/apache2/sites-available/cu-iis.conf
sudo a2enmod proxy proxy_http
sudo a2ensite cu-iis
sudo apache2ctl configtest && sudo systemctl restart apache2
sudo certbot --apache -d iis.mdalamgir.com
```

If `certbot` is missing, install `certbot` with `python3-certbot-nginx` or `python3-certbot-apache`.

## 5. First sign-in

Open https://iis.mdalamgir.com and sign in as `admin` with the password from step 3. You must choose a new one. Sign-in works only over HTTPS.

## 6. Back up every night

Run `sudo bash deploy/backup.sh` once to check that it works. Then run `sudo crontab -e` and add this line:

```
15 2 * * * cd /opt/cu-iis && bash deploy/backup.sh >> backups/backup.log 2>&1
```

Backups stay in `/opt/cu-iis/backups` for 14 days. **Also copy them to another place**, because a backup on the same server is lost with the server. They hold student records, so keep them private. Keep a private copy of `/opt/cu-iis/.env` too.

To restore a backup, which **replaces the current data**:

```
cd /opt/cu-iis
gunzip -c backups/FILE.sql.gz | sudo docker compose exec -T db sh -c 'mariadb -u"$MARIADB_USER" -p"$MARIADB_PASSWORD" "$MARIADB_DATABASE"'
```

## Later

| Task | Command, in `/opt/cu-iis` |
|---|---|
| Get a new version (backs up first) | `sudo bash deploy/update.sh` |
| See whether it is running | `sudo docker compose ps` |
| Read the error log | `sudo docker compose logs --tail 100 app` |
| Stop it | `sudo docker compose stop` |
| Start it again | `sudo docker compose start` |

**Never run `docker compose down -v`.** It deletes the database.

If the server had no web server at first and gets one later, clear `COMPOSE_PROFILES` in `.env` and run `sudo docker compose rm -sf caddy` before you do step 4.
