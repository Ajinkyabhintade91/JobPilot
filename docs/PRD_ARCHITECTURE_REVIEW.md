# PRD and architecture review — 2026-11-27

What was reviewed: the working requirements (`PLAN.md`, the July whole-project
re-plan; `README.md`; `SPEC.md` for submission), the architecture as built
(Docker stack, worker, schema, n8n flow, dashboard), and how all of it holds up
once it moves from your Windows PC to a Hostinger KVM 2 VPS.

**Verdict.** The core loop — crawl → dedupe → score → tailor → you review — is
sound, built and tested (100 worker tests, typed dashboard). The biggest issues
are not in the code:

1. **You have three versions of the same product** (JobPilot, JobHunter,
   CareerHunt). Only JobPilot runs.
2. **The plan was written for your home PC.** Three of its pillars change on a
   VPS (strong-model access, the submission engine, and where scraping runs from).
3. **The original BRD/PRD v1.0 is not in the repository**, so requirements are
   scattered across `PLAN.md`, `README.md` and chat history.

The rest of this document lists every finding with a recommendation, answers
your questions (Apify, Hostinger, mobile, email, themes, profile), and ends
with a suggested order of work and the decisions only you can make.

---

## 1. Strategic issues

### 1.1 Three versions of one product
| | JobPilot | JobHunter | CareerHunt |
|---|---|---|---|
| State | Running code, 100 tests, deployable | Plan rev 6 + first foundation step | Plan rev 3, no code |
| Why it exists | Original | Rebuild because Docker Desktop on Windows kept failing | Third restart (Oct 2026) |

The reason the rebuilds started — Docker Desktop/WSL2 on Windows breaking —
**goes away on a Linux VPS**, where Docker runs natively. Recommendation: deploy
JobPilot, freeze the other two, and carry their best decisions over as backlog
items here:

- Hard "French required → exclude" and location tiers (CareerHunt)
- Gmail via IMAP app password (JobHunter, CareerHunt) — matches section 5
- LinkedIn by paste/email only (CareerHunt) — section 5 gives you this via job-alert emails
- A claim-grounding check on tailored CVs (CareerHunt)
- Two-stage scoring: cheap filter first, then the expensive score (CareerHunt)

**Decision needed:** which project you are actually going to run.

### 1.2 The plan assumes your PC; a VPS changes three pillars
| Pillar in `PLAN.md` | Why it breaks on a VPS | Recommendation |
|---|---|---|
| Strong-tier "CLI bridge" to your Claude/Codex/Antigravity subscriptions | Those CLIs and their logins live on your PC, not the server | Use a paid OpenRouter model with a monthly credit limit (a kit costs cents). Drop the bridge. |
| Submission engine driving a headed browser on your machine (`SPEC.md`) | A server has no screen, and headless browsers from datacenter IPs are exactly the bot pattern your own research rejects | Replace with an **apply assistant**: one tap opens the employer's page, kit text is ready to copy, then "Mark applied". Keep auto-submit out of scope. |
| JobSpy scraping Indeed/LinkedIn | Datacenter IPs are blocked far more than home IPs | **Apify** runs those scrapers on its own proxies — section 4. `JOBSPY_ENABLED=false` on the VPS. |

### 1.3 Put the requirements in the repo
Add the BRD/PRD v1.0 as `docs/BRD.md` and mark which parts later plans
superseded. Right now a new session (or you, in six months) can't see the
original requirements.

---

## 2. What is solid — keep it

- **Tier routing** (`cheap` / `embeddings` / `strong`): models are swappable in one file.
- **ATS public APIs as the backbone**: stable, legal, no blocking.
- **Two-layer dedup** with seniority guards; under 2% residual duplicates on the first crawl.
- **Human approval gates** and "truthful by construction" tailoring.
- **`pipeline_runs`** gives every task a recorded outcome, and the digest now reports each step honestly.
- **Row-level security** and the service key kept server-side.

---

## 3. Findings

Status: **fixed** (done on this branch), **next** (in the roadmap below), or
**decision** (needs you).

### Product
| ID | Finding | Recommendation | Status |
|---|---|---|---|
| P1 | No hard filters before scoring: a French-required or senior-only job can still score 85. | Filter stage before scoring: language required, seniority, location tier, salary floor. Excluded jobs show *why*. | next |
| P2 | The score is a bare number; you can't see why a job ranks high. | Show the breakdown (fit / title / freshness) — the V2 designs do this. | **done** (V2: "How 87 is made" on Today and in the job drawer) |
| P3 | Your approve/skip decisions don't improve future ranking. | Record decisions; show suggested weight changes (advisory, you apply them). | next |
| P4 | Kit truthfulness rests only on your review; a free model once invented "studying .NET Core". | Automatic check that every employer, title, date, number and skill in a kit appears in your profile; flag the rest. Use a paid model for kits. | next |
| P5 | No tracking of what happens after you apply. | Email intake — section 5. | **done** (approved 2026-11-28; migration 0007, `email` task, Updates page) |
| P6 | You asked about "any new user" adding their info; the system is single-owner by design (one user id, RLS on it). | Keep it personal. A first-run onboarding (upload CV → set searches → done) covers "new user" for a fresh install. Real multi-user needs per-user pipelines, storage policies and sign-up — a separate project. | decision |

### Architecture
| ID | Finding | Recommendation | Status |
|---|---|---|---|
| A1 | The worker API has no authentication, so it can't be reachable from your phone — "Generate now" only works on the server itself. | Worker checks your Supabase login token; Caddy then exposes it safely. | next |
| A2 | n8n runs one nightly schedule but caused three incidents (import deactivation, `$env` block, silent error flow). | Keep it now (pinned version, import script). Later, move the schedule into the worker and remove a service. | next |
| A3 | Storage policies are bucket-wide, not per-owner (`PLAN.md` noted this). | Harmless while single-user with sign-up off; fix before any multi-user work. | decision |
| A4 | Realtime sends each changed job row in full, embedding included. | Refetches are already throttled; slim the stream with a schema change later. | next |
| A5 | 8 GB on KVM 2 is tight for 15 containers. | Production overlay caps Ollama at 4 GB with one model loaded; add 4 GB swap; Langfuse can be stopped if memory runs short. | fixed |

### Security (matters now, because the stack becomes internet-facing)
| ID | Finding | Recommendation | Status |
|---|---|---|---|
| S1 | The API domain would also have served Supabase Studio (full database admin, basic-auth only) to the internet. | Caddy forwards only `/auth`, `/rest`, `/realtime`, `/storage`; Studio only through an SSH tunnel. | fixed |
| S2 | n8n was going to be public. | Private by default (SSH tunnel); optional public setup documented with two-factor login. | fixed |
| S3 | Your CV and profile go to whichever model runs the tier; free OpenRouter models may log or train on inputs. | Keep `cheap` (CV extraction, future email classification) on local Ollama; use a paid strong model with training turned off in OpenRouter's privacy settings. | decision |
| S4 | Docker publishes ports past `ufw`. | Every port except Caddy's is bound to `127.0.0.1`, and the guide makes hPanel's firewall the outer wall. | fixed |
| S5 | No automated backups. | Daily database + file-storage backup with 14-day retention, plus an off-server copy — in the setup guide. | fixed (documented) |

### Operations
| ID | Finding | Recommendation | Status |
|---|---|---|---|
| O1 | Docker logs grow forever by default. | Log rotation in the setup guide (`daemon.json`). | fixed (documented) |
| O2 | Ollama, LiteLLM and the uv base image are unpinned. | Pin after the first green week on the VPS. | next |
| O3 | Forgetting the production file would publish Kong on plain HTTP. | `COMPOSE_FILE` in the VPS `.env` makes both files the default. | fixed (documented) |
| O4 | No place to test a change before it hits the live site. | Test locally with the alt-ports setup, then deploy. | fixed (documented) |

---

## 4. Apify — how it fits (built on this branch)

**What it adds:** Indeed, LinkedIn public search and Glassdoor results, scraped
from Apify's infrastructure instead of your server's blocked IP. ATS boards
(Greenhouse/Lever/Ashby) stay direct — they're free and never block.

**How it works:**
- A new nightly step, "Apify", runs after JobSpy. Each Apify source you turn on
  (Profile page → Apify sources) runs once per search query, with `{keywords}`
  and `{location}` filled in.
- Results go through the same dedup. An Indeed job that also exists on a company's
  Greenhouse board collapses into the Greenhouse one.
- Three ready-made presets use the most-used actors (`valig~indeed-jobs-scraper`,
  `valig~linkedin-jobs-scraper`, `valig~glassdoor-jobs-scraper`), with inputs
  checked against each actor's published schema. You can add any other actor too.

**Cost:** about **$0.10 per 1,000 Indeed results** and **$0.40 per 1,000
LinkedIn/Glassdoor results**, plus a fraction of a cent per run (Apify store
pricing, Nov 2026). Two searches × three sources nightly is roughly
**$1–2 a month**. Three hard caps stop surprises:
- per-run results (`max_items`)
- per-run cost (`max_charge_usd`, enforced by Apify)
- runs per night (`APIFY_MAX_RUNS`, default 12)

Also set a monthly usage limit in the Apify console.

**Rule:** public job search only. Never use an actor that asks for your
LinkedIn login or `li_at` cookie — that is account automation, which your BRD
forbids, and it can get your LinkedIn account banned.

Setup steps: [SETUP_GUIDE.md](SETUP_GUIDE.md), Part 6 and Part 17.

---

## 5. Email: job alerts and application replies

**Is it already in the project?** Planned (Phase 5; the `email_events` table
exists) but nothing reads email yet.

**Recommended design:**
- **Connection:** Gmail over IMAP with an **app password** (needs 2-Step
  Verification). Read-only use, no Google app to register. The Gmail API
  alternative needs a Google Cloud OAuth app; in "testing" mode its login
  expires every 7 days, which is why IMAP is simpler for one person.
- **Privacy boundary:** you create a Gmail filter that labels job mail
  (LinkedIn/Indeed alerts, ATS senders, replies to your applications)
  `JobPilot`. The worker reads **only that label**, never your whole inbox.
- **Flow A — job alerts → jobs.** Parse the job links in LinkedIn/Indeed alert
  emails into the jobs table. This is a fully compliant way to get LinkedIn
  jobs: it's your own email, not scraping.
- **Flow B — replies → status.** Classify each reply (rejection, interview,
  assessment, offer, other) with rules first and the **local** model second,
  match it to the job you applied for, update the status (with one-tap undo),
  and send a Telegram message. Plus an "Updates" feed on the dashboard and phone.
- **Data kept:** sender, subject, a short snippet and the classification — not
  full email bodies — deleted after 90 days.

**Decided 2026-11-28: yes — built.** Migration `0007_email_intake`, the
worker's `email_intake/` package (task `email`, every 2 hours via the
`email_check` n8n workflow), and the dashboard's **Updates** page. Setup:
[SETUP_GUIDE.md](SETUP_GUIDE.md) Part 17A. Layouts were calibrated on real
LinkedIn and Indeed alert emails; test fixtures use made-up companies.

---

## 6. Phone: native app or web app?

**Recommendation: an installable web app (PWA), with Telegram for alerts. No
native app.**

| | Native app | Installable web app (PWA) | Telegram |
|---|---|---|---|
| Install | App Store / Play review, developer fees | "Add to Home Screen" from Safari/Chrome | Already working |
| Codebase | A second one to maintain | The same dashboard | Bot only |
| Fits review, approve, kits, pipeline | Yes | Yes | Partly |
| Push notifications | Yes | Android yes; iPhone only once installed (iOS 16.4+) | Yes, today |

What "build the PWA" means here: a web manifest and icons (home-screen icon,
full screen, no browser bar), an offline shell, the mobile screens from the V2
design, and bottom-tab navigation. Later, Telegram buttons ("Approve" / "Skip"
right in the morning digest) once the worker API is authenticated (A1).

---

## 7. Design direction (V2)

You chose Command Center, Morning Briefing and the mobile companion. V2
combines them:
- **Today** (home) is the Morning Briefing.
- **Jobs** is the Command Center.
- **Phone** is the companion.

Also in V2: a **Light / Dark / Night / Auto** appearance switch, a **profile
avatar menu** (Profile & CV, Job search, Sources, Notifications, Appearance, Sign
out), and a guided profile page. The designs and my design notes are on the
canvas's "V2 — Combined" page.

---

## 8. Recommended order of work

| Step | Scope | Depends on |
|---|---|---|
| **R0** | Deploy to KVM 2, Apify sourcing, hardened production config | **merged** (PRs 1 and 2) — deploy is yours to run |
| **R1** | V2 redesign: Today, Jobs, Profile, theme modes, avatar menu, PWA | **built** (`feat/v2-email-intake`) |
| **R2** | Worker authentication → "Generate now" and actions from the phone | R0 |
| **R3** | Email intake (alerts → jobs, replies → status, Updates feed) | **built** (`feat/v2-email-intake`) |
| **R4** | Hard filters, explained scores, decision feedback | R1 |
| **R5** | Kit claim-grounding check + paid strong model | — |
| **R6** | Apply assistant (replaces auto-submit) | R1, R5 |

---

## 9. Decisions

Answered 2026-11-28:
1. **Project:** JobPilot. JobHunter and CareerHunt are frozen; carry their
   good ideas over as backlog items.
2. **Push and merge** both branches: done (PRs 1 and 2).
3. **V2 designs:** approved — built as R1.
4. **Email intake:** yes — built as R3.

Still open:
5. **Strong model.** Use an official Anthropic Console key (it starts with
   `sk-ant-`) or a paid OpenRouter model with training turned off, never a
   third-party "Claude API key" reseller: a reseller proxies every request, so
   CV and job data pass through an unknown company, and its keys can stop
   working without notice. The strong tier is two lines in
   `litellm/config.yaml`.
6. **Single owner** (recommended) vs a future multi-user project.
