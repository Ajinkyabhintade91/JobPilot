"""Raw RFC 822 bytes -> the few fields email intake needs."""
import email
import hashlib
import re
from dataclasses import dataclass
from datetime import UTC, datetime
from email import policy
from email.message import EmailMessage
from email.utils import getaddresses, parsedate_to_datetime

from ..sources.base import html_to_text

_WS = re.compile(r"\s+")


@dataclass
class ParsedEmail:
    message_id: str
    from_name: str
    from_address: str
    subject: str
    received_at: datetime | None
    text: str  # plain-text body; converted from HTML when there is no text part

    @property
    def from_domain(self) -> str:
        return self.from_address.rsplit("@", 1)[-1].lower() if "@" in self.from_address else ""

    def snippet(self, limit: int = 500) -> str:
        """Whitespace-collapsed start of the body, for the dashboard."""
        return _WS.sub(" ", self.text).strip()[:limit]


def _content(part: EmailMessage | None) -> str:
    if part is None:
        return ""
    try:
        return str(part.get_content())
    except (LookupError, ValueError, AssertionError):
        payload = part.get_payload(decode=True) or b""
        return payload.decode("utf-8", errors="replace")


def parse_email(raw: bytes) -> ParsedEmail:
    msg = email.message_from_bytes(raw, policy=policy.default)
    name, addr = (getaddresses([str(msg.get("From", ""))]) or [("", "")])[0]
    text = _content(msg.get_body(preferencelist=("plain",)))
    if not text.strip():
        text = html_to_text(_content(msg.get_body(preferencelist=("html",))))

    received = None
    if msg.get("Date"):
        try:
            received = parsedate_to_datetime(str(msg["Date"]))
        except (TypeError, ValueError):
            received = None
        if received is not None and received.tzinfo is None:
            received = received.replace(tzinfo=UTC)

    subject = _WS.sub(" ", str(msg.get("Subject", ""))).strip()
    message_id = str(msg.get("Message-ID", "")).strip()
    if not message_id:  # rare, but the id is our dedup key
        digest = hashlib.sha256(f"{addr}|{subject}|{msg.get('Date', '')}".encode()).hexdigest()[:32]
        message_id = f"<no-id-{digest}@jobpilot>"
    return ParsedEmail(
        message_id=message_id,
        from_name=name.strip(),
        from_address=addr.strip().lower(),
        subject=subject,
        received_at=received or datetime.now(UTC),
        text=text.replace("\r\n", "\n"),
    )
