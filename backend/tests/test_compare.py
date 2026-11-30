from __future__ import annotations

import asyncio
from pathlib import Path

import httpx
import pytest

from app.clients.scrapingdog import ScrapingdogClient
from app.core.config import get_settings
from app.db.repository import InMemoryInvestigationStore
from app.main import create_app
from app.schemas.specpolice import ProductIdentity, SpecPoliceResult
from app.services.afterbuy import AfterBuyService
from app.services.compare import CompareService
from app.services.investigations import InvestigationService

FIXTURES_DIR = Path(__file__).parent / "fixtures"
AMAZON_IPHONE_HTML = (FIXTURES_DIR / "amazon_in_iphone15.html").read_text(encoding="utf-8")
FLIPKART_IPHONE_HTML = (FIXTURES_DIR / "flipkart_iphone15.html").read_text(encoding="utf-8")


def test_compare_service_detects_tco_crossover_between_ink_tank_and_cartridge_printers() -> None:
    from app.db.repository import InvestigationRecord

    tank = InvestigationRecord(
        id="tank-1",
        marketplace="amazon_in",
        listing_id="B0TANK0001",
        canonical_url="https://www.amazon.in/dp/B0TANK0001",
        status="completed",
        progress_pct=100,
        listing_snapshot={
            "title": "Epson EcoTank L3250 Ink Tank Printer",
            "brand": "Epson",
            "price_inr": 15499.0,
            "marketplace": "amazon_in",
            "specs": {"Connectivity": "Wi-Fi, USB"},
        },
        spec_result=SpecPoliceResult(
            identity=ProductIdentity(brand="Epson", model="EcoTank L3250", category="printers"),
            verdict="verified",
            summary="verified",
            verified_at="2026-11-30T12:00:00Z",
        ).model_dump(mode="json"),
    )
    cartridge = InvestigationRecord(
        id="cart-1",
        marketplace="amazon_in",
        listing_id="B0CART0001",
        canonical_url="https://www.amazon.in/dp/B0CART0001",
        status="completed",
        progress_pct=100,
        listing_snapshot={
            "title": "HP DeskJet 2331 Inkjet Cartridge Printer",
            "brand": "HP",
            "price_inr": 4499.0,
            "marketplace": "amazon_in",
            "specs": {"Connectivity": "USB Only"},
        },
        spec_result=SpecPoliceResult(
            identity=ProductIdentity(brand="HP", model="DeskJet 2331", category="printers"),
            verdict="verified",
            summary="verified",
            verified_at="2026-11-30T12:00:00Z",
        ).model_dump(mode="json"),
    )

    comp = CompareService(afterbuy=AfterBuyService()).compare(
        [tank, cartridge], preset="moderate"
    )
    assert comp.lowest_upfront_id == "cart-1"
    # Higher-upfront Ink Tank wins 3-Year TCO due to vastly lower ink costs!
    assert comp.lowest_3yr_tco_id == "tank-1"
    assert "more upfront" in comp.takeaway.lower()
    assert "saves" in comp.takeaway.lower()


@pytest.mark.asyncio
async def test_recent_and_compare_endpoints_spend_zero_extra_credits() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        target = request.url.params.get("url", "")
        if "amazon.in" in target:
            return httpx.Response(200, text=AMAZON_IPHONE_HTML)
        if "flipkart.com" in target:
            return httpx.Response(200, text=FLIPKART_IPHONE_HTML)
        return httpx.Response(404)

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
        afterbuy_service=AfterBuyService(),
    )
    app.state.investigation_service = service

    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as api:
        r1 = await api.post(
            "/api/v1/investigations",
            json={"url": "https://www.amazon.in/dp/B0CHX2F5QT"},
        )
        r2 = await api.post(
            "/api/v1/investigations",
            json={
                "url": "https://www.flipkart.com/apple-iphone-15-black-128-gb/p/itm6ac6485515ae4?pid=MOBGTAGPTB3VS24W"
            },
        )
        id1, id2 = r1.json()["id"], r2.json()["id"]

        for inv_id in (id1, id2):
            for _ in range(50):
                st = (await api.get(f"/api/v1/investigations/{inv_id}")).json()["status"]
                if st in ("completed", "failed"):
                    break
                await asyncio.sleep(0.02)

        calls_before = client.total_api_calls

        recent_resp = await api.get("/api/v1/investigations/recent")
        assert recent_resp.status_code == 200
        recent = recent_resp.json()
        assert len(recent) == 2

        comp_resp = await api.post(
            "/api/v1/investigations/compare",
            json={"investigation_ids": [id1, id2], "preset": "moderate"},
        )
        assert comp_resp.status_code == 200
        comp = comp_resp.json()
        assert len(comp["items"]) == 2
        assert comp["lowest_upfront_id"] == id2  # Flipkart ₹58,999 < Amazon ₹59,900
        assert comp["lowest_3yr_tco_id"] == id2
        assert client.total_api_calls == calls_before

        # Reject comparing duplicate IDs
        bad = await api.post(
            "/api/v1/investigations/compare",
            json={"investigation_ids": [id1, id1], "preset": "moderate"},
        )
        assert bad.status_code == 422

    await service.aclose()


def test_compare_excludes_unpriced_listing_from_tco_rankings_and_savings() -> None:
    from app.db.repository import InvestigationRecord

    priced = InvestigationRecord(
        id="priced-1",
        marketplace="amazon_in",
        listing_id="B0PRICE001",
        canonical_url="https://www.amazon.in/dp/B0PRICE001",
        status="completed",
        progress_pct=100,
        listing_snapshot={
            "title": "Epson EcoTank L3250 Ink Tank Printer",
            "brand": "Epson",
            "price_inr": 15499.0,
            "marketplace": "amazon_in",
            "specs": {"Connectivity": "Wi-Fi, USB"},
        },
        spec_result=SpecPoliceResult(
            identity=ProductIdentity(brand="Epson", model="EcoTank L3250", category="printers"),
            verdict="verified",
            summary="verified",
            verified_at="2026-11-30T12:00:00Z",
        ).model_dump(mode="json"),
    )
    unpriced = InvestigationRecord(
        id="unpriced-1",
        marketplace="flipkart",
        listing_id="ITMNOPRICE1",
        canonical_url="https://www.flipkart.com/epson-l3250/p/itmnoprice1",
        status="completed",
        progress_pct=100,
        listing_snapshot={
            "title": "Epson L3250 Multi-Function WiFi Ink Tank Printer",
            "brand": "Epson",
            "price_inr": None,
            "marketplace": "flipkart",
            "specs": {"Connectivity": "Wi-Fi, USB"},
        },
        spec_result=SpecPoliceResult(
            identity=ProductIdentity(brand="Epson", model="EcoTank L3250", category="printers"),
            verdict="verified",
            summary="verified",
            verified_at="2026-11-30T12:00:00Z",
        ).model_dump(mode="json"),
    )

    comp = CompareService(afterbuy=AfterBuyService()).compare(
        [priced, unpriced], preset="moderate"
    )
    unpriced_item = next(i for i in comp.items if i.investigation_id == "unpriced-1")
    assert unpriced_item.price_available is False
    assert unpriced_item.cost_basis_note == "Price unavailable · Running costs only"

    # Unpriced listing must NOT win TCO rankings or trigger fake savings claims
    assert comp.lowest_upfront_id is None
    assert comp.lowest_3yr_tco_id is None
    row_map = {r.metric: r for r in comp.rows}
    assert row_map["Upfront Price"].values["unpriced-1"] == "Price unavailable · Running costs only"
    assert row_map["Upfront Price"].winner_id is None
    assert row_map["3-Year TCO"].winner_id is None
    assert row_map["5-Year TCO"].winner_id is None
    assert row_map["Effective / Month (3Y)"].winner_id is None
    assert "saving up to" not in comp.takeaway.lower()
    assert "saves ₹" not in comp.takeaway.lower()
    assert "excluded" in comp.takeaway.lower()
    assert "price unavailable · running costs only" in comp.takeaway.lower()


def test_compare_shows_no_sole_winner_when_costs_tie() -> None:
    from app.db.repository import InvestigationRecord

    a = InvestigationRecord(
        id="tie-a",
        marketplace="amazon_in",
        listing_id="B0TIE00001",
        canonical_url="https://www.amazon.in/dp/B0TIE00001",
        status="completed",
        progress_pct=100,
        listing_snapshot={
            "title": "Apple iPhone 15 (128 GB) - Black",
            "brand": "Apple",
            "price_inr": 59900.0,
            "marketplace": "amazon_in",
            "specs": {"Storage": "128 GB"},
        },
        spec_result=SpecPoliceResult(
            identity=ProductIdentity(brand="Apple", model="iPhone 15", category="smartphones"),
            verdict="verified",
            summary="verified",
            verified_at="2026-11-30T12:00:00Z",
        ).model_dump(mode="json"),
    )
    b = InvestigationRecord(
        id="tie-b",
        marketplace="flipkart",
        listing_id="ITMTIE0002",
        canonical_url="https://www.flipkart.com/apple-iphone-15/p/itmtie0002",
        status="completed",
        progress_pct=100,
        listing_snapshot={
            "title": "Apple iPhone 15 (128 GB) - Blue",
            "brand": "Apple",
            "price_inr": 59900.0,
            "marketplace": "flipkart",
            "specs": {"Storage": "128 GB"},
        },
        spec_result=SpecPoliceResult(
            identity=ProductIdentity(brand="Apple", model="iPhone 15", category="smartphones"),
            verdict="verified",
            summary="verified",
            verified_at="2026-11-30T12:00:00Z",
        ).model_dump(mode="json"),
    )

    comp = CompareService(afterbuy=AfterBuyService()).compare([a, b], preset="moderate")
    assert comp.lowest_upfront_id is None
    assert comp.lowest_3yr_tco_id is None
    assert comp.most_verified_id is None

    row_map = {r.metric: r for r in comp.rows}
    for metric in (
        "Upfront Price",
        "3-Year TCO",
        "5-Year TCO",
        "3-Yr Ongoing",
        "Effective / Month (3Y)",
    ):
        assert row_map[metric].winner_id is None
    assert "tie" in comp.takeaway.lower()
    assert "no sole" in comp.takeaway.lower()


@pytest.mark.asyncio
async def test_compare_rejects_laptop_and_printer_and_unknown_category_via_api() -> None:
    from app.db.repository import InvestigationRecord

    get_settings.cache_clear()
    app = create_app()
    store = InMemoryInvestigationStore()

    laptop = InvestigationRecord(
        id="lap-1",
        marketplace="amazon_in",
        listing_id="B0LAPTOP01",
        canonical_url="https://www.amazon.in/dp/B0LAPTOP01",
        status="completed",
        progress_pct=100,
        listing_snapshot={
            "title": "HP Professional 15 Intel Core 3 100U (8 GB DDR5 / 512 GB SSD)",
            "brand": "HP",
            "price_inr": 47600.0,
            "marketplace": "amazon_in",
            "specs": {
                "CPU Model": "Intel Core 3",
                "RAM Memory Installed Size": "8 GB",
                "Hard Disk Size": "512 GB",
                "Operating System": "DOS",
            },
        },
        spec_result=SpecPoliceResult(
            identity=ProductIdentity(brand="HP", model="Professional 15", category="laptops"),
            verdict="partial",
            summary="partial",
            verified_at="2026-11-30T12:00:00Z",
        ).model_dump(mode="json"),
        sources=[
            {
                "title": "Amazon India Listing",
                "url": "https://www.amazon.in/dp/B0LAPTOP01",
                "source_type": "marketplace_listing",
                "marketplace": "amazon_in",
                "fetched_at": "2026-11-30T12:00:00Z",
            }
        ],
    )
    printer = InvestigationRecord(
        id="prt-1",
        marketplace="flipkart",
        listing_id="ITMPRINT01",
        canonical_url="https://www.flipkart.com/epson-l3250/p/itmprint01",
        status="completed",
        progress_pct=100,
        listing_snapshot={
            "title": "Epson L3250 Multi-Function WiFi Ink Tank Printer (Color Page Cost 0.33 Rs, Black 0.09)",
            "brand": "Epson",
            "price_inr": 14528.0,
            "marketplace": "flipkart",
            "specs": {"Connectivity": "Wi-Fi, USB", "Duplex Printing": "Manual"},
        },
        spec_result=SpecPoliceResult(
            identity=ProductIdentity(brand="Epson", model="EcoTank L3250", category="printers"),
            verdict="verified",
            summary="verified",
            verified_at="2026-11-30T12:00:00Z",
        ).model_dump(mode="json"),
        sources=[
            {
                "title": "Flipkart Listing",
                "url": "https://www.flipkart.com/epson-l3250/p/itmprint01",
                "source_type": "marketplace_listing",
                "marketplace": "flipkart",
                "fetched_at": "2026-11-30T12:00:00Z",
            }
        ],
    )
    unknown = InvestigationRecord(
        id="unk-1",
        marketplace="amazon_in",
        listing_id="B0UNKNOWN1",
        canonical_url="https://www.amazon.in/dp/B0UNKNOWN1",
        status="completed",
        progress_pct=100,
        listing_snapshot={
            "title": "Mystery Accessory Bundle X1",
            "brand": "Generic",
            "price_inr": 1999.0,
            "marketplace": "amazon_in",
            "specs": {},
        },
        spec_result=SpecPoliceResult(
            identity=ProductIdentity(brand="Generic", model="X1", category="other"),
            verdict="unavailable",
            summary="unavailable",
            verified_at="2026-11-30T12:00:00Z",
        ).model_dump(mode="json"),
    )

    store._records[laptop.id] = laptop
    store._records[printer.id] = printer
    store._records[unknown.id] = unknown

    service = InvestigationService(
        store=store,
        scrapingdog_client=ScrapingdogClient(
            api_key="mock-key",
            transport=httpx.MockTransport(lambda _: httpx.Response(404)),
            max_retries=1,
        ),
        afterbuy_service=AfterBuyService(),
    )
    app.state.investigation_service = service

    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as api:
        # Recent endpoint marks unknown-category item as category_available=False
        recent = (await api.get("/api/v1/investigations/recent")).json()
        by_id = {r["investigation_id"]: r for r in recent}
        assert by_id["lap-1"]["category_available"] is True
        assert by_id["prt-1"]["category_available"] is True
        assert by_id["unk-1"]["category_available"] is False

        # Direct API request comparing a laptop and a printer MUST be rejected
        mixed = await api.post(
            "/api/v1/investigations/compare",
            json={"investigation_ids": ["lap-1", "prt-1"], "preset": "moderate"},
        )
        assert mixed.status_code == 422
        assert "same category" in mixed.json()["message"].lower()

        # Direct API request including an unknown-category item MUST be rejected
        with_unknown = await api.post(
            "/api/v1/investigations/compare",
            json={"investigation_ids": ["lap-1", "unk-1"], "preset": "moderate"},
        )
        assert with_unknown.status_code == 422
        assert "category unavailable" in with_unknown.json()["message"].lower()

    await service.aclose()


@pytest.mark.asyncio
async def test_compare_two_laptops_prioritizes_cpu_ram_storage_and_hides_missing_rows() -> None:
    from app.db.repository import InvestigationRecord

    get_settings.cache_clear()
    app = create_app()
    store = InMemoryInvestigationStore()

    hp = InvestigationRecord(
        id="lap-hp",
        marketplace="amazon_in",
        listing_id="B0GHSYD43X",
        canonical_url="https://www.amazon.in/dp/B0GHSYD43X",
        status="completed",
        progress_pct=100,
        listing_snapshot={
            "title": "HP Professional 15 (2026), Intel (i3 14th Gen) Core 3 100U - (8 GB DDR5/512 GB SSD)",
            "brand": "HP",
            "price_inr": 47600.0,
            "marketplace": "amazon_in",
            "specs": {
                "CPU Model": "Intel Core 3",
                "RAM Memory Installed Size": "8 GB",
                "Hard Disk Size": "512 GB",
                "Operating System": "DOS",
                "Empty Spec": "",
            },
        },
        spec_result=SpecPoliceResult(
            identity=ProductIdentity(brand="HP", model="Professional 15", category="laptops"),
            verdict="unavailable",
            summary="unavailable",
            verified_at="2026-11-30T12:00:00Z",
        ).model_dump(mode="json"),
        sources=[
            {
                "title": "Amazon IN - HP Professional 15",
                "url": "https://www.amazon.in/dp/B0GHSYD43X",
                "source_type": "marketplace_listing",
                "marketplace": "amazon_in",
                "fetched_at": "2026-11-30T12:00:00Z",
            }
        ],
    )
    lenovo = InvestigationRecord(
        id="lap-lenovo",
        marketplace="amazon_in",
        listing_id="B0CL7CMTXS",
        canonical_url="https://www.amazon.in/dp/B0CL7CMTXS",
        status="completed",
        progress_pct=100,
        listing_snapshot={
            "title": "Lenovo V15 G4 AMD Athlon Silver 7120U Laptop 8GB DDR5 Ram, 512 GB SSD PCIe",
            "brand": "Lenovo",
            "price_inr": 50590.0,
            "marketplace": "amazon_in",
            "specs": {
                "CPU Model": "Athlon",
                "RAM Memory Installed Size": "8 GB",
                "Hard Disk Size": "512 GB",
                "Operating System": "Windows 11",
                "Empty Spec": "—",
            },
        },
        spec_result=SpecPoliceResult(
            identity=ProductIdentity(brand="Lenovo", model="V15 G4", category="laptops"),
            verdict="partial",
            summary="partial",
            verified_at="2026-11-30T12:00:00Z",
        ).model_dump(mode="json"),
        sources=[
            {
                "title": "Amazon IN - Lenovo V15 G4",
                "url": "https://www.amazon.in/dp/B0CL7CMTXS",
                "source_type": "marketplace_listing",
                "marketplace": "amazon_in",
                "fetched_at": "2026-11-30T12:00:00Z",
            },
            {
                "title": "Lenovo Official Specs",
                "url": "https://www.lenovo.com/in/en/p/laptops/v15-g4",
                "source_type": "manufacturer_official",
                "marketplace": None,
                "fetched_at": "2026-11-30T12:00:00Z",
            },
        ],
    )

    store._records[hp.id] = hp
    store._records[lenovo.id] = lenovo
    service = InvestigationService(
        store=store,
        scrapingdog_client=ScrapingdogClient(
            api_key="mock-key",
            transport=httpx.MockTransport(lambda _: httpx.Response(404)),
            max_retries=1,
        ),
        afterbuy_service=AfterBuyService(),
    )
    app.state.investigation_service = service

    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as api:
        resp = await api.post(
            "/api/v1/investigations/compare",
            json={"investigation_ids": ["lap-hp", "lap-lenovo"], "preset": "moderate"},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["category"] == "laptops"
        assert [r["metric"] for r in body["key_spec_rows"][:3]] == ["CPU", "RAM", "Storage"]
        # Empty Spec row must be hidden everywhere
        assert all(r["metric"] != "Empty Spec" for r in body["full_spec_rows"])
        assert all(r["metric"] != "Empty Spec" for r in body["rows"])
        # 5-Year TCO & Monthly live in detail_rows, and sources are attached per item
        detail_metrics = [r["metric"] for r in body["detail_rows"]]
        assert "5-Year TCO" in detail_metrics
        assert "Effective / Month (3Y)" in detail_metrics
        assert len(body["items"][0]["sources"]) == 1
        assert len(body["items"][1]["sources"]) == 2

    await service.aclose()


@pytest.mark.asyncio
async def test_compare_two_printers_prioritizes_ink_type_cost_per_page_and_duplex() -> None:
    from app.db.repository import InvestigationRecord

    get_settings.cache_clear()
    app = create_app()
    store = InMemoryInvestigationStore()

    epson = InvestigationRecord(
        id="prt-epson",
        marketplace="flipkart",
        listing_id="ITMEPSON1",
        canonical_url="https://www.flipkart.com/epson-l3250/p/itmepson1",
        status="completed",
        progress_pct=100,
        listing_snapshot={
            "title": "Epson L3250 Multi-function WiFi Color Ink Tank Printer (Color Page Cost 0.33 Rs, Black 0.09)",
            "brand": "Epson",
            "price_inr": 14528.0,
            "marketplace": "flipkart",
            "specs": {"Connectivity": "Wi-Fi, USB", "Duplex Printing": "Manual"},
        },
        spec_result=SpecPoliceResult(
            identity=ProductIdentity(brand="Epson", model="EcoTank L3250", category="printers"),
            verdict="verified",
            summary="verified",
            verified_at="2026-11-30T12:00:00Z",
        ).model_dump(mode="json"),
    )
    hp_cart = InvestigationRecord(
        id="prt-hp",
        marketplace="amazon_in",
        listing_id="B0HP2331",
        canonical_url="https://www.amazon.in/dp/B0HP2331",
        status="completed",
        progress_pct=100,
        listing_snapshot={
            "title": "HP DeskJet 2331 All-in-One Inkjet Cartridge Printer",
            "brand": "HP",
            "price_inr": 4499.0,
            "marketplace": "amazon_in",
            "specs": {"Connectivity": "USB Only", "Duplex Printing": "Manual"},
        },
        spec_result=SpecPoliceResult(
            identity=ProductIdentity(brand="HP", model="DeskJet 2331", category="printers"),
            verdict="verified",
            summary="verified",
            verified_at="2026-11-30T12:00:00Z",
        ).model_dump(mode="json"),
    )

    store._records[epson.id] = epson
    store._records[hp_cart.id] = hp_cart
    service = InvestigationService(
        store=store,
        scrapingdog_client=ScrapingdogClient(
            api_key="mock-key",
            transport=httpx.MockTransport(lambda _: httpx.Response(404)),
            max_retries=1,
        ),
        afterbuy_service=AfterBuyService(),
    )
    app.state.investigation_service = service

    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as api:
        resp = await api.post(
            "/api/v1/investigations/compare",
            json={"investigation_ids": ["prt-epson", "prt-hp"], "preset": "moderate"},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["category"] == "printers"
        assert [r["metric"] for r in body["key_spec_rows"][:3]] == [
            "Ink Type",
            "Cost per Page",
            "Duplex Printing",
        ]
        ink_row = body["key_spec_rows"][0]
        assert ink_row["values"]["prt-epson"] == "Ink Tank"
        assert ink_row["values"]["prt-hp"] == "Ink Cartridge"
        assert body["lowest_3yr_tco_id"] == "prt-epson"

    await service.aclose()


@pytest.mark.asyncio
async def test_compare_packaged_food_compares_protein_pack_and_lab_without_tco_or_running_costs() -> None:
    from app.db.repository import InvestigationRecord
    from app.schemas.specpolice import FoodCheckResult, LabEvidence, NutrientComparison

    get_settings.cache_clear()
    app = create_app()
    store = InMemoryInvestigationStore()

    amul = InvestigationRecord(
        id="food-amul",
        marketplace="instamart",
        listing_id="FRD68HUW2P@pin:313001",
        canonical_url="https://www.swiggy.com/instamart/item/FRD68HUW2P",
        status="completed",
        progress_pct=100,
        listing_snapshot={
            "title": "Amul High Protein Blueberry Shake (20g Protein)",
            "brand": "Amul",
            "price_inr": 50.0,
            "marketplace": "instamart",
            "specs": {"Brand": "Amul", "Flavour": "Blueberry", "Pack Size": "200 mL"},
        },
        spec_result=SpecPoliceResult(
            identity=ProductIdentity(
                brand="Amul",
                model="High Protein Blueberry Shake",
                category="packaged_food",
            ),
            verdict="verified",
            summary="Matches label.",
            food_check=FoodCheckResult(
                verdict="Matches label",
                summary="Protein matches official label.",
                product_name="Amul High Protein Blueberry Shake (20g Protein)",
                brand="Amul",
                flavour="Blueberry",
                pack_size="200 mL",
                official_pack_size="200 mL",
                pack_size_match="matched",
                nutrition_source="product_api",
                comparisons=[
                    NutrientComparison(
                        nutrient="Protein",
                        listing_value="20 g",
                        official_value="20 g",
                        status="Matches label",
                        explanation="Matched",
                    ),
                    NutrientComparison(
                        nutrient="Energy",
                        listing_value="138 kcal",
                        official_value="138 kcal",
                        status="Matches label",
                        explanation="Matched",
                    ),
                ],
                price_per_100_unit_inr=25.0,
                price_per_100_unit_label="₹25 / 100 mL",
                price_per_gram_protein_inr=2.5,
            ),
            lab_evidence=LabEvidence(
                source_name="Trustified",
                source_url="https://trustified.in/pass-fail/protein-blueberry-shake?report_id=470",
                product_name="Amul Protein Blueberry Shake",
                brand="Amul",
                verdict="pass",
                lab_name="Eurofins",
                report_date="24 Nov 2026",
                tested_batch="GAF2391",
                batch_match_status="historical_context",
                context_note="Historical context",
            ),
            verified_at="2026-11-30T12:00:00Z",
        ).model_dump(mode="json"),
        cost_result=None,
    )
    epigamia = InvestigationRecord(
        id="food-epigamia",
        marketplace="instamart",
        listing_id="EPIGAMIA30@pin:313001",
        canonical_url="https://www.swiggy.com/instamart/item/EPIGAMIA30",
        status="completed",
        progress_pct=100,
        listing_snapshot={
            "title": "Epigamia Turbo 30g Protein Milkshake Alphonso Mango",
            "brand": "Epigamia",
            "price_inr": None,
            "marketplace": "instamart",
            "specs": {"Brand": "Epigamia", "Flavour": "Mango", "Pack Size": "250 mL"},
        },
        spec_result=SpecPoliceResult(
            identity=ProductIdentity(
                brand="Epigamia",
                model="Turbo 30g Protein Milkshake",
                category="packaged_food",
            ),
            verdict="partial",
            summary="Unable to verify.",
            food_check=FoodCheckResult(
                verdict="Unable to verify",
                summary="Official label unavailable.",
                product_name="Epigamia Turbo 30g Protein Milkshake Alphonso Mango",
                brand="Epigamia",
                flavour="Mango",
                pack_size="250 mL",
                pack_size_match="unknown",
                nutrition_source="product_api",
                comparisons=[
                    NutrientComparison(
                        nutrient="Protein",
                        listing_value="30 g",
                        official_value=None,
                        status="Unable to verify",
                        explanation="Official unavailable",
                    )
                ],
            ),
            verified_at="2026-11-30T12:00:00Z",
        ).model_dump(mode="json"),
        cost_result=None,
    )

    store._records[amul.id] = amul
    store._records[epigamia.id] = epigamia
    service = InvestigationService(
        store=store,
        scrapingdog_client=ScrapingdogClient(
            api_key="mock-key",
            transport=httpx.MockTransport(lambda _: httpx.Response(404)),
            max_retries=1,
        ),
        afterbuy_service=AfterBuyService(),
    )
    app.state.investigation_service = service

    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as api:
        recent_resp = await api.get("/api/v1/investigations/recent")
        assert recent_resp.status_code == 200
        recent_by_id = {item["investigation_id"]: item for item in recent_resp.json()}
        assert recent_by_id["food-amul"]["year_3_tco_inr"] is None
        assert recent_by_id["food-epigamia"]["cost_basis_note"] == "Price unavailable"
        assert "running costs" not in (recent_by_id["food-epigamia"]["cost_basis_note"] or "").lower()

        resp = await api.post(
            "/api/v1/investigations/compare",
            json={"investigation_ids": ["food-amul", "food-epigamia"], "preset": "moderate"},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["category"] == "packaged_food"
        assert body["lowest_3yr_tco_id"] is None

        key_metrics = [r["metric"] for r in body["key_spec_rows"]]
        assert "Protein" in key_metrics
        assert "Pack Size" in key_metrics
        assert "Cost / g Protein" in key_metrics
        assert "Lab Report" in key_metrics

        protein_row = next(r for r in body["key_spec_rows"] if r["metric"] == "Protein")
        assert protein_row["winner_id"] == "food-epigamia"
        assert protein_row["values"]["food-amul"] == "20 g"
        assert protein_row["values"]["food-epigamia"] == "30 g"

        # No TCO or electricity rows anywhere for packaged food
        all_metrics = [r["metric"] for r in body["detail_rows"] + body["rows"]]
        assert "5-Year TCO" not in all_metrics
        assert "3-Year TCO" not in all_metrics
        assert "Effective / Month (3Y)" not in all_metrics
        assert "running costs" not in body["takeaway"].lower()
        assert "tco" not in body["takeaway"].lower()
        assert "trustified" in body["takeaway"].lower()

    await service.aclose()
