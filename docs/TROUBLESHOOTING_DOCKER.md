# Docker Desktop won't start (Windows) — recovery runbook

## Symptom

`docker compose ps` (or anything else) fails with:

```
failed to connect to the docker API at npipe:////./pipe/dockerDesktopLinuxEngine
```

`Get-Process 'Docker Desktop'` / `Get-Process 'com.docker.backend'` return nothing —
the app isn't running at all, not just unresponsive.

## Root cause (confirmed twice on this machine)

Docker Desktop's WSL2 backend creates AF_UNIX socket files (reparse points) under
`%LOCALAPPDATA%\Docker\wsl\...` and `%APPDATA%\Docker\...`. When Docker Desktop is
killed uncleanly (crash, sleep/hibernate interrupting it, forced shutdown), one or
more of these sockets can get stuck: still present on disk, held by no process, but
**not deletable by any standard Windows API** (`Remove-Item`, `cmd /c del`,
Explorer) — this is a known WSL2/Windows reparse-point interop limitation, not a
permissions bug. Docker Desktop then refuses to start because it can't rebind the
socket.

Multiple stuck sockets can exist simultaneously in different Docker-internal
directories (seen so far: `Docker\run\dockerInference`, `docker-secrets-engine\engine.sock`).
Per-file deletion attempts are unreliable and can require several rounds.

## Fix, in order of effort

### 1. Just try starting it (30% of the time this is enough)
```powershell
Start-Process 'C:\Program Files\Docker\Docker\Docker Desktop.exe'
```
Wait ~60-90s, then retry `docker info`. If it comes up, done.

### 2. Check for the specific stuck-socket error
```powershell
Get-Content "$env:APPDATA\Docker\backend.error.json"
```
If it names a specific socket path, try deleting just that file/folder:
```powershell
Remove-Item -Recurse -Force "<path from the error>"
```
Retry step 1. If `Remove-Item` reports success but the start still fails the same
way, the delete didn't actually take (the reparse-point issue) — go to step 3.

### 3. Full host reboot (the only fix that has reliably worked)
A full Windows reboot resets the WSL2 filesystem driver and clears every stuck
socket at once — more effective than chasing individual files.
```powershell
Restart-Computer
```
After reboot, Docker Desktop should autostart (see below) and all containers
should come back on their `restart: unless-stopped` policy. Verify:
```bash
cd E:\AI\Claude_Sandbox\JobPilot
docker compose ps
```

### 4. When even a reboot doesn't clear it (August 2026)
In August the same `dockerInference` error survived a reboot. Diagnostic sign:
privileged tools fail on the file too — `fsutil reparsepoint query <path>`,
`icacls <path>` and `takeown /f <path>` all return *"The file cannot be accessed
by the system"*. That means a Windows filesystem filter driver can't interpret
the file, so nothing at user level will remove it. What did and didn't help:

| Tried | Result |
|---|---|
| `wsl --unregister docker-desktop` (runtime distro only) | same crash |
| `Docker Desktop.exe --reset-to-factory-defaults` | crashes before the reset runs |
| deleting `%APPDATA%\Docker` and `%LOCALAPPDATA%\Docker` | everything deleted except the `run` folder |

The way out is outside Docker: run `chkdsk C: /f` (accept "schedule at next
restart", then reboot), and if it still fails, uninstall Docker Desktop, delete
any leftover `%LOCALAPPDATA%\Docker` by hand, and reinstall. **Deleting
`%LOCALAPPDATA%\Docker` destroys every container volume** (the JobPilot
database included) — back up first with
`docker compose exec -T db pg_dump -U postgres -d postgres > backup.sql`
whenever Docker is still up. After a reinstall, rebuild with
`scripts/migrate.ps1`, `scripts/seed-auth-user.ps1` and `scripts/n8n-import.ps1`.

### If another project already holds ports 8000 / 5173
Don't stop the other project. Run JobPilot's Kong on a spare port for the
session and point the dashboard at it:
```powershell
$env:KONG_HTTP_PORT='8100'; $env:KONG_HTTPS_PORT='8543'; docker compose up -d
# dashboard/.env.altports.local (gitignored): VITE_SUPABASE_URL=http://localhost:8100
$env:PORT='5174'; npm.cmd run dev:alt --prefix dashboard
```

## Why this keeps recurring

Docker Desktop on Windows is simply not reliable as an always-on service the way
a Linux Docker Engine is — it's a desktop app with a GUI-oriented lifecycle, and
anything that kills it uncleanly (sleep, forced shutdown, Windows Update reboot,
Docker's own internal crashes) risks leaving a stuck socket. Two outages have now
been traced to this exact mechanism, one lasting several days because nobody
was watching for it.

**This is the main reason to move the always-on pieces (n8n, Postgres, worker,
Ollama) to a Linux VPS** — see [DEPLOY_HOSTINGER.md](DEPLOY_HOSTINGER.md). Docker
Engine on native Linux doesn't have this failure mode at all. Keep this machine
for local dev only once that migration happens.

## Autostart status (until the VPS migration)

A per-user Run key launches Docker Desktop at login (the Windows service
`com.docker.service` itself is `StartType: Manual` and changing it needs admin
rights this account doesn't have):

```powershell
Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' | Select-Object 'Docker Desktop'
```

**This only fires at interactive login**, not on every boot/wake — if the machine
reboots unattended (Windows Update) or the user doesn't log back in, Docker stays
down until someone logs in. That's the gap that let the multi-day outage happen
silently. Two mitigations if staying on Windows for now:

1. Point healthchecks.io's failure alert at a channel you actually check daily
   (the nightly workflow already pings `HC_PING_URL` — that dead-man's switch is
   the real early-warning system, not the Windows autostart).
2. Log in / unlock the machine each morning before 01:00 America/Toronto so the
   Run key has a chance to fire before the nightly cron.

Neither is a real fix — the VPS migration is.

## Quick health check (run any time)

```bash
cd E:\AI\Claude_Sandbox\JobPilot
docker compose ps --format "table {{.Name}}\t{{.Status}}"
docker compose exec -T db psql -U postgres -d postgres -c \
  "SELECT run_type, status, started_at, finished_at FROM pipeline_runs ORDER BY started_at DESC LIMIT 10;"
curl -s http://127.0.0.1:8080/health
```
All 14 containers should show `Up`/`(healthy)`, the most recent `pipeline_runs`
row should be from last night ~01:00 America/Toronto with `status = success`, and
`/health` should return `{"ok":true,...}`.
