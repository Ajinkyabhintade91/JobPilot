"""The "email" task: read the Gmail label, turn alerts into jobs and replies
into suggested status changes.

Flow A (job alerts) — LinkedIn / Indeed alert emails become jobs rows
  (source linkedin/indeed, apply-by-hand like every aggregator job). Dedup
  later merges them with the same posting found by Apify or an ATS feed.
Flow B (replies) — classified locally, matched to a job you're pursuing, and
  stored as an email_events row with review_state 'pending'. jobs.status only
  changes when you press Confirm (confirm_email_event, migration 0007).

Privacy: only the one label is read; classification uses the local cheap
tier; snippets (first 500 chars) are cleared after EMAIL_SNIPPET_DAYS.
"""
from datetime import UTC, date, datetime, timedelta

from .. import notify
from ..config import settings
from ..db import pool
from ..runs import pipeline_run
from ..sources.base import upsert_jobs
from .alerts import alert_board, extract_alert_jobs, to_normalized
from .classify import SUGGESTED_STATUS, classify
from .imap_reader import EmailConfigError, ImapReader
from .matching import CANDIDATE_STATUSES, match_job
from .message import ParsedEmail, parse_email

# a "received" acknowledgement only moves a job that wasn't marked applied yet
PRE_APPLIED = ("staged", "approved")
NOTIFY_LABELS = ("interview", "oa", "offer", "rejection")
LABEL_TEXT = {"interview": "interview invite", "oa": "assessment", "offer": "offer",
              "rejection": "rejection", "received": "application received"}


def _reader() -> ImapReader:
    s = settings()
    return ImapReader(s.imap_host, s.imap_port, s.imap_user, s.imap_password, s.imap_label)


def _known_ids(conn, since: date) -> set[str]:
    rows = conn.execute(
        "SELECT gmail_message_id FROM email_events WHERE received_at >= %s - interval '2 days'",
        (since,),
    ).fetchall()
    return {r[0] for r in rows if r[0]}


def _candidates(conn) -> list[dict]:
    rows = conn.execute(
        """
        SELECT j.id, j.title, COALESCE(c.name, j.raw->>'company'), j.status
          FROM jobs j LEFT JOIN companies c ON c.id = j.company_id
         WHERE j.status = ANY(%s) AND j.duplicate_of IS NULL
        """,
        (list(CANDIDATE_STATUSES),),
    ).fetchall()
    return [{"id": str(r[0]), "title": r[1], "company": r[2], "status": r[3]} for r in rows]


def plan_update(msg: ParsedEmail, candidates: list[dict], use_llm: bool = True) -> dict:
    """Pure decision for one reply: classification, job, suggestion, state."""
    result = classify(msg, use_llm=use_llm)
    job_id, company = match_job(msg, candidates)
    status = next((c["status"] for c in candidates if c["id"] == job_id), None)
    suggested = SUGGESTED_STATUS.get(result.label)
    state = "pending"
    if result.label == "noise":
        suggested, state = None, "info"
    elif result.label == "received" and (job_id is None or status not in PRE_APPLIED):
        suggested, state = None, "info"  # an acknowledgement: nothing to change
    elif job_id is not None and status == suggested:
        state = "info"  # already recorded
    elif job_id is None and result.confidence < 0.7:
        state = "info"  # a weak guess about no job of yours: listed, not flagged
    return {"classification": result.label, "confidence": round(result.confidence, 2),
            "reason": result.reason, "job_id": job_id, "company": company,
            "suggested_status": suggested, "review_state": state}


def _insert_event(conn, msg: ParsedEmail, **fields) -> bool:
    row = conn.execute(
        """
        INSERT INTO email_events (gmail_message_id, kind, board, from_name, from_address,
                                  subject, snippet, received_at, classification, confidence,
                                  job_id, company_guess, suggested_status, review_state, jobs_found)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
        ON CONFLICT (gmail_message_id) DO NOTHING
        RETURNING id
        """,
        (msg.message_id, fields["kind"], fields.get("board"), msg.from_name[:200],
         msg.from_address[:200], msg.subject[:300], fields.get("snippet"), msg.received_at,
         fields.get("classification"), fields.get("confidence"), fields.get("job_id"),
         (fields.get("company") or "")[:200] or None, fields.get("suggested_status"),
         fields.get("review_state", "info"), fields.get("jobs_found")),
    ).fetchone()
    return row is not None


def _expire_snippets(conn, days: int) -> int:
    cur = conn.execute(
        "UPDATE email_events SET snippet = NULL "
        "WHERE snippet IS NOT NULL AND received_at < now() - make_interval(days => %s)",
        (days,),
    )
    return cur.rowcount or 0


def _telegram(updates: list[dict]) -> None:
    lines = [f"• {u['company'] or 'Unknown sender'} — {LABEL_TEXT[u['classification']]}"
             for u in updates if u["classification"] in NOTIFY_LABELS]
    if lines:
        notify.send_telegram("📬 JobPilot email updates\n" + "\n".join(lines[:10])
                             + "\nConfirm them in JobPilot → Updates.")


def poll_email(reader=None, use_llm: bool = True) -> dict:
    s = settings()
    with pipeline_run("tracking") as run:
        run.stats["task"] = "email"
        if not (s.imap_user and s.imap_password):
            run.stats.update(skipped=True, reason="IMAP_USER / IMAP_PASSWORD not set")
        else:
            _intake(run, reader or _reader(), use_llm)
        with pool().connection() as conn:
            run.stats["snippets_cleared"] = _expire_snippets(conn, s.email_snippet_days)
    return run.result  # type: ignore[attr-defined]


def _intake(run, reader, use_llm: bool) -> None:
    s = settings()
    since = (datetime.now(UTC) - timedelta(days=s.email_lookback_days)).date()
    with pool().connection() as conn:
        known = _known_ids(conn, since)
        candidates = _candidates(conn)
    try:
        raws = reader.fetch(since, known, s.email_max_per_run)
    except EmailConfigError as exc:
        run.add_error(stage="imap", error=str(exc))
        run.stats.update(attempted=1, fetched=0)
        return

    stats = {"fetched": len(raws), "alerts": 0, "alert_jobs": 0, "jobs_inserted": 0,
             "updates": 0, "pending": 0, "matched": 0, "noise": 0}
    new_updates: list[dict] = []
    for raw in raws:
        try:
            msg = parse_email(raw)
            if msg.message_id in known:
                continue
            board = alert_board(msg)
            if board:
                jobs = [to_normalized(j, board) for j in extract_alert_jobs(msg, board)]
                counts = upsert_jobs(jobs) if jobs else {"inserted": 0}
                with pool().connection() as conn:
                    _insert_event(conn, msg, kind="job_alert", board=board, classification="job_alert",
                                  review_state="info", jobs_found=len(jobs))
                stats["alerts"] += 1
                stats["alert_jobs"] += len(jobs)
                stats["jobs_inserted"] += counts.get("inserted", 0)
                continue
            plan = plan_update(msg, candidates, use_llm)
            snippet = msg.snippet() if plan["classification"] != "noise" else None
            with pool().connection() as conn:
                created = _insert_event(conn, msg, kind="application_update", snippet=snippet, **plan)
            stats["updates"] += 1
            stats["noise"] += plan["classification"] == "noise"
            stats["matched"] += plan["job_id"] is not None
            if created and plan["review_state"] == "pending":
                stats["pending"] += 1
                new_updates.append(plan)
        except Exception as exc:  # one odd email must not stop the rest
            run.add_error(stage="message", error=f"{type(exc).__name__}: {exc}"[:300])
    stats["attempted"] = len(raws)
    run.stats.update(stats)
    if new_updates and s.email_notify:
        _telegram(new_updates)


def preview_email(limit: int = 20, use_llm: bool = False) -> list[dict]:
    """Dry run for tuning: what intake would do with the newest messages in
    the label. Reads the DB (for matching) but writes nothing."""
    s = settings()
    since = (datetime.now(UTC) - timedelta(days=s.email_lookback_days)).date()
    with pool().connection() as conn:
        candidates = _candidates(conn)
    out = []
    for raw in _reader().fetch(since, set(), limit):
        msg = parse_email(raw)
        board = alert_board(msg)
        if board:
            jobs = extract_alert_jobs(msg, board)
            out.append({"subject": msg.subject, "kind": "job_alert", "board": board,
                        "jobs": [{"title": j.title, "company": j.company, "location": j.location,
                                  "url": j.url} for j in jobs]})
        else:
            out.append({"subject": msg.subject, "kind": "application_update",
                        **plan_update(msg, candidates, use_llm)})
    return out
