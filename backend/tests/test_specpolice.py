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


@pytest.mark.asyncio
async def test_connectivity_usb_with_wifi_interface_support_is_ambiguous_not_contradiction() -> None:
    """
    Flipkart Epson L3250 regression: Connectivity='USB' (never 'USB only') while title
    says Wi-Fi and Interface Support lists 'Wi-Fi, Wi-Fi Direct, USB' must be treated
    as Ambiguous / incomplete — NOT a hard red contradiction.
    """
    official_url = "https://www.epson.co.in/ecotank-l3250/specs"
    listing = ExtractedListing(
        marketplace="flipkart",
        listing_id="itm64fa60fa429b5",
        canonical_url="https://www.flipkart.com/epson-l3250/p/itm64fa60fa429b5",
        title="Epson L3250 Multi-function WiFi Color Ink Tank Printer",
        brand="Epson",
        model_number="L3250",
        price_inr=14528.0,
        specs={
            "Brand": "Epson",
            "Connectivity": "USB",
            "Interface Support": "Wi-Fi, Wi-Fi Direct, USB",
            "Duplex Printing": "Manual",
        },
    )

    assert detect_internal_contradictions(listing) == []

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/google":
            return httpx.Response(
                200,
                json={
                    "organic_results": [
                        {
                            "title": "Epson EcoTank L3250 Specifications | Epson India",
                            "link": official_url,
                            "snippet": "Epson EcoTank L3250 official specs",
                        }
                    ]
                },
            )
        if request.url.path == "/scrape":
            return httpx.Response(200, text=OFFICIAL_PRINTER_HTML)
        return httpx.Response(404)

    cache = InMemoryCacheStore()
    client = ScrapingdogClient(
        api_key="mock-key",
        transport=httpx.MockTransport(handler),
        max_retries=1,
    )
    service = SpecPoliceService(
        discovery_service=ManufacturerDiscoveryService(
            scrapingdog_client=client, cache_store=cache
        ),
        llm_adapter=LLMAdapter(scrapingdog_client=client, enabled=False),
    )

    result, _ = await service.verify_listing(listing)
    assert result.internal_contradictions == []
    assert result.counts.contradiction == 0
    conn_claims = [c for c in result.claims if c.attribute == "Connectivity"]
    assert len(conn_claims) == 1
    assert conn_claims[0].status == "Ambiguous"
    assert "usb only" in conn_claims[0].explanation.lower()
    await client.aclose()


@pytest.mark.asyncio
async def test_llm_ungrounded_evidence_snippet_rejected_while_grounded_accepted() -> None:
    """
    Tightened Gemini evidence check: even when evidence_url IS a valid retrieved official URL,
    a claim whose quoted evidence_snippet does not appear in the retrieved official text
    must be rejected / kept Unverified, while a genuinely grounded quote is accepted.
    """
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
                    "summary": "Checked Apple iPhone 15 specs.",
                    "claims": [
                        {
                            "attribute": "Battery",
                            "marketplace_value": "5000 mAh",
                            "official_value": "3349 mAh",
                            "status": "Contradiction",
                            "severity": "high",
                            "explanation": "Hallucinated battery figure not in official doc.",
                            "evidence_url": official_url,
                            "evidence_snippet": "Battery capacity: 3349 mAh Li-Ion",
                        },
                        {
                            "attribute": "Processor",
                            "marketplace_value": "A16 Bionic",
                            "official_value": "A16 Bionic chip",
                            "status": "Matched",
                            "severity": "info",
                            "explanation": "Confirmed by Apple tech specs.",
                            "evidence_url": official_url,
                            "evidence_snippet": "A16 Bionic chip",
                        },
                    ],
                    "hidden_limitations": [],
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
        # Ungrounded Battery claim (3349 mAh is NOT in official_apple_iphone15.html) MUST be rejected
        assert all(c["attribute"] != "Battery" for c in sp["claims"])
        assert sp["counts"]["contradiction"] == 0
        # Grounded Processor claim ("A16 Bionic chip" IS in official_apple_iphone15.html) MUST be accepted
        proc = [c for c in sp["claims"] if c["attribute"] == "Processor"]
        assert len(proc) == 1
        assert proc[0]["status"] == "Matched"

    await service.aclose()


def test_camera_dual_depth_vs_triple_ultrawide_macro_is_contradiction() -> None:
    from app.services.specpolice import _compare_values

    status, severity, explanation = _compare_values(
        "Camera",
        "108 MP + 2 MP depth dual camera",
        "108 MP main + 8 MP ultrawide + 2 MP macro triple camera",
        variant_mismatch=False,
    )
    assert status == "Contradiction"
    assert severity == "high"
    assert "2-camera" in explanation or "mismatch" in explanation.lower()

    # Also test exact Flipkart Redmi Note 13 5G vs Xiaomi India wording
    status2, _, _ = _compare_values(
        "Camera",
        "108MP + 2MP (Dual Camera Setup: 108MP Main Camera + 2MP Depth Sensor)",
        "108MP Main Camera(f/1.75) 3X In-Sensor Zoom 6P Lens 8MP Ultra-Wide Camera (f/2.2) 2MP Macro Camera (f/2.4) LED flash",
        variant_mismatch=False,
    )
    assert status2 == "Contradiction"


def test_camera_main_sensor_only_is_not_flagged_as_contradiction() -> None:
    from app.services.specpolice import _compare_values

    status, _, _ = _compare_values(
        "Camera",
        "108 MP main camera",
        "108 MP main + 8 MP ultrawide + 2 MP macro triple camera",
        variant_mismatch=False,
    )
    assert status != "Contradiction"
    assert status == "Matched"


def test_user_interface_not_matched_as_connectivity_and_combined_for_os() -> None:
    from app.services.specpolice import (
        _combined_marketplace_os_value,
        _compare_values,
        _find_spec_by_canonical,
    )

    specs = {
        "Operating System": "Android 13",
        "User Interface": "MIUI 14 (Based on Android 13)",
        "Supported Networks": "5G, 4G LTE, WCDMA, GSM",
    }

    # User Interface must never leak into Connectivity
    conn = _find_spec_by_canonical(specs, "Connectivity")
    assert conn == "5G, 4G LTE, WCDMA, GSM"

    # Even if only User Interface is present, Connectivity stays None
    assert _find_spec_by_canonical({"User Interface": "MIUI 14"}, "Connectivity") is None

    # Operating System combines User Interface and matches official MIUI 14
    combined_os = _combined_marketplace_os_value(specs)
    assert combined_os == "MIUI 14 (Based on Android 13)"
    status, _, _ = _compare_values("Operating System", combined_os, "MIUI 14", variant_mismatch=False)
    assert status == "Matched"


def test_android_version_vs_oem_skin_is_not_contradiction() -> None:
    from app.services.specpolice import _compare_values

    # Android 13 vs MIUI 14 must NOT flag a numeric contradiction (13 != 14)
    status, _, _ = _compare_values("Operating System", "Android 13", "MIUI 14", variant_mismatch=False)
    assert status == "Ambiguous"

    # Real Android version mismatch or OS family mismatch must still flag Contradiction
    status_ver, _, _ = _compare_values("Operating System", "Android 14", "Android 13", variant_mismatch=False)
    assert status_ver == "Contradiction"

    status_fam, _, _ = _compare_values("Operating System", "Windows 11 Home", "FreeDOS", variant_mismatch=False)
    assert status_fam == "Contradiction"


@pytest.mark.asyncio
async def test_rescue_agent_retries_js_render_when_official_brand_page_is_empty_spa() -> None:
    scrape_calls: list[dict[str, str]] = []
    hp_url = "https://support.hp.com/in-en/document/deskjet-2331-specs"

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/google":
            return httpx.Response(
                200,
                json={
                    "organic_results": [
                        {
                            "title": "HP DeskJet 2331 Specifications | HP Support",
                            "link": hp_url,
                            "snippet": "Official HP India specifications.",
                        }
                    ]
                },
            )
        if request.url.path == "/scrape":
            params = dict(request.url.params)
            scrape_calls.append(params)
            if params.get("dynamic") == "true":
                return httpx.Response(
                    200,
                    text=(
                        "<html><head><title>HP DeskJet 2331 Specs</title></head>"
                        "<body><table>"
                        "<tr><th>Connectivity</th><td>1 Hi-Speed USB 2.0 (No Wi-Fi)</td></tr>"
                        "<tr><th>Duplex Printing</th><td>Manual</td></tr>"
                        "</table>"
                        "<p>USB cable not included; sold separately.</p>"
                        "</body></html>"
                    ),
                )
            # Static first attempt returns an empty SPA shell
            return httpx.Response(
                200,
                text="<html><head><title>HP Support</title></head><body><div id='root'></div></body></html>",
            )
        return httpx.Response(404)

    cache = InMemoryCacheStore()
    async with ScrapingdogClient(
        api_key="mock-key",
        transport=httpx.MockTransport(handler),
        max_retries=1,
    ) as client:
        discovery = ManufacturerDiscoveryService(
            scrapingdog_client=client,
            cache_store=cache,
            enable_rescue_agent=True,
        )
        res = await discovery.discover_official_specs(
            brand="HP",
            model="DeskJet 2331",
            category="printers",
        )
        assert len(res.documents) == 1
        assert res.documents[0].url == hp_url
        assert "Connectivity" in res.documents[0].specs
        assert "USB 2.0" in res.documents[0].specs["Connectivity"]
        # Verified static first, then 1 bounded dynamic=true retry
        assert len(scrape_calls) == 2
        assert scrape_calls[0].get("dynamic") == "false"
        assert scrape_calls[1].get("dynamic") == "true"

        # Cached repeat hits cache with zero extra calls
        cached = await discovery.discover_official_specs(
            brand="HP",
            model="DeskJet 2331",
            category="printers",
        )
        assert cached.cache_hit is True
        assert len(scrape_calls) == 2


@pytest.mark.asyncio
async def test_rescue_agent_uses_google_ai_mode_only_when_official_domain_cited_and_rejects_third_party() -> None:
    def third_party_only_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/google":
            return httpx.Response(200, json={"organic_results": []})
        if request.url.path == "/google/ai_mode":
            return httpx.Response(
                200,
                json={
                    "text_blocks": [
                        {"type": "paragraph", "snippet": "Connectivity: USB 2.0 only."}
                    ],
                    "references": [
                        {
                            "title": "HP DeskJet 2331 review - 91mobiles",
                            "link": "https://www.91mobiles.com/hp-deskjet-2331",
                            "snippet": "Third party site must be rejected.",
                        }
                    ],
                },
            )
        return httpx.Response(404)

    def official_cited_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/google":
            return httpx.Response(200, json={"organic_results": []})
        if request.url.path == "/google/ai_mode":
            return httpx.Response(
                200,
                json={
                    "text_blocks": [
                        {"type": "paragraph", "snippet": "HP DeskJet 2331 official technical specifications:"},
                        {
                            "type": "list",
                            "list": [
                                {"snippet": "Connectivity: 1 Hi-Speed USB 2.0 (No Wi-Fi)"},
                                {"snippet": "Duplex Printing: Manual"},
                                {"snippet": "Box Contents: USB cable not included in box, sold separately."},
                            ],
                        },
                    ],
                    "references": [
                        {
                            "title": "HP DeskJet 2331 Specifications - HP Support India",
                            "link": "https://support.hp.com/in-en/document/ish_deskjet_2331",
                            "snippet": "Official HP India specification page.",
                        }
                    ],
                },
            )
        return httpx.Response(404)

    # 1) Third-party reference only -> MUST reject (no fabrication!)
    async with ScrapingdogClient(
        api_key="mock-key",
        transport=httpx.MockTransport(third_party_only_handler),
        max_retries=1,
    ) as client_tp:
        disc_tp = ManufacturerDiscoveryService(
            scrapingdog_client=client_tp,
            cache_store=InMemoryCacheStore(),
            enable_rescue_agent=True,
        )
        res_tp = await disc_tp.discover_official_specs(
            brand="HP",
            model="DeskJet 2331",
            category="printers",
        )
        assert res_tp.documents == []

    # 2) Official support.hp.com reference -> ACCEPTED, structured specs & caveat extracted
    async with ScrapingdogClient(
        api_key="mock-key",
        transport=httpx.MockTransport(official_cited_handler),
        max_retries=1,
    ) as client_ok:
        disc_ok = ManufacturerDiscoveryService(
            scrapingdog_client=client_ok,
            cache_store=InMemoryCacheStore(),
            enable_rescue_agent=True,
        )
        res_ok = await disc_ok.discover_official_specs(
            brand="HP",
            model="DeskJet 2331",
            category="printers",
        )
        assert len(res_ok.documents) == 1
        doc = res_ok.documents[0]
        assert doc.url == "https://support.hp.com/in-en/document/ish_deskjet_2331"
        assert doc.source_type == "manufacturer_manual"
        assert doc.specs.get("Connectivity") == "1 Hi-Speed USB 2.0 (No Wi-Fi)"
        assert doc.specs.get("Duplex Printing") == "Manual"
        assert any("sold separately" in n.lower() for n in doc.limitation_notes)
