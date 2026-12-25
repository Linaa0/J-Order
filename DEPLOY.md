# Going live — deployment guide

This guide puts Jibu Gas One on the internet at an address like `https://orders.yourcompany.rw`, with a PostgreSQL database, automatic HTTPS and daily backups. Allow about an hour. You need someone comfortable typing commands on a Linux server.

There are two ways to run it:

- **Vercel** (simplest, no server to look after): see [Option A: Vercel](#option-a-vercel) just below.
- **Your own Linux server**: follow the numbered steps from [What you need first](#what-you-need-first).

## Option A: Vercel

The repository is ready for Vercel (`vercel.json`, `api/index.mjs`, `scripts/vercel-build.mjs`). The API runs as one serverless function, uploaded images are kept in the database, and housekeeping runs once a day from Vercel Cron.

1. In Vercel, **Add New → Project** and import the GitHub repository. Leave the build settings as they are; `vercel.json` sets them. Node.js 22 is used (`package.json` → `engines`).
2. **Storage → Create Database → Postgres** (for example Neon) and connect it to the project. This adds `DATABASE_URL` / `POSTGRES_URL` for you.
3. **Settings → Environment Variables**, add:

| Variable | Value |
|---|---|
| `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_PASSWORD` | The first administrator's sign-in (password of 10+ characters). Used once. |
| `CRON_SECRET` | Any long random text. Protects the daily housekeeping job. |
| `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` | Optional: WhatsApp Business Platform, to send sign-up and reset codes on WhatsApp. Needs an approved "Authentication" template (`WHATSAPP_OTP_TEMPLATE`, default `verification_code`). |
| `AT_API_KEY`, `AT_USERNAME` (+ `AT_SENDER_ID`) | Optional: Africa's Talking SMS for codes and order updates. Used when WhatsApp is not set up or fails. |
| `SMTP_URL`, `EMAIL_FROM` | Optional: e-mail sending. |

4. **Deploy.** The build compiles the app and brings the database up to date (migrations and roles). If the database was connected after the first build, redeploy once.
5. Sign in with the bootstrap administrator, change the password, then follow [5. First sign-in and setup](#5-first-sign-in-and-setup).

Phone codes at sign-up turn on by themselves as soon as WhatsApp or SMS is configured (`PHONE_VERIFICATION=auto`); until then customers sign up without a code. Upgrading a database made by an earlier version is automatic: migrations only add or convert, and old driver/dispatch tables are removed.

## What you need first

| Item | Notes |
|---|---|
| A Linux server (VPS) | Ubuntu 22.04/24.04, **2 vCPU, 4 GB RAM, 40 GB disk** is plenty to start. Any provider works; a data centre close to Rwanda gives faster pages. |
| A domain name | e.g. `orders.yourcompany.rw`. Create a DNS **A record** pointing to the server's IP address. |
| An e-mail sending account (SMTP) | Needed for password resets and customer e-mails. Use the company mail provider or a transactional e-mail service. You need its SMTP host, port, username and password. |
| A map tile account (recommended) | The free OpenStreetMap tile server is for light use only. A paid/free-tier tile provider (e.g. MapTiler) gives a URL with your key. |

## 1. Prepare the server

```bash
# as root or with sudo
curl -fsSL https://get.docker.com | sh
ufw allow OpenSSH && ufw allow 80 && ufw allow 443 && ufw --force enable
```

## 2. Copy the application to the server

Put this project folder on the server, for example in `/opt/jibu-gas-one` (with `git clone` from your repository, or `scp`).

## 3. Configure

```bash
cd /opt/jibu-gas-one
cp deploy/production.env.example .env
nano .env
```

Fill in at least: `DOMAIN`, `POSTGRES_PASSWORD` (long random — `openssl rand -base64 32`), `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_PASSWORD`, `BOOTSTRAP_ADMIN_NAME`, `SMTP_URL`, `EMAIL_FROM`.

## 4. Start

```bash
docker compose up -d --build
docker compose logs -f app      # wait for "Jibu Gas One API listening", then Ctrl+C
```

Open `https://YOUR-DOMAIN`. The HTTPS certificate is issued automatically on first visit (the DNS record must already point to the server).

## 5. First sign-in and setup

1. Sign in with the `BOOTSTRAP_ADMIN_EMAIL` / password. You will be asked to choose a new password.
2. **Remove** `BOOTSTRAP_ADMIN_PASSWORD` from `.env` (it is no longer valid anyway).
3. The **Overview** page shows a **“Getting ready to go live”** checklist. Work through it:
   - Settings → Company: phone, e-mail, address, TIN.
   - Settings → Branding: upload the official logo, set colours.
   - Settings → Branches: add the depot (pin it on the map) and mark it default.
   - Products: create each cylinder size with its **real price** and **actual delivery weight** (full cylinder weight, used to choose the delivery way).
   - Inventory → Receive stock: record opening stock.
   - Settings → Delivery ways: check the three ways and their minimum and maximum loads.
   - Settings → Payment methods: write the MoMo merchant code / bank account in the instructions.
   - Users & roles: create accounts for the Sales Officers, Finance Officer and Storekeeper.
   - Settings → Hours & scheduling and Delivery fees: adjust to company policy.
4. Place one test order end to end (order → Sales accepts → Finance confirms payment → Store hands over → customer confirms), then cancel/refund it or note it, before announcing the service.

> Never load the development sample data on the live server — `db:seed:dev` refuses to run in production.

## 6. Backups (do not skip)

```bash
chmod +x deploy/backup.sh deploy/restore.sh
crontab -e
# add:
30 2 * * * cd /opt/jibu-gas-one && sh deploy/backup.sh >> backups/backup.log 2>&1
```

This keeps 14 days of database dumps and uploaded files (delivery photos/signatures) in `backups/`. **Copy that folder to another machine or cloud storage regularly** — a backup on the same server does not survive a server failure. Test a restore at least once:

```bash
sh deploy/restore.sh backups/db-YYYYMMDD-HHMM.dump backups/uploads-YYYYMMDD-HHMM.tar.gz
```

## 7. Updating to a new version

```bash
cd /opt/jibu-gas-one
sh deploy/backup.sh                    # always back up first
git pull                               # or copy the new files
docker compose up -d --build           # database migrations run automatically on start
```

## Day-2 operations

| Task | Command |
|---|---|
| See logs | `docker compose logs -f app` |
| Restart | `docker compose restart app` |
| Check health | `curl https://YOUR-DOMAIN/api/health` |
| E-mail problems | Settings → Notifications → message log shows each e-mail's status and error; fix `SMTP_URL`, restart, then **Retry failed**. |
| Locked-out staff | Users & roles → reset password (temporary password, must be changed). |
| Lost Super Admin access | Set new `BOOTSTRAP_ADMIN_EMAIL`/`PASSWORD` (a new address) in `.env`, `docker compose up -d`, sign in, then suspend the old account. |

## Security checklist

- [ ] HTTPS works and `http://` redirects (Caddy does this automatically).
- [ ] `.env` is readable only by administrators (`chmod 600 .env`) and never committed to git.
- [ ] Each staff member has their own account — no shared logins (the audit log depends on it).
- [ ] Staff phones and computers have a screen lock.
- [ ] Backups are copied off the server and a restore has been tested.
- [ ] Server updates: `apt update && apt upgrade` monthly; `docker compose pull && docker compose up -d --build` for base images.
