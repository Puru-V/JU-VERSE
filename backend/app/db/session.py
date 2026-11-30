from __future__ import annotations

import logging
from collections.abc import AsyncIterator

from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

from app.core.config import Settings, get_settings

logger = logging.getLogger(__name__)

_engine: AsyncEngine | None = None
_session_factory: async_sessionmaker[AsyncSession] | None = None


def init_db_engine(settings: Settings | None = None) -> AsyncEngine | None:
    """Create the process-wide SQLAlchemy 2.0 async engine (Psycopg 3) with a small pool."""
    global _engine, _session_factory

    cfg = settings or get_settings()
    db_url = cfg.normalized_database_url
    if not db_url:
        logger.info("DATABASE_URL not configured; skipping SQLAlchemy engine initialization.")
        return None

    connect_args: dict[str, object] = {}
    if cfg.db_disable_prepared_statements:
        connect_args["prepare_threshold"] = None

    _engine = create_async_engine(
        db_url,
        echo=cfg.db_echo,
        pool_size=cfg.db_pool_size,
        max_overflow=cfg.db_max_overflow,
        pool_timeout=cfg.db_pool_timeout_seconds,
        pool_pre_ping=True,
        connect_args=connect_args,
    )
    _session_factory = async_sessionmaker(
        bind=_engine,
        class_=AsyncSession,
        expire_on_commit=False,
        autoflush=False,
    )
    return _engine


async def dispose_db_engine() -> None:
    global _engine, _session_factory
    if _engine is not None:
        await _engine.dispose()
        _engine = None
        _session_factory = None


def get_session_factory() -> async_sessionmaker[AsyncSession] | None:
    return _session_factory


async def get_db() -> AsyncIterator[AsyncSession]:
    """Yield an isolated async session per request. Never share sessions across tasks."""
    if _session_factory is None:
        raise RuntimeError("Database is not configured. Set DATABASE_URL in backend/.env.")
    async with _session_factory() as session:
        yield session


async def check_db_health() -> tuple[str, str | None]:
    """
    Verify live PostgreSQL connectivity using SELECT 1.
    Returns (status, detail) where status is 'not_configured', 'connected', or 'error'.
    """
    if _engine is None:
        return "not_configured", "DATABASE_URL is not set in backend/.env."

    try:
        async with _engine.connect() as conn:
            await conn.execute(text("SELECT 1"))
        return "connected", None
    except SQLAlchemyError as exc:
        logger.warning("Database connectivity check failed: %s", exc.__class__.__name__)
        return "error", f"Database connection failed ({exc.__class__.__name__})."
    except Exception as exc:
        logger.warning("Unexpected database connectivity error: %s", exc.__class__.__name__)
        return "error", f"Database connection failed ({exc.__class__.__name__})."
