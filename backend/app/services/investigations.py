from __future__ import annotations

import asyncio
import logging
import re
from dataclasses import dataclass

from app.clients.llm import LLMAdapter
from app.clients.scrapingdog import (
    ScrapingdogClient,
    ScrapingdogError,
    ScrapingdogNotConfiguredError,
    ScrapingdogNotFoundError,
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
from app.services.community_notes import CommunityNotesService
from app.services.compare import CompareService, record_to_recent_item
from app.services.food_checker import (
    FoodCheckerService,
    build_food_product_from_marketplace_listing,
    is_marketplace_food_listing,
    parse_blinkit_product_payload,
    parse_instamart_product_payload,
)
from app.services.listing_parser import ListingParseError, parse_marketplace_html
from app.services.manufacturer_discovery import ManufacturerDiscoveryService
from app.services.specpolice import SpecPoliceService
from app.services.url_validator import (
    Marketplace,
    build_listing_cache_key,
    build_scoped_listing_id,
    extract_geo_from_listing_id,
    extract_pincode_from_listing_id,
    requires_pincode,
    strip_pincode_from_listing_id,
    validate_location,
    validate_product_url,
)

logger = logging.getLogger(__name__)


def _clean_instamart_search_query(page_title: str) -> str:
    """Turn a browser tab title into a clean Instamart search query."""
    text = (page_title or "").strip()
    if not text:
        return ""
    # Strip trailing site suffixes like "Online | Swiggy Instamart", "| Swiggy", "- Swiggy Instamart"
    text = re.sub(
        r"\s*(?:\||-|–|—)\s*(?:swiggy\s*instamart|instamart|swiggy).*$",
        "",
        text,
        flags=re.IGNORECASE,
    )
    text = re.sub(
        r"\s+online\s+at\s+best\s+price.*$",
        "",
        text,
        flags=re.IGNORECASE,
    )
    text = re.sub(r"\s+online\s*$", "", text, flags=re.IGNORECASE)
    text = re.sub(r"^buy\s+", "", text, flags=re.IGNORECASE)
    text = re.sub(r"\s+", " ", text).strip(" -|–—")
    # Cap query length cleanly at word boundary (~80 chars) so search stays high-recall
    if len(text) > 80:
        clipped = text[:80].rsplit(" ", 1)[0].strip(" ,-|")
        if len(clipped) >= 20:
            text = clipped
    return text


def _resolve_instamart_spin_id_from_search(
    products: object,
    target_id: str,
    query: str,
) -> str | None:
    """
    Match a Swiggy URL ID (often product_id / sku_id / parent_product_id on
    /stores/instamart/item/<id>) to Scrapingdog's required catalog spin_id.
    """
    if not isinstance(products, list) or not products:
        return None
    target_upper = target_id.strip().upper()

    # Priority 1: Exact ID match on product_id, sku_id, parent_product_id, or spin_id
    for item in products:
        if not isinstance(item, dict):
            continue
        spin_id = str(item.get("spin_id") or "").strip()
        if not spin_id:
            continue
        candidate_ids = {
            str(item.get("product_id") or "").strip().upper(),
            str(item.get("sku_id") or "").strip().upper(),
            str(item.get("parent_product_id") or "").strip().upper(),
            spin_id.upper(),
        }
        if target_upper in candidate_ids:
            return spin_id

    # Priority 2: Strong name overlap with the tab title (only when >=60% tokens match)
    query_tokens = {
        tok for tok in re.findall(r"[a-z0-9]+", query.lower()) if len(tok) >= 3
    }
    if len(query_tokens) < 2:
        return None
    best_spin: str | None = None
    best_score = 0.0
    for item in products[:5]:
        if not isinstance(item, dict):
            continue
        spin_id = str(item.get("spin_id") or "").strip()
        name = str(item.get("name") or "").lower()
        if not spin_id or not name:
            continue
        name_tokens = {tok for tok in re.findall(r"[a-z0-9]+", name) if len(tok) >= 3}
        if not name_tokens:
            continue
        overlap = len(query_tokens & name_tokens) / len(query_tokens)
        if overlap > best_score:
            best_score = overlap
            best_spin = spin_id
    return best_spin if best_score >= 0.6 else None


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
        food_checker_service: FoodCheckerService | None = None,
        cache_store: CacheStore | None = None,
        ttl_hours: int = 24,
        timeout_seconds: float = 90.0,
    ) -> None:
        self._store = store
        self._scrapingdog = scrapingdog_client
        self._cache_store = cache_store or InMemoryCacheStore()
        self._specpolice = specpolice_service
        self._afterbuy = afterbuy_service
        self._food_checker = food_checker_service
        self._ttl_hours = ttl_hours
        self._timeout_seconds = timeout_seconds
        self._tasks: set[asyncio.Task[None]] = set()
        self._page_titles: dict[str, str] = {}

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
            enable_rescue_agent=True,
        )
        llm_adapter = LLMAdapter.from_settings(client, cfg)
        community_service = CommunityNotesService(
            scrapingdog_client=client,
            cache_store=cache_store,
        )
        specpolice = SpecPoliceService(
            discovery_service=discovery,
            llm_adapter=llm_adapter,
            community_service=community_service,
        )
        food_checker = FoodCheckerService(
            scrapingdog_client=client,
            discovery_service=discovery,
            llm_adapter=llm_adapter,
            cache_store=cache_store,
        )
        afterbuy = AfterBuyService()
        return cls(
            store=store,
            scrapingdog_client=client,
            specpolice_service=specpolice,
            afterbuy_service=afterbuy,
            food_checker_service=food_checker,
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
        pincode: str | None = None,
        lat: float | None = None,
        lng: float | None = None,
        page_title: str | None = None,
    ) -> InvestigationOutcome:
        validated = validate_product_url(raw_url)
        resolved_pincode: str | None = None
        resolved_lat: float | None = None
        resolved_lng: float | None = None
        location_key: str | None = None
        if requires_pincode(validated.marketplace):
            resolved_pincode, resolved_lat, resolved_lng, location_key = validate_location(
                pincode, lat, lng
            )

        scoped_listing_id = build_scoped_listing_id(
            validated.marketplace,
            validated.product_id,
            location_key,
        )

        effective_page_title = (page_title or "").strip() or self._page_titles.get(
            validated.canonical_url
        )
        if effective_page_title:
            self._page_titles[validated.canonical_url] = effective_page_title

        acquisition: AcquisitionResult = await self._store.acquire_or_create(
            marketplace=validated.marketplace,
            listing_id=scoped_listing_id,
            canonical_url=validated.canonical_url,
            force_refresh=force_refresh,
            stale_after_seconds=self._timeout_seconds,
        )

        if acquisition.created:
            self._spawn_job(
                investigation_id=acquisition.record.id,
                marketplace=validated.marketplace,
                listing_id=scoped_listing_id,
                raw_product_id=validated.product_id,
                canonical_url=validated.canonical_url,
                force_refresh=force_refresh,
                pincode=resolved_pincode,
                lat=resolved_lat,
                lng=resolved_lng,
                location_key=location_key,
                page_title=effective_page_title,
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

        saved_pincode = extract_pincode_from_listing_id(existing.listing_id) or (
            existing.listing_snapshot.get("pincode")
            if isinstance(existing.listing_snapshot, dict)
            else None
        )
        saved_geo = extract_geo_from_listing_id(existing.listing_id)
        return await self.start_or_reuse(
            existing.canonical_url,
            force_refresh=True,
            pincode=str(saved_pincode) if saved_pincode else None,
            lat=saved_geo[0] if saved_geo else None,
            lng=saved_geo[1] if saved_geo else None,
        )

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
        raw_product_id: str,
        canonical_url: str,
        force_refresh: bool,
        pincode: str | None = None,
        lat: float | None = None,
        lng: float | None = None,
        location_key: str | None = None,
        page_title: str | None = None,
    ) -> None:
        task = asyncio.create_task(
            self._execute_with_timeout(
                investigation_id=investigation_id,
                marketplace=marketplace,
                listing_id=listing_id,
                raw_product_id=raw_product_id,
                canonical_url=canonical_url,
                force_refresh=force_refresh,
                pincode=pincode,
                lat=lat,
                lng=lng,
                location_key=location_key,
                page_title=page_title,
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
        raw_product_id: str,
        canonical_url: str,
        force_refresh: bool,
        pincode: str | None = None,
        lat: float | None = None,
        lng: float | None = None,
        location_key: str | None = None,
        page_title: str | None = None,
    ) -> None:
        try:
            await asyncio.wait_for(
                self._run_pipeline(
                    investigation_id=investigation_id,
                    marketplace=marketplace,
                    listing_id=listing_id,
                    raw_product_id=raw_product_id,
                    canonical_url=canonical_url,
                    force_refresh=force_refresh,
                    pincode=pincode,
                    lat=lat,
                    lng=lng,
                    location_key=location_key,
                    page_title=page_title,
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
        raw_product_id: str,
        canonical_url: str,
        force_refresh: bool,
        pincode: str | None = None,
        lat: float | None = None,
        lng: float | None = None,
        location_key: str | None = None,
        page_title: str | None = None,
    ) -> None:
        # Stage 1: Fetch & parse marketplace listing
        await self._store.mark_fetching(investigation_id)

        if marketplace in {"instamart", "blinkit"}:
            product_id = raw_product_id or strip_pincode_from_listing_id(listing_id)
            effective_pin = pincode or extract_pincode_from_listing_id(listing_id)
            eff_loc_key = location_key or effective_pin or (
                f"geo:{lat:.3f},{lng:.3f}" if lat is not None and lng is not None else ""
            )
            cache_key = build_listing_cache_key(marketplace, product_id, eff_loc_key)

            payload: dict | None = None
            resolved_product_id = product_id
            if not force_refresh:
                cached_payload = await self._cache_store.get(cache_key)
                if isinstance(cached_payload, dict):
                    payload = cached_payload

            if payload is None:
                if marketplace == "instamart":
                    try:
                        payload = await self._scrapingdog.fetch_instamart_product(
                            product_id,
                            pincode=effective_pin,
                            lat=lat,
                            lng=lng,
                        )
                    except ScrapingdogNotFoundError:
                        # Swiggy /stores/instamart/item/<id> URLs often carry Swiggy's
                        # product_id or sku_id rather than the catalog spin_id expected
                        # by Scrapingdog /swiggy/instamart/product.
                        search_query = _clean_instamart_search_query(page_title or "")
                        if search_query and hasattr(
                            self._scrapingdog, "search_instamart_products"
                        ):
                            logger.info(
                                "Instamart ID %s returned 404; resolving spin_id via search query=%r",
                                product_id,
                                search_query,
                            )
                            search_data = await self._scrapingdog.search_instamart_products(
                                search_query,
                                pincode=effective_pin,
                                lat=lat,
                                lng=lng,
                            )
                            resolved_spin = _resolve_instamart_spin_id_from_search(
                                search_data.get("products")
                                if isinstance(search_data, dict)
                                else [],
                                product_id,
                                search_query,
                            )
                            if resolved_spin and resolved_spin != product_id:
                                resolved_product_id = resolved_spin
                                payload = await self._scrapingdog.fetch_instamart_product(
                                    resolved_spin,
                                    pincode=effective_pin,
                                    lat=lat,
                                    lng=lng,
                                )
                            else:
                                raise
                        else:
                            raise
                else:
                    payload = await self._scrapingdog.fetch_blinkit_product(
                        product_id,
                        pincode=effective_pin,
                        lat=lat,
                        lng=lng,
                    )
                await self._cache_store.set(cache_key, payload, ttl_hours=self._ttl_hours)

            # Extract pincode from returned payload.location if we fetched via lat/lng
            if not effective_pin and isinstance(payload.get("location"), dict):
                addr = str(payload["location"].get("address") or "")
                m_pin = re.search(r"\b([1-9]\d{5})\b", addr)
                if m_pin:
                    effective_pin = m_pin.group(1)

            display_loc = effective_pin or eff_loc_key or "local"

            if marketplace == "instamart":
                extracted, food_product = parse_instamart_product_payload(
                    payload,
                    spin_id=resolved_product_id,
                    pincode=display_loc,
                    canonical_url=canonical_url,
                )
                marketplace_label = "Swiggy Instamart"
            else:
                extracted, food_product = parse_blinkit_product_payload(
                    payload,
                    product_id=product_id,
                    pincode=display_loc,
                    canonical_url=canonical_url,
                )
                marketplace_label = "Blinkit"

            sources = [
                {
                    "title": f"{marketplace_label} Listing (PIN {display_loc}) — {extracted.title}",
                    "url": canonical_url,
                    "source_type": "marketplace_listing",
                    "marketplace": marketplace,
                    "fetched_at": extracted.fetched_at,
                }
            ]
            listing_snapshot = extracted.to_snapshot()
            listing_snapshot["pincode"] = effective_pin

            await self._store.mark_verifying_specs(
                investigation_id,
                listing_snapshot=listing_snapshot,
                sources=sources,
            )

            checker = self._food_checker or FoodCheckerService(
                scrapingdog_client=self._scrapingdog,
                discovery_service=(
                    getattr(self._specpolice, "_discovery", None)
                    if self._specpolice is not None
                    else None
                ),
                llm_adapter=(
                    getattr(self._specpolice, "_llm", None)
                    if self._specpolice is not None
                    else None
                ),
                cache_store=self._cache_store,
            )
            spec_result_obj, extra_sources = await checker.verify_food_product(
                food_product,
                force_refresh=force_refresh,
            )
            spec_result_dict = spec_result_obj.model_dump(mode="json")
            sources.extend(extra_sources)

            # Packaged food does not use AfterBuy 3-year electricity/ownership TCO
            await self._store.mark_completed(
                investigation_id,
                listing_snapshot=listing_snapshot,
                sources=sources,
                ttl_hours=self._ttl_hours,
                spec_result=spec_result_dict,
                cost_result=None,
            )
            return

        # Existing Amazon India & Flipkart flow (preserved unchanged)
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

        # Packaged-food / grocery listings on Amazon India & Flipkart route to FoodChecker
        # with cost_result=None (no 3-year appliance ownership TCO).
        if (
            self._food_checker is not None or self._specpolice is not None
        ) and is_marketplace_food_listing(extracted, html):
            await self._store.mark_verifying_specs(
                investigation_id,
                listing_snapshot=listing_snapshot,
                sources=sources,
            )
            food_product = build_food_product_from_marketplace_listing(extracted, html)
            checker = self._food_checker or FoodCheckerService(
                scrapingdog_client=self._scrapingdog,
                discovery_service=(
                    getattr(self._specpolice, "_discovery", None)
                    if self._specpolice is not None
                    else None
                ),
                llm_adapter=(
                    getattr(self._specpolice, "_llm", None)
                    if self._specpolice is not None
                    else None
                ),
                cache_store=self._cache_store,
            )
            spec_result_obj, extra_sources = await checker.verify_food_product(
                food_product,
                force_refresh=force_refresh,
            )
            spec_result_dict = spec_result_obj.model_dump(mode="json")
            if spec_result_dict.get("identity"):
                spec_result_dict["identity"]["regional_variant"] = "India"
            sources.extend(extra_sources)

            await self._store.mark_completed(
                investigation_id,
                listing_snapshot=listing_snapshot,
                sources=sources,
                ttl_hours=self._ttl_hours,
                spec_result=spec_result_dict,
                cost_result=None,
            )
            return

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
