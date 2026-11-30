from __future__ import annotations

import asyncio
import json
from pathlib import Path

import httpx
import pytest

from app.clients.llm import LLMAdapter
from app.clients.scrapingdog import ScrapingdogClient
from app.core.config import get_settings
from app.db.cache import InMemoryCacheStore
from app.db.repository import InMemoryInvestigationStore
from app.main import create_app
from app.services.investigations import InvestigationService
from app.services.listing_parser import ExtractedListing, parse_marketplace_html
from app.services.manufacturer_discovery import ManufacturerDiscoveryService
from app.services.specpolice import (
    SpecPoliceService,
    detect_internal_contradictions,
)

FIXTURES_DIR = Path(__file__).parent / "fixtures"
AMAZON_IPHONE_HTML = (FIXTURES_DIR / "amazon_in_iphone15.html").read_text(encoding="utf-8")
FLIPKART_IPHONE_HTML = (FIXTURES_DIR / "flipkart_iphone15.html").read_text(encoding="utf-8")
OFFICIAL_IPHONE_HTML = (FIXTURES_DIR / "official_apple_iphone15.html").read_text(encoding="utf-8")
OFFICIAL_IPHONE_PRO_HTML = (FIXTURES_DIR / "official_apple_iphone15_pro.html").read_text(encoding="utf-8")
AMAZON_PRINTER_HTML = (FIXTURES_DIR / "amazon_in_printer_epson_l3250.html").read_text(encoding="utf-8")
OFFICIAL_PRINTER_HTML = (FIXTURES_DIR / "official_epson_l3250.html").read_text(encoding="utf-8")


async def _poll_until_done(api: httpx.AsyncClient, inv_id: str) -> dict:
    for _ in range(60):
        resp = await api.get(f"/api/v1/investigations/{inv_id}")
        assert resp.status_code == 200
        body = resp.json()
        if body["status"] in ("completed", "failed"):
            return body
        await asyncio.sleep(0.02)
    raise AssertionError("Investigation timed out in test")


def _build_full_service(
    handler,
    *,
    enable_llm: bool = False,
):
    get_settings.cache_clear()
    app = create_app()
    store = InMemoryInvestigationStore()
    cache = InMemoryCacheStore()
    client = ScrapingdogClient(
        api_key="mock-key",
        transport=httpx.MockTransport(handler),
        max_retries=1,
    )
    discovery = ManufacturerDiscoveryService(
        scrapingdog_client=client,
        cache_store=cache,
        cache_ttl_hours=168,
    )
    llm = LLMAdapter(scrapingdog_client=client, enabled=enable_llm)
    specpolice = SpecPoliceService(discovery_service=discovery, llm_adapter=llm)
    service = InvestigationService(
        store=store,
        scrapingdog_client=client,
        specpolice_service=specpolice,
        cache_store=cache,
        ttl_hours=24,
        timeout_seconds=10.0,
    )
    app.state.investigation_service = service
    return app, service


@pytest.mark.asyncio
async def test_accurate_smartphone_listing_verified_and_reused_across_marketplaces() -> None:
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
                            "snippet": "Official Apple India specs for iPhone 15.",
                        },
                        {
                            "title": "iPhone 15 review - GSMArena",
                            "link": "https://www.gsmarena.com/apple_iphone_15.php",
                            "snippet": "Third-party site should be ignored.",
                        },
                    ]
                },
            )
        if request.url.path == "/scrape":
            target = request.url.params.get("url", "")
            if "amazon.in" in target:
                return httpx.Response(200, text=AMAZON_IPHONE_HTML)
            if "flipkart.com" in target:
                return httpx.Response(200, text=FLIPKART_IPHONE_HTML)
            if "apple.com" in target:
                return httpx.Response(200, text=OFFICIAL_IPHONE_HTML)
        return httpx.Response(404)

    app, service = _build_full_service(handler, enable_llm=False)
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as api:
        # 1. Amazon India smartphone investigation
        r1 = await api.post(
            "/api/v1/investigations",
            json={"url": "https://www.amazon.in/dp/B0CHX2F5QT"},
        )
        assert r1.status_code == 202
        done1 = await _poll_until_done(api, r1.json()["id"])

        assert done1["status"] == "completed"
        assert done1["cost_result"] is None
        sp = done1["spec_result"]
        assert sp is not None
        assert sp["identity"]["category"] == "smartphones"
        assert sp["identity"]["brand"] == "Apple"
        assert sp["identity"]["regional_variant"] == "India (HN/A)"
        assert sp["verdict"] == "verified"
        assert sp["counts"]["matched"] >= 3
        assert sp["counts"]["contradiction"] == 0
        assert sp["manufacturer_cache_hit"] is False
        assert any(
            "charger" in lim["title"].lower() or "power adapter" in lim["explanation"].lower()
            for lim in sp["hidden_limitations"]
        )
        assert any(s["url"] == official_url for s in done1["sources"])
        assert service.scrapingdog_client.google_search_call_count == 1
        assert service.scrapingdog_client.scrape_call_count == 2  # Amazon + Apple

        # 2. Repeat Amazon India request -> full investigation reuse (0 Scrapingdog calls)
        r_repeat = await api.post(
            "/api/v1/investigations",
            json={"url": "https://www.amazon.in/dp/B0CHX2F5QT"},
        )
        assert r_repeat.status_code == 200
        assert r_repeat.json()["reused"] is True
        assert service.scrapingdog_client.total_api_calls == 3

        # 3. Flipkart listing for the SAME iPhone 15 -> reuses cached Apple official specs (0 extra Google/Apple calls!)
        r2 = await api.post(
            "/api/v1/investigations",
            json={
                "url": "https://www.flipkart.com/apple-iphone-15-black-128-gb/p/itm6ac6485515ae4?pid=MOBGTAGPTB3VS24W"
            },
        )
        assert r2.status_code == 202
        done2 = await _poll_until_done(api, r2.json()["id"])
        assert done2["spec_result"]["manufacturer_cache_hit"] is True
        assert service.scrapingdog_client.google_search_call_count == 1  # unchanged!
        assert service.scrapingdog_client.scrape_call_count == 3  # +1 Flipkart only, 0 Apple!

    await service.aclose()


@pytest.mark.asyncio
async def test_printer_contradiction_and_hidden_limitations() -> None:
    official_url = "https://www.epson.co.in/ecotank-l3250/specs"

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/google":
            return httpx.Response(
                200,
                json={
                    "organic_results": [
                        {
                            "title": "Epson EcoTank L3250 Specifications | Epson India",
                            "link": official_url,
                            "snippet": "Official Epson India specifications for EcoTank L3250.",
                        }
                    ]
                },
            )
        if request.url.path == "/scrape":
            target = request.url.params.get("url", "")
            if "amazon.in" in target:
                return httpx.Response(200, text=AMAZON_PRINTER_HTML)
            if "epson.co.in" in target:
                return httpx.Response(200, text=OFFICIAL_PRINTER_HTML)
        return httpx.Response(404)

    app, service = _build_full_service(handler, enable_llm=False)
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as api:
        r = await api.post(
            "/api/v1/investigations",
            json={"url": "https://www.amazon.in/Epson-L3250/dp/B09G9BL5CP"},
        )
        done = await _poll_until_done(api, r.json()["id"])

        sp = done["spec_result"]
        assert sp["identity"]["category"] == "printers"
        assert sp["verdict"] == "discrepancies_found"
        assert sp["counts"]["contradiction"] >= 1
        duplex_claims = [c for c in sp["claims"] if c["attribute"] == "Duplex Printing"]
        assert len(duplex_claims) == 1
        assert duplex_claims[0]["status"] == "Contradiction"
        assert duplex_claims[0]["evidence_url"] == official_url
        assert "manual" in duplex_claims[0]["explanation"].lower()
        assert len(sp["hidden_limitations"]) >= 1

    await service.aclose()


def test_internal_listing_contradictions_detected_without_external_calls() -> None:
    bad_phone = ExtractedListing(
        marketplace="amazon_in",
        listing_id="B0TEST0001",
        canonical_url="https://www.amazon.in/dp/B0TEST0001",
        title="Acme Phone X 5G (256 GB, 12 GB RAM) - 108 MP Camera",
        brand="Acme",
        specs={
            "Internal Storage": "128 GB",
            "RAM": "8 GB",
            "Camera": "48 MP Dual Camera",
        },
        highlights=["108 MP Flagship Sensor"],
    )
    issues = detect_internal_contradictions(bad_phone)
    attrs = {i.attribute for i in issues}
    assert {"Storage", "RAM", "Camera"}.issubset(attrs)

    bad_printer = ExtractedListing(
        marketplace="amazon_in",
        listing_id="B0TEST0002",
        canonical_url="https://www.amazon.in/dp/B0TEST0002",
        title="HP DeskJet 2331 Wi-Fi Auto Duplex Color Printer",
        brand="HP",
        specs={
            "Connectivity Technology": "USB Only",
            "Duplex Printing": "Manual",
            "Printer Output": "Monochrome",
        },
    )
    printer_issues = detect_internal_contradictions(bad_printer)
    p_attrs = {i.attribute for i in printer_issues}
    assert {"Duplex Printing", "Connectivity", "Color Output"}.issubset(p_attrs)


@pytest.mark.asyncio
async def test_wrong_variant_matching_flagged_as_ambiguous() -> None:
    pro_url = "https://www.apple.com/in/iphone-15-pro/specs/"

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/google":
            return httpx.Response(
                200,
                json={
                    "organic_results": [
                        {
                            "title": "iPhone 15 Pro - Technical Specifications - Apple (IN)",
                            "link": pro_url,
                            "snippet": "iPhone 15 Pro specs.",
                        }
                    ]
                },
            )
        if request.url.path == "/scrape":
            target = request.url.params.get("url", "")
            if "amazon.in" in target:
                return httpx.Response(200, text=AMAZON_IPHONE_HTML)
            if "apple.com" in target:
                return httpx.Response(200, text=OFFICIAL_IPHONE_PRO_HTML)
        return httpx.Response(404)

    app, service = _build_full_service(handler, enable_llm=False)
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as api:
        r = await api.post(
            "/api/v1/investigations",
            json={"url": "https://www.amazon.in/dp/B0CHX2F5QT"},
        )
        done = await _poll_until_done(api, r.json()["id"])

        sp = done["spec_result"]
        assert sp["identity"]["variant_match_status"] == "mismatch_risk"
        assert sp["identity"]["variant_warning"] is not None
        assert sp["counts"]["matched"] == 0
        assert sp["counts"]["ambiguous"] >= 1

    await service.aclose()


@pytest.mark.asyncio
async def test_unavailable_manufacturer_info_never_fabricates() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/google":
            return httpx.Response(
                200,
                json={
                    "organic_results": [
                        {
                            "title": "Random third-party blog",
                            "link": "https://www.91mobiles.com/some-phone",
                            "snippet": "Unofficial rumors.",
                        }
                    ]
                },
            )
        if request.url.path == "/scrape":
            return httpx.Response(200, text=AMAZON_IPHONE_HTML)
        return httpx.Response(404)

    app, service = _build_full_service(handler, enable_llm=False)
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as api:
        r = await api.post(
            "/api/v1/investigations",
            json={"url": "https://www.amazon.in/dp/B0CHX2F5QT"},
        )
        done = await _poll_until_done(api, r.json()["id"])

        sp = done["spec_result"]
        assert sp["verdict"] == "unavailable"
        assert sp["counts"]["matched"] == 0
        assert sp["counts"]["contradiction"] == 0
        assert sp["counts"]["unverified"] >= 1
        assert all(c["official_value"] is None for c in sp["claims"])
        assert all(c["status"] == "Unverified" for c in sp["claims"])

    await service.aclose()


@pytest.mark.asyncio
async def test_llm_fabricated_evidence_url_is_rejected() -> None:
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
                            "snippet": "Official Apple India specs.",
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
        if request.url.path == "/chatgpt/":
            llm_json = json.dumps(
                {
                    "summary": "Verified Apple iPhone 15 against Apple India specs.",
                    "claims": [
                        {
                            "attribute": "Fake Spec",
                            "marketplace_value": "100W",
                            "official_value": "20W",
                            "status": "Contradiction",
                            "severity": "high",
                            "explanation": "Invented claim with hallucinated URL",
                            "evidence_url": "https://hallucinated.example.com/fake",
                            "evidence_snippet": "20W",
                        }
                    ],
                    "hidden_limitations": [
                        {
                            "title": "Invented Limitation",
                            "explanation": "Not backed by retrieved URL",
                            "evidence_url": "https://hallucinated.example.com/fake",
                        }
                    ],
                }
            )
            return httpx.Response(
                200,
                json={
                    "conversation": [
                        {
                            "role": "assistant",
                            "content": [{"type": "paragraph", "text": llm_json}],
                        }
                    ]
                },
            )
        return httpx.Response(404)

    app, service = _build_full_service(handler, enable_llm=True)
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as api:
        r = await api.post(
            "/api/v1/investigations",
            json={"url": "https://www.amazon.in/dp/B0CHX2F5QT"},
        )
        done = await _poll_until_done(api, r.json()["id"])

        sp = done["spec_result"]
        assert sp["llm_provider_used"] == "scrapingdog_chatgpt"
        assert all(c["attribute"] != "Fake Spec" for c in sp["claims"])
        assert all(lim["title"] != "Invented Limitation" for lim in sp["hidden_limitations"])

    await service.aclose()


def test_catalog_urls_are_rejected_and_detail_bullets_mpn_extracted() -> None:
    from app.clients.scrapingdog import GoogleSearchResult
    from app.services.manufacturer_discovery import _score_candidate

    catalog = GoogleSearchResult(
        title="HP Laptops India",
        link="https://www.hp.com/in-en/shop/listings/laptops",
        snippet="Browse all HP laptops",
    )
    spec_doc = GoogleSearchResult(
        title="HP 15-fd0123tu Specifications | HP Support",
        link="https://support.hp.com/in-en/document/ish_123456",
        snippet="HP 15-fd0123tu Intel Core 3 100U 8GB DDR5 512GB SSD technical specifications",
    )
    assert _score_candidate(catalog, brand="HP", model="HP 15", model_number="15-fd0123tu") == -1
    assert _score_candidate(spec_doc, brand="HP", model="HP 15", model_number="15-fd0123tu") > 120

    amazon_bullets_html = """
    <html><body>
      <span id="productTitle">HP Professional 15 (2026), Intel Core 3 100U</span>
      <a id="bylineInfo">Visit the HP Store</a>
      <div id="detailBullets_feature_div">
        <ul>
          <li><span class="a-text-bold">Part Number : </span><span>9Y123PA</span></li>
          <li><span class="a-text-bold">Item model number : </span><span>15-fd0123tu</span></li>
        </ul>
      </div>
    </body></html>
    """
    parsed = parse_marketplace_html(
        "amazon_in",
        amazon_bullets_html,
        canonical_url="https://www.amazon.in/dp/B0GHSYD43X",
        listing_id="B0GHSYD43X",
    )
    assert parsed.model_number == "15-fd0123tu"
    assert parsed.specs["Part Number"] == "9Y123PA"
