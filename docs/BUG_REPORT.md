# Bug report — full project sweep, 2026-11-27

A step-by-step review of every part of JobPilot: the Python worker, the database
schema, the n8n nightly workflow, the React dashboard, the Docker/compose setup
and the deployment docs. Each bug below was confirmed from the code (and, where
marked, reproduced live) before it was fixed.

**Result:** 29 bugs fixed, 7 known limitations recorded at the end. Worker tests
went from 76 to 89 (13 new regression tests in
`workers/jobpilot_worker/tests/test_bugfixes.py`, each named after its bug ID).

## How it was verified

| Check | Result |
|---|---|
| Worker test suite (`uv run pytest`) | 89 passed (76 existing + 13 new) |
| Dashboard typecheck (`npx tsc -b`) | clean |
| Dashboard lint (`npm run lint`) | clean |
| Live dashboard against a fresh local Supabase, with synthetic data | B3, B10, B16, B17, B22 reproduced and confirmed fixed; synthetic rows and the test login were deleted afterwards |
| `docker compose config` for base and production files | both parse; B7 confirmed and fixed |
| n8n "Build digest" code | run in Node.js against sample step outputs |

**Not verified live:** the n8n workflow changes and `scripts/n8n-import.ps1` have
not been run inside a real n8n instance (n8n was not started in this session).
Run `powershell -File scripts/n8n-import.ps1` once the stack is up, then trigger
`nightly_crawl` manually and check the Telegram digest.

## High severity

| ID | Where | Bug | Fix |
|---|---|---|---|
| B1 | `sources/jobspy_source.py` | JobSpy returns `NaN` for any field some jobs lack. `NaN` is invalid JSON, so Postgres rejected the `raw` column and **every Indeed query that mixed jobs with and without a salary saved nothing**. Missing companies also became the string `"nan"`, which merged unrelated companies into one dedup block, and a missing `is_remote` read as remote. | New `row_to_job` maps NaN to empty/None before anything is stored. Tests: `test_b1_*`. |
| B2 | `profile.py`, n8n flow, Profile page | Uploading a new CV never changed the profile: the nightly flow had no extract-profile step, yet the dashboard promised "Tonight's run rebuilds your profile". | Nightly flow now runs extract-profile; it rebuilds only when the active CV differs from the one the profile came from, so it costs nothing on other nights. CLI gets `--force`. Tests: `test_b2_*`. |
| B3 | `JobList.tsx`, `JobBoard.tsx` | The job drawer showed a frozen copy of the job. After clicking "Approve for tailoring" inside it, it still showed the approve button and the old status. **Reproduced live.** | The drawer now follows the live record (`useLiveSelection`). Confirmed live. |
| B4 | n8n `nightly_crawl` | Non-fatal steps (JobSpy, scoring, tailoring) continue on error, and the digest only reported dedup numbers with a ✅ — so scoring could fail every night while Telegram and healthchecks.io said all was well. | New "Build digest" step reports every step's real status; the healthchecks.io ping goes to `/fail` when any step failed. |
| B5 | n8n workflow files | The saved workflows had no ids and no error-workflow link. Re-importing them (needed now, since the n8n volume was lost in the August Docker reset) would recreate the "error handler not linked/inactive" problem that already cost nightly runs. | Fixed ids, `errorWorkflow` link stored in the file, and `scripts/n8n-import.ps1` imports, activates, restarts and verifies both. |
| B6 | `docker-compose.yml` | n8n used the `latest` image. After the reset, the next start would pull whatever is newest — the same kind of silent upgrade that broke `$env` access before. | Pinned to `n8nio/n8n:2.28.6`. |
| B7 | `docker-compose.prod.yml` | **Security:** Docker Compose merges `ports` lists, so the production file *added* a loopback binding for Kong but kept the base file's public one. A VPS deploy would have served the Supabase API on plain HTTP port 8000 to the internet, bypassing TLS. **Confirmed with `docker compose config`.** | `ports: !override`; Kong is now loopback-only and Caddy (80/443) is the only public entry. |

## Medium severity

| ID | Where | Bug | Fix |
|---|---|---|---|
| B8 | `useJobs.ts` | Every job-row change triggered a full list refetch. A nightly scoring run commits thousands of updates at once, so an open dashboard refetched 500 rows — each with its full description — over and over. | Realtime refreshes are coalesced (one per 2 s) and the list no longer downloads descriptions; the drawer loads the one it shows. |
| B9 | `scoring.py`, Preferences | The "Auto-approve threshold" setting did nothing; no code read it. | score-jobs now approves newly scored jobs at or above the threshold. Jobs you already triaged are never touched, and submission still needs your click. Tests: `test_b9_*`. |
| B10 | `StatusSelect.tsx`, `TagEditor.tsx` | Changing a status or tag in the table also opened the drawer (dropdown clicks bubble to the row). **Reproduced live.** | Editors stop the click from reaching the row. Confirmed live. |
| B11 | `sources/jobbank.py` | Job Bank feeds were fetched without a timeout or User-Agent, and HTTP errors were ignored. One hung feed could stall the worker for 30 minutes. | Fetched with `httpx` (timeout, User-Agent, errors raised); unreadable feeds are reported. Tests: `test_b11_*`. |
| B12 | `PreferencesForm.tsx` | If preferences failed to load, the page showed a loading skeleton forever and never the error. | Error is checked first. |
| B13 | `llm.py` | If the embeddings service returned fewer vectors than texts, the missing jobs stayed unembedded and `embed-jobs` re-selected them forever. | The count is checked; a mismatch fails loudly. Test: `test_b13_*`. |
| B14 | `useDocuments.ts` | Uploading or switching CVs deactivated all CVs first; if the next step failed you had no active CV. Errors from that step were ignored. | New CV is activated first, then the others are deactivated, with errors checked. |
| B15 | `tailor.py` | The nightly run and "Generate now" could run together and both write a kit for the same job. | A database lock makes the second run skip and say so. |
| B16 | Jobs list | Postings that had vanished from their source (usually filled) looked like live jobs and counted as strong matches. **Seen live.** | "Hide closed" filter, on by default (jobs you are pursuing stay visible), plus a "closed" badge. |
| B17 | Insights | "Open jobs" counted closed postings. | Counts only open postings. Confirmed live (6, not 7). |
| B18 | Preferences | Daily apply cap, countries and relocation were described as driving the nightly pipeline; nothing reads them yet. | Grouped under an honest "saved for the upcoming auto-apply engine" note. |

## Low severity

| ID | Where | Bug | Fix |
|---|---|---|---|
| B19 | `sources/base.py` | A NUL character in any scraped text aborted that company's entire insert. | Stripped before saving. Test: `test_b19_*`. |
| B20 | `sources/base.py` | Jobs with no URL all hashed to the same key and overwrote each other. | Skipped and counted. Test: `test_b20_*`. |
| B21 | `notify.py` | "Never raises" was false: a non-JSON reply from Telegram raised. | Caught. Test: `test_b21_*`. |
| B22 | `useApplications.ts`, Application kit | "Generate now" was hard-wired to `localhost:8080`, and every failure (including a real worker error) said "couldn't reach the worker". | Address configurable (`VITE_WORKER_URL`); real errors are shown as errors. Confirmed live. |
| B23 | Application kit | Discarding a kit ignored failures deleting its documents, and once you clicked "Discard" there was no way to cancel. | Errors surfaced; "Keep it" button added. |
| B24 | `App.tsx` | Signing out left the previous session's jobs and CV data in memory. | Cache cleared on sign-out. |
| B25 | `App.tsx` | If the session check failed, the app rendered a blank page forever. | Falls through to the login screen. |
| B26 | Dashboard styles | A success green was hard-coded in six places instead of using the design tokens. | `--jp-success-ink` / `--jp-success-bg` tokens. |
| B27 | Job drawer | "Open posting" opened a new tab without `rel="noopener noreferrer"`. | Added. |
| B28 | `tailor.py` | Some AI providers return an empty reply; that crashed with a confusing internal error message. | Treated as "no usable kit" and logged per job. |
| B29 | `docs/DEPLOY_HOSTINGER.md`, prod overlay | The deploy guide implied "Generate now" works on the public site via `CORS_ORIGINS` (it can't: the worker is deliberately not public), and n8n was not configured to run behind the HTTPS proxy. | Guide corrected; n8n proxy settings added to the production overlay; guide now uses the import script. |

## Known limitations (not fixed)

| ID | Issue | Why it was left |
|---|---|---|
| K1 | Job Bank jobs store the first 120 characters of the feed summary as their "location". | Needs a real Job Bank feed sample to parse correctly. |
| K2 | A re-seen posting never updates its title or description. | Design choice; changing it affects dedup decisions. |
| K3 | If an earlier dedup "winner" later loses to a better source, older duplicates still point at it (a chain). | Harmless for the dashboard, which hides all duplicates. |
| K4 | Realtime still sends each changed row in full (including its 1024-number embedding) over the websocket. | B8 stops the refetches; shrinking the stream needs a schema change. |
| K5 | `ollama:latest`, LiteLLM `main-stable` and `uv:latest` are unpinned. | The versions in use before the reset aren't recorded; pin after the next known-good run. |
| K6 | The worker's task API has no authentication. | By design: bound to `127.0.0.1` and never exposed publicly. |
| K7 | Row-level security calls `auth.uid()` per row. | Fine at this scale; switch to `(select auth.uid())` if the table grows large. |
