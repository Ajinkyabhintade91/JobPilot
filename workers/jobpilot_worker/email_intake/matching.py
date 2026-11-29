"""Which job is a reply about? Matched on the company name (sender name,
sender domain, subject, body) with the job title as a tie-breaker.

Only jobs you are pursuing are candidates, so a newsletter that mentions a
company you once saw in a feed doesn't attach itself to anything.
"""
import re

from rapidfuzz import fuzz

from ..dedup.normalize import norm_company, norm_title
from .message import ParsedEmail

# statuses a reply can be about (late replies to "no reply" jobs included)
CANDIDATE_STATUSES = ("staged", "approved", "applied", "interview", "oa", "offer", "no_reply", "ghosted")

# sender names that say nothing about the employer
_GENERIC_SENDER = re.compile(
    r"\b(no.?reply|noreply|do.?not.?reply|notifications?|recruit(ing|ment|er)?|talent( acquisition)?|"
    r"careers?|hiring( team)?|human resources|hr|jobs?|team|workday|greenhouse|lever|ashby|"
    r"smartrecruiters|icims|taleo|jobvite|bamboohr|workable|linkedin|indeed|via|at|the)\b", re.I)


def _words(text: str) -> str:
    return f" {norm_company(text)} "


def _domain_labels(domain: str) -> set[str]:
    return {label for label in domain.lower().split(".") if len(label) >= 3}


def company_guess(msg: ParsedEmail) -> str:
    """Best-effort employer name for display when no job matched."""
    name = _GENERIC_SENDER.sub(" ", msg.from_name)
    name = re.sub(r"[\s|,:\-]+", " ", name).strip()
    return name[:120]


def match_job(msg: ParsedEmail, candidates: list[dict]) -> tuple[str | None, str]:
    """candidates: dicts with id, title, company, status. Returns (job_id, company)."""
    subject, sender = _words(msg.subject), _words(msg.from_name)
    body = _words(msg.text[:4000])
    labels = _domain_labels(msg.from_domain)
    best: list[tuple[int, dict]] = []
    for job in candidates:
        company = norm_company(job.get("company") or "")
        if len(company) < 3:
            continue
        score = 0
        needle = f" {company} "
        if needle in subject or needle in sender:
            score += 3
        elif company.replace(" ", "") in labels:
            score += 3
        elif needle in body:
            score += 1
        if score == 0:
            continue
        title = norm_title(job.get("title") or "")
        if title and fuzz.token_set_ratio(title, norm_title(msg.subject)) >= 80:
            score += 2
        elif title and f" {title} " in f" {norm_title(msg.text[:4000])} ":
            score += 1
        best.append((score, job))
    if not best:
        return None, company_guess(msg)
    best.sort(key=lambda pair: pair[0], reverse=True)
    top_score, top = best[0]
    company = top.get("company") or company_guess(msg)
    if top_score < 3:
        return None, company_guess(msg)
    if len(best) > 1 and best[1][0] == top_score:
        return None, company  # two jobs at the same company: let the user pick
    return str(top["id"]), company
