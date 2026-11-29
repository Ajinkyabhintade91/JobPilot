# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

JobPilot is a self-hosted autonomous job-hunting system (single user, everything in Docker on Windows 11). Nightly it crawls job sources, dedupes, embeds, and scores every job against the owner's CV; approved jobs get an AI-tailored CV + cover letter that a human reviews before anything is queued. Phases 0–3 are built (sourcing, scoring, tailoring); the `strong` tier runs via `OPENROUTER_API_KEY`. The automated submission engine is the remaining phase — until it exists, `submission_state='queued'` rows just wait.

## Commands

```powershell
# Worker (Python 3.12, managed by uv — run from workers/)
cd workers
uv run pytest                                        # full suite
uv run pytest jobpilot_worker/tests/test_scoring.py  # one file
uv run pytest jobpilot_worker/tests/test_tasks.py::test_jobspy_empty_queries_is_partial  # one test
uv run python -m jobpilot_worker.cli --help          # CLI mirror of the task API
# If Windows App Control blocks uv-spawned binaries ("os error 4551"), run in-container:
#   docker compose run --rm --no-deps worker sh -c "uv sync --frozen --quiet && python -m pytest -q"

# Dashboard (from dashboard/)
npm run dev          # Vite on :5173
npx tsc -b           # typecheck (build runs this too)
npm run lint         # oxlint

# Stack
docker compose up -d
powershell -File scripts/migrate.ps1          # applies supabase/migrations/*.sql, idempotent
powershell -File scripts/generate-keys.ps1    # the ONLY source of .env secrets
powershell -File scripts/seed-auth-user.ps1   # GoTrue login user (id = JOBPILOT_USER_ID)
powershell -File scripts/n8n-import.ps1       # import + activate both n8n workflows, verified

# Trigger pipeline tasks manually (worker API, loopback only)
curl -X POST http://localhost:8080/tasks/poll-ats    # also: jobspy, apify, jobbank, dedup, extract-profile, embed-jobs, score-jobs, tailor-approved, email
curl http://localhost:8080/health                    # db + embedding-dim assert
```

After changing worker code: `docker compose build worker && docker compose up -d worker`.

## Architecture

Three deployable pieces around one Postgres (self-hosted Supabase, vendored+trimmed in `supabase/docker/`, everything behind Kong :8000):

1. **Python worker** (`workers/jobpilot_worker/`) — owns ALL pipeline logic. FastAPI task surface (`api.py`) + identical Typer CLI (`cli.py`), both dispatching through the registry in `tasks.py`. Connects directly to Postgres as `postgres` (bypasses RLS; `user_id` columns fill via DEFAULT).
2. **React dashboard** (`dashboard/`) — Vite + React 19 + Mantine 9 + TanStack Query, talks to PostgREST/Realtime via supabase-js with the anon key + a seeded JWT user. Never touches the service-role key. One sanctioned worker call exists: the Application kit's "Generate now" button POSTs to the worker API directly; allowed origins are controlled by `CORS_ORIGINS` in `.env` (defaults to the local Vite dev server, `localhost:5173`/`127.0.0.1:5173`). The worker API is unauthenticated, so on a VPS it stays loopback-only and Generate now works only on the host — exposing it needs JWT verification first (roadmap R2 in `docs/PRD_ARCHITECTURE_REVIEW.md`).
3. **N8N** (`n8n/workflows/*.json`, exported and versioned) — the nightly scheduler. It only makes HTTP calls to the worker and branches on the returned `pipeline_runs` row; no logic lives in n8n.

Data flow (nightly 01:00): poll-ats → jobbank → jobspy → apify → dedup → extract-profile → embed-jobs → score-jobs → tailor-approved → "Build digest" (Code node) → healthchecks.io ping → Telegram digest. extract-profile without a path is skip-if-unchanged: it rebuilds only when the active master CV differs from the active profile's `source_document_id`, so it is cheap to run nightly. score-jobs also applies `user_profile_settings.auto_approve_threshold` (only `scored` jobs move to `approved`). Non-fatal nodes continue on error, so the Build digest node reports each step's real status and the HC ping goes to `/fail` if any step failed — never infer "green" from the workflow finishing.

### Tailoring pipeline (Phase 3)

`tailor.py::tailor_approved` picks up to `BATCH_LIMIT` jobs with `status='approved'` and no application row, generates a tailored CV + cover letter via the strong tier (markdown stored in `documents.latex_source`, linked from an `applications` row), and lands them as `submission_state='manual'` — meaning **awaiting human review**. The dashboard's Application kit (in the job drawer) is the review gate: "Approve & queue auto-apply" flips it to `'queued'`; the actual submission engine is a later phase and nothing ever submits without that human approval. The strong tier routes through OpenRouter (`litellm/config.yaml`); the account is free-tier for now — after adding credits, swap the model line for the commented `claude-sonnet-5` one. Free-tier models DO occasionally fabricate (one kit claimed "actively studying .NET Core" out of thin air) — the review gate is load-bearing.

n8n CLI gotcha: `n8n import:workflow` silently sets `active=false` (it already cost one missed nightly run). Always import with `scripts/n8n-import.ps1`: the workflow JSONs carry fixed ids (`JobPilotNightly1`, `JobPilotErrors01`) and `nightly_crawl`'s `settings.errorWorkflow` points at the error handler's id, and the script re-activates, restarts and verifies both. Keep the ids and the errorWorkflow link when editing or re-exporting a workflow. The n8n image is pinned (`2.28.6`) — upgrade deliberately, then re-run the import script.

Two more n8n 2.x traps (each cost a nightly run): expressions get "access to env vars denied" unless `N8N_BLOCK_ENV_ACCESS_IN_NODE: "false"` is set in compose (the workflows depend on `{{$env.WORKER_URL}}`), and the error workflow itself must be `active=true` or failures are completely silent — no Telegram, no HC /fail. `n8n execute --id=...` CLI can't run while the server is up (task-broker port 5679 conflict); to smoke-test expression evaluation, use the deactivated `env_test` webhook workflow in the n8n DB (activate + restart, `curl localhost:5678/webhook/env-test` → worker health JSON, deactivate).

### Invariants that are easy to break

- **`pipeline_run()` contextmanager** (`runs.py`): `run.result` exists only AFTER the `with` block exits. Never `return run.result` inside the block (this was a real bug — see `test_tasks.py`). Set `run.stats` / call `run.add_error()` inside; return after.
- **Embeddings are 1024-dim (bge-m3)** to match `vector(1024)` in the schema. `/health` embeds a probe string and fails loudly on mismatch. `llm.py::embed` raises on wrong dimension — keep that check.
- **LLM tier routing**: code names only tiers (`cheap` / `embeddings` / `strong`), never models. `litellm/config.yaml` maps tiers to models.
- **Migrations are append-only.** Never edit an applied file in `supabase/migrations/`; add the next numbered file and run `scripts/migrate.ps1` (applies each file in a single transaction).
- **n8n expressions**: `$json` is the *immediate upstream* node only. Reference distant nodes explicitly — `$('Dedup').item.json.stats...` — otherwise expressions silently break when nodes are inserted (this was a real bug).
- **Telegram (`notify.py`) never raises and sends plain text** (no parse_mode — alert bodies contain `< > &`). It returns `{"ok": False, "error": ...}` on failure.
- **JobSpy rows are full of NaN**: it concatenates one DataFrame per job, so any field some jobs lack is `NaN` — truthy, stringifies to `"nan"`, and is invalid JSON for `jsonb`. Go through `jobspy_source.row_to_job` (`_missing`/`_text`/`_number`); never read a JobSpy value directly. All sourced text goes through `base.clean_text`/`raw_json` (NUL bytes abort the whole insert transaction).
- **Apify sourcing** (`sources/apify_source.py`): `user_profile_settings.apify_sources` (migration 0006) lists actors + input templates; each enabled source runs once per search query with `{keywords}`/`{location}` filled. Actor outputs differ, so `map_item` looks for common field names (tests pin the Indeed/LinkedIn/Glassdoor shapes). Every run carries Apify's `maxItems`/`maxTotalChargeUsd`, the worker stops at `APIFY_MAX_RUNS`, and a run past `APIFY_RUN_TIMEOUT_S` is aborted. The dashboard presets (`profile/apifyForm.ts`) must stay in sync with `PRESETS`. `apify` is an aggregator label (manual-apply unless dedup finds an ATS match). `JOBSPY_ENABLED=false` makes the jobspy task a clean skip (VPS deploys: datacenter IPs get blocked). Public search only — never configure an actor with LinkedIn credentials or cookies.
- **Email intake** (`email_intake/`, task `email`, migration 0007, n8n `email_check` every 2 h 08–22): reads ONE Gmail label over IMAP (`IMAP_USER`/`IMAP_PASSWORD` app password, worker env only), read-only (`select(readonly=True)` + `BODY.PEEK`). LinkedIn/Indeed alert emails → `alerts.py` → `upsert_jobs` (plain-text layouts documented at the top of `alerts.py`; LinkedIn splits on dashed rules, Indeed on blank lines; sponsored Indeed links become a stable search URL). Replies → `classify.py` (EN/FR rules, conditional sentences ignored for good-news labels, local cheap tier only below 0.7 confidence) + `matching.py` (company in sender/domain/subject, pursued jobs only) → `email_events` row with `suggested_status`/`review_state`. jobs.status changes ONLY via the dashboard's `confirm_email_event` RPC (SECURITY INVOKER, RLS applies). Snippets are nulled after `EMAIL_SNIPPET_DAYS`. Fixtures in `tests/test_email_intake.py` mirror real layouts with made-up companies — never paste real emails into tests. `upsert_jobs` merges `raw` and swaps in a much longer description (re-embedding) on conflict, so an alert-email stub gets the full posting when a board finds it.
- **`tailor_approved` holds a transaction advisory lock** so the nightly run and the dashboard's "Generate now" can't both write kits for the same job; the loser returns `stats.skipped`.
- **Security posture**: only Kong (8000/8443) binds to the LAN; every other service port is prefixed `127.0.0.1:` in the compose files. `SERVICE_ROLE_KEY` is worker-side only. The `.env` is generated, gitignored, and must never be committed; the repo is PUBLIC. Personal data (CVs: `*.docx`/`*.pdf`, gitignored) and personal email addresses stay out of tracked files — contact info goes in `.env` (`USER_AGENT`, `JOBPILOT_LOGIN_EMAIL`).
- **Product invariants (BRD)**: nothing is ever submitted without a human trigger; tailoring may never invent experience ("truthful by construction"); no LinkedIn scraping or automation of member actions; synthetic test data must be wiped from real tables after verification.

### Domain specifics

- **Dedup is two-layer** (`dedup/`): Layer 1 exact — canonical URL → `url_hash` unique constraint (re-seen jobs bump `last_seen_at`, vanished jobs get `closed_at`). Layer 2 fuzzy, cross-source only — blocked by normalized company, `token_sort_ratio ≥ 90` on title with seniority guards; ATS rows beat aggregator rows; losers get `duplicate_of`, unmatched aggregator rows get `manual_apply_only`.
- **Scoring** (`scoring.py`): `0.65·similarity + 0.20·title-keyword-fit + 0.15·recency`, with raw cosine similarity rescaled from [0.35, 0.75] to [0, 1]. Title fit reads `user_profile_settings.search_queries`; changing those queries changes scores.
- **Profile pipeline** (`profile.py`): CV (storage bucket or local path) → text (`cv_text.py`) → cheap-tier LLM strict-JSON extraction (invention forbidden) → bge-m3 embedding → versioned `profile` row (`is_active`, previous versions deactivated). The table is `profile`, not `user_profiles`.
- **Testing pattern**: DB-touching task tests use a fake psycopg pool (`_FakePool`/`_FakeConn` dispatching on SQL text); HTTP boundaries are monkeypatched — tests never need Docker running.

### Windows / PowerShell 5.1 gotchas

- Scripts target Windows PowerShell 5.1: no `&&`/`||`, and em-dashes in BOM-less `.ps1` files break parsing. Embedded double-quotes in here-string args to native exes get mangled.
- Python tooling is `uv` (pinned python 3.12 via `workers/.python-version`); don't use pip/venv directly.

### Dashboard design system & UI conventions

`dashboard/DESIGN.md` (V2) is authoritative: three palettes (light / dark / night) selected by `<html data-jp-theme>`, set before first paint by the inline script in `index.html` and kept in sync by `theme/appearance.tsx` (per-device, localStorage `jp-appearance`). Components use only the `--jp-*` tokens in `src/theme.css`; that file also bridges Mantine's variables (`--mantine-color-*`, `--mantine-primary-color-*`, `--mantine-color-jp-*`) with an `html:root[...]` selector so it outranks Mantine's own. `themeFor(resolved)` in `src/theme.ts` swaps the accent ramp per palette so `autoContrast` picks readable text on filled buttons. Routing is hash-based (`shell/nav.ts`: `#/today`, `#/jobs/<view>`, `#/pipeline`, `#/insights`, `#/updates`, `#/profile/<section>`). Phones (< 768px) get the bottom tab bar instead of the header nav. The app is an installable PWA: `public/manifest.webmanifest`, `public/sw.js` (registered only in production builds; never caches the Supabase API origin), icons in `public/icons/`.

Layout primitives: `.jp-panel` is intentionally padding-free (it wraps the flush DataTable); content panels add `.jp-panel--pad`. Pages are hash-routed (`#/jobs`, `#/insights`, `#/profile`) via `usePage()` in `App.tsx`, and each page renders inside an `ErrorBoundary` keyed by page so one component crash can't blank the app.

UI conventions established in `JobList.tsx` — keep them when extending:

- `useJobs` fetches a 500-row window; the UI paginates/sorts **client-side** over it. `FETCH_LIMIT` in `JobList.tsx` must stay in sync with the `.limit()` in `useJobs.ts`. Pagination *clamps* the page instead of resetting it so Realtime invalidations don't yank the user back to page 1.
- Sorting sinks null/empty values to the bottom in both directions (unscored jobs never lead the list).
- Search is debounced (250ms, `useDebouncedValue`) before it reaches `useJobs` — don't pass raw keystroke state into a query key.
- Every list needs loading (skeletons on mobile, `fetching` on the table), empty, and error states; clickable mobile cards are `<Card component="button">` (keyboard accessible), never bare click-handler divs; placeholder-only inputs get `aria-label`s.
- Mutations are optimistic (see `useUpdateJob`): patch every cached `['jobs']` query, roll back on error.
- The job drawer follows the live record via `useLiveSelection(jobs)` — never store the clicked `Job` object and render it (edits made in the drawer would not show).
- The list query deliberately omits `description` (largest column); the drawer loads it with `useJobDescription`. Realtime invalidations are coalesced (2s) because a scoring run commits thousands of row updates at once.
- Inline editors inside clickable rows (`StatusSelect`, `TagEditor`) wrap themselves in a `stopRowClick` div: their dropdowns render in portals, but React bubbles portal clicks to the row, which opened the drawer.
- "Hide closed" (default on) hides postings with `closed_at` unless their status is in `PURSUING_STATUSES`; closed rows that do show carry a "closed" badge.
- `user_profile_settings.search_queries` is a jsonb array of `{role_family, keywords, location}` OBJECTS (see `jobspy_source.py`), not strings — feeding it to a TagsInput crashed the whole app once. Any editor must preserve that shape.
- The Board (`JobBoard.tsx`) maps statuses onto columns; merged columns (interview+oa, the closed group) show a per-card status chip, Inbox is drag-source-only and capped at 25 by score. Insights aggregates page through jobs in 1000-row chunks (max 5) via `useJobStats` — deliberately separate from the list's 500-row window.
- The Application kit UI lives in `jobs/ApplicationKit.tsx` + `hooks/useApplications.ts` (rendered inside `JobDrawer`). Kit documents join through the two FK names (`documents!applications_tailored_cv_id_fkey` etc.); discarding a kit deletes the applications row AND its two documents rows.

Headless-preview quirks (test artifacts, NOT app bugs — don't chase them): Mantine Modal/Drawer transitions never mount because the backgrounded tab throttles `requestAnimationFrame` (screenshots may also time out), and `useMediaQuery` only flips after a reload when the viewport is emulated. Synthetic (untrusted) keyboard events don't drive Mantine controlled inputs or @hello-pangea/dnd keyboard drags — use real preview clicks, or verify the data layer directly. Verify via DOM/computed-style inspection instead of screenshots when in doubt.

The dashboard dev server runs on 5173 by default because the worker's default `CORS_ORIGINS` expects it (the sanctioned dashboard→worker "Generate now" call CORS-fails on any other origin unless `CORS_ORIGINS` is changed). `vite.config.ts` honours `PORT`, and `npm run dev:alt` (mode `altports`, reading the gitignored `dashboard/.env.altports.local`) runs a second copy against a Kong on another port — use it when an unrelated project holds 5173/8000 instead of stopping that project; see `docs/TROUBLESHOOTING_DOCKER.md`. The worker address the dashboard calls is `VITE_WORKER_URL` (default `http://localhost:8080`); in a VPS deploy the worker is intentionally not public, so Generate now only works on the host itself.

### Docker Desktop / WSL2 gotchas (Windows host)

Docker Desktop auto-start on boot: fixed 2026-07-07 via a per-user Run key (`HKCU\...\CurrentVersion\Run\Docker Desktop` → `Docker Desktop.exe`), not Docker's own in-app toggle. `Set-Service com.docker.service -StartupType Automatic` failed with Access Denied (needs admin, not attempted) — irrelevant anyway, since Docker Desktop's own elevated helper starts the backend service once the GUI app launches. Docker's `%APPDATA%\Docker\settings-store.json` `AutoStart` flag was deliberately left at `false` (editing it while the app is running risked a write race/corruption); the app's own "Start Docker Desktop when you sign in" toggle in Settings will still show off — that's cosmetic only, the Run key is what actually fires on login.

Docker Desktop can fail to start entirely with `backend.error.json` showing `"The file cannot be accessed by the system"` on a `remove ...\some.sock` path — a stuck AF_UNIX socket reparse-point left over from an unclean shutdown that neither `Remove-Item -Force` nor `cmd /c del` nor a plain `wsl --shutdown` can clear (Windows' delete APIs can't touch that file type). It can recur in more than one Docker-internal directory in the same session (hit `Docker\run\dockerInference` then separately `docker-secrets-engine\engine.sock`) — chasing individual sockets is whack-a-mole. **A full host reboot** reliably resets the WSL2 filesystem driver and clears all of them at once; that's the fix, not per-file deletion. Full recovery steps: `docs/TROUBLESHOOTING_DOCKER.md`.

This has been unreliable enough (soak-test nights silently missed across multi-day outages, an in-progress GUI session getting closed and taking the whole engine down with it) that the standing recommendation is to move the always-on stack off this machine entirely onto a Linux VPS, where Docker Engine has none of these failure modes. See `docs/SETUP_GUIDE.md` (Hostinger KVM 2, from scratch). `docker-compose.prod.yml` + `Caddyfile` are the production overlay: Kong rebound to loopback via `ports: !override` (Compose merges port lists — a plain override leaves the public bind in place), Caddy forwards only `/auth/v1 /rest/v1 /realtime/v1 /storage/v1` (Studio and pg-meta stay private, reached by SSH tunnel), n8n private by default, Ollama capped at 4 GB / one loaded model. On the VPS `.env` sets `COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml` so a bare `docker compose` can never drop the overlay. Never add a service port without a `127.0.0.1:` prefix — Docker bypasses ufw. The review of the whole plan against the VPS move is `docs/PRD_ARCHITECTURE_REVIEW.md`.
