"""A short lesson on the student's stuck concept, written only from retrieved notes.

Grounding rules: the model sees only the retrieved chunks; it must cite the chunk ids it used; any
citation that wasn't retrieved is rejected. If retrieval finds nothing relevant, Viva refuses
("not in today's notes") instead of answering from the model's memory.
"""

import json

import httpx
from anthropic import AsyncAnthropic
from pydantic import BaseModel, ValidationError

from .config import settings
from .retrieval import search_as


class Lesson(BaseModel):
    lesson: str
    practice: list[str]
    sources: list[str]


SYSTEM = """You write a 2-minute spoken revision lesson for an Indian Class 10 student who got stuck on one science concept.
Use ONLY the numbered notes you are given. Do not add facts that are not in the notes.
{lang}
Return JSON: {{"lesson": "...", "practice": ["question 1", "question 2"], "sources": ["note ids you used"]}}
- lesson: at most 120 words, friendly, addressed to the student; if a note lists a common wrong idea, name it and correct it.
- practice: exactly 2 short questions the student can answer aloud, answerable from the notes.
- sources: the ids (in square brackets in the notes) that the lesson relies on."""

# Same languages as server/i18n.js. Each lesson is written in the language's own script.
LANG_NAMES = {
    "hi": "Hindi",
    "bn": "Bengali",
    "mr": "Marathi",
    "te": "Telugu",
    "ta": "Tamil",
    "gu": "Gujarati",
    "kn": "Kannada",
    "ml": "Malayalam",
    "or": "Odia",
    "pa": "Punjabi",
}
LANG = {"en": "Write in simple English."} | {
    code: f"Write in simple {name} in its own script; common English science words may stay in English. "
    "Use gender-neutral phrasing and address the student with the respectful form of 'you'."
    for code, name in LANG_NAMES.items()
}


async def _complete(system: str, user: str) -> str:
    s = settings()
    if s.anthropic_api_key:
        client = AsyncAnthropic(api_key=s.anthropic_api_key, timeout=20, max_retries=1)
        res = await client.messages.create(model=s.claude_model, max_tokens=900, system=system, messages=[{"role": "user", "content": user}])
        return next((b.text for b in res.content if b.type == "text"), "")
    async with httpx.AsyncClient(timeout=20) as client:
        r = await client.post(
            "https://api.groq.com/openai/v1/chat/completions",
            headers={"Authorization": f"Bearer {s.groq_api_key}"},
            json={
                "model": s.groq_model,
                "temperature": 0.2,
                "reasoning_effort": "low",
                "response_format": {"type": "json_object"},
                "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
            },
        )
    r.raise_for_status()
    return r.json()["choices"][0]["message"]["content"]


async def make_lesson(claims: dict, chapter: str, concept_id: str, concept_name: str, lang: str = "en") -> dict:
    hits = await search_as(claims, concept_name, chapter, k=6)
    # Keep the stuck concept's own notes; fall back to the top hits if the label search was loose.
    own = [h for h in hits if h["concept"] == concept_id]
    chunks = own or [h for h in hits if h["score"] >= settings().min_retrieval_score][:3]
    if not chunks:
        return {"refused": True, "reason": "This topic isn't in today's chapter notes yet."}
    notes = "\n\n".join(f"[{c['id']}] {c['content']}" for c in chunks)
    raw = await _complete(SYSTEM.format(lang=LANG.get(lang, LANG["en"])), f"Concept: {concept_name}\n\nNotes:\n{notes}")
    try:
        start, end = raw.find("{"), raw.rfind("}")
        lesson = Lesson.model_validate(json.loads(raw[start : end + 1]))
    except (ValueError, ValidationError):
        return {"refused": True, "reason": "Couldn't write a lesson from the notes; please try again."}
    allowed = {c["id"] for c in chunks}
    cited = [s for s in lesson.sources if s in allowed]
    if not cited:  # uncited text can't be shown as grounded
        return {"refused": True, "reason": "The lesson didn't cite the notes, so it wasn't shown."}
    return {
        "refused": False,
        "lesson": lesson.lesson,
        "practice": lesson.practice[:2],
        "sources": [{"id": c["id"], "kind": c["kind"], "concept": c["concept"]} for c in chunks if c["id"] in cited],
    }
