# JobPilot — complete setup from scratch (Hostinger KVM 2)

This takes you from nothing to JobPilot running on your own server, reachable
from your phone. It covers:

- the accounts you need
- a Telegram bot for alerts
- Apify for job boards
- a Hostinger KVM 2 VPS: hardening, deploying, first run
- daily use, backups and updates
- the mistakes that can break things, and how to avoid them

**Time:** about 3–4 hours the first time, most of it waiting on DNS and the
first crawl. **Skill level:** you'll copy commands into a terminal. Every
command is given in full.

> Conventions. `app.example.com` / `api.example.com` stand for your real
> subdomains, `203.0.113.10` for your server's IP, and `jobpilot` for the
> Linux user you'll create. Replace them as you go. Commands marked **(PC)**
> run in PowerShell on your Windows machine; commands marked **(VPS)** run on
> the server over SSH.

---

## What you end up with

```
           your phone / laptop
                  │  https
                  ▼
 ┌────────────── Hostinger KVM 2 (Ubuntu 24.04) ────────────────┐
 │  Caddy :443 ── app.example.com → dashboard (static files)    │
 │            └── api.example.com → Supabase API only           │
 │  Everything else is private (127.0.0.1):                     │
 │  Postgres · Supabase services · worker · n8n (01:00 nightly) │
 │  · LiteLLM · Ollama (embeddings, CV extraction) · Langfuse   │
 └──────────────────────────────────────────────────────────────┘
        │ outbound only
        ├── ATS job boards (Greenhouse / Lever / Ashby)
        ├── Apify (Indeed / LinkedIn public search / Glassdoor)
        ├── OpenRouter (tailored CVs and cover letters)
        └── Telegram + healthchecks.io (alerts)
```

**Monthly running cost, roughly:**

| Item | Cost |
|---|---|
| Hostinger KVM 2 | Your 12-month plan. Note the renewal date — renewal prices are higher. |
| Domain | Optional; a free alternative is in Part 10 |
| Apify | About $1–2 at the default settings |
| OpenRouter | A few dollars with a paid model |
| Telegram, healthchecks.io | Free |

---

## Part 1 — Accounts and a safe place for secrets

Before starting, set up a **password manager** (Bitwarden, 1Password, KeePass).
You'll collect about ten secrets; they go there, and never into chat, email or
GitHub. Your JobPilot repository on GitHub is **public**.

You need:

| Account | Used for | Part |
|---|---|---|
| GitHub | the code (already have) | 2 |
| Telegram | nightly digest and alerts | 3 |
| healthchecks.io | "the nightly run didn't happen" alarm | 4 |
| OpenRouter | strong model for tailoring (already have a key) | 5 |
| Apify | Indeed / LinkedIn / Glassdoor results | 6 |
| Gmail (your own) | job-alert emails and replies to applications, read from one label | 17A |
| Hostinger | the KVM 2 server | 7 |
| A domain | HTTPS address for the dashboard | 10 |

---

## Part 2 — Get the code onto GitHub

The server downloads JobPilot from GitHub, so every fix must be pushed first.
The work from November 2026 sits on two local branches:
`fix/bug-sweep-2026-11` and `feat/apify-vps-guide`.

**(PC)**, in `E:\AI\Claude_Sandbox\JobPilot`:

```powershell
git switch master
git merge --ff-only feat/apify-vps-guide
git push origin master
```

(`feat/apify-vps-guide` already contains the bug-fix branch.) Before pushing,
confirm `git status` doesn't list `.env` — it is git-ignored, and it must stay
that way.

---

## Part 3 — Telegram bot (alerts on your phone)

1. In Telegram, open a chat with **@BotFather** and send `/newbot`.
2. Give it a name (e.g. `JobPilot`) and a username ending in `bot`
   (e.g. `myname_jobpilot_bot`).
3. BotFather replies with a **token** like `123456789:AA...`. Save it in your
   password manager as `TELEGRAM_BOT_TOKEN`. Anyone with this token can post
   as your bot.
4. Open your new bot, press **Start**, and send it any message (e.g. `hi`).
5. In a browser, open
   `https://api.telegram.org/bot<YOUR_TOKEN>/getUpdates`
   and find `"chat":{"id":` followed by a number. That number is
   `TELEGRAM_CHAT_ID`.

> If you already set up the bot earlier, reuse the same token and chat ID.

---

## Part 4 — healthchecks.io (alarm for a missed night)

1. Sign up at healthchecks.io and create a check named `jobpilot-nightly`.
2. Schedule: **Cron**, expression `0 1 * * *`, time zone **America/Toronto**,
   grace time **5 hours** (a full run can take a couple of hours).
3. Copy the **ping URL** (`https://hc-ping.com/…`) → `HC_PING_URL`.
4. Under *Integrations*, add email and/or Telegram so you're told when a run
   fails or never starts.

---

## Part 5 — OpenRouter (the model that writes your kits)

1. At openrouter.ai: **Credits** → add a small amount (e.g. $5).
2. **Keys** → open your key (or create one) → set a **credit limit** (e.g. $5/month).
3. **Settings → Privacy**: turn off providers that may train on or log your
   prompts. Your CV and profile are in every tailoring request.
4. Save the key as `OPENROUTER_API_KEY`.
5. Optional now, recommended: in `litellm/config.yaml`, switch the `strong`
   model from the free one to the commented paid line. Free models
   occasionally invent facts.

---

## Part 6 — Apify (Indeed, LinkedIn, Glassdoor)

Your server's IP is a datacenter IP, which Indeed and LinkedIn block quickly.
Apify runs those scrapers on its own infrastructure.

1. Sign up at apify.com.
2. **Settings → API & Integrations** → copy your **Personal API token** →
   `APIFY_TOKEN`. Treat it like a password: it can spend your Apify credit.
3. **Billing / usage limits**: set a **monthly usage limit** (e.g. $5). This is
   your hard stop if anything misbehaves.
4. Nothing to install on Apify. JobPilot calls these actors through the API:

   | Preset in JobPilot | Actor | Approx. price |
   |---|---|---|
   | Indeed (Canada) | `valig~indeed-jobs-scraper` | $0.10 per 1,000 results |
   | LinkedIn public search | `valig~linkedin-jobs-scraper` | $0.40 per 1,000 results |
   | Glassdoor | `valig~glassdoor-jobs-scraper` | $0.40 per 1,000 results |

   (Plus a fraction of a cent per run. Prices from the Apify store, Nov 2026.)
5. You turn them on later from the dashboard (Part 17).

> **Never** give an Apify actor your LinkedIn login, password or `li_at`
> cookie, even if an actor asks. Logged-in automation breaks LinkedIn's terms
> and can get your account banned. The presets use public search only.

---

## Part 7 — Buy and set up the Hostinger KVM 2

KVM 2 = 2 vCPU, 8 GB RAM, 100 GB NVMe. That's enough for JobPilot with the
production settings in this repo.

1. **(PC)** Make an SSH key first — it's your login to the server:
   ```powershell
   ssh-keygen -t ed25519 -C "jobpilot-vps"
   ```
   Press Enter for the default location and **set a passphrase**. Then show the
   public half:
   ```powershell
   Get-Content $env:USERPROFILE\.ssh\id_ed25519.pub
   ```
2. Buy **VPS → KVM 2 → 12 months**. In the setup wizard:
   - **Operating system:** plain **Ubuntu 24.04 LTS** (not a panel or app template).
   - **Location:** a North American data center, closest to you.
   - **Root password:** a long random one, saved in your password manager.
   - **SSH key:** paste the `.pub` line from step 1.
   - **Extras:** skip the one-click apps. The malware scanner is fine to leave on.
3. Note the server's **public IPv4** (hPanel → VPS → Overview).
4. **hPanel firewall** — your outer wall. hPanel → VPS → **Security → Firewall**:
   create a firewall, add **Accept** rules for TCP **22**, **80** and **443**,
   and drop everything else. Activate it for the VPS.
   *Why this matters:* this firewall sits outside your server, so it also
   covers Docker's ports. Ubuntu's own `ufw` does not — Docker bypasses it.
5. **Snapshot habit:** hPanel → VPS → **Snapshots & Backups**. KVM 2 includes
   weekly backups and **one** manual snapshot slot (a new snapshot replaces the
   old). Take one before any risky change.

---

## Part 8 — First login and hardening

**(PC)**:
```powershell
ssh root@203.0.113.10
```

**(VPS)** as root — update the system and create your everyday user:
```bash
apt update && apt -y upgrade
adduser jobpilot                       # pick a password, save it
usermod -aG sudo jobpilot
mkdir -p /home/jobpilot/.ssh
cp /root/.ssh/authorized_keys /home/jobpilot/.ssh/
chown -R jobpilot:jobpilot /home/jobpilot/.ssh
chmod 700 /home/jobpilot/.ssh && chmod 600 /home/jobpilot/.ssh/authorized_keys
```

**Test before locking anything.** Open a **second** PowerShell window and run
`ssh jobpilot@203.0.113.10`. Only when that works, continue in that window:

```bash
# turn off root login and password logins (keys only)
sudo sed -i 's/^#\?PermitRootLogin.*/PermitRootLogin no/; s/^#\?PasswordAuthentication.*/PasswordAuthentication no/' /etc/ssh/sshd_config
# Ubuntu cloud images can re-enable passwords in a drop-in file — check it:
sudo grep -rn PasswordAuthentication /etc/ssh/sshd_config.d/ || true
#   if a line says "PasswordAuthentication yes", change it to "no" with: sudo nano <that file>
sudo systemctl restart ssh

# second firewall layer for the host itself
sudo ufw allow OpenSSH && sudo ufw allow 80/tcp && sudo ufw allow 443/tcp
sudo ufw --force enable

# ban repeated failed logins, install security updates automatically
sudo apt -y install fail2ban unattended-upgrades
sudo dpkg-reconfigure -plow unattended-upgrades      # answer Yes

# 4 GB swap: a safety net for memory spikes on the 8 GB plan
sudo fallocate -l 4G /swapfile && sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
free -h
```

> Locked out? hPanel has a **browser terminal** for the VPS that works even
> when SSH doesn't.

---

## Part 9 — Install Docker and PowerShell

**(VPS)**:
```bash
# Docker Engine + Compose plugin (official script)
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker jobpilot

# cap Docker's log files: without this they grow until the disk is full
sudo tee /etc/docker/daemon.json > /dev/null <<'EOF'
{ "log-driver": "json-file", "log-opts": { "max-size": "10m", "max-file": "3" } }
EOF
sudo systemctl restart docker

# PowerShell 7: JobPilot's setup scripts are PowerShell and run on Linux as-is
source /etc/os-release
wget -q "https://packages.microsoft.com/config/ubuntu/$VERSION_ID/packages-microsoft-prod.deb"
sudo dpkg -i packages-microsoft-prod.deb && rm packages-microsoft-prod.deb
sudo apt update && sudo apt install -y powershell git

exit        # log out and back in so the docker group applies
```
Log back in and check: `docker --version && docker compose version && pwsh --version`.

---

## Part 10 — A domain and DNS

You need two names pointing at the server, e.g. `app.example.com` (dashboard)
and `api.example.com` (data). Caddy gets HTTPS certificates for them
automatically.

- **Own a domain?** In its DNS settings add two **A records**: `app` → your IP,
  `api` → your IP. If the domain is on Cloudflare, set both to **DNS only**
  (grey cloud) at first.
- **No domain?** A free DuckDNS subdomain works. Create two (e.g.
  `myjob-app.duckdns.org`, `myjob-api.duckdns.org`) pointing at your IP.

Check from the VPS until both print your IP (minutes to a few hours):
```bash
getent hosts app.example.com api.example.com
```
**Don't start the stack until DNS resolves** — failed certificate attempts
count against Let's Encrypt's rate limits.

---

## Part 11 — Download JobPilot and configure it

**(VPS)**:
```bash
git clone https://github.com/Ajinkyabhintade91/JobPilot.git ~/JobPilot
cd ~/JobPilot
pwsh ./scripts/generate-keys.ps1     # creates .env with fresh random secrets
chmod 600 .env
nano .env
```

Fill in or change these lines in `.env`. Ctrl+O, Enter saves; Ctrl+X exits.

| Setting | Value |
|---|---|
| `JOBPILOT_LOGIN_EMAIL` | your email — becomes the dashboard login |
| `USER_AGENT` | `JobPilot/0.1 (personal job search; contact: you@example.com)` |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | from Part 3 |
| `HC_PING_URL` | from Part 4 |
| `OPENROUTER_API_KEY` | from Part 5 |
| `APIFY_TOKEN` | from Part 6 |
| `JOBSPY_ENABLED` | `false` (Apify covers those sites from a server) |
| `IMAP_USER`, `IMAP_PASSWORD` | your Gmail address and a Gmail app password, set up in Part 17A; leave blank until then |
| `DOMAIN_APP`, `DOMAIN_API` | `app.example.com`, `api.example.com` |
| `ACME_EMAIL` | your email (certificate expiry notices) |
| `SUPABASE_PUBLIC_URL`, `API_EXTERNAL_URL` | `https://api.example.com` |
| `SITE_URL` | `https://app.example.com` |

Then add this line at the end of `.env`, so every `docker compose` command
uses the production settings. Forgetting them would expose the database API
on plain HTTP:
```
COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml
```

Your dashboard password (`JOBPILOT_LOGIN_PASSWORD`) was generated for you.
Copy it into your password manager now: `grep '^JOBPILOT_LOGIN_PASSWORD' .env`.

---

## Part 12 — Build the dashboard

**(VPS)**, in `~/JobPilot`:
```bash
cat > dashboard/.env.local <<EOF
VITE_SUPABASE_URL=https://$(grep '^DOMAIN_API=' .env | cut -d= -f2-)
VITE_SUPABASE_ANON_KEY=$(grep '^ANON_KEY=' .env | cut -d= -f2-)
EOF
docker run --rm -v "$PWD/dashboard:/app" -w /app node:22-alpine sh -c "npm ci && npm run build"
ls dashboard/dist/index.html     # must exist
```
This builds inside a temporary Node container, so the server needs no Node
install. Re-run this command whenever you update JobPilot or change domains.

---

## Part 13 — Start everything

**(VPS)**:
```bash
cd ~/JobPilot
docker compose up -d --build     # first run downloads ~5 GB of images; 10–20 min
docker compose ps                # all services Up / healthy after a few minutes
```

Check from your PC's browser:
- `https://app.example.com` → the JobPilot login page with a padlock.
- `https://api.example.com/` → "Not found". **Good**: the database admin
  panel is deliberately not public.

If the padlock is missing, see Troubleshooting before retrying (rate limits).

---

## Part 14 — Initialise the database, login and models

**(VPS)**:
```bash
cd ~/JobPilot
pwsh ./scripts/migrate.ps1            # creates all tables (safe to re-run)
pwsh ./scripts/seed-auth-user.ps1     # creates your dashboard login
pwsh ./scripts/ollama-pull.ps1        # downloads the two local models (~3.5 GB)

# load the starter list of Canadian employers on Greenhouse/Lever/Ashby
docker compose cp seeds/companies_ca.csv worker:/tmp/companies.csv
docker compose exec worker python -m jobpilot_worker.cli load-companies /tmp/companies.csv
```
Edit `seeds/companies_ca.csv` later to target the companies you care about,
then re-run the last two lines.

---

## Part 15 — n8n (the nightly scheduler), privately

n8n is not on the internet. You reach it through an **SSH tunnel** — a private
pipe from your PC to the server. Supabase Studio (the database admin) works
the same way.

**(PC)** — keep this window open while you use the tunnel:
```powershell
ssh -L 15678:127.0.0.1:5678 -L 18000:127.0.0.1:8000 jobpilot@203.0.113.10
```
Then, on your PC:
1. Open `http://localhost:15678` → create the n8n owner account (saved in your
   password manager) → **Settings → Personal → enable two-factor authentication**.
2. **(VPS)**, in the SSH window: `cd ~/JobPilot && pwsh ./scripts/n8n-import.ps1`.
   It must end with all three workflows (nightly run, error alerts, email
   check) listed as `active`.
3. Studio (only when you need it): `http://localhost:18000`, user
   `DASHBOARD_USERNAME` / `DASHBOARD_PASSWORD` from `.env`.

> **Optional: public n8n.** Only if you really want n8n reachable without a tunnel:
> 1. Uncomment the n8n block in `Caddyfile` and set `DOMAIN_N8N` in `.env`.
> 2. Add an `n8n:` service to `docker-compose.prod.yml` with environment
>    `N8N_PROXY_HOPS: "1"`, `N8N_HOST: ${DOMAIN_N8N}`, `N8N_PROTOCOL: https`
>    and `WEBHOOK_URL: https://${DOMAIN_N8N}/`.
> 3. Run `docker compose up -d`.
>
> Two-factor login is mandatory in that case.

---

## Part 16 — First run and checks

**(VPS)**:
```bash
curl -s http://127.0.0.1:8080/health                 # {"ok":true,...}
curl -s -X POST http://127.0.0.1:8080/notify/test    # a Telegram message arrives
curl -s -X POST http://127.0.0.1:8080/tasks/poll-ats # first crawl, a few minutes
```
The very first embedding pass covers every job found (thousands) and is slow
on 2 vCPUs — run it once by hand, in a session that survives disconnecting:
```bash
sudo apt -y install tmux && tmux new -s firstrun
curl -s -X POST http://127.0.0.1:8080/tasks/dedup
curl -s -X POST http://127.0.0.1:8080/tasks/embed-jobs   # can take hours the first time
# detach with Ctrl+B then D; reattach later with: tmux attach -t firstrun
```
After that, the nightly run (01:00 Toronto) only embeds new jobs. To test the
whole night now, open n8n through the tunnel, open `nightly_crawl` and click
**Execute workflow**. The Telegram digest should list every step.

---

## Part 17 — Set up your profile in the dashboard

On `https://app.example.com`, log in with `JOBPILOT_LOGIN_EMAIL` and the
generated password. Then go to **Profile**:

1. **Master CV:** drop your PDF/DOCX.
2. **Search queries:** add 2–4, e.g. `react developer` / `Canada`,
   `full stack developer` / `Montréal, QC`. These drive Apify searches and
   part of every score.
3. **Apify sources:** click **Add Indeed (Canada)**, then optionally LinkedIn
   and Glassdoor. Keep the default caps (results and cost per run).
4. **Auto-approve threshold:** leave empty until you trust the scores
   (e.g. 85 later).
5. **Save preferences.**

Build your profile and scores now instead of waiting for tonight. **(VPS)**:
```bash
curl -s -X POST http://127.0.0.1:8080/tasks/extract-profile
curl -s -X POST http://127.0.0.1:8080/tasks/score-jobs
curl -s -X POST http://127.0.0.1:8080/tasks/apify    # first Apify run, a few minutes
```

---

## Part 17A — Connect your Gmail label (job alerts and replies)

JobPilot reads **one Gmail label**, never your inbox, every 2 hours from
08:00 to 22:00. It never marks mail as read, and email text is sorted on your
own server (the local model), not sent to an outside AI.

- **LinkedIn / Indeed job-alert emails** become jobs on your list. When Apify
  or a company board later finds the same posting, its full description
  replaces the email's short one.
- **Replies to your applications** (interview invites, assessments, offers,
  rejections) appear under **Updates** with a suggested status. Your pipeline
  only changes when you press **Mark as …**. Interviews, assessments, offers
  and rejections also arrive on Telegram.

**1. Create the label.** Gmail on a computer → left sidebar → **+** next to
Labels → name it exactly `JobPilot`.

**2. Filter the job alerts into it.** Search bar → **Show search options**:
- **From:** `jobalerts-noreply@linkedin.com OR jobs-noreply@linkedin.com OR donotreply@jobalert.indeed.com OR donotreply@match.indeed.com`
- **Create filter** → tick **Apply the label: JobPilot** and **Also apply
  filter to matching conversations** → **Create filter**.

**3. Filter replies from hiring systems into it.** Show search options again:
- **Has the words:**
  ```
  from:(greenhouse.io OR greenhouse-mail.io OR lever.co OR ashbyhq.com OR myworkday.com OR smartrecruiters.com OR icims.com OR taleo.net OR successfactors.com OR jobvite.com OR bamboohr.com OR workable.com OR indeedemail.com) OR subject:("your application" OR "votre candidature" OR "thank you for applying" OR "application received") -category:promotions
  ```
- Same two ticks → **Create filter**.

A recruiter writing from their own company address won't match a filter.
When that happens, apply the **JobPilot** label to the email yourself (one
click). It's picked up within 2 hours.

**4. Make an app password.** Google Account → **Security** → turn on
**2-Step Verification** if it's off → open
<https://myaccount.google.com/apppasswords> → name it `JobPilot` → **Create**.
Google shows a 16-letter password **once**. Put it in your password manager.
(If your Gmail settings have an IMAP switch under **See all settings →
Forwarding and POP/IMAP**, make sure it's on.)

**5. Give it to the server.** **(VPS)**:
```bash
cd ~/JobPilot && nano .env
#   IMAP_USER=you@gmail.com
#   IMAP_PASSWORD=abcdefghijklmnop      (the 16 letters, no spaces)
docker compose up -d worker             # restarts the worker with the new settings
```

**6. Check it with a dry run that changes nothing.** **(VPS)**:
```bash
docker compose exec worker python -m jobpilot_worker.cli email-preview --limit 10
```
You should see your recent alerts with the jobs found in each. "IMAP login
failed" means the app password is wrong; "label not found" means the label
name differs (set `IMAP_LABEL` in `.env`). Then run the real thing once:
```bash
curl -s -X POST http://127.0.0.1:8080/tasks/email
```
**Profile → Notifications & email** in the dashboard now shows **Connected**.

> To stop email intake: delete the app password at
> myaccount.google.com/apppasswords (that cuts access at once), then clear
> `IMAP_PASSWORD` in `.env`.

---

## Part 18 — On your phone

Open `https://app.example.com` and install it:
- **iPhone (Safari):** Share → **Add to Home Screen**.
- **Android (Chrome):** ⋮ → **Install app** (or **Add to Home screen**).

It opens full screen with its own icon and a bottom tab bar: **Today**,
**Review**, **Updates**, **Profile**. Pick **Night** under Profile →
Appearance for late checks (true black, warm amber), or **Match device**.
The appearance is saved per device, so your PC can stay on Light.

There's no app store and nothing to update: a new deploy shows up the next
time you open it. Telegram stays your notification channel.

---

## Part 19 — Daily routine

1. **Morning:** read the Telegram digest — one line per step; ✅ / ⚠️ / ❌.
2. Open the app → **Today** shows the best new matches one at a time:
   **Approve** (a kit is written tonight), **Shortlist** or **Skip**. On a
   computer the keys are A / S / X, and J / K to move.
3. Check **Updates** for replies from companies and confirm them.
4. Kits are written overnight (or press **Generate now** on the server).
   Review each one, download it, apply on the employer's site, then set the
   job to **applied**.
5. If healthchecks.io emails you, open the digest or
   `docker compose logs --tail 100 worker`.

---

## Part 20 — Backups, updates, monitoring

### Daily backup (database + uploaded files)
**(VPS)**:
```bash
mkdir -p ~/backups
cat > ~/backup.sh <<'EOF'
#!/bin/sh
set -e
cd ~/JobPilot
D=$(date +%F)
docker compose exec -T db pg_dump -U postgres -d postgres --no-owner | gzip > ~/backups/db-$D.sql.gz
docker run --rm -v jobpilot_storage-data:/data:ro -v ~/backups:/backup alpine tar czf /backup/files-$D.tgz -C /data .
find ~/backups -type f -mtime +14 -delete
EOF
chmod +x ~/backup.sh && ~/backup.sh && ls -lh ~/backups
( crontab -l 2>/dev/null; echo "30 11 * * * $HOME/backup.sh" ) | crontab -
```
That runs every day at 11:30 UTC, after the nightly run. **Off-server copy**
(a backup on the same server doesn't survive losing the server) — **(PC)**,
weekly:
```powershell
scp -r jobpilot@203.0.113.10:~/backups E:\JobPilot-backups
```
Also keep a copy of the server's `.env` in your password manager — without it,
the database backup can't be used with the same logins.

### Updating JobPilot
**(VPS)**, after taking a Hostinger snapshot:
```bash
cd ~/JobPilot && git pull
docker run --rm -v "$PWD/dashboard:/app" -w /app node:22-alpine sh -c "npm ci && npm run build"
docker compose up -d --build
pwsh ./scripts/migrate.ps1
pwsh ./scripts/n8n-import.ps1      # only if n8n/workflows changed
```

### Keeping an eye on it
```bash
docker compose ps            # anything restarting?
free -h                      # memory (swap use above ~1 GB = pressure)
df -h /                      # disk
docker stats --no-stream     # memory per container
docker system df             # image/volume space; clean with: docker image prune
```

---

## Part 21 — What to watch out for

These are the mistakes that cause real damage. Read them once.

1. **Never run `docker compose down -v`.** The `-v` deletes every volume:
   your database, CVs and n8n. Plain `docker compose down` / `stop` is safe.
2. **Never use hPanel "Change OS" / "Reinstall"** on this VPS. It wipes the disk.
3. **Restoring a Hostinger snapshot or backup replaces everything** since it
   was taken (including newer jobs and applications). Take a fresh snapshot or
   run `~/backup.sh` first. There's only one snapshot slot.
4. **Don't add `ports:` to any service** in the compose files without
   `127.0.0.1:` in front. Docker ignores `ufw`, so a bare port is instantly public.
5. **Keep `COMPOSE_FILE=…` in `.env`.** Without the production file, Kong
   publishes the database API on plain HTTP.
6. **The repo is public.** `.env`, `dashboard/.env.local`, CVs and backups
   must never be committed or pasted into GitHub issues or chats.
7. **Test SSH changes in a second window** before closing the first one. If
   locked out, use hPanel's browser terminal.
8. **8 GB is enough, not generous.** Don't install other apps or one-click
   templates on this VPS. If memory runs short, stop Langfuse:
   `docker compose stop langfuse langfuse-db`.
9. **Manage the stack only from the command line.** Don't let hPanel's Docker
   or app-management tools touch these containers.
10. **Cost caps:** Apify monthly usage limit, OpenRouter key credit limit, and
    a calendar reminder a month before the Hostinger renewal (renewal prices
    are higher than the first term).
11. **LinkedIn:** public search only through Apify. Never give any tool your
    LinkedIn login or cookies.
12. **Let's Encrypt limits:** if HTTPS fails, fix DNS or the firewall first,
    then restart Caddy once (`docker compose restart caddy`), not in a loop.
13. **Updates:** take a snapshot before `git pull` + rebuild. If an update
    misbehaves, restore it or `git checkout` the previous commit.
14. **Upgrading n8n** is deliberate (the image is pinned): change the version,
    then re-run `scripts/n8n-import.ps1`.

---

## Part 22 — Troubleshooting

| Symptom | Check | Fix |
|---|---|---|
| No padlock / site doesn't load | `getent hosts app.example.com`; hPanel firewall allows 80/443; `docker compose logs caddy` | Fix the DNS A record or firewall, then `docker compose restart caddy` once |
| Login says "failed to fetch" | `dashboard/.env.local` has `https://api.…`; `curl -I https://api.example.com/auth/v1/health` | Rebuild the dashboard (Part 12) after fixing the domain |
| `https://api.…/` shows "Not found" | — | That's correct: only the API paths are public |
| No Telegram digest in the morning | n8n workflows active? healthchecks.io status | `pwsh ./scripts/n8n-import.ps1`; `docker compose logs --tail 200 n8n worker` |
| Digest shows ❌ for **Apify** | The error text in the digest | `APIFY_TOKEN` missing, actor ID typo, or Apify usage limit reached (Apify console → Runs) |
| Digest shows ❌ for **Embed** or **Score** | `curl -s http://127.0.0.1:8080/health` | Ollama models missing → `pwsh ./scripts/ollama-pull.ps1` |
| Profile → email says **Needs attention** | The error shown there | "IMAP login failed": make a new app password (Part 17A step 4). "label not found": create it or set `IMAP_LABEL` |
| Alert emails arrive but no jobs appear | `docker compose exec worker python -m jobpilot_worker.cli email-preview` | An alert showing `"jobs": []` means the board changed its email layout; keep the preview output (check it for personal details before sharing it) |
| An email update attached to the wrong job | Updates page | Press **Not it — dismiss**; nothing has changed yet. With two jobs at one company, the email asks you to pick |
| Everything slow, containers restarting | `free -h`, `docker stats --no-stream` | Stop Langfuse; check swap is on (`swapon --show`) |
| Disk filling up | `df -h /`, `docker system df`, `du -sh ~/backups` | `docker image prune -a` (removes unused images only); check log rotation (Part 9) |
| Locked out of SSH | — | hPanel → VPS → browser terminal; undo the last SSH config change |

---

## Running locally on Windows instead

Everything above also runs on your PC. Use the README's bring-up section and
[TROUBLESHOOTING_DOCKER.md](TROUBLESHOOTING_DOCKER.md) (Docker Desktop
recovery, running next to other projects on ports 8000/5173). Keep
`JOBSPY_ENABLED=true` at home, where your residential IP isn't blocked.

On Windows, `scripts/vault.ps1` keeps API keys in the Windows Credential
Manager, readable only by your Windows account, and copies one into `.env`
without printing it:
```powershell
.\scripts\vault.ps1 set APIFY_TOKEN       # prompts; what you type is hidden
.\scripts\vault.ps1 list                  # names only
.\scripts\vault.ps1 to-env APIFY_TOKEN    # writes it into .env
```
To see a value: Control Panel → **Credential Manager** → **Web Credentials** →
**JobPilot** → **Show** (Windows asks for your password or PIN first).
