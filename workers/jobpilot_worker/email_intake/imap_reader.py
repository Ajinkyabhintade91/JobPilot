"""Read one Gmail label over IMAP — read-only, never marks mail as read.

Gmail exposes each label as an IMAP folder of the same name ("JobPilot",
or "Jobs/JobPilot" for a nested label). The folder is opened with EXAMINE
(readonly=True) and bodies are fetched with BODY.PEEK, so nothing in the
mailbox changes.
"""
import imaplib
import re
from datetime import date

_MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
_UID = re.compile(rb"UID (\d+)")
_MESSAGE_ID = re.compile(rb"^message-id:\s*(.+?)\s*$", re.I | re.M)


class EmailConfigError(RuntimeError):
    """Login failed or the label doesn't exist: a setup problem, not a bug."""


def imap_date(day: date) -> str:
    # IMAP wants English month names whatever the server locale
    return f"{day.day:02d}-{_MONTHS[day.month - 1]}-{day.year}"


def quote_mailbox(label: str) -> str:
    return '"' + label.replace("\\", "\\\\").replace('"', '\\"') + '"'


def _chunks(items: list, size: int):
    for i in range(0, len(items), size):
        yield items[i:i + size]


class ImapReader:
    def __init__(self, host: str, port: int, user: str, password: str, label: str):
        self.host, self.port, self.user, self.password, self.label = host, port, user, password, label

    def fetch(self, since: date, known_ids: set[str], limit: int) -> list[bytes]:
        """Raw messages in the label received since `since` whose Message-ID
        isn't in known_ids, newest last, at most `limit`."""
        try:
            conn = imaplib.IMAP4_SSL(self.host, self.port, timeout=60)
        except OSError as exc:
            raise EmailConfigError(f"cannot reach {self.host}:{self.port}: {exc}") from exc
        try:
            try:
                conn.login(self.user, self.password)
            except imaplib.IMAP4.error as exc:
                raise EmailConfigError(
                    "IMAP login failed — check IMAP_USER and that IMAP_PASSWORD is a Gmail "
                    "app password (not your normal password)") from exc
            typ, _ = conn.select(quote_mailbox(self.label), readonly=True)
            if typ != "OK":
                raise EmailConfigError(f"Gmail label '{self.label}' not found — create it, or set IMAP_LABEL")
            typ, data = conn.uid("SEARCH", None, "SINCE", imap_date(since))
            if typ != "OK":
                raise RuntimeError(f"IMAP search failed: {data!r}")
            uids = (data[0] or b"").split()
            new: list[bytes] = []
            for chunk in _chunks(uids, 100):
                typ, resp = conn.uid("FETCH", b",".join(chunk), "(BODY.PEEK[HEADER.FIELDS (MESSAGE-ID)])")
                if typ != "OK":
                    continue
                for part in resp:
                    if not isinstance(part, tuple):
                        continue
                    uid = _UID.search(part[0])
                    mid = _MESSAGE_ID.search(part[1] or b"")
                    message_id = mid.group(1).decode("utf-8", "replace").strip() if mid else ""
                    if uid and (not message_id or message_id not in known_ids):
                        new.append(uid.group(1))
            raws: list[bytes] = []
            for uid in new[-limit:]:
                typ, resp = conn.uid("FETCH", uid, "(BODY.PEEK[])")
                if typ == "OK":
                    raws.extend(part[1] for part in resp if isinstance(part, tuple) and part[1])
            return raws
        finally:
            try:
                conn.logout()
            except Exception:
                pass
