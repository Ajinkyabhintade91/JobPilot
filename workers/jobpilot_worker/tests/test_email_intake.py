"""Email intake: alert parsing, reply classification, job matching, the IMAP
reader and the task — all offline. Fixtures mirror the layout of real
LinkedIn / Indeed alert emails (2026-11) with made-up companies and ids."""
import imaplib
import json
from datetime import UTC, date, datetime
from email.message import EmailMessage

import pytest

from jobpilot_worker.email_intake import imap_reader, intake
from jobpilot_worker.email_intake.alerts import alert_board, extract_alert_jobs, to_normalized
from jobpilot_worker.email_intake.classify import classify_rules
from jobpilot_worker.email_intake.matching import match_job
from jobpilot_worker.email_intake.message import parse_email


def make_email(sender: str, subject: str, body: str, *, html: str | None = None,
               message_id: str = "<m1@example.test>", date_hdr: str = "Fri, 27 Nov 2026 14:42:25 +0000") -> bytes:
    msg = EmailMessage()
    msg["From"] = sender
    msg["To"] = "me@example.test"
    msg["Subject"] = subject
    msg["Date"] = date_hdr
    msg["Message-ID"] = message_id
    if body:
        msg.set_content(body)
    if html:
        if body:
            msg.add_alternative(html, subtype="html")
        else:
            msg.set_content(html, subtype="html")
    return msg.as_bytes()


LINKEDIN_ALERT = """Your job alert for Software Engineer in Canada
Junior Software Developer - Billing
Corvid Systems
Canada
Fast growing
View job: https://www.linkedin.com/comm/jobs/view/4400000001/?trackingId=abc%3D%3D&refId=x&trk=eml-email_job_alert_digest_01

---------------------------------------------------------

Java Full Stack Developer
Lumen Grid
Toronto, Ontario, Canada

This company is actively hiring
Apply with resume & profile
View job: https://www.linkedin.com/comm/jobs/view/4400000002/?trackingId=def&trk=eml

---------------------------------------------------------

See all jobs on LinkedIn: https://www.linkedin.com/comm/jobs/search-results/?keywords=Software+Engineer
Manage your job alerts: https://www.linkedin.com/comm/jobs/alerts?trk=eml
"""

INDEED_ALERT = """Indeed Job Alert
10 new software developer opportunities in Montréal, QC

Jobs 1-10 of 10 new jobs
See matching results on Indeed: https://ca.indeed.com/jobs?q=software+developer&l=Montr%C3%A9al

Back-End Developer (Node.js)
Maple Ledger - Montréal, QC
$70,000–$110,000 a year
Easily apply
Design, develop, and maintain high-performance, scalable APIs using Node.js and TypeScript for our platform…
1 day ago
https://ca.indeed.com/rc/clk/dl?jk=cb72438356056dbf&from=ja&qd=xyz&tk=1k8&alid=6437

Web Developer (WordPress)
Spruce Media - Canada
Easily apply
You'll build the landing pages and conversion tracking behind our clients' campaigns and analytics…
Just posted
https://ca.indeed.com/pagead/clk/dl?mo=r&ad=-6NYlbfkN0DqDEamhQaxOt9Ynwb3&rm=2

Manage job alerts: https://subscriptions.indeed.com?token=abc
"""

INDEED_MATCH = """Hi there,

It looks like your background could be a match for this job. Take a look if you're interested.

Web Developer
Harbour Analytics
Remote
Salary: From $43.30 an hour
Job type: Full-time
View job: https://cts.indeed.com/v3/H4sIAAAAAAAA_42Ry46iQBRA/opaque

Do you want to get more jobs like this?
No: https://cts.indeed.com/v3/H4sIAAAAno
Yes: https://cts.indeed.com/v3/H4sIAAAAyes
"""


# ---------------------------------------------------------------- alerts
def test_linkedin_alert_jobs_parse_with_clean_urls():
    msg = parse_email(make_email("LinkedIn Job Alerts <jobalerts-noreply@linkedin.com>",
                                 "Corvid Systems Junior Software Developer and 38 other jobs", LINKEDIN_ALERT))
    assert alert_board(msg) == "linkedin"
    jobs = extract_alert_jobs(msg, "linkedin")
    assert [(j.title, j.company, j.location) for j in jobs] == [
        ("Junior Software Developer - Billing", "Corvid Systems", "Canada"),
        # a blank line inside the block must not split it (real layout)
        ("Java Full Stack Developer", "Lumen Grid", "Toronto, Ontario, Canada"),
    ]
    assert jobs[0].url == "https://www.linkedin.com/jobs/view/4400000001"
    assert jobs[0].external_id == "4400000001"


def test_indeed_alert_organic_and_sponsored_links():
    msg = parse_email(make_email("Indeed <donotreply@jobalert.indeed.com>",
                                 "Back-End Developer (Node.js) at Maple Ledger and 9 more new jobs", INDEED_ALERT))
    assert alert_board(msg) == "indeed"
    organic, sponsored = extract_alert_jobs(msg, "indeed")
    assert (organic.title, organic.company, organic.location) == (
        "Back-End Developer (Node.js)", "Maple Ledger", "Montréal, QC")
    assert organic.url == "https://ca.indeed.com/viewjob?jk=cb72438356056dbf"
    assert organic.salary.startswith("$70,000")
    assert "Node.js and TypeScript" in organic.snippet
    assert organic.posted_at.date() == date(2026, 11, 26)
    # sponsored: no job id -> a stable search link, same in every email
    assert sponsored.company == "Spruce Media"
    assert sponsored.url.startswith("https://ca.indeed.com/jobs?q=Web+Developer+%28WordPress%29+Spruce+Media")
    assert "ad=" not in sponsored.url


def test_indeed_match_email_single_job():
    msg = parse_email(make_email("Indeed <donotreply@match.indeed.com>",
                                 "Web Developer @ Harbour Analytics", INDEED_MATCH))
    assert alert_board(msg) == "indeed"
    (job,) = extract_alert_jobs(msg, "indeed")
    assert (job.title, job.company, job.location) == ("Web Developer", "Harbour Analytics", "Remote")
    assert job.salary == "From $43.30 an hour"
    normalized = to_normalized(job, "indeed")
    assert normalized.source == "indeed"
    assert normalized.raw == {"company": "Harbour Analytics", "salary": "From $43.30 an hour",
                              "via": "email_alert"}
    assert "Indeed job-alert email" in normalized.description


def test_application_emails_from_boards_are_not_alerts():
    body = "Your application was sent to Corvid Systems.\nView job: https://www.linkedin.com/comm/jobs/view/4400000001/"
    msg = parse_email(make_email("LinkedIn <jobs-noreply@linkedin.com>",
                                 "Your application was sent to Corvid Systems", body))
    assert alert_board(msg) is None


def test_html_only_alert_falls_back_to_converted_text():
    html = ("<div>Data Engineer</div><div>Lumen Grid</div><div>Calgary, AB</div>"
            "<div>View job: https://www.linkedin.com/comm/jobs/view/4400000003/?trk=x</div>")
    msg = parse_email(make_email("LinkedIn <jobalerts-noreply@linkedin.com>", "Lumen Grid is hiring", "", html=html))
    (job,) = extract_alert_jobs(msg, alert_board(msg))
    assert (job.title, job.company, job.location) == ("Data Engineer", "Lumen Grid", "Calgary, AB")


# ---------------------------------------------------------------- classification
@pytest.mark.parametrize("subject,body,label", [
    ("Update on your application", "Thank you for applying. Unfortunately, we have decided to move forward "
     "with other candidates whose experience more closely matches the role.", "rejection"),
    ("Next steps", "We'd love to schedule a call with you. Please share your availability for an interview.",
     "interview"),
    ("Coding challenge", "Please complete the HackerRank assessment within 5 days.", "oa"),
    ("Offer", "We are pleased to offer you the position of Developer.", "offer"),
    ("Votre candidature", "Merci pour votre candidature. Malheureusement, nous avons retenu d'autres candidats.",
     "rejection"),
    ("Entrevue", "Nous aimerions planifier une entrevue avec vous. Quelles sont vos disponibilités?", "interview"),
    # the interview is only a possibility: an acknowledgement, not an invite
    ("We received your application", "Thank you for applying! If your profile matches, we will contact you "
     "to schedule an interview.", "received"),
    ("Weekly tips", "Five habits of productive engineers.", "noise"),
])
def test_classify_rules(subject, body, label):
    msg = parse_email(make_email("Talent <no-reply@acme.test>", subject, body))
    assert classify_rules(msg).label == label


# ---------------------------------------------------------------- matching
CANDIDATES = [
    {"id": "j1", "title": "Senior Full Stack Developer", "company": "Kestrel Pay", "status": "applied"},
    {"id": "j2", "title": "Data Engineer", "company": "Kestrel Pay", "status": "applied"},
    {"id": "j3", "title": "Backend Engineer", "company": "Corvid Systems", "status": "approved"},
]


def test_match_by_sender_name_and_title():
    msg = parse_email(make_email("Kestrel Pay Hiring Team <no-reply@us.greenhouse-mail.io>",
                                 "Your application for Senior Full Stack Developer", "Thanks for applying."))
    assert match_job(msg, CANDIDATES) == ("j1", "Kestrel Pay")


def test_match_by_sender_domain():
    msg = parse_email(make_email("Recruiting <jobs@corvidsystems.com>", "Next steps", "Hello!"))
    assert match_job(msg, CANDIDATES) == ("j3", "Corvid Systems")


def test_two_jobs_at_one_company_leaves_the_choice_to_the_user():
    msg = parse_email(make_email("Kestrel Pay <talent@kestrelpay.example>", "Update", "Unfortunately..."))
    assert match_job(msg, CANDIDATES) == (None, "Kestrel Pay")


def test_unrelated_email_matches_nothing():
    msg = parse_email(make_email("Weekly Digest <news@digest.test>", "Five tips", "Read more."))
    job_id, _ = match_job(msg, CANDIDATES)
    assert job_id is None


def test_plan_update_rules():
    rejection = parse_email(make_email("Corvid Systems <careers@corvidsystems.com>", "Your application",
                                       "We regret to inform you that the position has been filled."))
    plan = intake.plan_update(rejection, CANDIDATES, use_llm=False)
    assert plan["job_id"] == "j3" and plan["suggested_status"] == "rejected_by_them"
    assert plan["review_state"] == "pending"

    ack = parse_email(make_email("Kestrel Pay <talent@kestrelpay.example>",
                                 "Senior Full Stack Developer: we received your application", "Thanks for applying!"))
    plan = intake.plan_update(ack, CANDIDATES, use_llm=False)
    # j1 is already "applied": an acknowledgement changes nothing
    assert plan["classification"] == "received" and plan["review_state"] == "info"
    assert plan["suggested_status"] is None

    newsletter = parse_email(make_email("Digest <news@digest.test>", "Market update",
                                        "Unfortunately rates went up again."))
    plan = intake.plan_update(newsletter, CANDIDATES, use_llm=False)
    assert plan["job_id"] is None and plan["review_state"] == "info"


# ---------------------------------------------------------------- IMAP reader
class FakeImap:
    instances: list = []
    login_ok = True
    messages = {
        b"11": (b"<old@x>", make_email("A <a@x.test>", "old", "old", message_id="<old@x>")),
        b"12": (b"<new@x>", make_email("B <b@x.test>", "new", "new", message_id="<new@x>")),
    }

    def __init__(self, host, port, timeout=None):
        self.calls = []
        FakeImap.instances.append(self)

    def login(self, user, password):
        if not self.login_ok:
            raise imaplib.IMAP4.error("AUTHENTICATIONFAILED")

    def select(self, mailbox, readonly=False):
        self.calls.append(("select", mailbox, readonly))
        return ("OK", [b"2"])

    def uid(self, command, *args):
        self.calls.append(("uid", command) + args)
        if command == "SEARCH":
            return "OK", [b" ".join(self.messages)]
        spec = args[-1]
        if "HEADER.FIELDS" in spec:
            return "OK", [(b"%s (UID %s BODY[HEADER.FIELDS (MESSAGE-ID)] {20}" % (uid, uid),
                           b"Message-ID: " + mid + b"\r\n\r\n") for uid, (mid, _) in self.messages.items()]
        uid = args[0]
        return "OK", [(b"1 (UID %s BODY[] {9}" % uid, self.messages[uid][1]), b")"]

    def logout(self):
        pass


def test_reader_is_read_only_and_skips_known(monkeypatch):
    FakeImap.instances.clear()
    monkeypatch.setattr(imaplib, "IMAP4_SSL", FakeImap)
    reader = imap_reader.ImapReader("imap.test", 993, "me", "app-pass", "Jobs/JobPilot")
    raws = reader.fetch(date(2026, 11, 2), {"<old@x>"}, limit=50)

    assert len(raws) == 1 and b"<new@x>" in raws[0]
    calls = FakeImap.instances[0].calls
    assert ("select", '"Jobs/JobPilot"', True) in calls
    assert ("uid", "SEARCH", None, "SINCE", "02-Nov-2026") in calls
    fetch_specs = [c[-1] for c in calls if c[:2] == ("uid", "FETCH")]
    assert fetch_specs and all("PEEK" in s for s in fetch_specs)  # never marks mail read


def test_reader_login_failure_is_a_config_error(monkeypatch):
    monkeypatch.setattr(imaplib, "IMAP4_SSL", FakeImap)
    monkeypatch.setattr(FakeImap, "login_ok", False)
    with pytest.raises(imap_reader.EmailConfigError, match="app password"):
        imap_reader.ImapReader("imap.test", 993, "me", "bad", "JobPilot").fetch(date(2026, 11, 1), set(), 10)


# ---------------------------------------------------------------- the task
class _Cur:
    def __init__(self, rows=(), rowcount=0):
        self._rows, self.rowcount = list(rows), rowcount

    def fetchone(self):
        return self._rows[0] if self._rows else None

    def fetchall(self):
        return self._rows


class _DB:
    def __init__(self, candidates):
        self.events, self.candidates = [], candidates

    def connection(self):
        return self

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def execute(self, sql, params=None):
        s = " ".join(sql.split()).lower()
        if s.startswith("insert into pipeline_runs"):
            return _Cur([("run-1",)])
        if s.startswith("update pipeline_runs"):
            status, stats, error, run_id = params
            now = datetime.now(UTC)
            return _Cur([(run_id, "tracking", now, now, status, json.loads(stats), error)])
        if s.startswith("select gmail_message_id"):
            return _Cur([(e[0],) for e in self.events])
        if "from jobs j left join companies" in s:
            return _Cur([(c["id"], c["title"], c["company"], c["status"]) for c in self.candidates])
        if s.startswith("insert into email_events"):
            self.events.append(params)
            return _Cur([("event-id",)])
        if s.startswith("update email_events set snippet = null"):
            return _Cur(rowcount=0)
        raise AssertionError(f"unexpected sql: {s}")


class _Reader:
    def __init__(self, raws):
        self.raws = raws

    def fetch(self, since, known, limit):
        return self.raws


def _settings(monkeypatch, **overrides):
    from jobpilot_worker.config import Settings

    s = Settings(imap_user="me@example.test", imap_password="app-pass", **overrides)
    monkeypatch.setattr(intake, "settings", lambda: s)
    return s


def test_poll_email_end_to_end(monkeypatch):
    _settings(monkeypatch)
    db = _DB(CANDIDATES)
    sent, upserted = [], []
    monkeypatch.setattr(intake, "pool", lambda: db)
    monkeypatch.setattr("jobpilot_worker.runs.pool", lambda: db)
    monkeypatch.setattr(intake, "upsert_jobs", lambda jobs: upserted.extend(jobs) or {"inserted": len(jobs)})
    monkeypatch.setattr(intake.notify, "send_telegram", lambda text: sent.append(text) or {"ok": True})
    raws = [
        make_email("LinkedIn Job Alerts <jobalerts-noreply@linkedin.com>", "2 new jobs", LINKEDIN_ALERT,
                   message_id="<alert@x>"),
        make_email("Corvid Systems <careers@corvidsystems.com>", "Interview invitation",
                   "We would like to schedule a call. Please send your availability for an interview.",
                   message_id="<reply@x>"),
    ]
    result = intake.poll_email(reader=_Reader(raws), use_llm=False)

    assert result["status"] == "success"
    stats = result["stats"]
    assert (stats["alerts"], stats["alert_jobs"], stats["updates"], stats["pending"]) == (1, 2, 1, 1)
    assert {j.source for j in upserted} == {"linkedin"}
    alert_row, reply_row = db.events
    assert alert_row[1] == "job_alert" and alert_row[14] == 2 and alert_row[6] is None  # no snippet kept
    assert reply_row[1] == "application_update" and reply_row[10] == "j3" and reply_row[12] == "interview"
    assert reply_row[13] == "pending"
    assert sent and "Corvid Systems — interview invite" in sent[0]


def test_poll_email_without_credentials_is_skipped(monkeypatch):
    from jobpilot_worker.config import Settings

    monkeypatch.setattr(intake, "settings", lambda: Settings(imap_user="", imap_password=""))
    db = _DB([])
    monkeypatch.setattr(intake, "pool", lambda: db)
    monkeypatch.setattr("jobpilot_worker.runs.pool", lambda: db)
    result = intake.poll_email()
    assert result["status"] == "success" and result["stats"]["skipped"] is True
