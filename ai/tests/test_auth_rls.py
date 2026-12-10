"""Integration tests against a local Supabase (`npx supabase start`): sign-up, class join, PIN lockout,
and Row Level Security. Skipped when the local stack isn't running, unless REQUIRE_SUPABASE=1 (CI sets
it, so a stack that failed to start fails the build instead of silently skipping the security tests)."""

import os
import uuid

import httpx
import pytest
from fastapi import HTTPException

from app import auth, db
from app.config import settings


def _supabase_up() -> bool:
    """True only when a key is set AND the stack answers; a configured-but-stopped stack skips, not fails."""
    s = settings()
    if not s.supabase_anon_key:
        return False
    try:
        return httpx.get(f"{s.supabase_url}/auth/v1/health", headers={"apikey": s.supabase_anon_key}, timeout=2).is_success
    except httpx.HTTPError:
        return False


_UP = _supabase_up()
if not _UP and os.environ.get("REQUIRE_SUPABASE") == "1":
    raise RuntimeError("REQUIRE_SUPABASE=1 but local Supabase is not reachable: RLS tests cannot run")
pytestmark = pytest.mark.skipif(not _UP, reason="local Supabase not running (`npx supabase start`)")


async def _teacher():
    email = f"t{uuid.uuid4().hex[:10]}@example.com"
    s = await auth.teacher_signup(email, "correct-horse-1")
    return auth.verify_token(s["access_token"])


async def _join(code, nick, pin="1234"):
    s = await auth.student_join(code, nick, pin)
    return auth.verify_token(s["access_token"]), s["student_id"]


async def _save_viva(claims, chapter="electricity"):
    async with db.as_user(claims) as conn:
        await conn.execute(
            "insert into public.vivas (student_id, chapter, lang, concept_score, words_score, report) "
            "values (public.current_student_id(), %s, 'en', 5, 5, '{}')", (chapter,))


async def _count_vivas(claims):
    async with db.as_user(claims) as conn:
        return (await (await conn.execute("select count(*) as n from public.vivas")).fetchone())["n"]


@pytest.fixture(autouse=True)
async def _fresh_pool():
    yield
    await db.close()


async def test_student_sees_only_own_vivas_and_teacher_only_own_class():
    t1, t2 = await _teacher(), await _teacher()
    c1 = await auth.create_class(t1, "10A")
    c2 = await auth.create_class(t2, "10B")
    a, _ = await _join(c1["code"], "asha")
    b, _ = await _join(c1["code"], "bilal")
    c, _ = await _join(c2["code"], "chitra")
    await _save_viva(a)
    await _save_viva(a, "photosynthesis")
    await _save_viva(b)
    await _save_viva(c)

    assert await _count_vivas(a) == 2  # student A: own two only
    assert await _count_vivas(b) == 1
    assert await _count_vivas(t1) == 3  # teacher 1: class 10A only
    assert await _count_vivas(t2) == 1  # teacher 2: never sees 10A


async def test_student_cannot_save_viva_for_someone_else():
    t = await _teacher()
    cls = await auth.create_class(t, "9C")
    a, _ = await _join(cls["code"], "dev")
    _, b_id = await _join(cls["code"], "esha")
    with pytest.raises(Exception, match="row-level security"):
        async with db.as_user(a) as conn:
            await conn.execute(
                "insert into public.vivas (student_id, chapter, lang, concept_score, words_score, report) values (%s, 'x', 'en', 1, 1, '{}')",
                (b_id,))


async def test_student_cannot_read_pin_hashes_or_create_classes():
    t = await _teacher()
    cls = await auth.create_class(t, "9D")
    a, _ = await _join(cls["code"], "farah")
    async with db.as_user(a) as conn:
        assert (await (await conn.execute("select count(*) as n from public.student_secrets")).fetchone())["n"] == 0
    with pytest.raises(HTTPException):
        await auth.create_class(a, "sneaky")


async def test_wrong_pin_locks_after_five_tries():
    t = await _teacher()
    cls = await auth.create_class(t, "10E")
    await _join(cls["code"], "gita", "4321")
    for _ in range(4):
        with pytest.raises(HTTPException) as e:
            await auth.student_join(cls["code"], "gita", "0000")
        assert e.value.status_code == 401
    with pytest.raises(HTTPException):
        await auth.student_join(cls["code"], "gita", "0000")  # 5th wrong: locks
    with pytest.raises(HTTPException) as e:
        await auth.student_join(cls["code"], "gita", "4321")  # even the right PIN waits out the lock
    assert e.value.status_code == 429


async def test_rejoin_with_right_pin_moves_session_to_new_device():
    t = await _teacher()
    cls = await auth.create_class(t, "10F")
    old, sid = await _join(cls["code"], "hari", "1111")
    await _save_viva(old)
    new, sid2 = await _join(cls["code"], "Hari", "1111")  # nickname match is case-insensitive
    assert sid == sid2
    assert await _count_vivas(new) == 1
    assert await _count_vivas(old) == 0  # the old device's session no longer maps to the student


async def test_bad_token_rejected():
    with pytest.raises(HTTPException) as e:
        auth.verify_token("not.a.jwt")
    assert e.value.status_code == 401


async def test_jwks_endpoint_reachable():
    async with httpx.AsyncClient() as client:
        r = await client.get(f"{settings().supabase_url}/auth/v1/.well-known/jwks.json")
    assert r.status_code == 200
