"""Hybrid retrieval over Viva's own concept notes: Postgres full-text + pgvector, merged by RRF in SQL."""

from . import db
from .embed import embed, to_pg

MODES = {"hybrid": (1.0, 1.0), "keyword": (1.0, 0.0), "vector": (0.0, 1.0)}


async def search(conn, query: str, chapter: str, k: int = 5, mode: str = "hybrid", vector: list[float] | None = None) -> list[dict]:
    fw, sw = MODES[mode]
    vector = vector or (await embed([query]))[0]
    rows = await (await conn.execute(
        "select id, concept, kind, content, score, fts_rank, semantic_rank "
        "from public.hybrid_search(%s, %s::extensions.vector, %s, %s, %s, %s)",
        (query, to_pg(vector), k, chapter, fw, sw))).fetchall()
    # With one weight at 0, rows found only by the other method score 0: drop them.
    return [dict(r) for r in rows if r["score"] > 0]


async def search_as(claims: dict, query: str, chapter: str, k: int = 5) -> list[dict]:
    async with db.as_user(claims) as conn:
        return await search(conn, query, chapter, k)
