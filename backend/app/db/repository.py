from __future__ import annotations

import asyncio
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any, Literal, Protocol

from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.db.models import Investigation, Product

InvestigationStatus = Literal[
    "queued",
    "fetching_listing",
    "verifying_specs",
    "estimating_costs",
    "completed",
    "failed",
]
IN_PROGRESS_STATUSES = (
    "queued",
    "fetching_listing",
    "verifying_specs",
    "estimating_costs",
)


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


@dataclass
class InvestigationRecord:
    id: str
    marketplace: str
    listing_id: str
    canonical_url: str
    status: InvestigationStatus
    progress_pct: int
    listing_snapshot: dict[str, Any] | None = None
    spec_result: dict[str, Any] | None = None
    cost_result: dict[str, Any] | None = None
    sources: list[dict[str, Any]] = field(default_factory=list)
    error_code: str | None = None
    error_message: str | None = None
    expires_at: datetime | None = None
    created_at: datetime = field(default_factory=utcnow)
    updated_at: datetime = field(default_factory=utcnow)
    completed_at: datetime | None = None
    product_id: str | None = None


@dataclass(frozen=True)
class AcquisitionResult:
    record: InvestigationRecord
    created: bool
    reused: bool
    deduplicated: bool


class InvestigationStore(Protocol):
    backend_name: Literal["postgres", "memory"]

    async def acquire_or_create(
        self,
        *,
        marketplace: str,
        listing_id: str,
        canonical_url: str,
        force_refresh: bool,
        stale_after_seconds: float,
    ) -> AcquisitionResult: ...

    async def get_by_id(
        self,
        investigation_id: str,
        *,
        stale_after_seconds: float,
    ) -> InvestigationRecord | None: ...

    async def mark_fetching(self, investigation_id: str) -> InvestigationRecord | None: ...

    async def mark_verifying_specs(
        self,
        investigation_id: str,
        *,
        listing_snapshot: dict[str, Any],
        sources: list[dict[str, Any]],
    ) -> InvestigationRecord | None: ...

    async def mark_estimating_costs(
        self,
        investigation_id: str,
        *,
        spec_result: dict[str, Any] | None,
        sources: list[dict[str, Any]],
    ) -> InvestigationRecord | None: ...

    async def mark_completed(
        self,
        investigation_id: str,
        *,
        listing_snapshot: dict[str, Any],
        sources: list[dict[str, Any]],
        ttl_hours: int,
        spec_result: dict[str, Any] | None = None,
        cost_result: dict[str, Any] | None = None,
    ) -> InvestigationRecord | None: ...

    async def update_cost_result(
        self,
        investigation_id: str,
        *,
        cost_result: dict[str, Any],
    ) -> InvestigationRecord | None: ...

    async def list_recent_completed(
        self,
        *,
        limit: int = 20,
    ) -> list[InvestigationRecord]: ...

    async def mark_failed(
        self,
        investigation_id: str,
        *,
        error_code: str,
        error_message: str,
    ) -> InvestigationRecord | None: ...


def _is_stale_in_progress(record: InvestigationRecord, stale_after_seconds: float) -> bool:
    if record.status not in IN_PROGRESS_STATUSES:
        return False
    deadline = record.updated_at + timedelta(seconds=stale_after_seconds)
    return utcnow() > deadline


class InMemoryInvestigationStore:
    """
    Thread/task-safe in-memory store used in unit tests and local mocked runs
    when DATABASE_URL is not configured yet.
    """

    backend_name: Literal["postgres", "memory"] = "memory"

    def __init__(self) -> None:
        self._lock = asyncio.Lock()
        self._records: dict[str, InvestigationRecord] = {}

    async def acquire_or_create(
        self,
        *,
        marketplace: str,
        listing_id: str,
        canonical_url: str,
        force_refresh: bool,
        stale_after_seconds: float,
    ) -> AcquisitionResult:
        async with self._lock:
            now = utcnow()
            matching = [
                r
                for r in self._records.values()
                if r.marketplace == marketplace and r.listing_id == listing_id
            ]
            matching.sort(key=lambda r: r.created_at, reverse=True)

            # 1. Deduplicate active in-progress job (or fail it if stale/stuck)
            for rec in matching:
                if rec.status in IN_PROGRESS_STATUSES:
                    if _is_stale_in_progress(rec, stale_after_seconds):
                        rec.status = "failed"
                        rec.error_code = "timeout"
                        rec.error_message = (
                            "Previous investigation timed out before completing. "
                            "Started a fresh attempt."
                        )
                        rec.updated_at = now
                    else:
                        return AcquisitionResult(
                            record=rec,
                            created=False,
                            reused=False,
                            deduplicated=True,
                        )

            # 2. Reuse fresh completed result unless force_refresh is requested
            if not force_refresh:
                for rec in matching:
                    if (
                        rec.status == "completed"
                        and rec.expires_at is not None
                        and rec.expires_at > now
                    ):
                        return AcquisitionResult(
                            record=rec,
                            created=False,
                            reused=True,
                            deduplicated=False,
                        )

            # 3. Create new queued investigation
            new_rec = InvestigationRecord(
                id=str(uuid.uuid4()),
                marketplace=marketplace,
                listing_id=listing_id,
                canonical_url=canonical_url,
                status="queued",
                progress_pct=10,
                created_at=now,
                updated_at=now,
            )
            self._records[new_rec.id] = new_rec
            return AcquisitionResult(
                record=new_rec,
                created=True,
                reused=False,
                deduplicated=False,
            )

    async def get_by_id(
        self,
        investigation_id: str,
        *,
        stale_after_seconds: float,
    ) -> InvestigationRecord | None:
        async with self._lock:
            rec = self._records.get(investigation_id)
            if rec is None:
                return None
            if _is_stale_in_progress(rec, stale_after_seconds):
                rec.status = "failed"
                rec.error_code = "timeout"
                rec.error_message = (
                    "Investigation timed out before completing. Retry to run again."
                )
                rec.updated_at = utcnow()
            return rec

    async def mark_fetching(self, investigation_id: str) -> InvestigationRecord | None:
        async with self._lock:
            rec = self._records.get(investigation_id)
            if rec is None:
                return None
            rec.status = "fetching_listing"
            rec.progress_pct = 30
            rec.updated_at = utcnow()
            return rec

    async def mark_verifying_specs(
        self,
        investigation_id: str,
        *,
        listing_snapshot: dict[str, Any],
        sources: list[dict[str, Any]],
    ) -> InvestigationRecord | None:
        async with self._lock:
            rec = self._records.get(investigation_id)
            if rec is None:
                return None
            rec.status = "verifying_specs"
            rec.progress_pct = 55
            rec.listing_snapshot = listing_snapshot
            rec.sources = sources
            rec.updated_at = utcnow()
            return rec

    async def mark_estimating_costs(
        self,
        investigation_id: str,
        *,
        spec_result: dict[str, Any] | None,
        sources: list[dict[str, Any]],
    ) -> InvestigationRecord | None:
        async with self._lock:
            rec = self._records.get(investigation_id)
            if rec is None:
                return None
            rec.status = "estimating_costs"
            rec.progress_pct = 85
            rec.spec_result = spec_result
            rec.sources = sources
            rec.updated_at = utcnow()
            return rec

    async def mark_completed(
        self,
        investigation_id: str,
        *,
        listing_snapshot: dict[str, Any],
        sources: list[dict[str, Any]],
        ttl_hours: int,
        spec_result: dict[str, Any] | None = None,
        cost_result: dict[str, Any] | None = None,
    ) -> InvestigationRecord | None:
        async with self._lock:
            rec = self._records.get(investigation_id)
            if rec is None:
                return None
            now = utcnow()
            rec.status = "completed"
            rec.progress_pct = 100
            rec.listing_snapshot = listing_snapshot
            rec.spec_result = spec_result
            rec.cost_result = cost_result
            rec.sources = sources
            rec.error_code = None
            rec.error_message = None
            rec.completed_at = now
            rec.updated_at = now
            rec.expires_at = now + timedelta(hours=ttl_hours)
            return rec

    async def update_cost_result(
        self,
        investigation_id: str,
        *,
        cost_result: dict[str, Any],
    ) -> InvestigationRecord | None:
        async with self._lock:
            rec = self._records.get(investigation_id)
            if rec is None:
                return None
            rec.cost_result = cost_result
            rec.updated_at = utcnow()
            return rec

    async def list_recent_completed(
        self,
        *,
        limit: int = 20,
    ) -> list[InvestigationRecord]:
        async with self._lock:
            completed = [
                r
                for r in self._records.values()
                if r.status == "completed" and r.listing_snapshot is not None
            ]
            completed.sort(
                key=lambda r: r.completed_at or r.updated_at, reverse=True
            )
            seen: set[tuple[str, str]] = set()
            unique: list[InvestigationRecord] = []
            for rec in completed:
                key = (rec.marketplace, rec.listing_id)
                if key in seen:
                    continue
                seen.add(key)
                unique.append(rec)
                if len(unique) >= limit:
                    break
            return unique

    async def mark_failed(
        self,
        investigation_id: str,
        *,
        error_code: str,
        error_message: str,
    ) -> InvestigationRecord | None:
        async with self._lock:
            rec = self._records.get(investigation_id)
            if rec is None:
                return None
            rec.status = "failed"
            rec.error_code = error_code
            rec.error_message = error_message
            rec.updated_at = utcnow()
            return rec


def _orm_to_record(row: Investigation) -> InvestigationRecord:
    return InvestigationRecord(
        id=str(row.id),
        product_id=str(row.product_id) if row.product_id else None,
        marketplace=row.marketplace,
        listing_id=row.listing_id,
        canonical_url=row.canonical_url,
        status=row.status,  # type: ignore[arg-type]
        progress_pct=row.progress_pct,
        listing_snapshot=row.listing_snapshot,
        spec_result=row.spec_result,
        cost_result=row.cost_result,
        sources=list(row.sources or []),
        error_code=row.error_code,
        error_message=row.error_message,
        expires_at=row.expires_at,
        created_at=row.created_at,
        updated_at=row.updated_at,
        completed_at=row.completed_at,
    )


class PostgresInvestigationStore:
    """
    SQLAlchemy 2.0 async store backed by Supabase PostgreSQL + Psycopg 3.
    Every method creates and closes its own AsyncSession (never shared across tasks).
    """

    backend_name: Literal["postgres", "memory"] = "postgres"

    def __init__(self, session_factory: async_sessionmaker[AsyncSession]) -> None:
        self._session_factory = session_factory
        self._acquire_lock = asyncio.Lock()

    async def acquire_or_create(
        self,
        *,
        marketplace: str,
        listing_id: str,
        canonical_url: str,
        force_refresh: bool,
        stale_after_seconds: float,
    ) -> AcquisitionResult:
        async with self._acquire_lock:
            async with self._session_factory() as session:
                now = utcnow()

                # Upsert or find Product row
                prod_stmt = select(Product).where(
                    Product.marketplace == marketplace,
                    Product.listing_id == listing_id,
                )
                product = (await session.execute(prod_stmt)).scalar_one_or_none()
                if product is None:
                    product = Product(
                        marketplace=marketplace,
                        listing_id=listing_id,
                        canonical_url=canonical_url,
                        created_at=now,
                        updated_at=now,
                    )
                    session.add(product)
                    await session.flush()

                # 1. Check in-progress investigations
                active_stmt = (
                    select(Investigation)
                    .where(
                        Investigation.marketplace == marketplace,
                        Investigation.listing_id == listing_id,
                        Investigation.status.in_(IN_PROGRESS_STATUSES),
                    )
                    .order_by(desc(Investigation.created_at))
                )
                active_rows = (await session.execute(active_stmt)).scalars().all()
                for row in active_rows:
                    rec = _orm_to_record(row)
                    if _is_stale_in_progress(rec, stale_after_seconds):
                        row.status = "failed"
                        row.error_code = "timeout"
                        row.error_message = (
                            "Previous investigation timed out before completing. "
                            "Started a fresh attempt."
                        )
                        row.updated_at = now
                    else:
                        await session.commit()
                        return AcquisitionResult(
                            record=rec,
                            created=False,
                            reused=False,
                            deduplicated=True,
                        )

                # 2. Check fresh completed investigation
                if not force_refresh:
                    fresh_stmt = (
                        select(Investigation)
                        .where(
                            Investigation.marketplace == marketplace,
                            Investigation.listing_id == listing_id,
                            Investigation.status == "completed",
                            Investigation.expires_at > now,
                        )
                        .order_by(desc(Investigation.completed_at))
                        .limit(1)
                    )
                    fresh_row = (await session.execute(fresh_stmt)).scalar_one_or_none()
                    if fresh_row is not None:
                        await session.commit()
                        return AcquisitionResult(
                            record=_orm_to_record(fresh_row),
                            created=False,
                            reused=True,
                            deduplicated=False,
                        )

                # 3. Create new queued investigation
                inv = Investigation(
                    product_id=product.id,
                    marketplace=marketplace,
                    listing_id=listing_id,
                    canonical_url=canonical_url,
                    status="queued",
                    progress_pct=10,
                    created_at=now,
                    updated_at=now,
                )
                session.add(inv)
                await session.commit()
                await session.refresh(inv)
                return AcquisitionResult(
                    record=_orm_to_record(inv),
                    created=True,
                    reused=False,
                    deduplicated=False,
                )

    async def get_by_id(
        self,
        investigation_id: str,
        *,
        stale_after_seconds: float,
    ) -> InvestigationRecord | None:
        try:
            inv_uuid = uuid.UUID(investigation_id)
        except ValueError:
            return None

        async with self._session_factory() as session:
            row = await session.get(Investigation, inv_uuid)
            if row is None:
                return None
            rec = _orm_to_record(row)
            if _is_stale_in_progress(rec, stale_after_seconds):
                row.status = "failed"
                row.error_code = "timeout"
                row.error_message = (
                    "Investigation timed out before completing. Retry to run again."
                )
                row.updated_at = utcnow()
                await session.commit()
                await session.refresh(row)
                rec = _orm_to_record(row)
            return rec

    async def mark_fetching(self, investigation_id: str) -> InvestigationRecord | None:
        inv_uuid = uuid.UUID(investigation_id)
        async with self._session_factory() as session:
            row = await session.get(Investigation, inv_uuid)
            if row is None:
                return None
            row.status = "fetching_listing"
            row.progress_pct = 30
            row.updated_at = utcnow()
            await session.commit()
            await session.refresh(row)
            return _orm_to_record(row)

    async def mark_verifying_specs(
        self,
        investigation_id: str,
        *,
        listing_snapshot: dict[str, Any],
        sources: list[dict[str, Any]],
    ) -> InvestigationRecord | None:
        inv_uuid = uuid.UUID(investigation_id)
        async with self._session_factory() as session:
            row = await session.get(Investigation, inv_uuid)
            if row is None:
                return None
            row.status = "verifying_specs"
            row.progress_pct = 55
            row.listing_snapshot = listing_snapshot
            row.sources = sources
            row.updated_at = utcnow()
            await session.commit()
            await session.refresh(row)
            return _orm_to_record(row)

    async def mark_estimating_costs(
        self,
        investigation_id: str,
        *,
        spec_result: dict[str, Any] | None,
        sources: list[dict[str, Any]],
    ) -> InvestigationRecord | None:
        inv_uuid = uuid.UUID(investigation_id)
        async with self._session_factory() as session:
            row = await session.get(Investigation, inv_uuid)
            if row is None:
                return None
            row.status = "estimating_costs"
            row.progress_pct = 85
            row.spec_result = spec_result
            row.sources = sources
            row.updated_at = utcnow()
            await session.commit()
            await session.refresh(row)
            return _orm_to_record(row)

    async def mark_completed(
        self,
        investigation_id: str,
        *,
        listing_snapshot: dict[str, Any],
        sources: list[dict[str, Any]],
        ttl_hours: int,
        spec_result: dict[str, Any] | None = None,
        cost_result: dict[str, Any] | None = None,
    ) -> InvestigationRecord | None:
        inv_uuid = uuid.UUID(investigation_id)
        async with self._session_factory() as session:
            row = await session.get(Investigation, inv_uuid)
            if row is None:
                return None
            now = utcnow()
            row.status = "completed"
            row.progress_pct = 100
            row.listing_snapshot = listing_snapshot
            row.spec_result = spec_result
            row.cost_result = cost_result
            row.sources = sources
            row.error_code = None
            row.error_message = None
            row.completed_at = now
            row.updated_at = now
            row.expires_at = now + timedelta(hours=ttl_hours)

            # Sync extracted listing & identity metadata onto Product row
            if row.product_id is not None:
                product = await session.get(Product, row.product_id)
                if product is not None:
                    product.title = listing_snapshot.get("title")
                    product.brand = listing_snapshot.get("brand")
                    product.model_number = listing_snapshot.get("model_number")
                    if spec_result and isinstance(spec_result.get("identity"), dict):
                        product.category = spec_result["identity"].get("category")
                    product.price_inr = listing_snapshot.get("price_inr")
                    product.raw_specs = listing_snapshot.get("specs")
                    product.image_url = listing_snapshot.get("image_url")
                    product.updated_at = now

            await session.commit()
            await session.refresh(row)
            return _orm_to_record(row)

    async def update_cost_result(
        self,
        investigation_id: str,
        *,
        cost_result: dict[str, Any],
    ) -> InvestigationRecord | None:
        try:
            inv_uuid = uuid.UUID(investigation_id)
        except ValueError:
            return None
        async with self._session_factory() as session:
            row = await session.get(Investigation, inv_uuid)
            if row is None:
                return None
            row.cost_result = cost_result
            row.updated_at = utcnow()
            await session.commit()
            await session.refresh(row)
            return _orm_to_record(row)

    async def list_recent_completed(
        self,
        *,
        limit: int = 20,
    ) -> list[InvestigationRecord]:
        async with self._session_factory() as session:
            stmt = (
                select(Investigation)
                .where(
                    Investigation.status == "completed",
                    Investigation.listing_snapshot.is_not(None),
                )
                .order_by(desc(Investigation.completed_at), desc(Investigation.updated_at))
                .limit(max(limit * 4, 40))
            )
            rows = (await session.execute(stmt)).scalars().all()
            seen: set[tuple[str, str]] = set()
            unique: list[InvestigationRecord] = []
            for row in rows:
                key = (row.marketplace, row.listing_id)
                if key in seen:
                    continue
                seen.add(key)
                unique.append(_orm_to_record(row))
                if len(unique) >= limit:
                    break
            return unique

    async def mark_failed(
        self,
        investigation_id: str,
        *,
        error_code: str,
        error_message: str,
    ) -> InvestigationRecord | None:
        inv_uuid = uuid.UUID(investigation_id)
        async with self._session_factory() as session:
            row = await session.get(Investigation, inv_uuid)
            if row is None:
                return None
            row.status = "failed"
            row.error_code = error_code
            row.error_message = error_message
            row.updated_at = utcnow()
            await session.commit()
            await session.refresh(row)
            return _orm_to_record(row)
