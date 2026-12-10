"""Supabase Auth: token verification, teacher sign-up/login, and the student join flow.

Students never give an email or phone (DPDP: a child's data needs verifiable parental consent, so the
adult teacher holds the account). A student joins with class code + nickname + 4-digit PIN; after the
server checks the PIN, it creates an anonymous Supabase session and links it to the student's row.
"""

import hashlib
import hmac
import re
import secrets
from datetime import UTC, datetime, timedelta

import httpx
import jwt
from fastapi import Header, HTTPException

from . import db
from .config import settings

MAX_PIN_ATTEMPTS = 5
LOCKOUT = timedelta(minutes=15)
CODE_RE = re.compile(r"^[A-Z0-9]{6}$")
PIN_RE = re.compile(r"^\d{4}$")
NICK_RE = re.compile(r"^[\w .-]{1,30}$", re.UNICODE)

_jwks: jwt.PyJWKClient | None = None


def verify_token(token: str) -> dict:
    """Returns the verified JWT claims, or raises 401."""
    s = settings()
    try:
        if s.supabase_jwt_secret:
            return jwt.decode(token, s.supabase_jwt_secret, algorithms=["HS256"], audience="authenticated")
        global _jwks
        _jwks = _jwks or jwt.PyJWKClient(f"{s.supabase_url}/auth/v1/.well-known/jwks.json", cache_keys=True)
        key = _jwks.get_signing_key_from_jwt(token)
        return jwt.decode(token, key.key, algorithms=["ES256", "RS256"], audience="authenticated")
    except jwt.PyJWTError as e:
        raise HTTPException(401, "invalid or expired session") from e


def current_claims(authorization: str = Header(default="")) -> dict:
    if not authorization.lower().startswith("bearer "):
        raise HTTPException(401, "sign in first")
    return verify_token(authorization[7:])


def is_teacher(claims: dict) -> bool:
    return not claims.get("is_anonymous", False)


# ---------- PIN hashing (scrypt, salted) ----------

def hash_pin(pin: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(pin.encode(), salt=salt, n=2**14, r=8, p=1)
    return f"scrypt${salt.hex()}${digest.hex()}"


def check_pin(pin: str, stored: str) -> bool:
    _, salt, digest = stored.split("$")
    test = hashlib.scrypt(pin.encode(), salt=bytes.fromhex(salt), n=2**14, r=8, p=1)
    return hmac.compare_digest(test.hex(), digest)


# ---------- Supabase Auth (GoTrue) REST ----------

async def _gotrue(path: str, body: dict) -> dict:
    s = settings()
    async with httpx.AsyncClient(timeout=15) as client:
        r = await client.post(f"{s.supabase_url}/auth/v1{path}", headers={"apikey": s.supabase_anon_key}, json=body)
    data = r.json() if r.content else {}
    if r.status_code >= 400:
        msg = data.get("msg") or data.get("error_description") or data.get("message") or "auth error"
        raise HTTPException(400 if r.status_code < 500 else 502, msg)
    return data


def _session(data: dict) -> dict:
    return {k: data.get(k) for k in ("access_token", "refresh_token", "expires_in")}


async def verify_turnstile(token: str | None, ip: str | None) -> None:
    s = settings()
    if not s.turnstile_secret:
        return
    async with httpx.AsyncClient(timeout=10) as client:
        r = await client.post(
            "https://challenges.cloudflare.com/turnstile/v0/siteverify",
            data={"secret": s.turnstile_secret, "response": token or "", "remoteip": ip or ""},
        )
    if not r.json().get("success"):
        raise HTTPException(400, "bot check failed")


async def teacher_signup(email: str, password: str) -> dict:
    return _session(await _gotrue("/signup", {"email": email, "password": password}))


async def teacher_login(email: str, password: str) -> dict:
    return _session(await _gotrue("/token?grant_type=password", {"email": email, "password": password}))


async def refresh(refresh_token: str) -> dict:
    return _session(await _gotrue("/token?grant_type=refresh_token", {"refresh_token": refresh_token}))


async def create_class(claims: dict, name: str) -> dict:
    if not is_teacher(claims):
        raise HTTPException(403, "only a teacher can create a class")
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # no 0/O or 1/I: read aloud in a classroom
    for _ in range(5):
        code = "".join(secrets.choice(alphabet) for _ in range(6))
        async with db.as_user(claims) as conn:
            row = await (await conn.execute(
                "insert into public.classes (teacher_id, name, code) values (auth.uid(), %s, %s) "
                "on conflict (code) do nothing returning id, name, code", (name, code))).fetchone()
        if row:
            return {"id": str(row["id"]), "name": row["name"], "code": row["code"]}
    raise HTTPException(500, "could not allocate a class code")


async def student_join(code: str, nickname: str, pin: str) -> dict:
    code, nickname = code.strip().upper(), " ".join(nickname.split())
    if not CODE_RE.match(code) or not PIN_RE.match(pin) or not NICK_RE.match(nickname):
        raise HTTPException(400, "check the class code, nickname and 4-digit PIN")
    now = datetime.now(UTC)
    wrong_pin = False
    async with db.admin() as conn:
        cls = await (await conn.execute("select id from public.classes where code = %s", (code,))).fetchone()
        if not cls:
            raise HTTPException(404, "no class with that code")
        st = await (await conn.execute(
            "select s.id, x.pin_hash, x.failed_attempts, x.locked_until from public.students s "
            "join public.student_secrets x on x.student_id = s.id "
            "where s.class_id = %s and lower(s.nickname) = lower(%s) for update of x",
            (cls["id"], nickname))).fetchone()
        if st and st["locked_until"] and st["locked_until"] > now:
            raise HTTPException(429, "too many wrong PINs; try again in 15 minutes")
        if st and not check_pin(pin, st["pin_hash"]):
            failed = st["failed_attempts"] + 1
            locked = now + LOCKOUT if failed >= MAX_PIN_ATTEMPTS else None
            await conn.execute(
                "update public.student_secrets set failed_attempts = %s, locked_until = %s where student_id = %s",
                (0 if locked else failed, locked, st["id"]))
            wrong_pin = True  # refuse after the block, so the counter is committed, not rolled back
        elif st:
            await conn.execute(
                "update public.student_secrets set failed_attempts = 0, locked_until = null where student_id = %s", (st["id"],))
            student_id = st["id"]
        else:
            row = await (await conn.execute(
                "insert into public.students (class_id, nickname) values (%s, %s) returning id", (cls["id"], nickname))).fetchone()
            student_id = row["id"]
            await conn.execute("insert into public.student_secrets (student_id, pin_hash) values (%s, %s)", (student_id, hash_pin(pin)))
        if not wrong_pin:
            # PIN is good: open an anonymous Supabase session for this device and link it to the student.
            data = await _gotrue("/signup", {"data": {}})
            await conn.execute("update public.students set auth_user_id = %s where id = %s", (data["user"]["id"], student_id))
    if wrong_pin:
        raise HTTPException(401, "wrong PIN")
    return {**_session(data), "student_id": str(student_id), "nickname": nickname}
