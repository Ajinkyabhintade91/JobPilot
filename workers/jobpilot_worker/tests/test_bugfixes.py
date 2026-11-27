"""Regression tests for the 2026-11 bug sweep (see docs/BUG_REPORT.md).
Each test names the bug ID it pins down. No live DB or LLM needed."""
import json
from datetime import UTC, datetime

import httpx
import pytest


# ---------------------------------------------------------------- fakes
class _Cursor:
    def __init__(self, row=None, rows=None, rowcount=0):
        self._row, self._rows, self.rowcount = row, rows or [], rowcount

    def fetchone(self):
        return self._row

    def fetchall(self):
        return self._rows


class _Conn:
    """Dispatches on SQL text; `handlers` is a list of (substring, fn(params))."""

    def __init__(self, handlers, log):
        self.handlers, self.log = handlers, log

    def execute(self, sql, params=None):
        s = " ".join(sql.split()).lower()
        self.log.append((s, params))
        if s.startswith("insert into pipeline_runs"):
            return _Cursor(("00000000-0000-0000-0000-000000000001",))
        if s.startswith("update pipeline_runs"):
            status, stats_json, error, run_id = params
            now = datetime.now(UTC)
            return _Cursor((run_id, "x", now, now, status, json.loads(stats_json), error))
        for needle, fn in self.handlers:
            if needle in s:
                return fn(params)
        raise AssertionError(f"unexpected sql in fake: {s}")

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


class _Pool:
    def __init__(self, handlers):
        self.log = []
        self.handlers = handlers

    def connection(self):
        return _Conn(self.handlers, self.log)


# ---------------------------------------------------------------- B1 jobspy NaN
def test_b1_jobspy_row_with_nan_fields_yields_clean_job():
    from jobpilot_worker.sources.jobspy_source import row_to_job

    nan = float("nan")
    row = {
        "job_url": "https://ca.indeed.com/viewjob?jk=abc",
        "title": "React Developer", "company": nan, "location": nan,
        "description": nan, "date_posted": nan, "site": "indeed",
        "id": "in-abc", "is_remote": nan, "min_amount": nan, "max_amount": 90000.0,
    }
    job = row_to_job(row, {"keywords": "react", "role_family": "frontend"})

    assert job is not None
    assert job.raw["company"] == ""            # was the string "nan"
    assert job.location == "" and job.description == ""
    assert job.posted_at is None
    assert job.raw["is_remote"] is False       # bool(nan) is True
    assert job.raw["min_amount"] is None
    assert job.raw["max_amount"] == 90000.0
    # must be valid JSON for a jsonb column: NaN is not JSON
    json.dumps(job.raw, allow_nan=False)


def test_b1_jobspy_row_without_url_is_skipped():
    from jobpilot_worker.sources.jobspy_source import row_to_job

    assert row_to_job({"job_url": float("nan"), "title": "x"}, {}) is None
    assert row_to_job({"job_url": "", "title": "x"}, {}) is None


# ---------------------------------------------------------------- B13 embed count
def test_b13_embed_rejects_short_response(monkeypatch):
    from jobpilot_worker import llm

    monkeypatch.setattr(llm, "_post", lambda *a, **k: {
        "data": [{"index": 0, "embedding": [0.0] * 1024}]})
    with pytest.raises(ValueError, match="2 inputs"):
        llm.embed(["a", "b"])


# ---------------------------------------------------------------- B19/B20 upsert hygiene
def test_b19_clean_text_strips_nul_bytes():
    from jobpilot_worker.sources.base import clean_text, raw_json

    assert clean_text("ab\x00c") == "abc"
    assert clean_text(None) == ""
    assert "\\u0000" not in raw_json({"note": "x\x00y"})


def test_b20_upsert_skips_jobs_without_url(monkeypatch):
    from jobpilot_worker.sources import base

    pool = _Pool([("insert into jobs", lambda p: _Cursor((True,)))])
    monkeypatch.setattr(base, "pool", lambda: pool)
    jobs = [base.NormalizedJob(source="lever", url="", title="no url"),
            base.NormalizedJob(source="lever", url="https://x/1", title="ok\x00")]
    counts = base.upsert_jobs(jobs)

    assert counts == {"inserted": 1, "updated": 0, "skipped": 1}
    inserted = [p for s, p in pool.log if s.startswith("insert into jobs")]
    assert len(inserted) == 1 and inserted[0][1] == "ok"


# ---------------------------------------------------------------- B2 profile refresh
def _profile_pool(master_cv, profile_source):
    return _Pool([
        ("from documents", lambda p: _Cursor(master_cv)),
        ("source_document_id from profile", lambda p: _Cursor(profile_source)),
    ])


def test_b2_extract_profile_skips_when_profile_built_from_active_cv(monkeypatch):
    from jobpilot_worker import profile, runs

    pool = _profile_pool(("doc-1", "master-cvs/cv.pdf"), ("doc-1",))
    monkeypatch.setattr(runs, "pool", lambda: pool)
    monkeypatch.setattr(profile, "pool", lambda: pool)
    monkeypatch.setattr(profile.llm, "chat", lambda *a, **k: pytest.fail("LLM must not run"))

    result = profile.extract_profile()

    assert result["status"] == "success"
    assert result["stats"]["skipped"] is True


def test_b2_extract_profile_keeps_existing_profile_when_no_cv_uploaded(monkeypatch):
    from jobpilot_worker import profile, runs

    pool = _profile_pool(None, (None,))
    monkeypatch.setattr(runs, "pool", lambda: pool)
    monkeypatch.setattr(profile, "pool", lambda: pool)

    result = profile.extract_profile()

    assert result["stats"]["skipped"] is True


def test_b2_extract_profile_still_fails_with_no_cv_and_no_profile(monkeypatch):
    from jobpilot_worker import profile, runs

    pool = _profile_pool(None, None)
    monkeypatch.setattr(runs, "pool", lambda: pool)
    monkeypatch.setattr(profile, "pool", lambda: pool)

    with pytest.raises(RuntimeError, match="no master CV"):
        profile.extract_profile()


# ---------------------------------------------------------------- B9 auto-approve
def test_b9_score_jobs_auto_approves_above_threshold(monkeypatch):
    from jobpilot_worker import runs, scoring

    pool = _Pool([
        ("from profile where is_active limit 1", lambda p: _Cursor((1,))),
        ("from user_profile_settings", lambda p: _Cursor(([], 80))),
        ("1 - (j.embedding", lambda p: _Cursor(rows=[])),
        ("set status = 'approved'", lambda p: _Cursor(rowcount=3)),
    ])
    monkeypatch.setattr(runs, "pool", lambda: pool)
    monkeypatch.setattr(scoring, "pool", lambda: pool)

    result = scoring.score_jobs()

    assert result["stats"]["auto_approved"] == 3
    approve = [p for s, p in pool.log if "set status = 'approved'" in s]
    assert approve == [(80,)]


def test_b9_score_jobs_does_nothing_when_threshold_unset(monkeypatch):
    from jobpilot_worker import runs, scoring

    pool = _Pool([
        ("from profile where is_active limit 1", lambda p: _Cursor((1,))),
        ("from user_profile_settings", lambda p: _Cursor(([], None))),
        ("1 - (j.embedding", lambda p: _Cursor(rows=[])),
    ])
    monkeypatch.setattr(runs, "pool", lambda: pool)
    monkeypatch.setattr(scoring, "pool", lambda: pool)

    result = scoring.score_jobs()

    assert result["stats"]["auto_approved"] == 0


# ---------------------------------------------------------------- B11 jobbank fetch
def test_b11_jobbank_fetches_with_timeout_and_user_agent(monkeypatch):
    from jobpilot_worker.sources import jobbank

    seen = {}
    rss = b"""<?xml version="1.0"?><rss version="2.0"><channel><title>t</title>
      <item><title>Developer</title><link>https://www.jobbank.gc.ca/jobsearch/jobposting/1</link>
      <pubDate>Mon, 02 Nov 2026 10:00:00 -0500</pubDate><description>Toronto (ON)</description></item>
      </channel></rss>"""

    def fake_get(url, headers=None, timeout=None, follow_redirects=None):
        seen.update(url=url, headers=headers, timeout=timeout)
        return httpx.Response(200, content=rss, request=httpx.Request("GET", url))

    monkeypatch.setattr(jobbank.httpx, "get", fake_get)
    jobs = jobbank._parse_feed("https://example.test/feed")

    assert seen["timeout"] and "User-Agent" in seen["headers"]
    assert len(jobs) == 1 and jobs[0].title == "Developer"


def test_b11_jobbank_raises_on_garbage_feed(monkeypatch):
    from jobpilot_worker.sources import jobbank

    monkeypatch.setattr(jobbank.httpx, "get", lambda url, **k: httpx.Response(
        200, content=b"<html>not a feed", request=httpx.Request("GET", url)))
    with pytest.raises(ValueError, match="not a readable feed"):
        jobbank._parse_feed("https://example.test/feed")


# ---------------------------------------------------------------- B21 notify
def test_b21_send_telegram_never_raises_on_non_json(monkeypatch):
    from jobpilot_worker import notify

    class _S:
        telegram_bot_token, telegram_chat_id = "t", "c"

    monkeypatch.setattr(notify, "settings", lambda: _S())
    monkeypatch.setattr(notify.httpx, "post", lambda *a, **k: httpx.Response(
        200, content=b"<html>proxy error</html>", request=httpx.Request("POST", "https://x")))

    assert notify.send_telegram("hi")["ok"] is False
