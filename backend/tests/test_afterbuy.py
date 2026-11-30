from __future__ import annotations

import asyncio
from pathlib import Path

import httpx
import pytest

from app.clients.llm import LLMAdapter
from app.clients.scrapingdog import ScrapingdogClient
from app.core.config import get_settings
from app.db.cache import InMemoryCacheStore
from app.db.repository import InMemoryInvestigationStore
from app.main import create_app
from app.schemas.specpolice import (
    HiddenLimitation,
    ProductIdentity,
    SpecPoliceResult,
)
from app.services.afterbuy import AfterBuyService
from app.services.investigations import InvestigationService
from app.services.manufacturer_discovery import ManufacturerDiscoveryService
from app.services.specpolice import SpecPoliceService

FIXTURES_DIR = Path(__file__).parent / "fixtures"
AMAZON_IPHONE_HTML = (FIXTURES_DIR / "amazon_in_iphone15.html").read_text(encoding="utf-8")
OFFICIAL_IPHONE_HTML = (FIXTURES_DIR / "official_apple_iphone15.html").read_text(encoding="utf-8")


def test_printer_ink_tank_vs_cartridge_tco_and_presets() -> None:
    svc = AfterBuyService()
    ink_tank_spec = SpecPoliceResult(
        identity=ProductIdentity(brand="Epson", model="EcoTank L3250", category="printers"),
        verdict="verified",
        summary="ok",
        verified_at="2026-11-30T12:00:00Z",
    )
    cartridge_spec = SpecPoliceResult(
        identity=ProductIdentity(brand="HP", model="DeskJet 2331", category="printers"),
        verdict="verified",
        summary="ok",
        verified_at="2026-11-30T12:00:00Z",
    )

    tank_light = svc.estimate(
        listing_snapshot={"title": "Epson EcoTank L3250 Ink Tank Printer", "price_inr": 15499},
        spec_result=ink_tank_spec,
        preset="light",
    )
    tank_mod = svc.estimate(
        listing_snapshot={"title": "Epson EcoTank L3250 Ink Tank Printer", "price_inr": 15499},
        spec_result=ink_tank_spec,
        preset="moderate",
    )
    tank_heavy = svc.estimate(
        listing_snapshot={"title": "Epson EcoTank L3250 Ink Tank Printer", "price_inr": 15499},
        spec_result=ink_tank_spec,
        preset="heavy",
    )
    assert tank_light.ongoing_3yr_inr < tank_mod.ongoing_3yr_inr < tank_heavy.ongoing_3yr_inr
    assert len(tank_mod.yearly_projection) == 5
    assert tank_mod.yearly_projection[4].cumulative_inr == tank_mod.year_5_total_inr

    cartridge_mod = svc.estimate(
        listing_snapshot={"title": "HP DeskJet 2331 Inkjet Cartridge Printer", "price_inr": 4499},
        spec_result=cartridge_spec,
        preset="moderate",
    )
    # Cartridge printer 3-yr ongoing cost far exceeds ink tank ongoing cost
    assert cartridge_mod.ongoing_3yr_inr > tank_mod.ongoing_3yr_inr * 2
    assert "high consumable alert" in cartridge_mod.cost_driver_summary.lower()


def test_smartphone_includes_specpolice_missing_charger_addon() -> None:
    svc = AfterBuyService()
    sp = SpecPoliceResult(
        identity=ProductIdentity(brand="Apple", model="iPhone 15", category="smartphones"),
        verdict="verified",
        summary="ok",
        hidden_limitations=[
            HiddenLimitation(
                title="Charger / Power Adapter Not Included",
                explanation="Power adapter sold separately.",
                evidence_url="https://support.apple.com/en-in/111831",
                retrieved_at="2026-11-30T12:00:00Z",
            )
        ],
        verified_at="2026-11-30T12:00:00Z",
    )
    res = svc.estimate(
        listing_snapshot={"title": "Apple iPhone 15", "price_inr": 59900, "marketplace": "amazon_in"},
        spec_result=sp,
        preset="moderate",
    )
    assert res.missing_essentials_inr == 1900.0
    assert any(
        item.source_type == "specpolice_finding" and "adapter" in item.label.lower()
        for item in res.breakdown
    )


def test_dos_laptop_surfaces_os_assumption() -> None:
    svc = AfterBuyService()
    sp = SpecPoliceResult(
        identity=ProductIdentity(brand="HP", model="HP Professional 15", category="laptops"),
        verdict="unavailable",
        summary="unavailable",
        verified_at="2026-11-30T12:00:00Z",
    )
    res = svc.estimate(
        listing_snapshot={
            "title": "HP Professional 15 (2026) Core 3 100U",
            "price_inr": 48969,
            "specs": {"Operating System": "DOS"},
        },
        spec_result=sp,
        preset="moderate",
    )
    assert any("dos" in a.key.lower() for a in res.assumptions)
    assert "dos" in res.cost_driver_summary.lower()


@pytest.mark.asyncio
async def test_full_pipeline_populates_cost_result_and_recalculates_with_zero_api_calls() -> None:
    official_url = "https://www.apple.com/in/iphone-15/specs/"

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/google":
            return httpx.Response(
                200,
                json={
                    "organic_results": [
                        {
                            "title": "iPhone 15 - Technical Specifications - Apple (IN)",
                            "link": official_url,
                            "snippet": "Official Apple specs.",
                        }
                    ]
                },
            )
        if request.url.path == "/scrape":
            target = request.url.params.get("url", "")
            if "amazon.in" in target:
                return httpx.Response(200, text=AMAZON_IPHONE_HTML)
            if "apple.com" in target:
                return httpx.Response(200, text=OFFICIAL_IPHONE_HTML)
        return httpx.Response(404)

    get_settings.cache_clear()
    app = create_app()
    store = InMemoryInvestigationStore()
    cache = InMemoryCacheStore()
    client = ScrapingdogClient(
        api_key="mock-key",
        transport=httpx.MockTransport(handler),
        max_retries=1,
    )
    discovery = ManufacturerDiscoveryService(scrapingdog_client=client, cache_store=cache)
    llm = LLMAdapter(scrapingdog_client=client, enabled=False)
    service = InvestigationService(
        store=store,
        scrapingdog_client=client,
        specpolice_service=SpecPoliceService(discovery_service=discovery, llm_adapter=llm),
        afterbuy_service=AfterBuyService(),
        cache_store=cache,
    )
    app.state.investigation_service = service

    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as api:
        r = await api.post(
            "/api/v1/investigations",
            json={"url": "https://www.amazon.in/dp/B0CHX2F5QT"},
        )
        inv_id = r.json()["id"]
        for _ in range(60):
            done = (await api.get(f"/api/v1/investigations/{inv_id}")).json()
            if done["status"] in ("completed", "failed"):
                break
            await asyncio.sleep(0.02)

        assert done["status"] == "completed"
        assert done["cost_result"] is not None
        assert done["cost_result"]["selected_preset"] == "moderate"
        assert done["cost_result"]["missing_essentials_inr"] == 1900.0
        calls_before_recalc = client.total_api_calls

        # Switch preset to light -> 0 Scrapingdog calls!
        recalc = await api.post(
            f"/api/v1/investigations/{inv_id}/costs",
            json={"preset": "light"},
        )
        assert recalc.status_code == 200
        updated = recalc.json()
        assert updated["cost_result"]["selected_preset"] == "light"
        assert updated["cost_result"]["year_3_total_inr"] < done["cost_result"]["year_3_total_inr"]
        assert client.total_api_calls == calls_before_recalc

    await service.aclose()
