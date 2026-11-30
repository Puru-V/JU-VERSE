from __future__ import annotations

from pathlib import Path

import pytest

from app.services.listing_parser import (
    ListingParseError,
    parse_marketplace_html,
)

FIXTURES_DIR = Path(__file__).parent / "fixtures"


def test_parse_amazon_in_fixture() -> None:
    html = (FIXTURES_DIR / "amazon_in_iphone15.html").read_text(encoding="utf-8")
    listing = parse_marketplace_html(
        "amazon_in",
        html,
        canonical_url="https://www.amazon.in/dp/B0CHX2F5QT",
        listing_id="B0CHX2F5QT",
    )
    assert listing.marketplace == "amazon_in"
    assert listing.listing_id == "B0CHX2F5QT"
    assert listing.title == "Apple iPhone 15 (128 GB) - Black"
    assert listing.brand == "Apple"
    assert listing.model_number == "MTP03HN/A"
    assert listing.price_inr == 59900.0
    assert listing.specs["Memory Storage Capacity"] == "128 GB"
    assert len(listing.highlights) == 3


def test_parse_flipkart_fixture() -> None:
    html = (FIXTURES_DIR / "flipkart_iphone15.html").read_text(encoding="utf-8")
    listing = parse_marketplace_html(
        "flipkart",
        html,
        canonical_url="https://www.flipkart.com/apple-iphone-15-black-128-gb/p/itm6ac6485515ae4?pid=MOBGTAGPTB3VS24W",
        listing_id="MOBGTAGPTB3VS24W",
    )
    assert listing.marketplace == "flipkart"
    assert listing.listing_id == "MOBGTAGPTB3VS24W"
    assert listing.title == "Apple iPhone 15 (Black, 128 GB)"
    assert listing.brand == "Apple"
    assert listing.model_number == "MTP03HN/A"
    assert listing.price_inr == 58999.0
    assert listing.specs["Internal Storage"] == "128 GB"
    assert len(listing.highlights) == 4


def test_parse_flipkart_json_ld_fallback() -> None:
    html = """
    <html>
      <head>
        <title>Apple iPhone 15 (Black, 128 GB)</title>
        <script type="application/ld+json">
          [{"@type": "Product", "name": "Apple iPhone 15 (Black, 128 GB)",
            "brand": {"name": "Apple"}, "sku": "MOBGTAGPTB3VS24W",
            "offers": {"price": "58999", "priceCurrency": "INR"},
            "image": ["https://rukmini1.flixcart.com/image/iphone15.jpg"],
            "description": "128 GB ROM, 48 MP camera"}]
        </script>
      </head>
      <body><h1>Apple iPhone 15 (Black, 128 GB)</h1></body>
    </html>
    """
    listing = parse_marketplace_html(
        "flipkart",
        html,
        canonical_url="https://www.flipkart.com/apple-iphone-15-black-128-gb/p/itm6ac6485515ae4?pid=MOBGTAGPTB3VS24W",
        listing_id="MOBGTAGPTB3VS24W",
    )
    assert listing.title == "Apple iPhone 15 (Black, 128 GB)"
    assert listing.brand == "Apple"
    assert listing.price_inr == 58999.0
    assert listing.specs["Brand"] == "Apple"
    assert listing.specs["SKU"] == "MOBGTAGPTB3VS24W"


def test_parse_flipkart_initial_state_specs() -> None:
    html = """
    <html>
      <head><title>REDMI Note 13 5G (Arctic White, 128 GB)</title></head>
      <body>
        <h1>REDMI Note 13 5G (Arctic White, 128 GB)</h1>
        <script id="is_script">window.__INITIAL_STATE__ = {"multiWidgetState":{"specs":[
          {"value":{"label_0":{"value":{"text":"Primary Camera"}},"label_1":{"value":{"text":["108MP + 2MP"]}}}},
          {"value":{"label_0":{"value":{"text":"Primary Camera Features"}},"label_1":{"value":{"text":["Dual Camera Setup: 108MP Main Camera + 2MP Depth Camera"]}}}}
        ]}};</script>
      </body>
    </html>
    """
    listing = parse_marketplace_html(
        "flipkart",
        html,
        canonical_url="https://www.flipkart.com/redmi-note-13-5g/p/itm0ca1fb9ca3a5d",
        listing_id="itm0ca1fb9ca3a5d",
    )
    assert listing.specs["Primary Camera"] == "108MP + 2MP"
    assert "2MP Depth Camera" in listing.specs["Primary Camera Features"]


def test_parse_invalid_html_raises() -> None:
    with pytest.raises(ListingParseError):
        parse_marketplace_html(
            "amazon_in",
            "<html><body><div>Access denied</div></body></html>",
            canonical_url="https://www.amazon.in/dp/B0CHX2F5QT",
            listing_id="B0CHX2F5QT",
        )
