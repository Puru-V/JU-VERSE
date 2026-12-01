from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from dotenv import load_dotenv
from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_ROOT = Path(__file__).resolve().parents[2]
ENV_FILE = BACKEND_ROOT / ".env"

# Load local .env if present (without overriding explicit shell env vars)
load_dotenv(ENV_FILE, override=False)


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(ENV_FILE),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    app_name: str = Field(default="Parakh360 API")
    app_version: str = Field(default="0.1.0")
    app_env: str = Field(default="development")
    host: str = Field(default="127.0.0.1")
    port: int = Field(default=8000, ge=1, le=65535)
    log_level: str = Field(default="INFO")

    # Database (Supabase PostgreSQL via SQLAlchemy 2.0 + Psycopg 3)
    database_url: str | None = Field(default=None)
    db_pool_size: int = Field(default=5, ge=1, le=20)
    db_max_overflow: int = Field(default=5, ge=0, le=20)
    db_pool_timeout_seconds: int = Field(default=15, ge=1, le=60)
    db_echo: bool = Field(default=False)
    db_disable_prepared_statements: bool = Field(default=True)

    # Scrapingdog (single developer key locally)
    scrapingdog_api_key: str | None = Field(default=None)
    scrapingdog_base_url: str = Field(default="https://api.scrapingdog.com")
    scrapingdog_timeout_seconds: float = Field(default=20.0, gt=0.0, le=120.0)

    # Investigation lifecycle & TTL caching
    investigation_ttl_hours: int = Field(default=24, ge=1, le=168)
    investigation_timeout_seconds: float = Field(default=90.0, gt=1.0, le=300.0)
    manufacturer_cache_ttl_hours: int = Field(default=168, ge=1, le=720)

    # LLM adapter (Gemini 3.1 Flash Lite preferred when key set; Scrapingdog ChatGPT pluggable)
    specpolice_enable_llm: bool = Field(default=True)
    gemini_api_key: str | None = Field(default=None)
    gemini_model: str = Field(default="gemini-3.1-flash-lite")
    gemini_timeout_seconds: float = Field(default=25.0, gt=1.0, le=120.0)

    @property
    def normalized_database_url(self) -> str | None:
        if not self.database_url or not self.database_url.strip():
            return None
        url = self.database_url.strip()
        if url.startswith("postgres://"):
            return "postgresql+psycopg://" + url[len("postgres://") :]
        if url.startswith("postgresql://"):
            return "postgresql+psycopg://" + url[len("postgresql://") :]
        return url

    @property
    def is_database_configured(self) -> bool:
        return self.normalized_database_url is not None

    @property
    def is_scrapingdog_configured(self) -> bool:
        return bool(self.scrapingdog_api_key and self.scrapingdog_api_key.strip())


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
