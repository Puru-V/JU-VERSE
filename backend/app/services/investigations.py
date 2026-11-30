from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass

from app.clients.llm import LLMAdapter
from app.clients.scrapingdog import (
    ScrapingdogClient,
    ScrapingdogError,
    ScrapingdogNotConfiguredError,
)
from app.core.config import Settings, get_settings
from app.db.cache import CacheStore, InMemoryCacheStore, PostgresCacheStore
from app.db.repository import (
    IN_PROGRESS_STATUSES,
    AcquisitionResult,
    InMemoryInvestigationStore,
    InvestigationRecord,
    InvestigationStore,
    PostgresInvestigationStore,
)
from app.db.session import get_session_factory
from app.schemas.afterbuy import UsagePresetId
from app.schemas.compare import CompareResponse, RecentInvestigationItem
from app.services.afterbuy import AfterBuyService
from app.services.compare import CompareService, record_to_recent_item
from app.services.listing_parser import ListingParseError, parse_marketplace_html
from app.services.manufacturer_discovery import ManufacturerDiscoveryService
from app.services.specpolice import SpecPoliceService
from app.services.url_validator import (
    Marketplace,
    validate_product_url,
)

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class InvestigationOutcome:
    record: InvestigationRecord
    reused: bool
    deduplicated: bool
    storage_backend: str


class InvestigationService:
    """
    Coordinates shared product investigations:
      queued -> fetching_listing -> verifying_specs -> completed | failed

    Guarantees:
    - Fresh completed results are reused by (marketplace, listing_id) with 0 Scrapingdog calls.
    - Concurrent/duplicate requests for an active job reuse the same in-progress job.
    - Manufacturer specs are reused via PostgreSQL TTL cache (`cache_entries`).
    - Background tasks enforce an execution timeout and never share DB sessions across tasks.
    """

    def __init__(
        self,
        *,
        store: InvestigationStore,
        scrapingdog_client: ScrapingdogClient,
        specpolice_service: SpecPoliceService | None = None,
        afterbuy_service: AfterBuyService | None = None,
        cache_store: CacheStore | None = None,
        ttl_hours: int = 24,
        timeout_seconds: float = 90.0,
    ) -> None:
        self._store = store
        self._scrapingdog = scrapingdog_client
        self._cache_store = cache_store or InMemoryCacheStore()
        self._specpolice = specpolice_service
        self._afterbuy = afterbuy_service
        self._ttl_hours = ttl_hours
        self._timeout_seconds = timeout_seconds
        self._tasks: set[asyncio.Task[None]] = set()

    @classmethod
    def from_runtime(cls, settings: Settings | None = None) -> InvestigationService:
        cfg = settings or get_settings()
        session_factory = get_session_factory()
        store: InvestigationStore = (
            PostgresInvestigationStore(session_factory)
            if session_factory is not None
            else InMemoryInvestigationStore()
        )
        cache_store: CacheStore = (
            PostgresCacheStore(session_factory)
            if session_factory is not None
            else InMemoryCacheStore()
        )
        client = ScrapingdogClient.from_settings(cfg)
        discovery = ManufacturerDiscoveryService(
            scrapingdog_client=client,
            cache_store=cache_store,
            cache_ttl_hours=cfg.manufacturer_cache_ttl_hours,
        )
        llm_adapter = LLMAdapter.from_settings(client, cfg)
        specpolice = SpecPoliceService(
            discovery_service=discovery,
            llm_adapter=llm_adapter,
        )
        afterbuy = AfterBuyService()
        return cls(
            store=store,
            scrapingdog_client=client,
            specpolice_service=specpolice,
            afterbuy_service=afterbuy,
            cache_store=cache_store,
            ttl_hours=cfg.investigation_ttl_hours,
            timeout_seconds=cfg.investigation_timeout_seconds,
        )

    @property
    def store(self) -> InvestigationStore:
        return self._store

    @property
    def scrapingdog_client(self) -> ScrapingdogClient:
        return self._scrapingdog

    @property
    def cache_store(self) -> CacheStore:
        return self._cache_store

    async def aclose(self) -> None:
        for task in list(self._tasks):
            if not task.done():
                task.cancel()
        if self._tasks:
            await asyncio.gather(*self._tasks, return_exceptions=True)
        self._tasks.clear()
        await self._scrapingdog.aclose()

    async def start_or_reuse(
        self,
        raw_url: str,
        *,
        force_refresh: bool = False,
    ) -> InvestigationOutcome:
        validated = validate_product_url(raw_url)

        acquisition: AcquisitionResult = await self._store.acquire_or_create(
            marketplace=validated.marketplace,
            listing_id=validated.product_id,
            canonical_url=validated.canonical_url,
            force_refresh=force_refresh,
            stale_after_seconds=self._timeout_seconds,
        )

        if acquisition.created:
            self._spawn_job(
                investigation_id=acquisition.record.id,
                marketplace=validated.marketplace,
                listing_id=validated.product_id,
                canonical_url=validated.canonical_url,
                force_refresh=force_refresh,
            )

        return InvestigationOutcome(
            record=acquisition.record,
            reused=acquisition.reused,
            deduplicated=acquisition.deduplicated,
            storage_backend=self._store.backend_name,
        )

    async def get_by_id(self, investigation_id: str) -> InvestigationOutcome | None:
        record = await self._store.get_by_id(
            investigation_id,
            stale_after_seconds=self._timeout_seconds,
        )
        if record is None:
            return None
        return InvestigationOutcome(
            record=record,
            reused=False,
            deduplicated=False,
            storage_backend=self._store.backend_name,
        )

    async def retry_by_id(self, investigation_id: str) -> InvestigationOutcome | None:
        existing = await self._store.get_by_id(
            investigation_id,
            stale_after_seconds=self._timeout_seconds,
        )
        if existing is None:
            return None

        if existing.status in IN_PROGRESS_STATUSES:
            return InvestigationOutcome(
                record=existing,
                reused=False,
                deduplicated=True,
                storage_backend=self._store.backend_name,
            )

        return await self.start_or_reuse(existing.canonical_url, force_refresh=True)

    async def recalculate_costs(
        self,
        investigation_id: str,
        *,
        preset: UsagePresetId = "moderate",
        electricity_tariff_inr: float | None = None,
    ) -> InvestigationOutcome | None:
        """
        Recalculate AfterBuy ownership costs for an existing investigation using
        a new usage preset or electricity tariff. Spends 0 Scrapingdog/LLM calls.
        """
        existing = await self._store.get_by_id(
            investigation_id,
            stale_after_seconds=self._timeout_seconds,
        )
        if existing is None or existing.listing_snapshot is None:
            return None

        engine = self._afterbuy or AfterBuyService()
        cost_result = engine.estimate(
            listing_snapshot=existing.listing_snapshot,
            spec_result=existing.spec_result,
            preset=preset,
            electricity_tariff_inr=electricity_tariff_inr,
        )
        updated = await self._store.update_cost_result(
            investigation_id,
            cost_result=cost_result.model_dump(mode="json"),
        )
        if updated is None:
            return None
        return InvestigationOutcome(
            record=updated,
            reused=False,
            deduplicated=False,
            storage_backend=self._store.backend_name,
        )

    async def list_recent(self, *, limit: int = 20) -> list[RecentInvestigationItem]:
        records = await self._store.list_recent_completed(limit=limit)
        return [record_to_recent_item(r, self._afterbuy) for r in records]

    async def compare_investigations(
        self,
        investigation_ids: list[str],
        *,
        preset: UsagePresetId = "moderate",
    ) -> CompareResponse:
        deduped_ids = list(dict.fromkeys(investigation_ids))
        if len(deduped_ids) < 2:
            raise ValueError("Provide at least 2 distinct completed investigation IDs to compare.")

        records: list[InvestigationRecord] = []
        for inv_id in deduped_ids:
            rec = await self._store.get_by_id(
                inv_id, stale_after_seconds=self._timeout_seconds
            )
            if rec is None or rec.status != "completed" or rec.listing_snapshot is None:
                raise LookupError(f"Completed investigation not found: {inv_id}")
            records.append(rec)

        comparator = CompareService(afterbuy=self._afterbuy)
        return comparator.compare(records, preset=preset)

    def _spawn_job(
        self,
        *,
        investigation_id: str,
        marketplace: Marketplace,
        listing_id: str,
        canonical_url: str,
        force_refresh: bool,
    ) -> None:
        task = asyncio.create_task(
            self._execute_with_timeout(
                investigation_id=investigation_id,
                marketplace=marketplace,
                listing_id=listing_id,
                canonical_url=canonical_url,
                force_refresh=force_refresh,
            ),
            name=f"investigation-{investigation_id}",
        )
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)

    async def _execute_with_timeout(
        self,
        *,
        investigation_id: str,
        marketplace: Marketplace,
        listing_id: str,
        canonical_url: str,
        force_refresh: bool,
    ) -> None:
        try:
            await asyncio.wait_for(
                self._run_pipeline(
                    investigation_id=investigation_id,
                    marketplace=marketplace,
                    listing_id=listing_id,
                    canonical_url=canonical_url,
                    force_refresh=force_refresh,
                ),
                timeout=self._timeout_seconds,
            )
        except TimeoutError:
            logger.warning(
                "Investigation %s timed out after %.1fs",
                investigation_id,
                self._timeout_seconds,
            )
            await self._safe_mark_failed(
                investigation_id,
                error_code="timeout",
                error_message=(
                    f"Investigation timed out after {int(self._timeout_seconds)}s. "
                    "Use Retry to try again."
                ),
            )
        except asyncio.CancelledError:
            await self._safe_mark_failed(
                investigation_id,
                error_code="interrupted",
                error_message="Investigation was interrupted before completion. Retry to run again.",
            )
            raise
        except ScrapingdogNotConfiguredError as exc:
            await self._safe_mark_failed(
                investigation_id,
                error_code="missing_credentials",
                error_message=str(exc),
            )
        except ScrapingdogError as exc:
            await self._safe_mark_failed(
                investigation_id,
                error_code="fetch_failed",
                error_message=str(exc),
            )
        except ListingParseError as exc:
            await self._safe_mark_failed(
                investigation_id,
                error_code="parse_failed",
                error_message=str(exc),
            )
        except Exception as exc:
            logger.exception("Investigation %s failed unexpectedly", investigation_id)
            await self._safe_mark_failed(
                investigation_id,
                error_code="internal_error",
                error_message=f"Unexpected error during investigation ({exc.__class__.__name__}).",
            )

    async def _safe_mark_failed(
        self,
        investigation_id: str,
        *,
        error_code: str,
        error_message: str,
    ) -> None:
        try:
            await self._store.mark_failed(
                investigation_id,
                error_code=error_code,
                error_message=error_message,
            )
        except Exception:
            logger.exception(
                "Failed to persist failed status (%s) for investigation %s",
                error_code,
                investigation_id,
            )

    async def _run_pipeline(
        self,
        *,
        investigation_id: str,
        marketplace: Marketplace,
        listing_id: str,
        canonical_url: str,
        force_refresh: bool,
    ) -> None:
        # Stage 1: Fetch & parse marketplace listing
        await self._store.mark_fetching(investigation_id)

        html = await self._scrapingdog.fetch_product_page_html(canonical_url)
        extracted = parse_marketplace_html(
            marketplace,
            html,
            canonical_url=canonical_url,
            listing_id=listing_id,
        )

        marketplace_label = (
            "Amazon India" if marketplace == "amazon_in" else "Flipkart"
        )
        sources = [
            {
                "title": f"{marketplace_label} Listing — {extracted.title}",
                "url": canonical_url,
                "source_type": "marketplace_listing",
                "marketplace": marketplace,
                "fetched_at": extracted.fetched_at,
            }
        ]
        listing_snapshot = extracted.to_snapshot()

        # Stage 2: Phase 3A SpecPolice verification (if enabled on service)
        spec_result_obj = None
        spec_result_dict = None
        if self._specpolice is not None:
            await self._store.mark_verifying_specs(
                investigation_id,
                listing_snapshot=listing_snapshot,
                sources=sources,
            )
            spec_result_obj, official_sources = await self._specpolice.verify_listing(
                extracted,
                force_refresh=False,
            )
            spec_result_dict = spec_result_obj.model_dump(mode="json")
            sources.extend(official_sources)

        # Stage 3: Phase 3B AfterBuy ownership cost analysis (if enabled on service)
        cost_result_dict = None
        if self._afterbuy is not None:
            await self._store.mark_estimating_costs(
                investigation_id,
                spec_result=spec_result_dict,
                sources=sources,
            )
            cost_result_obj = self._afterbuy.estimate(
                listing_snapshot=listing_snapshot,
                spec_result=spec_result_obj or spec_result_dict,
                preset="moderate",
            )
            cost_result_dict = cost_result_obj.model_dump(mode="json")

        await self._store.mark_completed(
            investigation_id,
            listing_snapshot=listing_snapshot,
            sources=sources,
            ttl_hours=self._ttl_hours,
            spec_result=spec_result_dict,
            cost_result=cost_result_dict,
        )
