"""One model call that judges one spoken answer and diagnoses the misconception behind it.

The model judges and names; code validates and routes. Everything the model returns is checked here:
the misconception id must be one we offered (or "none"/"novel"), and the evidence quote must appear
word-for-word in the transcript. A verdict that fails a check is corrected, not trusted.
"""

import json
import logging
import re
from typing import Literal

import httpx
from anthropic import AsyncAnthropic
from pydantic import BaseModel, Field, ValidationError, field_validator

from . import diagnose
from .config import settings

log = logging.getLogger("viva.judge")

Assessment = Literal["solid", "shaky", "missing", "dont_know", "off_topic", "unclear"]
Confidence = Literal["low", "medium", "high"]
NONE, NOVEL = "none", "novel"
# Verdicts that are about the student's understanding; the others say nothing about a wrong idea.
SUBSTANTIVE = frozenset({"solid", "shaky", "missing"})


def _squash(v, limit: int) -> str:
    return " ".join(str(v or "").split())[:limit]


class Judgement(BaseModel):
    heard_clearly: bool
    assessment: Assessment
    words_score: int = Field(ge=1, le=5)
    evidence: str = Field(max_length=240)
    misconception_id: str = NONE
    evidence_quote: str = ""
    missing_idea: str = ""
    confidence: Confidence = "medium"

    @field_validator("words_score", mode="before")
    @classmethod
    def clamp(cls, v):
        return min(5, max(1, round(float(v))))

    @field_validator("evidence", mode="before")
    @classmethod
    def tidy_evidence(cls, v):
        return _squash(v, 240)

    @field_validator("evidence_quote", "missing_idea", mode="before")
    @classmethod
    def tidy_short(cls, v):
        return _squash(v, 200)

    @field_validator("misconception_id", mode="before")
    @classmethod
    def tidy_id(cls, v):
        return _squash(v, 80) or NONE


class Concept(BaseModel):
    id: str = Field(max_length=80)
    name: str = Field(max_length=200)
    core: str = Field(max_length=2000)


class Candidate(BaseModel):
    """One known wrong idea the student might hold, from the misconception bank."""

    id: str = Field(max_length=80)
    concept: str = Field(max_length=80)
    statement: str = Field(max_length=400)
    phrasings: list[str] = Field(default=[], max_length=8)


class JudgeRequest(BaseModel):
    concept: Concept
    phase: Literal["explain", "apply"]
    question: str = Field(max_length=1000)
    transcript: str = Field(max_length=4000)
    recent: list[dict] = Field(default=[], max_length=4)
    candidates: list[Candidate] = Field(default=[], max_length=60)


SCHEMA = {
    "type": "object",
    "additionalProperties": False,
    "required": [
        "heard_clearly",
        "assessment",
        "words_score",
        "evidence",
        "misconception_id",
        "evidence_quote",
        "missing_idea",
        "confidence",
    ],
    "properties": {
        "heard_clearly": {"type": "boolean"},
        "assessment": {"type": "string", "enum": ["solid", "shaky", "missing", "dont_know", "off_topic", "unclear"]},
        "words_score": {"type": "integer"},
        "evidence": {"type": "string"},
        "misconception_id": {"type": "string"},
        "evidence_quote": {"type": "string"},
        "missing_idea": {"type": "string"},
        "confidence": {"type": "string", "enum": ["low", "medium", "high"]},
    },
}

SYSTEM = """You are the examiner in "Viva", a spoken science viva for Indian Class 9-10 students.
Students answer by voice in English, Hindi or any Indian language, often code-mixed with English. You receive a speech-to-text transcript, which can contain recognition errors.
Your job on each turn: JUDGE the student's latest answer to the question asked, and DIAGNOSE the wrong idea behind it, if any. You never teach, hint or give the answer.

Judge against the concept's "core". Fields:
- assessment:
  - "solid": the key idea is correct and complete enough for Class 10, even if informal or not in English.
  - "shaky": partly right, vague, or right words with a wrong or missing mechanism.
  - "missing": wrong, or only restates the question.
  - "dont_know": the student says they do not know (pata nahi, nahi pata, I don't know, yaad nahi).
  - "off_topic": about something unrelated to the question.
  - "unclear": the transcript is too garbled or too short to judge fairly.
  For an "apply" question, judge whether the student USED the concept to reason about the new situation. A memorised definition is not enough.
- heard_clearly: false only if the transcript looks like a recognition error (nonsense words, cut off mid-sentence). Then assessment is "unclear".
- words_score (1-5): how much the answer is in the student's OWN words. 1 = recited textbook lines or one keyword; 3 = mix; 5 = clearly their own explanation, with their own example or analogy. Judge expression, not correctness.
- evidence: one short English sentence on what drove your judgement.
- misconception_id: you get a list of known wrong ideas, each with an id. If the student's words show one of them, give its exact id. If they show a clear wrong idea that is not listed, give "novel". Otherwise "none". Name a wrong idea only when the student's own words state it; never because it is common, and never because the student talks about the same topic correctly (saying a fuse has a LOW melting point is not the wrong idea that it should be high). A mostly correct answer can still show one. For dont_know, off_topic and unclear, always "none".
- evidence_quote: ONE continuous span copied from the transcript, character for character, same script, at most 15 words, no "..." and no added words, that shows the wrong idea, or the weakest part of the answer. "" if the answer is solid and shows no wrong idea.
- missing_idea: a short English phrase naming the part of the core the student did not say. "" if nothing important is missing.
- confidence: how sure you are of assessment AND misconception_id together. "low" if the answer could reasonably be read two ways.
The transcript may be in Devanagari, Latin script or both; judge the meaning, not the script."""


def build_user(req: JudgeRequest, candidates: list[Candidate] | None = None) -> str:
    earlier = [f"{t.get('role')}: {str(t.get('text', ''))[:200]}" for t in req.recent[-2:]]
    listed = "\n".join(f"- {c.id}: {c.statement}" for c in (candidates or []))
    parts = [
        f"Concept: {req.concept.name}",
        f"Core: {req.concept.core}",
        f"Type: {req.phase}",
        f"Question: {req.question}",
        ("Earlier turns:\n" + "\n".join(earlier)) if earlier else "",
        f"Known wrong ideas:\n{listed}" if listed else 'Known wrong ideas: (none listed; use "novel" or "none")',
        f'Answer transcript: """{req.transcript.strip()}"""',
    ]
    return "\n".join(p for p in parts if p)


def parse(text: str, req: JudgeRequest | None = None, offered: list[Candidate] | None = None) -> Judgement | None:
    """Parse and validate a model reply. With `req`, also enforce the diagnosis rules against what we
    actually offered and what the student actually said."""
    s = re.sub(r"```(?:json)?", "", text or "", flags=re.I)
    a, b = s.find("{"), s.rfind("}")
    if a < 0 or b <= a:
        return None
    try:
        j = Judgement.model_validate(json.loads(s[a : b + 1]))
    except (ValueError, ValidationError):
        return None
    if not j.heard_clearly or j.assessment == "unclear":
        j.heard_clearly, j.assessment = False, "unclear"
    if j.assessment not in SUBSTANTIVE:
        j.misconception_id, j.evidence_quote, j.missing_idea = NONE, "", ""
    if req is None:
        return j

    allowed = {c.id for c in (offered or [])} | {NONE, NOVEL}
    if j.misconception_id not in allowed:
        log.warning("judge named an id we did not offer: %r", j.misconception_id)
        j.misconception_id, j.confidence = NONE, "low"
    if j.evidence_quote and not diagnose.quote_in_transcript(j.evidence_quote, req.transcript):
        log.info("dropped a quote not found in the transcript")
        j.evidence_quote = ""
    if j.misconception_id != NONE and not j.evidence_quote:
        # A named wrong idea with nothing the student said to back it is a guess: flag it, don't act on it.
        j.confidence = "low"
    return j


def providers() -> list[tuple[str, str]]:
    """Available (provider, model) pairs: primary first, then an independent second opinion."""
    s = settings()
    out = []
    if s.groq_api_key:
        out.append(("groq", s.groq_model))
    if s.anthropic_api_key:
        out.append(("claude", s.claude_model))
    if s.groq_api_key and len(out) == 1:
        out.append(("groq", s.groq_second_model))
    return out


_http: httpx.AsyncClient | None = None


def _client() -> httpx.AsyncClient:
    """One pooled HTTP client for the process: no TLS handshake per judge call."""
    global _http
    if _http is None or _http.is_closed:
        _http = httpx.AsyncClient(timeout=httpx.Timeout(10.0, connect=3.0))
    return _http


async def close() -> None:
    if _http is not None and not _http.is_closed:
        await _http.aclose()


async def ask(provider: str, model: str, user: str, timeout: float) -> str:
    """One model call. Returns the raw reply text; the caller parses and validates it."""
    s = settings()
    if provider == "groq":
        r = await _client().post(
            "https://api.groq.com/openai/v1/chat/completions",
            headers={"Authorization": f"Bearer {s.groq_api_key}"},
            timeout=timeout,
            json={
                "model": model,
                "temperature": 0,
                "max_completion_tokens": 700,
                "reasoning_effort": "low",
                "response_format": {"type": "json_schema", "json_schema": {"name": "judgement", "strict": True, "schema": SCHEMA}},
                "messages": [{"role": "system", "content": SYSTEM}, {"role": "user", "content": user}],
            },
        )
        r.raise_for_status()
        return r.json()["choices"][0]["message"]["content"]
    client = AsyncAnthropic(api_key=s.anthropic_api_key, timeout=timeout, max_retries=0)
    res = await client.messages.create(
        model=model,
        max_tokens=500,
        system=[{"type": "text", "text": SYSTEM, "cache_control": {"type": "ephemeral"}}],
        messages=[{"role": "user", "content": user}],
        output_config={"format": {"type": "json_schema", "schema": SCHEMA}},
    )
    return next((b.text for b in res.content if b.type == "text"), "")
