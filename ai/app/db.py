"""Postgres access. Two modes:
- admin(): the privileged connection (bypasses RLS). Used only to join a class and to ingest notes.
- as_user(claims): runs as Supabase's `authenticated` role with the caller's verified JWT claims,
  so every query is filtered by the Row Level Security policies, exactly as PostgREST would.
"""

import json
from contextlib import asynccontextmanager

from psycopg.rows import dict_row
from psycopg_pool import AsyncConnectionPool

from .config import settings

_pool: AsyncConnectionPool | None = None


async def pool() -> AsyncConnectionPool:
    global _pool
    if _pool is None:
        _pool = AsyncConnectionPool(settings().database_url, min_size=1, max_size=5, open=False, kwargs={"row_factory": dict_row})
        await _pool.open()
    return _pool


async def close() -> None:
    global _pool
    if _pool is not None:
        await _pool.close()
        _pool = None


@asynccontextmanager
async def admin():
    async with (await pool()).connection() as conn, conn.transaction():
        yield conn


@asynccontextmanager
async def as_user(claims: dict):
    async with (await pool()).connection() as conn, conn.transaction():
        await conn.execute("select set_config('request.jwt.claims', %s, true)", (json.dumps(claims),))
        await conn.execute("set local role authenticated")
        yield conn
