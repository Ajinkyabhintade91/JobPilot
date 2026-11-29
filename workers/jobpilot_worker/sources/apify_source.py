"""Apify actors as a sourcing pipeline (read-only job search).

Each entry of user_profile_settings.apify_sources names an actor and an input
template; the template is run once per search query, with "{keywords}" and
"{location}" filled in. Actor outputs differ (Indeed nests the company and
description in objects, LinkedIn uses flat fields), so items are mapped by
looking for the common field names rather than one fixed schema.

Cost control: every run carries Apify's own maxItems / maxTotalChargeUsd caps,
the worker stops after APIFY_MAX_RUNS runs per night, and a run that outlives
APIFY_RUN_TIMEOUT_S is aborted so it stops billing.

Policy (README "design invariants"): public job search only. Never configure
an actor with your LinkedIn login or session cookies.
"""
import time
from datetime import UTC, datetime, timedelta

import httpx

from ..config import settings
from ..db import pool
from ..runs import pipeline_run
from .base import NormalizedJob, html_to_text, upsert_jobs

# what an Apify source may be labelled as in jobs.source (0006 CHECK)
ALLOWED_LABELS = ("indeed", "linkedin", "glassdoor", "apify")
TERMINAL = {"SUCCEEDED", "FAILED", "TIMED-OUT", "ABORTED"}

# Ready-made configs shown on the dashboard. Input fields verified against
# each actor's published input schema (2026-11).
PRESETS = {
    "indeed": {
        "name": "Indeed (Canada)", "actor": "valig~indeed-jobs-scraper", "label": "indeed",
        "enabled": True, "max_items": 50, "max_charge_usd": 0.10,
        "input": {"title": "{keywords}", "location": "{location}", "country": "ca",
                  "datePosted": "3", "limit": 50},
    },
    "linkedin": {
        "name": "LinkedIn public search", "actor": "valig~linkedin-jobs-scraper", "label": "linkedin",
        "enabled": True, "max_items": 25, "max_charge_usd": 0.10,
        "input": {"keywords": "{keywords}", "location": "{location}",
                  "datePosted": "r86400", "limit": 25},
    },
    "glassdoor": {
        "name": "Glassdoor", "actor": "valig~glassdoor-jobs-scraper", "label": "glassdoor",
        "enabled": True, "max_items": 25, "max_charge_usd": 0.10,
        # Glassdoor resolves a bare city name; "Toronto, ON" returns nothing
        "input": {"keywords": "{keywords}", "location": "{city}", "daysOld": 3, "limit": 25},
    },
}


# ---------------------------------------------------------------- pure helpers
def expand_template(template, query: dict):
    """Deep-copies an input template, filling {keywords}, {location} and {city}
    ({city} is the location up to its first comma: "Toronto, ON" -> "Toronto")."""
    if isinstance(template, dict):
        return {k: expand_template(v, query) for k, v in template.items()}
    if isinstance(template, list):
        return [expand_template(v, query) for v in template]
    if isinstance(template, str):
        location = str(query.get("location") or "Canada")
        return (template.replace("{keywords}", str(query.get("keywords") or ""))
                        .replace("{location}", location)
                        .replace("{city}", location.split(",")[0].strip() or location))
    return template


def _first(item: dict, *keys):
    for key in keys:
        value = item.get(key)
        if value not in (None, "", [], {}):
            return value
    return None


def _name(value) -> str:
    """A company/employer may be a string or an object with a name."""
    if isinstance(value, dict):
        return str(value.get("name") or value.get("companyName") or "").strip()
    return str(value or "").strip()


def _location(value) -> str:
    if isinstance(value, str):
        return value.strip()
    if isinstance(value, list):
        return ", ".join(_location(v) for v in value if v)[:200]
    if isinstance(value, dict):
        if value.get("formattedAddressShort") or value.get("formatted"):
            return str(value.get("formattedAddressShort") or value.get("formatted"))
        parts = [value.get("city") or value.get("name"), value.get("admin1Code") or value.get("region") or value.get("state"),
                 value.get("countryCode") or value.get("country")]
        return ", ".join(str(p) for p in parts if p)
    return ""


def _description(item: dict) -> str:
    desc = item.get("description")
    if isinstance(desc, dict):
        return str(desc.get("text") or html_to_text(desc.get("html") or ""))
    if isinstance(desc, str) and desc.strip():
        return html_to_text(desc) if "<" in desc and ">" in desc else desc
    html = _first(item, "descriptionHtml", "jobDescriptionHtml")
    if html:
        return html_to_text(str(html))
    return str(_first(item, "descriptionText", "jobDescription", "briefDescription", "snippet") or "")


def _posted(item: dict) -> datetime | None:
    raw = _first(item, "datePublished", "postedDate", "datePosted", "postedAt",
                 "publishedAt", "postingDate", "date")
    if isinstance(raw, (int, float)):  # epoch seconds or milliseconds
        return datetime.fromtimestamp(raw / 1000 if raw > 10**11 else raw, tz=UTC)
    if isinstance(raw, str):
        try:
            parsed = datetime.fromisoformat(raw.replace("Z", "+00:00"))
            return parsed if parsed.tzinfo else parsed.replace(tzinfo=UTC)
        except ValueError:
            pass
    age = item.get("ageInDays")
    if isinstance(age, (int, float)):
        return datetime.now(UTC) - timedelta(days=age)
    return None


def map_item(item: dict, label: str, source_name: str = "") -> NormalizedJob | None:
    """One actor dataset item -> NormalizedJob; None if it has no URL or title."""
    if not isinstance(item, dict):
        return None
    url = str(_first(item, "url", "jobUrl", "link", "applyUrl", "seoUrl", "job_url") or "").strip()
    title = str(_first(item, "title", "positionName", "jobTitle", "position") or "").strip()
    if not url or not title:
        return None
    company = _name(_first(item, "companyName", "company", "employer", "organization",
                           "hiringOrganization"))
    salary = _first(item, "salary", "baseSalary", "pay", "salaryText")
    return NormalizedJob(
        source=label if label in ALLOWED_LABELS else "apify",
        external_id=str(_first(item, "id", "key", "jobId", "jobKey") or url),
        url=url,
        title=title,
        location=_location(_first(item, "location", "jobLocation", "place", "city")),
        description=_description(item),
        posted_at=_posted(item),
        raw={"company": company, "apify_source": source_name, "salary": salary},
    )


# ---------------------------------------------------------------- API client
class ApifyClient:
    """Start a run, wait for it (aborting at our deadline), read its dataset."""

    def __init__(self, token: str, base_url: str, timeout_s: int):
        self.base = base_url.rstrip("/")
        self.headers = {"Authorization": f"Bearer {token}"}
        self.timeout_s = timeout_s

    def _call(self, method: str, path: str, **kw):
        resp = httpx.request(method, f"{self.base}{path}", headers=self.headers, timeout=90, **kw)
        resp.raise_for_status()
        return resp.json()

    def run(self, actor: str, run_input: dict, max_items: int, max_charge_usd: float) -> list[dict]:
        params = {"timeout": self.timeout_s, "maxItems": max_items,
                  "maxTotalChargeUsd": max_charge_usd, "waitForFinish": 60}
        data = self._call("POST", f"/v2/acts/{actor}/runs", params=params, json=run_input)["data"]
        deadline = time.monotonic() + self.timeout_s + 60
        while data.get("status") not in TERMINAL:
            if time.monotonic() > deadline:
                self._call("POST", f"/v2/actor-runs/{data['id']}/abort")
                raise TimeoutError(f"run {data['id']} exceeded {self.timeout_s}s and was aborted")
            data = self._call("GET", f"/v2/actor-runs/{data['id']}", params={"waitForFinish": 60})["data"]
        if data["status"] in ("FAILED", "ABORTED"):
            raise RuntimeError(f"actor run {data['id']} ended {data['status']}")
        # TIMED-OUT runs still keep what they scraped — use it
        items = self._call("GET", f"/v2/datasets/{data['defaultDatasetId']}/items",
                           params={"clean": "true", "format": "json", "limit": max_items})
        return items if isinstance(items, list) else []


# ---------------------------------------------------------------- task
def _load_config() -> tuple[list[dict], list[dict]]:
    with pool().connection() as conn:
        row = conn.execute(
            "SELECT apify_sources, search_queries FROM user_profile_settings LIMIT 1"
        ).fetchone()
    sources = [s for s in ((row and row[0]) or []) if isinstance(s, dict) and s.get("enabled", True)]
    queries = [q for q in ((row and row[1]) or []) if isinstance(q, dict) and q.get("keywords")]
    return sources, queries


def poll_apify(client: ApifyClient | None = None) -> dict:
    with pipeline_run("sourcing") as run:
        sources, queries = _load_config()
        run.stats.update(attempted=0, runs=0, items=0, inserted=0, updated=0)
        s = settings()
        if not sources:
            run.stats.update(skipped=True, reason="no Apify sources configured")
        elif not s.apify_token:
            run.stats["attempted"] = 1
            run.add_error(error="Apify sources are configured but APIFY_TOKEN is not set")
        elif not queries:
            run.stats["attempted"] = 1
            run.add_error(error="user_profile_settings.search_queries is empty - nothing to search")
        else:
            client = client or ApifyClient(s.apify_token, s.apify_base_url, s.apify_run_timeout_s)
            plan = [(src, q) for src in sources for q in queries]
            if len(plan) > s.apify_max_runs:
                run.stats["capped_runs"] = len(plan) - s.apify_max_runs
                plan = plan[: s.apify_max_runs]
            run.stats["attempted"] = len(plan)
            for src, query in plan:
                name = src.get("name") or src.get("actor", "?")
                try:
                    items = client.run(
                        src["actor"], expand_template(src.get("input") or {}, query),
                        max_items=int(src.get("max_items") or 50),
                        max_charge_usd=float(src.get("max_charge_usd") or 0.10),
                    )
                    jobs = [j for j in (map_item(i, src.get("label", "apify"), name) for i in items) if j]
                    counts = upsert_jobs(jobs)
                    run.stats["runs"] += 1
                    run.stats["items"] += len(items)
                    run.stats["inserted"] += counts["inserted"]
                    run.stats["updated"] += counts["updated"]
                except Exception as exc:  # noqa: BLE001 - one actor failing never stops the rest
                    run.add_error(source=name, query=query.get("keywords"), error=str(exc)[:300])
    return run.result  # type: ignore[attr-defined]
