"""What does a reply to an application say? interview / oa / offer /
rejection / received / noise.

Rules first (English and French, sentence by sentence), the local cheap-tier
model only for what the rules can't call. Conditional sentences are ignored
for the "good news" labels: an acknowledgement that says "if your profile
fits, we will contact you to schedule an interview" is not an invitation.

Nothing here changes a job's status: the result becomes a *suggestion* the
user confirms on the dashboard.
"""
import json
import re
from dataclasses import dataclass

from .. import llm
from .message import ParsedEmail

LABELS = ("interview", "oa", "offer", "rejection", "received", "noise")

# label -> jobs.status the user is asked to confirm
SUGGESTED_STATUS = {
    "interview": "interview",
    "oa": "oa",
    "offer": "offer",
    "rejection": "rejected_by_them",
    "received": "applied",
}

_I = re.IGNORECASE
OFFER = [re.compile(p, _I) for p in (
    r"pleased to (offer|extend)", r"offer of employment", r"\boffer letter\b",
    r"extend (you )?an offer", r"\bjob offer\b", r"offre d.emploi (officielle|formelle)",
    r"(heureux|heureuse|ravis?) de vous (offrir|proposer le poste)", r"lettre d.offre")]
REJECTION_STRONG = [re.compile(p, _I) for p in (
    r"not (be )?moving forward", r"move forward with other", r"(pursue|proceed) with other candidates",
    r"decided to (pursue|proceed with|move forward with) (other|another)", r"(have|has) not been selected",
    r"(were|was) not selected", r"no longer (under consideration|being considered)",
    r"position has (been|now been) filled", r"regret to inform", r"will not be (progressing|proceeding)",
    r"decided not to (proceed|move forward|progress)", r"not to proceed with your",
    r"other candidates whose (experience|qualifications|background)",
    r"ne (pas )?(donner suite|retenir) (à )?votre candidature", r"pas été retenue?",
    r"avons retenu (d.)?autres? candidat", r"ne sera pas retenue?", r"regrettons de vous informer")]
REJECTION_WEAK = [re.compile(p, _I) for p in (r"\bunfortunately\b", r"\bmalheureusement\b")]
OA = [re.compile(p, _I) for p in (
    r"\bassessment\b", r"coding (challenge|test|exercise|assignment)", r"technical (test|exercise|assignment)",
    r"hackerrank|codility|codesignal|testgorilla|hirevue|karat|coderpad|criteria corp|vervoe",
    r"take[- ]home", r"online test", r"\bévaluation (technique|en ligne)\b", r"test technique")]
INTERVIEW = [re.compile(p, _I) for p in (
    r"\binterview\b", r"phone screen", r"(schedule|book|set up) (a|an|your|some) (call|chat|time|meeting|conversation)",
    r"calendly\.com|goodtime\.io|cal\.com/", r"your availability", r"(speak|chat|meet) with you",
    r"\bentrevue\b", r"\bentretien\b", r"vos disponibilités")]
RECEIVED = [re.compile(p, _I) for p in (
    r"(received|receiving|receipt of) your application", r"thank(s| you) for (applying|your application|your interest)",
    r"application (has been|was|is) (submitted|sent|received|complete)", r"your application was sent",
    r"we(.ve| have) received", r"successfully (applied|submitted)",
    r"(bien )?reçu votre candidature", r"merci (d.avoir postulé|pour votre candidature|de votre intérêt)")]
# a sentence with one of these is about what *might* happen
CONDITIONAL = re.compile(
    r"\b(if|should|may|might|once|whether|in the event|selected for|shortlisted|"
    r"si|lorsque|dans le cas)\b", _I)
_SENTENCE = re.compile(r"(?<=[.!?])\s+|\n+")


@dataclass
class Classification:
    label: str
    confidence: float
    reason: str


def _hits(patterns, sentences, skip_conditional: bool) -> list[str]:
    found = []
    for sentence in sentences:
        if skip_conditional and CONDITIONAL.search(sentence):
            continue
        for p in patterns:
            m = p.search(sentence)
            if m:
                found.append(m.group(0))
    return found


def classify_rules(msg: ParsedEmail) -> Classification:
    text = f"{msg.subject}.\n{msg.text[:4000]}"
    sentences = [s for s in _SENTENCE.split(text) if s.strip()]
    if hit := _hits(OFFER, sentences, True):
        return Classification("offer", 0.85, hit[0])
    if hit := _hits(REJECTION_STRONG, sentences, False):
        return Classification("rejection", 0.9, hit[0])
    if hit := _hits(OA, sentences, True):
        return Classification("oa", 0.8, hit[0])
    if hit := _hits(INTERVIEW, sentences, True):
        return Classification("interview", 0.8, hit[0])
    if hit := _hits(REJECTION_WEAK, sentences, False):
        return Classification("rejection", 0.6, hit[0])
    if hit := _hits(RECEIVED, sentences, False):
        return Classification("received", 0.85, hit[0])
    return Classification("noise", 0.4, "no rule matched")


LLM_PROMPT = """You sort emails that may be replies to job applications.
Answer with JSON only, like {{"label": "rejection", "confidence": 0.8}}.
label is one of: interview (an invitation to talk or to schedule an interview),
oa (an online assessment, coding test or take-home), offer (a job offer),
rejection (they will not move forward), received (an acknowledgement that the
application arrived), noise (anything else: newsletters, marketing, job ads).

From: {sender}
Subject: {subject}
Body:
{body}"""


def classify_llm(msg: ParsedEmail) -> Classification | None:
    """Local cheap tier (Ollama) — email text never leaves the server."""
    prompt = LLM_PROMPT.format(sender=msg.from_name or msg.from_address,
                               subject=msg.subject, body=msg.snippet(2000))
    try:
        raw = llm.chat(prompt, tier="cheap", timeout=300, max_tokens=60)
    except Exception:
        return None
    m = re.search(r"\{.*?\}", raw, re.S)
    if not m:
        return None
    try:
        data = json.loads(m.group(0))
        label = str(data.get("label", "")).strip().lower()
        confidence = float(data.get("confidence", 0.5))
    except (ValueError, TypeError, AttributeError):
        return None
    if label not in LABELS:
        return None
    return Classification(label, max(0.0, min(confidence, 0.75)), "local model")


def classify(msg: ParsedEmail, use_llm: bool = True) -> Classification:
    result = classify_rules(msg)
    if result.confidence >= 0.7 or not use_llm:
        return result
    guess = classify_llm(msg)
    # the model may confirm, override, or fail (then keep the rule's answer)
    return guess or result
