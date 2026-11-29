"""Job-alert emails (LinkedIn, Indeed) -> NormalizedJob rows.

Parsed from the plain-text part, which both boards lay out as one block per
job. Layouts seen in real alerts (2026-11):

  LinkedIn  jobalerts-noreply@ / jobs-noreply@linkedin.com
      Title / Company / Location / [badges] / "View job: .../comm/jobs/view/<id>/?..."
      blocks split by a dashed rule; the first block opens with a header line
  Indeed    donotreply@jobalert.indeed.com
      Title / "Company - Location" / [salary] / [Easily apply] / snippet / age / link
      blocks split by a blank line; organic links carry jk=<id>, sponsored ones don't
  Indeed    donotreply@match.indeed.com (one recommended job)
      Title / Company / Location / details / "View job: <opaque cts.indeed.com link>"

Links are rebuilt without tracking parameters. A link with no stable job id
(sponsored or opaque) becomes an Indeed search for "title company", so the
same job seen in two emails still hashes to one row.
"""
import re
from dataclasses import dataclass
from datetime import datetime, timedelta
from urllib.parse import parse_qs, quote_plus, urlsplit

from ..sources.base import NormalizedJob
from .message import ParsedEmail

# Indeed links that name no country (match emails) open on this site
DEFAULT_INDEED_HOST = "ca.indeed.com"

LINKEDIN_JOB = re.compile(r"https?://(?:[a-z]{2,3}\.)?linkedin\.com/(?:comm/)?jobs/view/(\d{6,})", re.I)
INDEED_JOB = re.compile(
    r"https?://((?:[a-z]{2}\.)?indeed\.com)/(?:rc/clk|pagead/clk|viewjob|m/viewjob)[^\s<>\"]*", re.I)
INDEED_CTS = re.compile(r"https?://cts\.indeed\.com/\S+", re.I)
URL = re.compile(r"https?://\S+")
SEPARATOR = re.compile(r"^[-_=]{5,}$")
VIEW_JOB = re.compile(r"^(view job|voir l.offre|voir l.emploi)\b", re.I)

HEADER_LINE = re.compile(
    r"^(your job alert for|indeed job alert|jobs? \d+\s*-\s*\d+ of|\d+\+? new\b|"
    r"new jobs? (similar|match|for)|jobs? you may be interested|top job picks|"
    r"see (all|matching|more)|hi\b|hello\b|bonjour\b|it looks like)", re.I)
BADGE_LINE = re.compile(
    r"^(fast growing|this company is actively hiring|actively (hiring|recruiting)|"
    r"apply with resume.*|easy apply|easily apply|be an early applicant|promoted|"
    r"top applicant|urgently hiring|responsive employer|new|"
    r"\d+ (connections?|alumni|school alumni).*|(over )?\d+ applicants?)$", re.I)
SALARY = re.compile(r"(\$|€|£)\s?\d|\d[\d,.]*\s?k?\s?(an?|per) (hour|year|week|month)", re.I)
AGE = re.compile(r"^(just posted|today|posted today|(\d+)\+?\s+days?\s+ago|il y a (\d+) jours?)$", re.I)
DETAIL_PREFIX = re.compile(r"^(salary|job type|work setting|salaire|type d.emploi)\s*:\s*", re.I)

# subjects that mean "about an application you made", never an alert
APPLICATION_SUBJECT = re.compile(
    r"your application|application (was |has been )?(sent|submitted|received)|you applied|"
    r"update (on|from|about|regarding) your|viewed your application|candidature|"
    r"indeed application", re.I)

BOARD_NAMES = {"linkedin": "LinkedIn", "indeed": "Indeed"}


@dataclass
class AlertJob:
    url: str
    external_id: str
    title: str
    company: str = ""
    location: str = ""
    salary: str = ""
    snippet: str = ""
    posted_at: datetime | None = None


def alert_board(msg: ParsedEmail) -> str | None:
    """'linkedin' / 'indeed' when the email is a job alert, else None."""
    if APPLICATION_SUBJECT.search(msg.subject):
        return None
    domain = msg.from_domain
    if domain.endswith("linkedin.com") and LINKEDIN_JOB.search(msg.text):
        return "linkedin"
    if domain.endswith("indeed.com") and (INDEED_JOB.search(msg.text)
                                          or domain.startswith("match.")
                                          or domain.startswith("jobalert.")):
        return "indeed"
    return None


def _blocks(text: str, split_on_blank: bool):
    """LinkedIn separates jobs with a dashed rule and may leave a blank line
    inside a job; Indeed separates jobs with a blank line."""
    block: list[str] = []
    for raw in text.splitlines():
        line = raw.strip()
        if not line and not split_on_blank:
            continue
        if not line or SEPARATOR.match(line):
            if block:
                yield block
            block = []
            continue
        block.append(line)
    if block:
        yield block


def _job_link(line: str, board: str) -> tuple[str, str] | None:
    """(url, external_id) when the line carries a link to one job."""
    if board == "linkedin":
        m = LINKEDIN_JOB.search(line)
        if m:
            return f"https://www.linkedin.com/jobs/view/{m.group(1)}", m.group(1)
        return None
    m = INDEED_JOB.search(line)
    if m:
        host = m.group(1).lower()
        jk = parse_qs(urlsplit(m.group(0)).query).get("jk", [""])[0]
        if jk:
            return f"https://{host}/viewjob?jk={jk}", jk
        return f"search:{host}", ""  # sponsored: no stable id
    if INDEED_CTS.search(line) and VIEW_JOB.match(line):
        return f"search:{DEFAULT_INDEED_HOST}", ""
    return None


def _age(lines: list[str], received: datetime | None) -> datetime | None:
    for line in lines:
        m = AGE.match(line)
        if m and received is not None:
            days = m.group(2) or m.group(3)
            return received - timedelta(days=int(days)) if days else received
    return received


def _build(content: list[str], link: tuple[str, str], board: str, msg: ParsedEmail) -> AlertJob | None:
    lines = [l for l in content if not HEADER_LINE.match(l) and not BADGE_LINE.match(l)]
    if not lines:
        return None
    title = lines[0]
    rest = lines[1:]
    company = location = salary = snippet = ""

    if board == "indeed" and rest and " - " in rest[0] and not DETAIL_PREFIX.match(rest[0]):
        company, location = (part.strip() for part in rest[0].rsplit(" - ", 1))
        rest = rest[1:]
    else:
        if rest and not BADGE_LINE.match(rest[0]):
            company, rest = rest[0], rest[1:]
        if rest and not (BADGE_LINE.match(rest[0]) or DETAIL_PREFIX.match(rest[0])
                         or SALARY.search(rest[0]) or AGE.match(rest[0])):
            location, rest = rest[0], rest[1:]

    for line in rest:
        detail = DETAIL_PREFIX.sub("", line)
        if not salary and SALARY.search(line) and len(line) < 80:
            salary = detail
        elif (len(line) > 60 and not BADGE_LINE.match(line)
              and not AGE.match(line) and len(line) > len(snippet)):
            snippet = line

    url, external_id = link
    if url.startswith("search:"):
        host = url.split(":", 1)[1]
        url = f"https://{host}/jobs?q={quote_plus(f'{title} {company}'.strip())}"
        if location:
            url += f"&l={quote_plus(location)}"
        external_id = url
    return AlertJob(url=url, external_id=external_id, title=title[:300], company=company[:200],
                    location=location[:200], salary=salary[:120], snippet=snippet[:1000],
                    posted_at=_age(rest, msg.received_at))


def extract_alert_jobs(msg: ParsedEmail, board: str) -> list[AlertJob]:
    jobs: dict[str, AlertJob] = {}
    for block in _blocks(msg.text, split_on_blank=board != "linkedin"):
        content: list[str] = []
        for line in block:
            link = _job_link(line, board)
            if link is None:
                if not URL.search(line):
                    content.append(line)
                continue
            job = _build(content, link, board, msg)
            if job and job.url not in jobs:
                jobs[job.url] = job
            content = []
    return list(jobs.values())


def to_normalized(job: AlertJob, board: str) -> NormalizedJob:
    """Alert emails carry a snippet at most, so the description is a stub;
    when a board (Apify, JobSpy) later finds the same posting, upsert_jobs
    swaps in its full description."""
    where = f" in {job.location}" if job.location else ""
    stub = f"{job.title} at {job.company or 'an unnamed company'}{where}."
    description = "\n".join(p for p in (stub, job.snippet,
                                        f"(From a {BOARD_NAMES.get(board, board)} job-alert email.)") if p)
    return NormalizedJob(
        source=board,
        url=job.url,
        title=job.title,
        external_id=job.external_id,
        location=job.location,
        description=description,
        posted_at=job.posted_at,
        raw={"company": job.company or None, "salary": job.salary or None, "via": "email_alert"},
    )
