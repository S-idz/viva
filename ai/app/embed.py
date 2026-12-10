"""bge-m3 embeddings (1024 dims, multilingual) from local Ollama or Cloudflare Workers AI."""

import httpx

from .config import settings

DIMS = 1024


async def embed(texts: list[str]) -> list[list[float]]:
    s = settings()
    async with httpx.AsyncClient(timeout=60) as client:
        if s.embed_provider == "cloudflare":
            url = f"https://api.cloudflare.com/client/v4/accounts/{s.cloudflare_account_id}/ai/run/@cf/baai/bge-m3"
            r = await client.post(url, headers={"Authorization": f"Bearer {s.cloudflare_api_token}"}, json={"text": texts})
            r.raise_for_status()
            vectors = r.json()["result"]["data"]
        else:
            r = await client.post(f"{s.ollama_url}/api/embed", json={"model": "bge-m3", "input": texts})
            r.raise_for_status()
            vectors = r.json()["embeddings"]
    if len(vectors) != len(texts) or any(len(v) != DIMS for v in vectors):
        raise ValueError(f"expected {len(texts)} vectors of {DIMS} dims")
    return vectors


def to_pg(vector: list[float]) -> str:
    """pgvector text literal."""
    return "[" + ",".join(f"{x:.7g}" for x in vector) + "]"
