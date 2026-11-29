# Deploying JobPilot to a Hostinger VPS

## Why move off the Windows machine

This repo's own history is the argument: the nightly pipeline has silently missed
**most of its scheduled runs** because Docker Desktop on Windows/WSL2 keeps
crashing in a way that isn't self-healing (see
[TROUBLESHOOTING_DOCKER.md](TROUBLESHOOTING_DOCKER.md) for the root cause — stuck
WSL2 sockets that only a full reboot clears, and a login-only autostart hook that
doesn't survive an unattended reboot). "Online 24/7" doesn't help if the container
runtime itself keeps dying; a Linux VPS running Docker Engine natively doesn't have
this failure mode at all — no WSL2 layer, no desktop-app lifecycle, systemd
restarts things reliably.

**I can't create the Hostinger account, choose/pay for the plan, or enter any
payment details for you** — that's something only you can do. Everything below is
what to do once you have a VPS provisioned and can SSH into it.

## 1. Choose a plan

You need a **KVM VPS** (full virtualization, not shared hosting — JobPilot needs
Docker). Sizing:

| Component | RAM need |
|---|---|
| Supabase (db, auth, rest, storage, realtime, kong, meta, studio) | ~1.5-2 GB |
| n8n | ~250 MB |
| worker (FastAPI) | ~150 MB |
| litellm + langfuse + langfuse-db | ~500 MB |
| Ollama + qwen2.5:3b + bge-m3 loaded | ~3-4 GB |
| OS + Docker overhead, headroom | ~1.5 GB |
| **Total** | **~8 GB minimum, 16 GB comfortable** |

If you'd rather not carry Ollama's RAM cost on a rented VPS, you can drop it and
point the `cheap` tier at a free/cheap OpenRouter model instead (you already have
`OPENROUTER_API_KEY` from Phase 3) — that cuts the requirement to ~4 GB. This is a
config change in `litellm/config.yaml`, not covered by this guide; ask if you want
it done.

Pick Ubuntu 22.04 or 24.04 LTS as the OS image (Hostinger's VPS plans let you
choose the OS at provisioning).

## 2. Point DNS at the VPS

In your domain registrar (or Hostinger's DNS if the domain is there too), create
three A records pointing at the VPS's public IP:

```
app.yourdomain.com  →  <VPS IP>     # dashboard
api.yourdomain.com  →  <VPS IP>     # Supabase API (Kong)
n8n.yourdomain.com   →  <VPS IP>     # n8n UI
```

## 3. Harden the VPS (do this before anything else)

```bash
# as root, first login
adduser jobpilot
usermod -aG sudo jobpilot
# copy your SSH public key to the new user, then:
rsync --archive --chown=jobpilot:jobpilot ~/.ssh /home/jobpilot

# disable root SSH login and password auth — edit /etc/ssh/sshd_config:
#   PermitRootLogin no
#   PasswordAuthentication no
systemctl restart sshd

# firewall: only SSH, HTTP, HTTPS — everything else (Postgres, worker, litellm,
# ollama, n8n's raw port) stays behind Docker's default 127.0.0.1 bindings and
# is never touched by ufw
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw enable

apt update && apt install -y unattended-upgrades fail2ban
dpkg-reconfigure --priority=low unattended-upgrades
```

From here on, SSH in as `jobpilot`, not root.

## 4. Install Docker Engine + Compose plugin

```bash
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER
# log out/in for the group change to apply
docker --version && docker compose version
```

## 5. Install PowerShell 7 (reuses this repo's setup scripts as-is)

`generate-keys.ps1`, `migrate.ps1`, `seed-auth-user.ps1`, and `ollama-pull.ps1`
are pure cross-platform PowerShell (no Windows-only APIs) — installing `pwsh` is
simpler than porting them to bash:

```bash
sudo apt update
sudo apt install -y wget apt-transport-https software-properties-common
source /etc/os-release
wget -q "https://packages.microsoft.com/config/ubuntu/$VERSION_ID/packages-microsoft-prod.deb"
sudo dpkg -i packages-microsoft-prod.deb
sudo apt update && sudo apt install -y powershell
pwsh --version
```

## 6. Clone the repo and configure secrets

```bash
git clone https://github.com/Ajinkyabhintade91/JobPilot.git
cd JobPilot
```

**Do not `git push` a `.env` file, ever — the repo is public.** Two options for
secrets:

**Option A — fresh deployment (recommended: simpler, and all job data is
re-crawled nightly anyway, nothing is lost that matters):**
```bash
pwsh ./scripts/generate-keys.ps1
```
Fill the `<manual>` fields it leaves behind (`JOBPILOT_LOGIN_EMAIL`,
`TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `HC_PING_URL`, `OPENROUTER_API_KEY`) by
copying the values from your Windows machine's `.env` — these are account
credentials, not machine-generated, so they carry over unchanged.

**Option B — migrate existing data** (if you want to keep the current job/profile
history rather than let it re-crawl):
```bash
# on the Windows machine, dump the running Postgres:
docker compose exec -T db pg_dump -U postgres -d postgres --no-owner --no-privileges > jobpilot.sql
# transfer jobpilot.sql and the existing .env to the VPS (scp), then on the VPS
# after step 7's first `docker compose up -d db`:
cat jobpilot.sql | docker compose exec -T db psql -U postgres -d postgres
```
If you migrate the `.env` wholesale instead of regenerating, all the Supabase JWT
keys/secrets carry over too — that's fine, they aren't tied to a machine.

Now add the production-only values to `.env` (see the `.env.example` block added
for this — `DOMAIN_APP`, `DOMAIN_API`, `DOMAIN_N8N`, `ACME_EMAIL`) and update the
three URL variables that currently default to `localhost` for local dev:
```bash
SUPABASE_PUBLIC_URL=https://api.yourdomain.com
API_EXTERNAL_URL=https://api.yourdomain.com
SITE_URL=https://app.yourdomain.com
```

**"Generate now" will not work from the public dashboard, by design.** That
button calls the worker API directly, and the worker's task API has no
authentication — exposing it publicly would let anyone trigger crawls or spend
your LLM credits. It stays bound to `127.0.0.1` and is not routed through Caddy.
Kits are still generated by the 01:00 run; the button just reports that the
worker is unreachable. (`CORS_ORIGINS` only matters if you later put the worker
behind authentication and set `VITE_WORKER_URL` at build time.)

## 7. Build the dashboard as static files

```bash
cd dashboard
cat > .env.local <<EOF
VITE_SUPABASE_URL=https://api.yourdomain.com
VITE_SUPABASE_ANON_KEY=$(grep '^ANON_KEY=' ../.env | cut -d= -f2)
EOF
npm ci
npm run build   # outputs dashboard/dist — Caddy serves this directly
cd ..
```
Vite bakes `VITE_*` values in at build time, so re-run `npm run build` any time
the API domain or anon key changes.

## 8. Bring the stack up

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d
docker compose ps   # everything should be Up/(healthy) within ~2 min
```
`docker-compose.prod.yml` rebinds Kong to `127.0.0.1` (it was LAN-exposed on
`0.0.0.0` in the local setup — wrong for a public host) and adds Caddy on 80/443,
which auto-provisions Let's Encrypt certificates for the three domains on first
request. Everything else was already `127.0.0.1`-bound in the base compose and
needs no change.

Then run migrations and seed the dashboard login (same scripts as local dev):
```bash
pwsh ./scripts/migrate.ps1
pwsh ./scripts/seed-auth-user.ps1
pwsh ./scripts/ollama-pull.ps1   # skip if you dropped Ollama per step 1
```

## 9. Import the n8n workflows

n8n's state is its own volume — not in git and not in the Postgres dump — so this
step is needed whichever data option you chose in step 6.

1. Open `https://n8n.yourdomain.com` and create the owner account.
2. Import and activate both workflows in one go:
   ```bash
   pwsh ./scripts/n8n-import.ps1
   ```
   The workflow files carry fixed ids and `nightly_crawl` already points at
   `error_handler` as its error workflow, so nothing needs linking by hand. The
   script re-activates both (a plain import silently deactivates them — that
   cost two nightly runs before), restarts n8n, and fails loudly unless both
   come back active.

## 10. Verify end-to-end

```bash
curl -s https://api.yourdomain.com/rest/v1/ -H "apikey: $(grep '^ANON_KEY=' .env | cut -d= -f2)"
curl -s http://127.0.0.1:8080/health
```
Open `https://app.yourdomain.com`, log in, confirm jobs load. Open
`https://n8n.yourdomain.com`, manually execute `nightly_crawl` once end-to-end
before trusting the 01:00 cron.

## 11. Ongoing operations

- **Backups:** `docker compose exec -T db pg_dump -U postgres -d postgres | gzip > backup-$(date +%F).sql.gz`
  on a daily cron; also take a Hostinger VPS snapshot periodically for full-disk
  recovery.
- **Updates:** `git pull && docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build`
- **Logs:** `docker compose logs -f n8n` (or any service name)
- **This finally makes the healthchecks.io dead-man's switch meaningful** — with
  a reliable host, an `HC_PING_URL` failure alert means the *pipeline* broke, not
  "the laptop's Docker crashed again."
