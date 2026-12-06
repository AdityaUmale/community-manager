# Self-hosting Folktender

You can run Folktender on your own server for free. This guide sets up one Linux server that runs everything. If you'd rather not run a server, [Folktender Cloud](https://folktender.com) is the hosted version of the same code.

## What you need

- A Linux server. Ubuntu with 2 vCPUs and 4 GB of memory is enough to start.
- A domain name with an A record that points at the server.
- An [Anthropic API key](https://console.anthropic.com) for Claude, and an [OpenAI API key](https://platform.openai.com) for embeddings.
- At least one chat platform: a Discord app ([`discord-setup.md`](discord-setup.md)), a Telegram bot from BotFather, or a Slack app made from [`deploy/slack-manifest.yml`](../deploy/slack-manifest.yml).
- Optional: a [Composio](https://composio.dev) API key, to file issues in Linear, GitHub, Jira, GitLab, Asana or ClickUp.
- Optional: an SMTP server for invite emails, and a Google OAuth client for Google sign-in.

Every variable is described in [`.env.example`](../.env.example).

## Before you go live

- **Billing stays off.** Leave `BILLING=off`, so every workspace works without a plan or limits. The Dodo Payments variables are only for Folktender Cloud.
- **Analytics stays off.** Without `POSTHOG_KEY`, nothing is sent anywhere.
- **Use your own name and legal pages.** The landing page, pricing, privacy, terms and refund pages describe Folktender Cloud. Change the strings in [`web/lib/brand.ts`](../web/lib/brand.ts), the site address in [`web/lib/site.ts`](../web/lib/site.ts), `web/public/llms.txt`, and the pages under `web/app/privacy`, `web/app/terms` and `web/app/refunds` before you invite other people. The name "Folktender" and the mascot are trademarks, so a public copy needs its own name and logo. For details, see [`TRADEMARK.md`](../TRADEMARK.md).
- **Point the source link at your code.** The AGPL requires a changed copy that serves other people to offer them its source. Set `sourceUrl` in `web/lib/brand.ts` to your repository; the landing page footer links to it.
- **Set a daily AI spending limit if you want one.** No limit applies unless a workspace's `dailyBudgetUsd` setting is set.

## How the server is laid out

- **In Docker:** Postgres with pgvector and Redis, from `deploy/docker-compose.prod.yml`, bound to loopback only. Their data is on a LUKS-encrypted volume at `/mnt/cmdata`.
- **On the host under systemd:** the API (port 4001), the bot, the worker and the dashboard (port 4000).
- **At the edge:** Caddy terminates TLS and is the only thing listening publicly.

## First install

1. **Install software:** Node 22+, Docker, Caddy and git. Create a `cm` system user and check out the repo to `/opt/cm`.
2. **Create `/opt/cm/.env`** from `.env.example`. Set real values for:
   - `DATABASE_URL=postgresql://cm:<password>@127.0.0.1:5432/cm` and `REDIS_URL=redis://127.0.0.1:6379`
   - `APP_URL=https://<your domain>` and `API_URL=https://<your domain>`
   - `DISCORD_APP_ID`, `DISCORD_BOT_TOKEN`, `DISCORD_CLIENT_SECRET` and `BETTER_AUTH_SECRET` (`openssl rand -hex 32`)
   - `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `COMPOSIO_API_KEY`, `COMPOSIO_LINEAR_AUTH_CONFIG_ID` and `COMPOSIO_GITHUB_AUTH_CONFIG_ID`

   Also put `POSTGRES_PASSWORD` in `/opt/cm/deploy/.env`, which Compose reads.
3. **Set up the encrypted data volume** (below).
4. **Start the data services:** `cd /opt/cm/deploy && docker compose -f docker-compose.prod.yml up -d`.
5. **Build:**
   ```
   cd /opt/cm && npm ci
   cd server && npx prisma generate && npx prisma migrate deploy && npm run build
   cd ../web && npm run build
   ```
6. **Enable the services:**
   ```
   sudo cp deploy/systemd/*.service deploy/systemd/*.timer /etc/systemd/system/
   sudo systemctl daemon-reload
   sudo systemctl enable --now cm-api cm-bot cm-worker cm-web cm-backup.timer
   ```
7. **Set up Caddy:** put your domain in `deploy/Caddyfile`, copy it to `/etc/caddy/Caddyfile`, then run `sudo systemctl reload caddy`.
8. **Set the Discord redirect:** in the Discord developer portal, add `https://<your domain>/api/auth/callback/discord` under OAuth2 → Redirects.

## Deploying a change

```
cd /opt/cm && git pull && npm ci
cd server && npx prisma migrate deploy && npm run build && cd ../web && npm run build
sudo systemctl restart cm-api cm-bot cm-worker cm-web
```

## Health and logs

- **Health:** `curl https://<domain>/health` returns `{"ok":true}` when the API can reach Postgres.
- **Logs:** `journalctl -u cm-worker -f` (or `cm-api`, `cm-bot`, `cm-web`). The logs are JSON from pino.

## Encrypted data volume

Member data must be encrypted at rest (Discord's developer policy). Postgres, Redis, the plain dumps, the system journal and swap all sit on one LUKS2 volume mounted at `/mnt/cmdata`. The compose file refuses to start without it.

1. Attach an empty block volume (Hetzner: a Volume in the server's location, mounted "manually"). Find it under `/dev/disk/by-id/` and check it is empty and isn't the root disk.
2. Make the key and the volume:
   ```
   install -d -m 700 /etc/cm && head -c 64 /dev/urandom > /etc/cm/cmdata.key && chmod 400 /etc/cm/cmdata.key
   cryptsetup luksFormat --type luks2 --batch-mode --key-file /etc/cm/cmdata.key <device>
   cryptsetup open --key-file /etc/cm/cmdata.key <device> cmdata && mkfs.ext4 /dev/mapper/cmdata
   mkdir /mnt/cmdata && chattr +i /mnt/cmdata
   ```
3. `/etc/crypttab`: `cmdata UUID=<luks uuid> /etc/cm/cmdata.key luks,nofail`
4. `/etc/fstab`:
   ```
   /dev/mapper/cmdata /mnt/cmdata ext4 defaults,nofail,x-systemd.device-timeout=60s 0 2
   /mnt/cmdata/journal /var/log/journal none bind,nofail,x-systemd.requires-mounts-for=/mnt/cmdata 0 0
   /mnt/cmdata/swapfile none swap sw,nofail 0 0
   ```
5. Mount it and create `postgres/`, `redis/`, `backups/` and `journal/` on it. Keep a header backup on it too: `cryptsetup luksHeaderBackup <device> --header-backup-file /mnt/cmdata/luks-header.img`.
6. Make Docker wait for it: `/etc/systemd/system/docker.service.d/cmdata.conf` with `[Unit]` and `RequiresMountsFor=/mnt/cmdata`.

The key file is on the root disk so the server comes back by itself after a reboot. That protects the volume's storage and every copy of it, not a server someone has broken into.

## Backups

`cm-backup.timer` runs `backup-db.sh` at 03:15 UTC. It reads `/etc/cm/backup.env` (root, 0600):

```
BACKUP_DIR=/mnt/cmdata/backups
BACKUP_REQUIRE_MOUNT=/dev/mapper/cmdata
BACKUP_AGE_RECIPIENT=age1…            # the public key; the private key never goes on the server
BACKUP_ENCRYPTED_DIR=/var/backups/cm-encrypted
BACKUP_BUNDLE_FILES="/opt/cm/.env /etc/caddy/Caddyfile /etc/cm/cmdata.key /mnt/cmdata/luks-header.img"
```

- 7 plain dumps stay in `/mnt/cmdata/backups`, on the encrypted volume, for quick restores.
- An `age`-encrypted copy of each, and of the files a rebuilt server needs, goes to `/var/backups/cm-encrypted` on the root disk. The host's whole-server backups carry those off the box; they don't include the volume.

To restore a plain dump: `docker exec -i cm-postgres pg_restore -U cm -d cm --clean < dump`.

To restore an encrypted copy, decrypt it where the private key is and stream it over: `age -d -i <key file> cm-….dump.age | ssh root@<server> 'docker exec -i cm-postgres pg_restore -U cm -d cm --clean'`.

To get a copy out of a whole-server backup, create a temporary server from the image and **start it in rescue mode only**. Started normally it runs a second bot on the same tokens.
