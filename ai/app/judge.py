"""One model call that judges one spoken answer, returning a validated Pydantic verdict.

Ported from the Node examiner (server/examiner.js): same rubric, same JSON schema. The AI only
judges; the route through the concept graph is decided by code.
"""

import json
import re
from typing import Literal

import httpx
from anthropic import AsyncAnthropic
from pydantic import BaseModel, Field, ValidationError, field_validator

from .config import settings

Assessment = Literal["solid", "shaky", "missing", "dont_know", "off_topic", "unclear"]
PRAISE = re.compile(r"\b(sahi|galat|correct|wrong|right|great|excellent|perfect|shabash|badhiya|bahut achha|well done)\b", re.I)


class Judgement(BaseModel):
    heard_clearly: bool
    assessment: Assessment
    words_score: int = Field(ge=1, le=5)
    evidence: str = Field(max_length=240)
    ack: str
    readback_say: str = ""

    @field_validator("words_score", mode="before")
    @classmethod
    def clamp(cls, v):
        return min(5, max(1, round(float(v))))

    @field_validator("evidence", "ack", "readback_say", mode="before")
    @classmethod
    def tidy(cls, v):
        return " ".join(str(v or "").split())[:240]

    @field_validator("ack")
    @classmethod
    def neutral_ack(cls, v):
        # The examiner never hints whether an answer was right.
        return "Theek hai." if not v or PRAISE.search(v) or len(v.split()) > 8 else v


class Concept(BaseModel):
    id: str
    name: str
    core: str


class JudgeRequest(BaseModel):
    concept: Concept
    phase: Literal["explain", "apply"]
    question: str
    transcript: str = Field(max_length=4000)
    recent: list[dict] = []


SCHEMA = {
    "type": "object",
    "additionalProperties": False,
    "required": ["heard_clearly", "assessment", "words_score", "evidence", "ack", "readback_say"],
    "properties": {
        "heard_clearly": {"type": "boolean"},
        "assessment": {"type": "string", "enum": ["solid", "shaky", "missing", "dont_know", "off_topic", "unclear"]},
        "words_score": {"type": "integer"},
        "evidence": {"type": "string"},
        "ack": {"type": "string"},
        "readback_say": {"type": "string"},
    },
}

SYSTEM = """You are the examiner in "Viva", a spoken science viva for Indian Class 9-10 students.
Students answer by voice in Hindi, English or Hinglish code-mix. You receive a speech-to-text transcript, which can contain recognition errors.
Your only job on each turn is to JUDGE the student's latest answer to the question that was asked. You never teach, hint or give the answer during the viva.

Judge against the concept's "core" below. Rules:
- assessment:
  - "solid": the key idea is correct and complete enough for Class 10, even if the wording is informal or in Hindi.
  - "shaky": partly right, vague, or right words with a wrong or missing mechanism.
  - "missing": wrong, or only restates the question.
  - "dont_know": the student says they do not know (pata nahi, nahi pata, I don't know, yaad nahi).
  - "off_topic": talks about something unrelated to the question.
  - "unclear": the transcript is too garbled or too short to judge fairly.
- For an "apply" question, judge whether the student USED the concept to reason about the new situation. A memorised definition is not enough.
- heard_clearly: false only if the transcript looks like a recognition error (nonsense words, cut off mid-sentence). Then set assessment "unclear".
- words_score (1-5): how much the answer is in the student's OWN words. 1 = recited textbook lines or one keyword; 3 = mix; 5 = clearly their own explanation, with their own example or analogy. Judge expression, not correctness.
- evidence: one short English sentence on what the student said that drove your judgement. Quote a few words if useful.
- ack: a neutral spoken acknowledgement in simple Hinglish, at most 6 words, e.g. "Theek hai." or "Achha, samjha." Never say whether the answer was right. Never praise or correct.
- readback_say: only when heard_clearly is false: one Hinglish line that reads back what you heard and asks them to repeat, e.g. "Maine suna: '...'. Kya yahi kehna tha? Ek baar phir bolo." Otherwise "".
Write Hinglish in Latin script. Keep spoken text short; it is read aloud by a text-to-speech voice.
The transcript may be in Devanagari, Latin script or both; judge the meaning, not the script."""


def build_user(req: JudgeRequest) -> str:
    earlier = [f"{t.get('role')}: {str(t.get('text', ''))[:200]}" for t in req.recent[-2:]]
    parts = [
        f"Concept: {req.concept.name}",
        f"Core: {req.concept.core}",
        f"Type: {req.phase}",
        f"Question: {req.question}",
        ("Earlier turns:\n" + "\n".join(earlier)) if earlier else "",
        f'Answer transcript: """{req.transcript.strip()}"""',
    ]
    return "\n".join(p for p in parts if p)


def parse(text: str) -> Judgement | None:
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
    else:
        j.readback_say = ""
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


async def ask(provider: str, model: str, user: str, timeout: float) -> Judgement | None:
    s = settings()
    if provider == "groq":
        async with httpx.AsyncClient(timeout=timeout) as client:
            r = await client.post(
                "https://api.groq.com/openai/v1/chat/completions",
                headers={"Authorization": f"Bearer {s.groq_api_key}"},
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
        return parse(r.json()["choices"][0]["message"]["content"])
    client = AsyncAnthropic(api_key=s.anthropic_api_key, timeout=timeout, max_retries=0)
    res = await client.messages.create(
        model=model,
        max_tokens=400,
        system=[{"type": "text", "text": SYSTEM, "cache_control": {"type": "ephemeral"}}],
        messages=[{"role": "user", "content": user}],
        output_config={"format": {"type": "json_schema", "schema": SCHEMA}},
    )
    return parse(next((b.text for b in res.content if b.type == "text"), ""))
