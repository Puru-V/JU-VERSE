from __future__ import annotations

import asyncio
import json

import httpx
import pytest

from app.clients.llm import LLMAdapter
from app.clients.scrapingdog import ScrapingdogClient
from app.core.config import get_settings
from app.db.cache import InMemoryCacheStore
from app.db.repository import InMemoryInvestigationStore
from app.main import create_app
from app.services.afterbuy import AfterBuyService
from app.services.food_checker import (
    FoodCheckerService,
    compare_food_labels,
    extract_nutrition_profile,
    parse_blinkit_product_payload,
    parse_instamart_product_payload,
)
from app.services.investigations import InvestigationService
from app.services.manufacturer_discovery import ManufacturerDiscoveryService
from app.services.specpolice import SpecPoliceService
from app.services.url_validator import (
    ProductUrlValidationError,
    build_listing_cache_key,
    validate_pincode,
    validate_product_url,
)

OFFICIAL_AMUL_SHAKE_HTML = """<!doctype html>
<html>
  <head><title>Amul High Protein Blueberry Shake 200 mL - Official Nutrition</title></head>
  <body>
    <h1>Amul High Protein Blueberry Shake (200 mL)</h1>
    <p>Nutritional Information per 100 ml: Energy: 69 kcal, Protein: 10 g, Carbohydrates: 9.5 g, Total Fat: 0.75 g, Added Sugars: 0 g</p>
    <p>Allergens: Contains Milk</p>
  </body>
</html>"""

OFFICIAL_AMUL_500ML_HTML = """<!doctype html>
<html>
  <head><title>Amul High Protein Blueberry Shake 500 mL - Official Nutrition</title></head>
  <body>
    <h1>Amul High Protein Blueberry Shake (500 mL)</h1>
    <p>Nutritional Information per 100 ml: Energy: 69 kcal, Protein: 10 g, Carbohydrates: 9.5 g, Total Fat: 0.75 g</p>
  </body>
</html>"""

TRUSTIFIED_470_HTML = """<!doctype html>
<html>
  <head><title>Protein Blueberry Shake — Test Report | Trustified</title></head>
  <body>
    <main>
      <div>Trustified Verdict</div>
      <h1>pass</h1>
      <div>Protein Blueberry Shake</div>
      <div>Amul</div>
      <dl>
        <dt>Batch No.</dt><dd>GAF2391</dd>
        <dt>Laboratory</dt><dd>Eurofins</dd>
        <dt>Mfg. Date</dt><dd>26 Aug 2026</dd>
        <dt>Exp. Date</dt><dd>22 Feb 2027</dd>
        <dt>Tested Date</dt><dd>24 Nov 2026</dd>
      </dl>
      <a href="/pass-fail/protein-blueberry-shake?report_id=470">Trustified Report — GAF2391</a>
    </main>
  </body>
</html>"""

TRUSTIFIED_SPA_SHELL = "<!doctype html><html><head><title>Trustified</title></head><body><div id='root'></div></body></html>"


async def _poll_done(api: httpx.AsyncClient, inv_id: str) -> dict:
    for _ in range(80):
        res = await api.get(f"/api/v1/investigations/{inv_id}")
        data = res.json()
        if data["status"] in ("completed", "failed"):
            return data
        await asyncio.sleep(0.02)
    raise AssertionError(f"Investigation {inv_id} did not finish")


def test_url_validator_supports_instamart_spin_id_and_blinkit_prid_and_rejects_non_products() -> None:
    im = validate_product_url(
        "https://www.swiggy.com/instamart/item/9XJCBD88DO?storeId=1401&sku_id=STORE_SKU_999"
    )
    assert im.marketplace == "instamart"
    # Must use catalog spin_id, NEVER store sku_id
    assert im.product_id == "9XJCBD88DO"
    assert im.canonical_url == "https://www.swiggy.com/instamart/item/9XJCBD88DO"

    im_stores = validate_product_url(
        "https://www.swiggy.com/stores/instamart/item/CTQ2SPHYA5?custom_back=false"
    )
    assert im_stores.marketplace == "instamart"
    assert im_stores.product_id == "CTQ2SPHYA5"
    assert im_stores.canonical_url == "https://www.swiggy.com/instamart/item/CTQ2SPHYA5"

    im_apex = validate_product_url(
        "https://instamart.in/p/amul-high-protein-blueberry-shake-20g-protein-FRD68HUW2P"
    )
    assert im_apex.marketplace == "instamart"
    assert im_apex.product_id == "FRD68HUW2P"
    assert im_apex.canonical_url == "https://www.swiggy.com/instamart/item/FRD68HUW2P"

    blk = validate_product_url(
        "https://blinkit.com/prn/amul-protein-blueberry-shake-20-g-protein/prid/724913?ref=search"
    )
    assert blk.marketplace == "blinkit"
    assert blk.product_id == "724913"
    assert blk.canonical_url == "https://blinkit.com/prn/amul-protein-blueberry-shake-20-g-protein/prid/724913"

    for bad_url in (
        "https://www.swiggy.com/instamart",
        "https://www.swiggy.com/instamart/search?query=amul",
        "https://www.swiggy.com/restaurants/burger-king",
        "https://blinkit.com/",
        "https://blinkit.com/s/?q=amul",
        "https://blinkit.com/cn/dairy-bread-eggs/cid/14",
    ):
        with pytest.raises(ProductUrlValidationError):
            validate_product_url(bad_url)

    assert validate_pincode("560001") == "560001"
    with pytest.raises(ProductUrlValidationError):
        validate_pincode("012345")
    with pytest.raises(ProductUrlValidationError):
        validate_pincode("")


@pytest.mark.asyncio
async def test_instamart_end_to_end_pincode_isolation_label_match_and_trustified_historical_context() -> None:
    seen_instamart_calls: list[dict[str, str]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/swiggy/instamart/product":
            params = dict(request.url.params)
            seen_instamart_calls.append(params)
            pin = params.get("pincode")
            price = 57 if pin == "560001" else 60
            return httpx.Response(
                200,
                json={
                    "product": {
                        "product_id": "9XJCBD88DO",
                        "sku_id": f"STORE_SKU_{pin}",
                        "name": "Amul High Protein Blueberry Shake",
                        "brand": "Amul",
                        "quantity": "200 ml",
                        "offer_price": price,
                        "mrp": 60,
                        "description": "High Protein Blueberry Shake with 20g protein per pack. No added sugar. Contains milk.",
                        "nutrition": {
                            "Serving Basis": "per 200 ml",
                            "Energy": "138 kcal",
                            "Protein": "20 g",
                            "Carbohydrates": "19 g",
                            "Total Fat": "1.5 g",
                            "Added Sugars": "0 g",
                        },
                    }
                },
            )
        if request.url.path == "/google":
            return httpx.Response(
                200,
                json={
                    "organic_results": [
                        {
                            "title": "Amul High Protein Blueberry Shake 200 mL",
                            "link": "https://shop.amul.com/en/product/amul-high-protein-blueberry-shake-200ml",
                            "snippet": "Official Amul nutrition facts",
                        }
                    ]
                },
            )
        if request.url.path == "/scrape":
            target = request.url.params.get("url", "")
            if "amul.com" in target:
                return httpx.Response(200, text=OFFICIAL_AMUL_SHAKE_HTML)
            if "trustified.in" in target:
                if request.url.params.get("dynamic") == "false":
                    return httpx.Response(200, text=TRUSTIFIED_SPA_SHELL)
                return httpx.Response(200, text=TRUSTIFIED_470_HTML)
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
    specpolice = SpecPoliceService(discovery_service=discovery, llm_adapter=None)
    food_checker = FoodCheckerService(
        scrapingdog_client=client,
        discovery_service=discovery,
        llm_adapter=None,
        cache_store=cache,
    )
    service = InvestigationService(
        store=store,
        scrapingdog_client=client,
        specpolice_service=specpolice,
        afterbuy_service=AfterBuyService(),
        food_checker_service=food_checker,
        cache_store=cache,
    )
    app.state.investigation_service = service

    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as api:
        # Missing PIN must be rejected with 422
        missing_pin = await api.post(
            "/api/v1/investigations",
            json={"url": "https://www.swiggy.com/instamart/item/9XJCBD88DO?sku_id=STORE_SKU_999"},
        )
        assert missing_pin.status_code == 422

        # PIN 560001 investigation
        r1 = await api.post(
            "/api/v1/investigations",
            json={
                "url": "https://www.swiggy.com/instamart/item/9XJCBD88DO?sku_id=STORE_SKU_999",
                "pincode": "560001",
            },
        )
        assert r1.status_code == 202
        done1 = await _poll_done(api, r1.json()["id"])
        assert done1["status"] == "completed"
        assert done1["listing"]["price_inr"] == 57.0
        assert done1["listing"]["pincode"] == "560001"
        # AfterBuy TCO must be omitted for packaged food
        assert done1["cost_result"] is None

        # Verify Instamart API received spin_id, NOT sku_id, and PIN-scoped cache key exists
        assert seen_instamart_calls[0]["product_id"] == "9XJCBD88DO"
        assert seen_instamart_calls[0]["pincode"] == "560001"
        assert await cache.get(build_listing_cache_key("instamart", "9XJCBD88DO", "560001")) is not None

        # Verify FoodCheck normalized 20g/200ml against official 10g/100ml -> Matches label
        fc = done1["spec_result"]["food_check"]
        assert fc["verdict"] == "Matches label"
        assert fc["pack_size_match"] == "matched"
        assert fc["flavour"] == "Blueberry"
        assert "Barcode" in fc["missing_fields"]
        assert "Batch number" in fc["missing_fields"]

        # Verify Trustified report 470 attached separately as Historical context · Batch match unknown
        lab = done1["spec_result"]["lab_evidence"]
        assert lab is not None
        assert lab["source_url"] == "https://trustified.in/pass-fail/protein-blueberry-shake?report_id=470"
        assert lab["report_date"] == "24 Nov 2026"
        assert lab["tested_batch"] == "GAF2391"
        assert lab["batch_match_status"] == "historical_context"
        assert "historical context · batch match unknown" in lab["context_note"].lower()

        # Different PIN (110001) MUST NOT reuse 560001 result
        r2 = await api.post(
            "/api/v1/investigations",
            json={
                "url": "https://www.swiggy.com/instamart/item/9XJCBD88DO",
                "pincode": "110001",
            },
        )
        assert r2.status_code == 202
        assert r2.json()["id"] != r1.json()["id"]
        done2 = await _poll_done(api, r2.json()["id"])
        assert done2["listing"]["price_inr"] == 60.0
        assert done2["listing"]["pincode"] == "110001"
        assert await cache.get(build_listing_cache_key("instamart", "9XJCBD88DO", "110001")) is not None

    await service.aclose()


@pytest.mark.asyncio
async def test_blinkit_end_to_end_with_unit_conversion_and_trustified_failure_resilience() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/blinkit/product":
            assert request.url.params.get("product_id") == "546782"
            assert request.url.params.get("pincode") == "110001"
            return httpx.Response(
                200,
                json={
                    "product": {
                        "product_id": "546782",
                        "name": "Amul High Protein Blueberry Shake",
                        "brand": "Amul",
                        "unit": "200 ml",
                        "price": 60,
                        "mrp": 60,
                        "attributes": [
                            {"name": "Flavour", "value": "Blueberry"},
                            {
                                "name": "Nutritional Information",
                                "value": "Per 200 ml: Energy 577 kJ, Protein 20 g, Carbohydrates 19 g, Total Fat 1.5 g",
                            },
                            {"name": "Allergens", "value": "Contains Milk"},
                        ],
                    }
                },
            )
        if request.url.path == "/google":
            return httpx.Response(
                200,
                json={
                    "organic_results": [
                        {
                            "title": "Amul High Protein Blueberry Shake 200 mL",
                            "link": "https://shop.amul.com/en/product/amul-high-protein-blueberry-shake-200ml",
                            "snippet": "Official Amul nutrition label",
                        }
                    ]
                },
            )
        if request.url.path == "/scrape":
            target = request.url.params.get("url", "")
            if "amul.com" in target:
                return httpx.Response(200, text=OFFICIAL_AMUL_SHAKE_HTML)
            if "trustified.in" in target:
                # Simulate Trustified outage -> food check MUST still succeed!
                return httpx.Response(500, text="error")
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
    food_checker = FoodCheckerService(
        scrapingdog_client=client,
        discovery_service=discovery,
        llm_adapter=None,
        cache_store=cache,
    )
    service = InvestigationService(
        store=store,
        scrapingdog_client=client,
        food_checker_service=food_checker,
        afterbuy_service=AfterBuyService(),
        cache_store=cache,
    )
    app.state.investigation_service = service

    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as api:
        r = await api.post(
            "/api/v1/investigations",
            json={
                "url": "https://blinkit.com/prn/amul-high-protein-blueberry-shake/prid/546782",
                "pincode": "110001",
            },
        )
        assert r.status_code == 202
        done = await _poll_done(api, r.json()["id"])
        assert done["status"] == "completed"
        fc = done["spec_result"]["food_check"]
        # 577 kJ / 4.184 = 137.9 kcal per 200 ml = 68.95 kcal per 100 ml -> Matches 69 kcal!
        assert fc["verdict"] == "Matches label"
        energy_row = next(c for c in fc["comparisons"] if c["nutrient"] == "Energy")
        assert energy_row["status"] == "Matches label"
        # Trustified failed cleanly -> lab_evidence is None, food check still shown
        assert done["spec_result"]["lab_evidence"] is None

    await service.aclose()


@pytest.mark.asyncio
async def test_missing_nutrition_falls_back_to_listing_section_or_marks_unable_to_verify() -> None:
    # 1) Product API omits nutrition -> falls back to listing nutrition section
    _, food_fallback = parse_blinkit_product_payload(
        {
            "product": {
                "product_id": "990011",
                "name": "Quaker Rolled Oats",
                "brand": "Quaker",
                "unit": "500 g",
                "price": 120,
            }
        },
        product_id="990011",
        pincode="560001",
        canonical_url="https://blinkit.com/prn/quaker-rolled-oats/prid/990011",
    )
    assert food_fallback.nutrition_source == "unavailable"

    def html_with_nutrition(_: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            text="<html><body><section><h3>Nutritional Information</h3><p>Per 100 g: Energy 389 kcal, Protein 11.8 g</p></section></body></html>",
        )

    async with ScrapingdogClient(
        api_key="mock-key",
        transport=httpx.MockTransport(html_with_nutrition),
        max_retries=1,
    ) as client:
        checker = FoodCheckerService(scrapingdog_client=client)
        enriched = await checker.enrich_listing_nutrition_if_missing(food_fallback)
        assert enriched.nutrition_source == "listing_nutrition_section"
        assert "Protein" in enriched.nutrition_profile.nutrients

    # 2) Nutrition still missing everywhere -> Unable to verify & missing fields listed
    _, food_empty = parse_instamart_product_payload(
        {
            "product": {
                "product_id": "EMPTY001",
                "name": "Saffola Masala Oats",
                "brand": "Saffola",
                "quantity": "500 g",
                "offer_price": 180,
            }
        },
        spin_id="EMPTY001",
        pincode="560001",
        canonical_url="https://www.swiggy.com/instamart/item/EMPTY001",
    )
    official_prof = extract_nutrition_profile("Per 100 g (500 g pack): Protein: 9.5 g, Energy: 375 kcal")
    result = compare_food_labels(
        food=food_empty,
        official_profile=official_prof,
        official_label_url="https://saffola.in/masala-oats",
    )
    assert result.verdict == "Unable to verify"
    assert result.nutrition_source == "unavailable"
    assert "Nutrition facts" in result.missing_fields
    assert "Barcode" in result.missing_fields


def test_mismatched_pack_sizes_never_match_and_flag_mismatch_found() -> None:
    _, food = parse_instamart_product_payload(
        {
            "product": {
                "product_id": "PACKTEST1",
                "name": "Amul High Protein Blueberry Shake",
                "brand": "Amul",
                "quantity": "200 ml",
                "offer_price": 60,
                "nutrition": {"Serving Basis": "per 100 ml", "Protein": "10 g"},
            }
        },
        spin_id="PACKTEST1",
        pincode="560001",
        canonical_url="https://www.swiggy.com/instamart/item/PACKTEST1",
    )
    official_500ml = extract_nutrition_profile(
        "Amul High Protein Blueberry Shake 500 mL. Per 100 ml: Protein: 10 g"
    )
    result = compare_food_labels(
        food=food,
        official_profile=official_500ml,
        official_label_url="https://shop.amul.com/en/product/blueberry-500ml",
    )
    assert result.pack_size_match == "mismatch"
    assert result.verdict == "Mismatch found"
    assert result.official_pack_size == "500 mL"
    assert all(c.status == "Unable to verify" for c in result.comparisons)


@pytest.mark.asyncio
async def test_trustified_pass_never_overrides_label_mismatch_and_gemini_extracts_unstructured_label() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/google":
            return httpx.Response(
                200,
                json={
                    "organic_results": [
                        {
                            "title": "Amul High Protein Blueberry Shake 200 mL",
                            "link": "https://shop.amul.com/en/product/amul-high-protein-blueberry-shake-200ml",
                            "snippet": "Official Amul page",
                        }
                    ]
                },
            )
        if request.url.path == "/scrape":
            target = request.url.params.get("url", "")
            if "amul.com" in target:
                # Hard-to-read unstructured text so deterministic parser finds 0 nutrients -> Gemini extracts
                return httpx.Response(
                    200,
                    text="<html><head><title>Amul Blueberry Shake</title></head><body><p>Pack contains two hundred millilitres. Each hundred ml gives ten grams of protein.</p></body></html>",
                )
            if "trustified.in" in target:
                return httpx.Response(200, text=TRUSTIFIED_470_HTML)
        if request.url.path == "/chatgpt/":
            llm_json = json.dumps(
                {
                    "pack_size": "200 ml",
                    "serving_basis": "per 100 ml",
                    "serving_size_value": 100,
                    "serving_size_unit": "ml",
                    "nutrients": [{"name": "Protein", "value": 10, "unit": "g"}],
                    "allergens": ["Contains Milk"],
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

    _, food_inflated = parse_instamart_product_payload(
        {
            "product": {
                "product_id": "INFLATED1",
                "name": "Amul High Protein Blueberry Shake",
                "brand": "Amul",
                "quantity": "200 ml",
                "offer_price": 60,
                # Listing falsely claims 30 g protein per 200 ml (= 15 g / 100 ml vs official 10 g / 100 ml)
                "nutrition": {"Serving Basis": "per 200 ml", "Protein": "30 g"},
            }
        },
        spin_id="INFLATED1",
        pincode="560001",
        canonical_url="https://www.swiggy.com/instamart/item/INFLATED1",
    )

    cache = InMemoryCacheStore()
    async with ScrapingdogClient(
        api_key="mock-key",
        transport=httpx.MockTransport(handler),
        max_retries=1,
    ) as client:
        discovery = ManufacturerDiscoveryService(scrapingdog_client=client, cache_store=cache)
        llm = LLMAdapter(scrapingdog_client=client, prefer_gemini=False)
        checker = FoodCheckerService(
            scrapingdog_client=client,
            discovery_service=discovery,
            llm_adapter=llm,
            cache_store=cache,
        )
        spec_res, _ = await checker.verify_food_product(food_inflated)

    assert spec_res.food_check is not None
    assert spec_res.food_check.used_gemini_extraction is True
    assert spec_res.food_check.verdict == "Mismatch found"
    assert spec_res.verdict == "discrepancies_found"
    # Trustified Pass is present separately as historical context and NEVER overrides Mismatch found
    assert spec_res.lab_evidence is not None
    assert spec_res.lab_evidence.verdict == "pass"
    assert spec_res.lab_evidence.batch_match_status == "historical_context"


def test_protein_claim_20g_is_never_confused_with_pack_size_and_zero_price_is_unavailable() -> None:
    from app.services.food_checker import parse_pack_size

    # Regression test for real Instamart Amul High Protein Blueberry Shake (20g Protein) payload
    assert parse_pack_size("Amul High Protein Blueberry Shake (20g Protein)") is None
    assert parse_pack_size("Amul High Protein Blueberry Shake 200 mL (20g Protein)") == (200.0, "ml")

    listing, food = parse_instamart_product_payload(
        {
            "product": {
                "spin_id": "FRD68HUW2P",
                "name": "Amul High Protein Blueberry Shake (20g Protein)",
                "brand": "Amul",
                "quantity": None,
                "weight_in_grams": 0,
                "offer_price": 0,
                "mrp": 0,
                "in_stock": False,
            }
        },
        spin_id="FRD68HUW2P",
        pincode="313001",
        canonical_url="https://www.swiggy.com/instamart/item/FRD68HUW2P",
    )
    assert listing.price_inr is None
    assert food.pack_size is None
    assert "Pack Size" not in listing.specs

    # Must NOT flag a false "20 g vs 200 mL" pack size mismatch
    official_200ml = extract_nutrition_profile(
        "Amul High Protein Blueberry Shake (200 mL). Per 100 ml: Protein: 10 g"
    )
    res = compare_food_labels(
        food=food,
        official_profile=official_200ml,
        official_label_url="https://shop.amul.com/en/product/amul-high-protein-blueberry-shake-200-ml",
    )
    assert res.pack_size_match == "unknown"
    assert res.verdict != "Mismatch found"
    assert res.price_per_100_unit_inr is None
    assert res.price_per_gram_protein_inr is None


def test_unit_value_computes_price_per_100ml_and_price_per_gram_protein() -> None:
    _, food = parse_blinkit_product_payload(
        {
            "product": {
                "product_id": "724913",
                "name": "Amul Protein Blueberry Shake (20 g Protein)",
                "brand": "Amul",
                "unit": "200 ml",
                "price": 60,
                "attributes": [
                    {"name": "Nutritional Information", "value": "Per 200 ml: Protein 20 g"},
                ],
            }
        },
        product_id="724913",
        pincode="560001",
        canonical_url="https://blinkit.com/prn/amul-protein-blueberry-shake-20-g-protein/prid/724913",
    )
    official_200ml = extract_nutrition_profile(
        "Amul Protein Blueberry Shake (200 mL). Per 100 ml: Protein: 10 g"
    )
    res = compare_food_labels(
        food=food,
        official_profile=official_200ml,
        official_label_url="https://shop.amul.com/en/product/blueberry-200ml",
    )
    assert res.verdict == "Matches label"
    assert res.price_per_100_unit_inr == 30.0
    assert res.price_per_100_unit_label == "₹30 / 100 mL"
    assert res.price_per_gram_protein_inr == 3.0


def test_amul_prose_parsing_verifies_single_pack_even_when_instamart_omits_quantity() -> None:
    # Real shop.amul.com copy uses natural prose instead of a structured nutrition table
    amul_page_text = (
        "Amul High Protein Blueberry Shake 200 mL | Pack of 30. "
        "In just 200ml pack, Amul High Protein Blueberry Shake provides you the best quality "
        "20g whey protein and goodness of blueberry fruit. You don't have to worry about calories "
        "because the product does not contain added sugar and it is low fat, so you consume just "
        "138kcal and get 20g protein. Ingredients: Milk solids, water, blueberry fruit preparation."
    )
    official_profile = extract_nutrition_profile(amul_page_text)
    assert official_profile.pack_size_raw == "200 mL"
    assert official_profile.serving_basis is not None
    assert official_profile.serving_basis.amount == 200.0
    assert official_profile.serving_basis.unit == "ml"
    assert "Protein" in official_profile.nutrients
    assert official_profile.nutrients["Protein"].amount == 20.0
    assert "Energy" in official_profile.nutrients
    assert official_profile.nutrients["Energy"].amount == 138.0
    assert "Added Sugars" in official_profile.nutrients
    assert official_profile.nutrients["Added Sugars"].amount == 0.0

    # Real Instamart payload omits `quantity`, leaving pack_size=None while claiming 20g Protein
    _, food = parse_instamart_product_payload(
        {
            "product": {
                "spin_id": "FRD68HUW2P",
                "name": "Amul High Protein Blueberry Shake (20g Protein)",
                "brand": "Amul",
                "quantity": None,
                "offer_price": 0,
            }
        },
        spin_id="FRD68HUW2P",
        pincode="313001",
        canonical_url="https://www.swiggy.com/instamart/item/FRD68HUW2P",
    )
    res = compare_food_labels(
        food=food,
        official_profile=official_profile,
        official_label_url="https://shop.amul.com/en/product/amul-high-protein-blueberry-shake-200-ml-or-pack-of-30",
    )
    assert res.verdict == "Matches label"
    assert res.official_pack_size == "200 mL"
    protein_comp = next(c for c in res.comparisons if c.nutrient == "Protein")
    assert protein_comp.status == "Matches label"


@pytest.mark.asyncio
async def test_ai_mode_official_fallback_and_community_notes_with_reddit_x_filtering() -> None:
    from app.services.community_notes import CommunityNotesService

    ai_mode_calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal ai_mode_calls
        if request.url.path == "/google":
            # Traditional Google SERP returns nothing -> FoodChecker falls back to Google AI Mode
            return httpx.Response(200, json={"organic_results": []})
        if request.url.path == "/google/ai_mode":
            ai_mode_calls += 1
            q = (request.url.params.get("query") or "").lower()
            if "reddit" in q or "twitter" in q:
                return httpx.Response(
                    200,
                    json={
                        "text_blocks": [
                            {
                                "type": "paragraph",
                                "snippet": (
                                    "Indian fitness buyers on Reddit and X generally praise Amul High Protein "
                                    "Blueberry Shake for delivering 20g protein at a budget price with no added sugar."
                                ),
                            },
                            {
                                "type": "list",
                                "list": [
                                    {"snippet": "Great taste and value for money at Rs 50 per 200ml bottle."},
                                    {"snippet": "Often out of stock on quick-commerce apps; some find it slightly thick."},
                                ],
                            },
                        ],
                        "references": [
                            {
                                "title": "Review: Amul High Protein Blueberry Shake",
                                "link": "https://www.reddit.com/r/Fitness_India/comments/abc123/amul_blueberry_shake/",
                                "snippet": "Tastes great and hits 20g protein easily.",
                                "source": "Reddit",
                            },
                            {
                                "title": "Amul protein shake review thread",
                                "link": "https://x.com/fitindia/status/1234567890",
                                "snippet": "Good macros, hard to find in stock.",
                                "source": "X",
                            },
                            {
                                "title": "Random blog spam",
                                "link": "https://random-blog.example.com/amul-shake",
                                "snippet": "Should be filtered out",
                                "source": "Blog",
                            },
                        ],
                    },
                )
            # Official label AI Mode query — grounded on shop.amul.com
            return httpx.Response(
                200,
                json={
                    "text_blocks": [
                        {
                            "type": "paragraph",
                            "snippet": (
                                "In just 200ml pack, Amul High Protein Blueberry Shake provides 20g whey protein, "
                                "138kcal energy, and does not contain added sugar."
                            ),
                        }
                    ],
                    "references": [
                        {
                            "title": "Amul High Protein Blueberry Shake 200 mL",
                            "link": "https://shop.amul.com/en/product/amul-high-protein-blueberry-shake-200-ml-or-pack-of-30",
                            "snippet": "Official Amul store listing",
                            "source": "Amul",
                        }
                    ],
                },
            )
        if request.url.path == "/scrape":
            target = request.url.params.get("url", "")
            if "trustified.in" in target:
                return httpx.Response(200, text=TRUSTIFIED_470_HTML)
        return httpx.Response(404)

    _, food = parse_instamart_product_payload(
        {
            "product": {
                "spin_id": "FRD68HUW2P",
                "name": "Amul High Protein Blueberry Shake (20g Protein)",
                "brand": "Amul",
                "quantity": "200 ml",
                "offer_price": 50,
            }
        },
        spin_id="FRD68HUW2P",
        pincode="313001",
        canonical_url="https://www.swiggy.com/instamart/item/FRD68HUW2P",
    )

    cache = InMemoryCacheStore()
    async with ScrapingdogClient(
        api_key="mock-key",
        transport=httpx.MockTransport(handler),
        max_retries=1,
    ) as client:
        discovery = ManufacturerDiscoveryService(scrapingdog_client=client, cache_store=cache)
        checker = FoodCheckerService(
            scrapingdog_client=client,
            discovery_service=discovery,
            cache_store=cache,
        )
        spec_res, sources = await checker.verify_food_product(food)

        # Second community lookup must hit 7-day cache (zero extra AI Mode calls)
        before_calls = ai_mode_calls
        comm_service = CommunityNotesService(scrapingdog_client=client, cache_store=cache)
        cached_notes = await comm_service.fetch_notes(
            product_name=food.product_name,
            brand=food.brand,
        )
        assert ai_mode_calls == before_calls
        assert cached_notes is not None

    assert spec_res.food_check is not None
    assert spec_res.food_check.verdict == "Matches label"
    assert spec_res.food_check.official_label_url is not None
    assert "shop.amul.com" in spec_res.food_check.official_label_url
    assert spec_res.community_notes is not None
    # Strictly keeps Reddit and X/Twitter links only (blog spam dropped)
    platforms = [s.platform for s in spec_res.community_notes.sources]
    assert platforms == ["reddit", "twitter"]
    assert len(spec_res.community_notes.positives) >= 1
    assert len(spec_res.community_notes.watchouts) >= 1
    assert "unverified" in spec_res.community_notes.disclaimer.lower()
    assert any("reddit.com" in s["url"] for s in sources)


@pytest.mark.asyncio
async def test_instamart_and_blinkit_accept_lat_lng_without_manual_pincode_and_isolate_cache() -> None:
    seen_calls: list[tuple[str, dict[str, str]]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen_calls.append((request.url.path, dict(request.url.params)))
        if request.url.path == "/swiggy/instamart/product":
            return httpx.Response(
                200,
                json={
                    "product": {
                        "spin_id": "FRD68HUW2P",
                        "name": "Amul High Protein Blueberry Shake (20g Protein)",
                        "brand": "Amul",
                        "quantity": "200 ml",
                        "offer_price": 50,
                    },
                    "location": {
                        "lat": 24.598284,
                        "lng": 73.7242486,
                        "address": "Hawala Kalan, Rajasthan 313001, India",
                    },
                },
            )
        if request.url.path == "/blinkit/product":
            return httpx.Response(
                200,
                json={
                    "product": {
                        "product_id": "724913",
                        "name": "Amul Protein Blueberry Shake (20 g Protein)",
                        "brand": "Amul",
                        "unit": "200 ml",
                        "price": 55,
                    }
                },
            )
        return httpx.Response(404)

    cache = InMemoryCacheStore()
    store = InMemoryInvestigationStore()
    client = ScrapingdogClient(
        api_key="mock-key",
        transport=httpx.MockTransport(handler),
        max_retries=1,
    )
    service = InvestigationService(
        store=store,
        cache_store=cache,
        scrapingdog_client=client,
        afterbuy_service=AfterBuyService(),
    )

    async def _wait_service_done(inv_id: str):
        for _ in range(80):
            outcome = await service.get_by_id(inv_id)
            if outcome.record.status in ("completed", "failed"):
                return outcome.record
            await asyncio.sleep(0.02)
        raise AssertionError(f"Investigation {inv_id} did not finish")

    try:
        # 1) Instamart using lat/lng only (no manual PIN)
        inv_im = await service.start_or_reuse(
            "https://instamart.in/p/amul-high-protein-blueberry-shake-20g-protein-FRD68HUW2P",
            lat=24.598284,
            lng=73.724249,
        )
        done_im = await _wait_service_done(inv_im.record.id)
        assert done_im.status == "completed"
        assert done_im.listing_snapshot is not None
        assert done_im.listing_snapshot.get("pincode") == "313001"  # Extracted from Instamart response address
        assert done_im.cost_result is None

        # 2) Instamart at a different geo coordinate must NOT reuse the first cached record
        inv_im_blr = await service.start_or_reuse(
            "https://instamart.in/p/amul-high-protein-blueberry-shake-20g-protein-FRD68HUW2P",
            lat=12.9716,
            lng=77.5946,
        )
        done_im_blr = await _wait_service_done(inv_im_blr.record.id)
        assert done_im_blr.id != done_im.id

        # 3) Blinkit using lat/lng only -> verifies Scrapingdog receives lat + lon
        inv_bk = await service.start_or_reuse(
            "https://blinkit.com/prn/amul-protein-blueberry-shake-20-g-protein/prid/724913",
            lat=12.9716,
            lng=77.5946,
        )
        done_bk = await _wait_service_done(inv_bk.record.id)
        assert done_bk.status == "completed"

        im_params = [params for path, params in seen_calls if path == "/swiggy/instamart/product"]
        bk_params = [params for path, params in seen_calls if path == "/blinkit/product"]
        assert len(im_params) == 2
        assert "lat" in im_params[0] and "lng" in im_params[0]
        assert len(bk_params) == 1
        assert "lat" in bk_params[0] and "lon" in bk_params[0]
    finally:
        await service.aclose()


@pytest.mark.asyncio
async def test_instamart_stores_url_resolves_spin_id_on_404() -> None:
    """
    When a Swiggy /stores/instamart/item/<product_id> URL returns 404 from
    /swiggy/instamart/product because the URL carries product_id instead of spin_id,
    InvestigationService resolves the matching spin_id via /swiggy/instamart/search
    and completes cleanly.
    """
    seen_calls: list[tuple[str, dict[str, str]]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        params = dict(request.url.params)
        seen_calls.append((path, params))
        if path == "/swiggy/instamart/product":
            if params.get("product_id") == "CTQ2SPHYA5":
                return httpx.Response(
                    404,
                    json={"message": "Product not found", "status": 404, "success": False},
                )
            if params.get("product_id") == "PSVO78F6V4":
                return httpx.Response(
                    200,
                    json={
                        "location": {"address": "Hawala Kalan, Rajasthan 313001, India"},
                        "product": {
                            "spin_id": "PSVO78F6V4",
                            "sku_id": "JYS8RAYAD7",
                            "name": "Kellogg's Muesli 0% Added Sugar, High Protein 500 g",
                            "brand": "Kellogg's",
                            "quantity": "500 g",
                            "mrp": 370,
                            "offer_price": 248,
                            "description": "Multigrain muesli with 0% added sugar.",
                            "images": ["https://media-assets.swiggy.com/kelloggs.png"],
                            "nutritional_info": "Energy: 380 kcal, Protein: 16 g, Added Sugar: 0 g",
                            "ingredients": "Multigrain (Oats, Wheat, Corn), Almonds, Pumpkin Seeds",
                        },
                    },
                )
        if path == "/swiggy/instamart/search":
            return httpx.Response(
                200,
                json={
                    "products": [
                        {
                            "position": 1,
                            "spin_id": "PSVO78F6V4",
                            "sku_id": "JYS8RAYAD7",
                            "product_id": "CTQ2SPHYA5",
                            "parent_product_id": "APORFGMBR8",
                            "name": "Kellogg's Muesli 0% Added Sugar, High Protein, 12 in 1 Power Breakfast",
                        }
                    ]
                },
            )
        if path == "/google":
            return httpx.Response(200, json={"organic_results": []})
        return httpx.Response(404)

    service = InvestigationService(
        store=InMemoryInvestigationStore(),
        cache_store=InMemoryCacheStore(),
        scrapingdog_client=ScrapingdogClient(
            api_key="mock-key",
            transport=httpx.MockTransport(handler),
            max_retries=1,
        ),
        afterbuy_service=AfterBuyService(),
    )

    try:
        outcome = await service.start_or_reuse(
            "https://www.swiggy.com/stores/instamart/item/CTQ2SPHYA5?custom_back=false",
            pincode="313001",
            page_title="Buy Kellogg's Muesli 0% Added Sugar, High Protein Online | Swiggy Instamart",
        )
        record = outcome.record
        for _ in range(80):
            polled = await service.get_by_id(record.id)
            assert polled is not None
            record = polled.record
            if record.status in ("completed", "failed"):
                break
            await asyncio.sleep(0.02)

        assert record.status == "completed"
        assert record.listing_snapshot is not None
        assert "Kellogg's Muesli" in record.listing_snapshot["title"]
        assert record.listing_snapshot["price_inr"] == 248.0

        product_ids_called = [
            params.get("product_id")
            for path, params in seen_calls
            if path == "/swiggy/instamart/product"
        ]
        assert product_ids_called == ["CTQ2SPHYA5", "PSVO78F6V4"]
        search_calls = [params for path, params in seen_calls if path == "/swiggy/instamart/search"]
        assert len(search_calls) == 1
        assert search_calls[0].get("query") == "Kellogg's Muesli 0% Added Sugar, High Protein"
    finally:
        await service.aclose()


def test_amazon_grocery_breadcrumb_detected_as_food_while_appliances_excluded() -> None:
    from app.services.food_checker import (
        build_food_product_from_marketplace_listing,
        is_marketplace_food_listing,
    )
    from app.services.listing_parser import parse_amazon_in_html

    grocery_html = """
    <html><body>
      <div id="wayfinding-breadcrumbs_feature_div">
        Grocery &amp; Gourmet Foods › Jams, Honey &amp; Spreads › Nut Butters › Peanut Butter
      </div>
      <span id="productTitle">Pintola All Natural Extra Crunchy Peanut Butter, 350g (30g Protein)</span>
      <a id="bylineInfo">Visit the Pintola Store</a>
      <span class="a-price"><span class="a-offscreen">₹199</span></span>
      <table id="productDetails_techSpec_section_1">
        <tr><th>Brand</th><td>Pintola</td></tr>
        <tr><th>Diet Type</th><td>Vegetarian</td></tr>
        <tr><th>Ingredients</th><td>100% Roasted Peanuts</td></tr>
      </table>
    </body></html>
    """
    grocery_listing = parse_amazon_in_html(
        grocery_html,
        canonical_url="https://www.amazon.in/dp/B07DM669SB",
        listing_id="B07DM669SB",
    )
    assert is_marketplace_food_listing(grocery_listing, grocery_html) is True
    food_obj = build_food_product_from_marketplace_listing(grocery_listing, grocery_html)
    assert food_obj.pack_size == "350 g"
    assert food_obj.brand == "Pintola"

    appliance_html = """
    <html><body>
      <div id="wayfinding-breadcrumbs_feature_div">
        Home &amp; Kitchen › Kitchen &amp; Home Appliances › Mixer Grinders
      </div>
      <span id="productTitle">Philips HL7756/00 750W Mixer Grinder for Peanut Butter &amp; Chutney</span>
      <span class="a-price"><span class="a-offscreen">₹3,799</span></span>
    </body></html>
    """
    appliance_listing = parse_amazon_in_html(
        appliance_html,
        canonical_url="https://www.amazon.in/dp/B07575N9H4",
        listing_id="B07575N9H4",
    )
    assert is_marketplace_food_listing(appliance_listing, appliance_html) is False
