"""Load content/notes/*.json into public.chunks with bge-m3 embeddings. Safe to re-run (upsert by id).

Usage: uv run python -m scripts.ingest
"""

import asyncio
import json
from pathlib import Path

from app import db
from app.embed import embed, to_pg

NOTES = Path(__file__).resolve().parents[2] / "content" / "notes"


def load_chunks() -> list[dict]:
    chunks = []
    for f in sorted(NOTES.glob("*.json")):
        doc = json.loads(f.read_text(encoding="utf-8"))
        for concept, sections in doc["concepts"].items():
            for kind, text in sections.items():
                chunks.append({"id": f"{doc['chapter']}/{concept}/{kind}", "chapter": doc["chapter"], "concept": concept, "kind": kind, "content": text})
    return chunks


async def main() -> None:
    chunks = load_chunks()
    vectors = []
    for i in range(0, len(chunks), 16):
        vectors += await embed([c["content"] for c in chunks[i : i + 16]])
    async with db.admin() as conn:
        for c, v in zip(chunks, vectors, strict=True):
            await conn.execute(
                "insert into public.chunks (id, chapter, concept, kind, content, embedding) values (%s, %s, %s, %s, %s, %s::extensions.vector) "
                "on conflict (id) do update set chapter = excluded.chapter, concept = excluded.concept, kind = excluded.kind, "
                "content = excluded.content, embedding = excluded.embedding",
                (c["id"], c["chapter"], c["concept"], c["kind"], c["content"], to_pg(v)))
        ids = [c["id"] for c in chunks]
        await conn.execute("delete from public.chunks where not (id = any(%s))", (ids,))
    await db.close()
    print(f"ingested {len(chunks)} chunks from {NOTES}")


if __name__ == "__main__":
    asyncio.run(main())
