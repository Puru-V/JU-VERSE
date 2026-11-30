from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
from typing import Any, Protocol

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.db.models import CacheEntry


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class CacheStore(Protocol):
    async def get(self, cache_key: str) -> dict[str, Any] | None: ...

    async def set(
        self,
        cache_key: str,
        payload: dict[str, Any],
        *,
        ttl_hours: int,
    ) -> None: ...


class InMemoryCacheStore:
    """Task-safe in-memory TTL cache used in tests and local dev without DATABASE_URL."""

    def __init__(self) -> None:
        self._lock = asyncio.Lock()
        self._entries: dict[str, tuple[dict[str, Any], datetime]] = {}

    async def get(self, cache_key: str) -> dict[str, Any] | None:
        async with self._lock:
            item = self._entries.get(cache_key)
            if item is None:
                return None
            payload, expires_at = item
            if expires_at <= utcnow():
                self._entries.pop(cache_key, None)
                return None
            return dict(payload)

    async def set(
        self,
        cache_key: str,
        payload: dict[str, Any],
        *,
        ttl_hours: int,
    ) -> None:
        async with self._lock:
            self._entries[cache_key] = (
                dict(payload),
                utcnow() + timedelta(hours=ttl_hours),
            )


class PostgresCacheStore:
    """
    PostgreSQL-backed TTL cache using the `cache_entries` JSONB table.
    Opens an isolated AsyncSession per operation (never shared across tasks).
    """

    def __init__(self, session_factory: async_sessionmaker[AsyncSession]) -> None:
        self._session_factory = session_factory

    async def get(self, cache_key: str) -> dict[str, Any] | None:
        async with self._session_factory() as session:
            entry = await session.get(CacheEntry, cache_key)
            if entry is None:
                return None
            if entry.expires_at <= utcnow():
                return None
            return dict(entry.payload)

    async def set(
        self,
        cache_key: str,
        payload: dict[str, Any],
        *,
        ttl_hours: int,
    ) -> None:
        now = utcnow()
        expires_at = now + timedelta(hours=ttl_hours)
        async with self._session_factory() as session:
            existing = await session.get(CacheEntry, cache_key)
            if existing is None:
                session.add(
                    CacheEntry(
                        cache_key=cache_key,
                        payload=payload,
                        expires_at=expires_at,
                        created_at=now,
                    )
                )
            else:
                existing.payload = payload
                existing.expires_at = expires_at
                existing.created_at = now
            await session.commit()
