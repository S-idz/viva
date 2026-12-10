"""viva-ai: the AI service behind Viva. The Node app keeps the screens and voice; this service does
auth, retrieval, grounded lessons and judging. Run: uv run uvicorn app.main:app --port 8000"""

import hmac
import json
import logging
from contextlib import asynccontextmanager
from typing import Literal
from uuid import UUID

from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request
from pydantic import BaseModel, EmailStr, Field

from . import auth, db, insights, judge, judge_graph
from .config import settings
from .lesson import make_lesson
from .retrieval import search_as

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")


@asynccontextmanager
async def lifespan(_app):
    yield
    await judge.close()
    await db.close()


app = FastAPI(title="viva-ai", version="2.0.0", lifespan=lifespan)


def internal(x_internal_token: str = Header(default="")) -> None:
    """Only the Node app may call this service. Fails closed: with no INTERNAL_TOKEN configured every call
    is refused, so a misconfigured deploy can never become an open relay for our LLM keys."""
    token = settings().internal_token
    if not token:
        raise HTTPException(503, "INTERNAL_TOKEN is not configured")
    if not hmac.compare_digest(token.encode(), x_internal_token.encode()):
        raise HTTPException(403, "forbidden")


api = Depends(internal)

# The 11 languages of server/i18n.js; the vivas.lang check constraint lists the same set.
Lang = Literal["en", "hi", "bn", "mr", "te", "ta", "gu", "kn", "ml", "or", "pa"]


class TeacherIn(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=72)
    turnstile: str | None = None


class JoinIn(BaseModel):
    code: str
    nickname: str
    pin: str
    turnstile: str | None = None


class ClassIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)


class RefreshIn(BaseModel):
    refresh_token: str


class SearchIn(BaseModel):
    query: str = Field(min_length=1, max_length=500)
    chapter: str
    k: int = Field(default=5, ge=1, le=20)


class LessonIn(BaseModel):
    chapter: str
    concept_id: str
    concept_name: str
    lang: Lang = "en"


class LabelIn(BaseModel):
    verdict: Literal["agree", "disagree"]
    note: str = Field(default="", max_length=300)


CHAPTER_RE = r"^[a-z_]{1,40}$"


class VivaIn(BaseModel):
    chapter: str
    lang: Lang
    concept_score: int = Field(ge=0, le=10)
    words_score: int = Field(ge=0, le=10)
    stuck_concept: str | None = None
    report: dict


@app.get("/health")
async def health():
    return {"ok": True, "judges": [p for p, _ in judge.providers()], "embed": settings().embed_provider}


@app.post("/auth/teacher/signup", dependencies=[api])
async def teacher_signup(body: TeacherIn, request: Request):
    await auth.verify_turnstile(body.turnstile, request.client.host if request.client else None)
    return await auth.teacher_signup(body.email, body.password)


@app.post("/auth/teacher/login", dependencies=[api])
async def teacher_login(body: TeacherIn):
    return await auth.teacher_login(body.email, body.password)


@app.post("/auth/student/join", dependencies=[api])
async def student_join(body: JoinIn, request: Request):
    await auth.verify_turnstile(body.turnstile, request.client.host if request.client else None)
    return await auth.student_join(body.code, body.nickname, body.pin)


@app.post("/auth/refresh", dependencies=[api])
async def refresh(body: RefreshIn):
    return await auth.refresh(body.refresh_token)


@app.get("/me", dependencies=[api])
async def me(claims: dict = Depends(auth.current_claims)):
    async with db.as_user(claims) as conn:
        if auth.is_teacher(claims):
            rows = await (await conn.execute("select id, name, code from public.classes order by created_at")).fetchall()
            return {"role": "teacher", "email": claims.get("email"), "classes": [{**r, "id": str(r["id"])} for r in rows]}
        st = await (await conn.execute("select id, nickname from public.students where auth_user_id = auth.uid()")).fetchone()
    if not st:
        raise HTTPException(401, "not linked to a class")
    return {"role": "student", "student_id": str(st["id"]), "nickname": st["nickname"]}


@app.post("/classes", dependencies=[api])
async def create_class(body: ClassIn, claims: dict = Depends(auth.current_claims)):
    return await auth.create_class(claims, body.name)


@app.post("/vivas", dependencies=[api])
async def save_viva(body: VivaIn, claims: dict = Depends(auth.current_claims)):
    async with db.as_user(claims) as conn:
        row = await (await conn.execute(
            "insert into public.vivas (student_id, chapter, lang, concept_score, words_score, stuck_concept, report) "
            "values (public.current_student_id(), %s, %s, %s, %s, %s, %s) returning id",
            (body.chapter, body.lang, body.concept_score, body.words_score, body.stuck_concept, json.dumps(body.report)))).fetchone()
        # Same transaction: a viva is never saved without its diagnoses, or the other way round.
        n = await insights.save_diagnoses(conn, row["id"], body.chapter, body.report)
    return {"id": str(row["id"]), "diagnoses": n}


@app.get("/vivas", dependencies=[api])
async def list_vivas(claims: dict = Depends(auth.current_claims)):
    """RLS decides what comes back: a student gets their own, a teacher gets their classes'."""
    async with db.as_user(claims) as conn:
        rows = await (await conn.execute(
            "select v.id, s.nickname, v.chapter, v.lang, v.concept_score, v.words_score, v.stuck_concept, v.created_at "
            "from public.vivas v join public.students s on s.id = v.student_id order by v.created_at desc limit 100")).fetchall()
    return [{**r, "id": str(r["id"])} for r in rows]


@app.get("/classes/{class_id}/heatmap", dependencies=[api])
async def class_heatmap(class_id: UUID, chapter: str = Query(pattern=CHAPTER_RE), claims: dict = Depends(auth.current_claims)):
    return await insights.heatmap(claims, str(class_id), chapter)


@app.get("/classes/{class_id}/diagnoses", dependencies=[api])
async def class_diagnoses(
    class_id: UUID,
    chapter: str = Query(pattern=CHAPTER_RE),
    misconception: str | None = Query(default=None, max_length=80),
    claims: dict = Depends(auth.current_claims),
):
    return await insights.list_diagnoses(claims, str(class_id), chapter, misconception)


@app.put("/diagnoses/{diagnosis_id}/label", dependencies=[api])
async def label_diagnosis(diagnosis_id: UUID, body: LabelIn, claims: dict = Depends(auth.current_claims)):
    return await insights.label(claims, str(diagnosis_id), body.verdict, body.note)


@app.post("/search", dependencies=[api])
async def search(body: SearchIn, claims: dict = Depends(auth.current_claims)):
    return await search_as(claims, body.query, body.chapter, body.k)


@app.post("/lesson", dependencies=[api])
async def lesson(body: LessonIn, claims: dict = Depends(auth.current_claims)):
    return await make_lesson(claims, body.chapter, body.concept_id, body.concept_name, body.lang)


@app.post("/judge", dependencies=[api])
async def judge_answer(body: judge.JudgeRequest):
    return await judge_graph.run(body)
