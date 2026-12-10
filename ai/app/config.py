"""Settings from environment variables (and an optional .env). Every key is optional so tests run offline."""

from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=(".env", "../.env"), extra="ignore")

    # Supabase
    supabase_url: str = "http://127.0.0.1:54321"
    supabase_anon_key: str = ""
    # Privileged Postgres connection (bypasses RLS): only for joining a class and ingestion.
    database_url: str = "postgresql://postgres:postgres@127.0.0.1:54322/postgres"
    # HS256 secret for projects/local stacks that still sign with a shared secret; else JWKS is used.
    supabase_jwt_secret: str = ""

    # Embeddings: "ollama" (local bge-m3) or "cloudflare" (Workers AI @cf/baai/bge-m3)
    embed_provider: str = "ollama"
    ollama_url: str = "http://127.0.0.1:11434"
    cloudflare_account_id: str = ""
    cloudflare_api_token: str = ""

    # LLM judge
    groq_api_key: str = ""
    groq_model: str = "openai/gpt-oss-120b"
    groq_second_model: str = "openai/gpt-oss-20b"
    anthropic_api_key: str = ""
    claude_model: str = "claude-haiku-5-5"
    judge_timeout_s: float = 4.0

    # Bot check on sign-up and join (skipped when unset, e.g. local dev)
    turnstile_secret: str = ""

    # Shared secret the Node app sends, so the AI service is not a public open relay
    internal_token: str = ""

    # Retrieval: below this RRF score the lesson refuses instead of guessing
    min_retrieval_score: float = 0.012


@lru_cache
def settings() -> Settings:
    return Settings()
