"""JobSpy discovery (read-only): Indeed primary, LinkedIn/Glassdoor best-effort.
Search queries come from user_profile_settings.search_queries:
    [{"role_family": "fullstack", "keywords": "full stack developer", "location": "Canada"}]
"""
from datetime import UTC, datetime

from ..db import pool
from ..runs import pipeline_run
from .base import NormalizedJob, upsert_jobs

PRIMARY_SITES = ["indeed"]
BEST_EFFORT_SITES = ["linkedin", "glassdoor"]


def _missing(value) -> bool:
    """None, NaN and NaT. JobSpy concatenates one DataFrame per job, so any
    field some jobs lack arrives as NaN — which is truthy, stringifies to
    "nan", and is not valid JSON (Postgres jsonb rejects it)."""
    if value is None:
        return True
    try:
        return bool(value != value)  # NaN/NaT are the only values != themselves
    except (TypeError, ValueError):
        return False


def _text(value) -> str:
    return "" if _missing(value) else str(value)


def _number(value) -> float | None:
    if _missing(value):
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def row_to_job(row: dict, query: dict) -> NormalizedJob | None:
    """One JobSpy result row -> NormalizedJob; None when it has no URL.
    Pure (no pandas import) so the NaN handling is unit-testable."""
    url = _text(row.get("job_url"))
    if not url:
        return None
    posted = None
    if not _missing(row.get("date_posted")):
        try:
            posted = datetime.fromisoformat(str(row["date_posted"]))
            if posted.tzinfo is None:
                posted = posted.replace(tzinfo=UTC)
        except ValueError:
            posted = None
    is_remote = row.get("is_remote")
    return NormalizedJob(
        source=_text(row.get("site")).lower() or "indeed",
        external_id=_text(row.get("id")) or url,
        url=url,
        title=_text(row.get("title")),
        location=_text(row.get("location")),
        description=_text(row.get("description")),
        posted_at=posted,
        raw={
            "company": _text(row.get("company")),
            "role_family": query.get("role_family", ""),
            "is_remote": False if _missing(is_remote) else bool(is_remote),
            "min_amount": _number(row.get("min_amount")),
            "max_amount": _number(row.get("max_amount")),
        },
    )


def _scrape(sites: list[str], query: dict, results_wanted: int) -> list[NormalizedJob]:
    # imported lazily: jobspy drags in pandas; keep worker cold-start fast
    from jobspy import scrape_jobs

    df = scrape_jobs(
        site_name=sites,
        search_term=query.get("keywords", ""),
        location=query.get("location", "Canada"),
        results_wanted=results_wanted,
        hours_old=72,
        country_indeed="canada",
    )
    jobs = (row_to_job(row, query) for row in df.to_dict(orient="records"))
    return [j for j in jobs if j is not None]


def poll_jobspy() -> dict:
    from ..config import settings

    if not settings().jobspy_enabled:
        # JOBSPY_ENABLED=false (VPS deploys): aggregators come from Apify instead
        with pipeline_run("sourcing") as run:
            run.stats.update(attempted=0, inserted=0, updated=0, skipped=True,
                             reason="JOBSPY_ENABLED=false")
        return run.result  # type: ignore[attr-defined]
    with pipeline_run("sourcing") as run:
        with pool().connection() as conn:
            row = conn.execute(
                "SELECT search_queries FROM user_profile_settings LIMIT 1"
            ).fetchone()
        queries = row[0] if row and row[0] else []
        run.stats.update(attempted=len(queries) or 1, inserted=0, updated=0)
        # no early return here: run.result only exists after the block exits
        if not queries:
            run.add_error(error="user_profile_settings.search_queries is empty — nothing to search")

        for query in queries:
            try:
                counts = upsert_jobs(_scrape(PRIMARY_SITES, query, results_wanted=100))
                run.stats["inserted"] += counts["inserted"]
                run.stats["updated"] += counts["updated"]
            except Exception as exc:
                run.add_error(sites="indeed", query=query.get("keywords"), error=str(exc))
            # best-effort scrapers: small quotas, failures logged but never fatal
            for site in BEST_EFFORT_SITES:
                try:
                    counts = upsert_jobs(_scrape([site], query, results_wanted=25))
                    run.stats["inserted"] += counts["inserted"]
                    run.stats["updated"] += counts["updated"]
                except Exception as exc:
                    run.add_error(sites=site, query=query.get("keywords"), error=str(exc))
    return run.result  # type: ignore[attr-defined]
