import asyncio
import sys

# psycopg's async mode can't use Windows' default Proactor loop (local dev only; production is Linux).
if sys.platform == "win32":
    asyncio.set_event_loop_policy(asyncio.WindowsSelectorEventLoopPolicy())
