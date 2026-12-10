"""Local dev server: `uv run python -m app`. Runs uvicorn inside asyncio.run so the event-loop policy
set in app/__init__.py applies (uvicorn's CLI picks the Proactor loop on Windows, which psycopg can't use)."""

import asyncio
import os

import uvicorn

if __name__ == "__main__":
    config = uvicorn.Config("app.main:app", host="127.0.0.1", port=int(os.environ.get("PORT", "8000")))
    asyncio.run(uvicorn.Server(config).serve())
