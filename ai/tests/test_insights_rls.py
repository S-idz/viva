"""Diagnoses, teacher labels and the class heatmap against a local Supabase, with Row Level Security.
Skips without a running stack (CI sets REQUIRE_SUPABASE=1, so there it fails instead)."""

import json
import uuid

import pytest
from fastapi import HTTPException

from app import auth, db, insights
from tests.test_auth_rls import _UP

pytestmark = pytest.mark.skipif(not _UP, reason="local Supabase not running (`npx supabase start`)")

USED_UP = "elec.circuit.current_used_up"
THICK = "elec.res.thicker_more"


def _report(*items, novel=()):
    return {
        "misconceptions": [{"id": i, "concept": c, "status": s, "quote": q} for i, c, s, q in items],
        "novel": [{"concept": "circuit", "quote": q, "missing_idea": ""} for q in novel],
    }


async def _teacher():
    s = await auth.teacher_signup(f"t{uuid.uuid4().hex[:10]}@example.com", "correct-horse-1")
    return auth.verify_token(s["access_token"])


async def _join(code, nick):
    s = await auth.student_join(code, nick, "1234")
    return auth.verify_token(s["access_token"])


async def _viva(claims, report, chapter="electricity"):
    """Saves a viva and its diagnoses in one transaction, exactly like POST /vivas."""
    async with db.as_user(claims) as conn:
        row = await (
            await conn.execute(
                "insert into public.vivas (student_id, chapter, lang, concept_score, words_score, report) "
                "values (public.current_student_id(), %s, 'en', 5, 5, %s) returning id",
                (chapter, json.dumps(report)),
            )
        ).fetchone()
        await insights.save_diagnoses(conn, row["id"], chapter, report)
    return str(row["id"])


@pytest.fixture(autouse=True)
async def _fresh_pool():
    yield
    await db.close()


async def test_heatmap_counts_students_and_latest_status_wins():
    t = await _teacher()
    cls = await auth.create_class(t, "10A")
    a, b, c = [await _join(cls["code"], n) for n in ("asha", "bilal", "chitra")]
    await _viva(a, _report((USED_UP, "circuit", "confirmed", "kha leta hai"), (THICK, "resistance", "suspected", "mota")))
    await _viva(b, _report((USED_UP, "circuit", "confirmed", "kam aata hai"), novel=["battery mein bijli bhari"]))
    await _viva(c, _report())
    await _viva(a, _report((USED_UP, "circuit", "cleared", "")))  # Asha's later viva clears it

    h = await insights.heatmap(t, cls["id"], "electricity")
    rows = {r["misconception_id"]: r for r in h["rows"]}
    assert h["students_assessed"] == 3
    assert h["novel"] == 1
    assert (rows[USED_UP]["students_confirmed"], rows[USED_UP]["students_cleared"]) == (1, 1)
    assert rows[THICK]["students_suspected"] == 1
    assert h["rows"][0]["misconception_id"] == USED_UP  # most confirmed first


async def test_teacher_never_sees_another_class():
    t1, t2 = await _teacher(), await _teacher()
    c1 = await auth.create_class(t1, "10A")
    await auth.create_class(t2, "10B")
    a = await _join(c1["code"], "dev")
    await _viva(a, _report((USED_UP, "circuit", "confirmed", "x")))
    with pytest.raises(HTTPException) as e:
        await insights.heatmap(t2, c1["id"], "electricity")
    assert e.value.status_code == 404
    async with db.as_user(t2) as conn:
        assert (await (await conn.execute("select count(*)::int as n from public.diagnoses")).fetchone())["n"] == 0


async def test_students_cannot_use_teacher_views_or_forge_diagnoses():
    t = await _teacher()
    cls = await auth.create_class(t, "9C")
    a, b = await _join(cls["code"], "esha"), await _join(cls["code"], "farah")
    viva_b = await _viva(b, _report())
    with pytest.raises(HTTPException) as e:
        await insights.heatmap(a, cls["id"], "electricity")
    assert e.value.status_code == 403
    # Student A tries to attach a diagnosis to student B's viva.
    with pytest.raises(Exception, match="row-level security"):
        async with db.as_user(a) as conn:
            await insights.save_diagnoses(conn, viva_b, "electricity", _report((USED_UP, "circuit", "confirmed", "x")))


async def test_label_upsert_and_scope():
    t1, t2 = await _teacher(), await _teacher()
    cls = await auth.create_class(t1, "10D")
    a = await _join(cls["code"], "gita")
    await _viva(a, _report((USED_UP, "circuit", "confirmed", "kha leta hai")))
    [d] = await insights.list_diagnoses(t1, cls["id"], "electricity", USED_UP)
    assert (d["nickname"], d["quote"], d["label"]) == ("gita", "kha leta hai", None)

    assert (await insights.label(t1, d["id"], "agree", ""))["verdict"] == "agree"
    assert (await insights.label(t1, d["id"], "disagree", "she meant energy"))["verdict"] == "disagree"  # upsert
    [d] = await insights.list_diagnoses(t1, cls["id"], "electricity", None)
    assert d["label"] == "disagree"
    h = await insights.heatmap(t1, cls["id"], "electricity")
    assert (h["rows"][0]["agree"], h["rows"][0]["disagree"]) == (0, 1)

    with pytest.raises(HTTPException) as e:  # another teacher cannot label this class's diagnoses
        await insights.label(t2, d["id"], "agree", "")
    assert e.value.status_code == 404
    with pytest.raises(HTTPException) as e:  # nor can a student
        await insights.label(a, d["id"], "agree", "")
    assert e.value.status_code == 403
    with pytest.raises(HTTPException) as e:
        await insights.label(t1, str(uuid.uuid4()), "agree", "")
    assert e.value.status_code == 404
