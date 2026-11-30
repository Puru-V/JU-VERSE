from __future__ import annotations

import asyncio
from pathlib import Path

import httpx
import pytest

from app.clients.scrapingdog import ScrapingdogClient
from app.core.config import get_settings
from app.db.repository import InMemoryInvestigationStore
from app.main import create_app
from app.services.investigations import InvestigationService

FIXTURES_DIR = Path(__file__).parent / "fixtures"
AMAZON_HTML = (FIXTURES_DIR / "amazon_in_iphone15.html").read_text(encoding="utf-8")
FLIPKART_HTML = (FIXTURES_DIR / "flipkart_iphone15.html").read_text(encoding="utf-8")


def _make_app_with_mock_service(
    handler,
    *,
    timeout_seconds: float = 5.0,
):
    get_settings.cache_clear()
    app = create_app()
    store = InMemoryInvestigationStore()
    client = ScrapingdogClient(
        api_key="mock-key",
        transport=httpx.MockTransport(handler),
        max_retries=1,
    )
    service = InvestigationService(
        store=store,
        scrapingdog_client=client,
        ttl_hours=24,
        timeout_seconds=timeout_seconds,
    )
    app.state.investigation_service = service
    return app, service


async def _poll_until_done(
    api_client: httpx.AsyncClient,
    investigation_id: str,
    *,
    max_attempts: int = 40,
) -> dict:
    for _ in range(max_attempts):
        resp = await api_client.get(f"/api/v1/investigations/{investigation_id}")
        assert resp.status_code == 200
        body = resp.json()
        if body["status"] in ("completed", "failed"):
            return body
        await asyncio.sleep(0.02)
    raise AssertionError("Investigation did not finish in time")


@pytest.mark.asyncio
async def test_amazon_in_investigation_and_fresh_reuse() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/scrape"
        return httpx.Response(200, text=AMAZON_HTML)

    app, service = _make_app_with_mock_service(handler)
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as api:
        # First request: queued -> completed
        create_resp = await api.post(
            "/api/v1/investigations",
            json={"url": "https://www.amazon.in/Apple-iPhone-15/dp/B0CHX2F5QT?ref=sr"},
        )
        assert create_resp.status_code == 202
        created = create_resp.json()
        assert created["status"] in ("queued", "fetching_listing")
        assert created["reused"] is False
        assert created["deduplicated"] is False

        finished = await _poll_until_done(api, created["id"])
        assert finished["status"] == "completed"
        assert finished["progress_pct"] == 100
        assert finished["listing"]["title"] == "Apple iPhone 15 (128 GB) - Black"
        assert finished["listing"]["price_inr"] == 59900.0
        assert finished["spec_result"] is None
        assert finished["cost_result"] is None
        assert len(finished["sources"]) == 1
        assert finished["sources"][0]["url"] == "https://www.amazon.in/dp/B0CHX2F5QT"
        assert service.scrapingdog_client.scrape_call_count == 1

        # Second request with different tracking params for the same ASIN: reused, 0 extra calls
        reuse_resp = await api.post(
            "/api/v1/investigations",
            json={"url": "https://amazon.in/gp/product/b0chx2f5qt?th=1"},
        )
        assert reuse_resp.status_code == 200
        reused = reuse_resp.json()
        assert reused["id"] == created["id"]
        assert reused["reused"] is True
        assert reused["status"] == "completed"
        assert service.scrapingdog_client.scrape_call_count == 1

    await service.aclose()


@pytest.mark.asyncio
async def test_flipkart_investigation_fixture() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, text=FLIPKART_HTML)

    app, service = _make_app_with_mock_service(handler)
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as api:
        resp = await api.post(
            "/api/v1/investigations",
            json={
                "url": "https://www.flipkart.com/apple-iphone-15-black-128-gb/p/itm6ac6485515ae4?pid=MOBGTAGPTB3VS24W"
            },
        )
        assert resp.status_code == 202
        finished = await _poll_until_done(api, resp.json()["id"])
        assert finished["status"] == "completed"
        assert finished["marketplace"] == "flipkart"
        assert finished["listing"]["price_inr"] == 58999.0
        assert finished["spec_result"] is None
        assert finished["cost_result"] is None
        assert service.scrapingdog_client.scrape_call_count == 1

    await service.aclose()


@pytest.mark.asyncio
async def test_duplicate_in_progress_requests_reuse_same_job() -> None:
    gate = asyncio.Event()

    async def slow_handler(request: httpx.Request) -> httpx.Response:
        await gate.wait()
        return httpx.Response(200, text=AMAZON_HTML)

    app, service = _make_app_with_mock_service(slow_handler)
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as api:
        first = await api.post(
            "/api/v1/investigations",
            json={"url": "https://www.amazon.in/dp/B0CHX2F5QT"},
        )
        assert first.status_code == 202
        first_id = first.json()["id"]

        # Yield once so task starts fetching_listing
        await asyncio.sleep(0.02)

        # Duplicate click while still in progress
        second = await api.post(
            "/api/v1/investigations",
            json={"url": "https://www.amazon.in/dp/B0CHX2F5QT?ref=dup"},
        )
        assert second.status_code == 200
        assert second.json()["id"] == first_id
        assert second.json()["deduplicated"] is True

        gate.set()
        finished = await _poll_until_done(api, first_id)
        assert finished["status"] == "completed"
        assert service.scrapingdog_client.scrape_call_count == 1

    await service.aclose()


@pytest.mark.asyncio
async def test_timeout_marks_failed_and_retry_recovers() -> None:
    attempt = {"count": 0}

    async def flaky_handler(request: httpx.Request) -> httpx.Response:
        attempt["count"] += 1
        if attempt["count"] == 1:
            await asyncio.sleep(0.5)  # Exceeds 0.08s timeout
        return httpx.Response(200, text=AMAZON_HTML)

    app, service = _make_app_with_mock_service(flaky_handler, timeout_seconds=0.08)
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as api:
        first = await api.post(
            "/api/v1/investigations",
            json={"url": "https://www.amazon.in/dp/B0CHX2F5QT"},
        )
        first_id = first.json()["id"]

        failed = await _poll_until_done(api, first_id)
        assert failed["status"] == "failed"
        assert failed["error_code"] == "timeout"
        assert "timed out" in failed["error_message"].lower()

        # Retry creates a new job that succeeds
        retry_resp = await api.post(f"/api/v1/investigations/{first_id}/retry")
        assert retry_resp.status_code == 202
        retry_id = retry_resp.json()["id"]
        assert retry_id != first_id

        recovered = await _poll_until_done(api, retry_id)
        assert recovered["status"] == "completed"
        assert recovered["listing"]["title"] == "Apple iPhone 15 (128 GB) - Black"

    await service.aclose()


@pytest.mark.asyncio
async def test_rejects_non_product_url_without_spending_credits() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        raise AssertionError("Scrapingdog should not be called for invalid URLs")

    app, service = _make_app_with_mock_service(handler)
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as api:
        resp = await api.post(
            "/api/v1/investigations",
            json={"url": "https://www.amazon.in/s?k=iphone"},
        )
        assert resp.status_code == 422
        assert service.scrapingdog_client.scrape_call_count == 0

    await service.aclose()
