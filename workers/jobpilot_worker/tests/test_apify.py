"""Apify sourcing: item mapping across real actor output shapes, the run
lifecycle (including aborting a runaway run), and the per-night run cap.
Field shapes mirror the sample outputs in each actor's README (2026-11)."""
import json
from datetime import UTC, datetime
from types import SimpleNamespace

import httpx
import pytest

from jobpilot_worker.sources import apify_source
from jobpilot_worker.sources.apify_source import ApifyClient, expand_template, map_item

INDEED_ITEM = {
    "key": "abc123", "url": "https://ca.indeed.com/viewjob?jk=abc123", "title": "React Developer",
    "jobUrl": "https://careers.example.test/react", "datePublished": "2026-11-25T10:00:00Z",
    "location": {"city": "Montréal", "admin1Code": "QC", "countryCode": "CA"},
    "employer": {"name": "Maple Ledger", "industry": "Fintech"},
    "description": {"text": "Build UIs with React.", "html": "<p>Build UIs with React.</p>"},
    "baseSalary": {"min": 80000, "max": 100000, "unitOfWork": "YEAR", "currencyCode": "CAD"},
}
LINKEDIN_ITEM = {
    "id": "4012345678", "url": "https://www.linkedin.com/jobs/view/4012345678",
    "title": "Backend Engineer", "location": "Toronto, Ontario, Canada", "companyName": "Corvid Systems",
    "description": "Plain-text description.", "descriptionHtml": "<p>Plain-text description.</p>",
    "postedDate": "2026-11-26", "salary": "",
}
GLASSDOOR_ITEM = {
    "id": 998877, "title": "Data Engineer", "url": "https://www.glassdoor.ca/job-listing/x",
    "ageInDays": 2, "employer": {"name": "Lumen Grid"},
    # shape seen in a live run (2026-11-28)
    "location": {"countryId": 3, "id": 2281069, "name": "Toronto", "type": "C"},
    "description": "<div>Build data <b>pipelines</b>.</div>",
}


def test_expand_template_fills_nested_placeholders():
    template = {"title": "{keywords}", "where": ["{location}", 3], "n": 5, "nested": {"q": "{keywords} jobs"}}
    out = expand_template(template, {"keywords": "react developer", "location": "Montreal"})
    assert out == {"title": "react developer", "where": ["Montreal", 3], "n": 5,
                   "nested": {"q": "react developer jobs"}}
    # missing location defaults to Canada
    assert expand_template("{location}", {"keywords": "x"}) == "Canada"
    # {city} is the part before the first comma (Glassdoor needs a bare city)
    assert expand_template("{city}", {"location": "Toronto, ON"}) == "Toronto"
    assert expand_template("{city}", {}) == "Canada"


def test_map_indeed_shape():
    job = map_item(INDEED_ITEM, "indeed", "Indeed (Canada)")
    assert job.source == "indeed"
    assert job.url == INDEED_ITEM["url"]
    assert job.raw["company"] == "Maple Ledger"
    assert job.location == "Montréal, QC, CA"
    assert job.description == "Build UIs with React."
    assert job.posted_at == datetime(2026, 11, 25, 10, tzinfo=UTC)
    assert job.external_id == "abc123"
    json.dumps(job.raw)  # salary object must stay JSON-serialisable


def test_map_linkedin_shape():
    job = map_item(LINKEDIN_ITEM, "linkedin")
    assert job.raw["company"] == "Corvid Systems"
    assert job.location == "Toronto, Ontario, Canada"
    assert job.description == "Plain-text description."
    assert job.posted_at.tzinfo is not None


def test_map_glassdoor_shape_strips_html_and_uses_age():
    job = map_item(GLASSDOOR_ITEM, "glassdoor")
    assert job.raw["company"] == "Lumen Grid"
    assert job.location == "Toronto"
    assert "pipelines" in job.description and "<b>" not in job.description
    assert (datetime.now(UTC) - job.posted_at).days == 2


def test_map_item_skips_unusable_and_normalises_label():
    assert map_item({"title": "No URL"}, "indeed") is None
    assert map_item({"url": "https://x.test/1"}, "indeed") is None
    assert map_item("not a dict", "indeed") is None
    assert map_item({"url": "https://x.test/1", "title": "T"}, "workday").source == "apify"


# ---------------------------------------------------------------- client
def _fake_api(monkeypatch, run_statuses, items):
    calls = []
    statuses = iter(run_statuses)

    def fake_request(method, url, headers=None, timeout=None, params=None, json=None):
        calls.append((method, url, params, json, headers))
        req = httpx.Request(method, url)
        if method == "POST" and url.endswith("/runs"):
            body = {"data": {"id": "run1", "status": next(statuses), "defaultDatasetId": "ds1"}}
        elif method == "GET" and "/actor-runs/" in url:
            body = {"data": {"id": "run1", "status": next(statuses), "defaultDatasetId": "ds1"}}
        elif "/abort" in url:
            body = {"data": {"id": "run1", "status": "ABORTED"}}
        elif "/datasets/" in url:
            return httpx.Response(200, json=items, request=req)
        else:
            raise AssertionError(url)
        return httpx.Response(200, json=body, request=req)

    monkeypatch.setattr(apify_source.httpx, "request", fake_request)
    return calls


def test_client_run_waits_then_reads_dataset_with_cost_caps(monkeypatch):
    calls = _fake_api(monkeypatch, ["RUNNING", "SUCCEEDED"], [INDEED_ITEM])
    client = ApifyClient("tok", "https://api.example.test", timeout_s=600)

    items = client.run("valig~indeed-jobs-scraper", {"title": "react"}, max_items=50, max_charge_usd=0.1)

    assert items == [INDEED_ITEM]
    method, url, params, body, headers = calls[0]
    assert url == "https://api.example.test/v2/acts/valig~indeed-jobs-scraper/runs"
    assert params["maxItems"] == 50 and params["maxTotalChargeUsd"] == 0.1
    assert body == {"title": "react"}
    assert headers["Authorization"] == "Bearer tok"


def test_client_aborts_runaway_run(monkeypatch):
    calls = _fake_api(monkeypatch, ["RUNNING", "RUNNING", "RUNNING"], [])
    clock = iter([0, 10_000, 10_000])
    monkeypatch.setattr(apify_source.time, "monotonic", lambda: next(clock))
    client = ApifyClient("tok", "https://api.example.test", timeout_s=60)

    with pytest.raises(TimeoutError, match="aborted"):
        client.run("a~b", {}, max_items=5, max_charge_usd=0.05)
    assert any("/abort" in c[1] for c in calls)


def test_client_failed_run_raises(monkeypatch):
    _fake_api(monkeypatch, ["FAILED"], [])
    client = ApifyClient("tok", "https://api.example.test", timeout_s=60)
    with pytest.raises(RuntimeError, match="FAILED"):
        client.run("a~b", {}, max_items=5, max_charge_usd=0.05)


# ---------------------------------------------------------------- task
class _Cursor:
    def __init__(self, row):
        self._row = row

    def fetchone(self):
        return self._row


class _Conn:
    def __init__(self, settings_row):
        self.settings_row = settings_row

    def execute(self, sql, params=None):
        s = " ".join(sql.split()).lower()
        if s.startswith("insert into pipeline_runs"):
            return _Cursor(("00000000-0000-0000-0000-000000000001",))
        if s.startswith("update pipeline_runs"):
            status, stats_json, error, run_id = params
            now = datetime.now(UTC)
            return _Cursor((run_id, "sourcing", now, now, status, json.loads(stats_json), error))
        if "from user_profile_settings" in s:
            return _Cursor(self.settings_row)
        raise AssertionError(s)

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


def _setup(monkeypatch, sources, queries, token="tok", max_runs=12):
    from jobpilot_worker import runs

    conn = _Conn((sources, queries))
    monkeypatch.setattr(runs, "pool", lambda: SimpleNamespace(connection=lambda: conn))
    monkeypatch.setattr(apify_source, "pool", lambda: SimpleNamespace(connection=lambda: conn))
    monkeypatch.setattr(apify_source, "settings", lambda: SimpleNamespace(
        apify_token=token, apify_base_url="https://api.example.test",
        apify_run_timeout_s=60, apify_max_runs=max_runs))
    upserted = []
    monkeypatch.setattr(apify_source, "upsert_jobs",
                        lambda jobs: upserted.extend(jobs) or {"inserted": len(jobs), "updated": 0, "skipped": 0})
    return upserted


class _FakeClient:
    def __init__(self, items):
        self.items, self.calls = items, []

    def run(self, actor, run_input, max_items, max_charge_usd):
        self.calls.append((actor, run_input))
        return self.items


def test_poll_apify_unconfigured_is_a_clean_skip(monkeypatch):
    _setup(monkeypatch, [], [{"keywords": "react"}])
    result = apify_source.poll_apify()
    assert result["status"] == "success" and result["stats"]["skipped"] is True


def test_poll_apify_without_token_reports_why(monkeypatch):
    _setup(monkeypatch, [apify_source.PRESETS["indeed"]], [{"keywords": "react"}], token="")
    result = apify_source.poll_apify()
    assert result["status"] == "partial"
    assert "APIFY_TOKEN" in result["stats"]["errors"][0]["error"]


def test_poll_apify_runs_each_source_per_query_and_caps_runs(monkeypatch):
    sources = [apify_source.PRESETS["indeed"], apify_source.PRESETS["linkedin"],
               {**apify_source.PRESETS["glassdoor"], "enabled": False}]
    queries = [{"keywords": "react developer", "location": "Montreal"}, {"keywords": "python"},
               {"keywords": ""}]
    upserted = _setup(monkeypatch, sources, queries, max_runs=3)
    client = _FakeClient([INDEED_ITEM, {"title": "no url"}])

    result = apify_source.poll_apify(client)

    # 2 enabled sources x 2 usable queries = 4 planned, capped to 3
    assert len(client.calls) == 3 and result["stats"]["capped_runs"] == 1
    assert client.calls[0] == ("valig~indeed-jobs-scraper", {
        "title": "react developer", "location": "Montreal", "country": "ca", "datePosted": "3", "limit": 50})
    assert result["stats"]["runs"] == 3 and result["stats"]["items"] == 6
    assert len(upserted) == 3  # the URL-less item is dropped each time
    assert result["status"] == "success"
