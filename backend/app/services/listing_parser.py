from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any

from bs4 import BeautifulSoup

from app.services.url_validator import Marketplace

PRICE_REGEX = re.compile(r"([0-9][0-9,]*(?:\.[0-9]{1,2})?)")


class ListingParseError(ValueError):
    """Raised when a fetched marketplace page does not contain recognizable product details."""


@dataclass(frozen=True)
class ExtractedListing:
    marketplace: Marketplace
    listing_id: str
    canonical_url: str
    title: str
    brand: str | None = None
    model_number: str | None = None
    price_inr: float | None = None
    currency: str = "INR"
    image_url: str | None = None
    specs: dict[str, str] = field(default_factory=dict)
    highlights: list[str] = field(default_factory=list)
    fetched_at: str = field(
        default_factory=lambda: datetime.now(timezone.utc).isoformat()
    )

    def to_snapshot(self) -> dict[str, Any]:
        return {
            "marketplace": self.marketplace,
            "listing_id": self.listing_id,
            "canonical_url": self.canonical_url,
            "title": self.title,
            "brand": self.brand,
            "model_number": self.model_number,
            "price_inr": self.price_inr,
            "currency": self.currency,
            "image_url": self.image_url,
            "specs": dict(self.specs),
            "highlights": list(self.highlights),
            "fetched_at": self.fetched_at,
        }


def _clean_text(value: str | None) -> str:
    if not value:
        return ""
    cleaned = value.replace("\u200e", "").replace("\u200f", "").replace("\ufeff", "")
    return re.sub(r"\s+", " ", cleaned).strip()


def _parse_inr_price(raw_text: str | None) -> float | None:
    if not raw_text:
        return None
    match = PRICE_REGEX.search(raw_text)
    if not match:
        return None
    try:
        return float(match.group(1).replace(",", ""))
    except ValueError:
        return None


def _clean_brand(raw: str | None) -> str | None:
    text = _clean_text(raw)
    if not text:
        return None
    text = re.sub(r"^Visit the\s+", "", text, flags=re.IGNORECASE)
    text = re.sub(r"\s+Store$", "", text, flags=re.IGNORECASE)
    text = re.sub(r"^Brand:\s*", "", text, flags=re.IGNORECASE)
    return text.strip() or None


def parse_amazon_in_html(
    html: str,
    *,
    canonical_url: str,
    listing_id: str,
) -> ExtractedListing:
    soup = BeautifulSoup(html, "lxml")

    title_el = soup.select_one("#productTitle") or soup.select_one("h1 span#title") or soup.select_one("h1")
    title = _clean_text(title_el.get_text(" ", strip=True) if title_el else None)
    if not title:
        raise ListingParseError(
            "Could not extract product title from Amazon India listing HTML."
        )

    # Specs from Amazon technical detail tables
    specs: dict[str, str] = {}
    table_selectors = (
        "#productDetails_techSpec_section_1 tr",
        "#productDetails_techSpec_section_2 tr",
        "#productDetails_detailBullets_sections1 tr",
        "#productDetails_db_sections tr",
        "#technicalSpecifications_section_1 tr",
        "#productOverview_feature_div tr",
    )
    for selector in table_selectors:
        for row in soup.select(selector):
            cells = row.find_all(["th", "td"])
            if len(cells) >= 2:
                key = _clean_text(cells[0].get_text(" ", strip=True)).rstrip(":")
                val = _clean_text(cells[1].get_text(" ", strip=True))
                if key and val and key not in specs:
                    specs[key] = val

    # Also parse Amazon #detailBullets_feature_div (often holds Item model number / Part Number)
    for li in soup.select("#detailBullets_feature_div li"):
        bold = li.select_one("span.a-text-bold")
        if not bold:
            continue
        raw_key = _clean_text(bold.get_text(" ", strip=True))
        key = re.sub(r"[\s:]+$", "", raw_key)
        full_text = _clean_text(li.get_text(" ", strip=True))
        val = full_text[len(raw_key) :].lstrip(": ").strip() if full_text.startswith(raw_key) else ""
        if key and val and key not in specs:
            specs[key] = val

    # Feature bullets / highlights
    highlights: list[str] = []
    for li in soup.select("#feature-bullets li span.a-list-item"):
        text = _clean_text(li.get_text(" ", strip=True))
        if text and text not in highlights:
            highlights.append(text)

    # Price
    price_inr: float | None = None
    for selector in (
        "#corePriceDisplay_desktop_feature_div .a-price .a-offscreen",
        "#corePrice_feature_div .a-price .a-offscreen",
        ".a-price .a-offscreen",
        "#priceblock_ourprice",
        "#priceblock_dealprice",
        ".a-price-whole",
    ):
        el = soup.select_one(selector)
        if el:
            parsed = _parse_inr_price(el.get_text(" ", strip=True))
            if parsed is not None:
                price_inr = parsed
                break

    # Brand
    byline = soup.select_one("#bylineInfo")
    brand = (
        _clean_brand(specs.get("Brand"))
        or _clean_brand(byline.get_text(" ", strip=True) if byline else None)
        or _clean_brand(specs.get("Manufacturer"))
    )

    # Model number / Part Number (prefer exact SKU/MPN over generic series name)
    model_number = (
        specs.get("Item model number")
        or specs.get("Part Number")
        or specs.get("Manufacturer Part Number")
        or specs.get("Model Number")
        or specs.get("Series")
        or specs.get("Model Name")
    )

    # Main image
    img = soup.select_one("#landingImage") or soup.select_one("#imgTagWrapperId img")
    image_url = None
    if img:
        src = img.get("data-old-hires") or img.get("src")
        if isinstance(src, str) and src.startswith("http"):
            image_url = src

    return ExtractedListing(
        marketplace="amazon_in",
        listing_id=listing_id,
        canonical_url=canonical_url,
        title=title,
        brand=brand,
        model_number=model_number,
        price_inr=price_inr,
        image_url=image_url,
        specs=specs,
        highlights=highlights[:8],
    )


def _extract_json_ld_product(soup: BeautifulSoup) -> dict[str, Any]:
    """Extract the first Product object from <script type='application/ld+json'> blocks."""
    for script in soup.find_all("script", attrs={"type": "application/ld+json"}):
        raw = script.string or script.get_text()
        if not raw or not raw.strip():
            continue
        try:
            parsed = json.loads(raw)
        except json.JSONDecodeError:
            continue
        candidates = parsed if isinstance(parsed, list) else [parsed]
        for item in candidates:
            if not isinstance(item, dict):
                continue
            item_type = item.get("@type")
            if item_type == "Product" or (
                isinstance(item_type, list) and "Product" in item_type
            ) or ("name" in item and ("offers" in item or "brand" in item)):
                return item
    return {}


def _extract_flipkart_initial_state_specs(html: str) -> dict[str, str]:
    """
    Extract structured key-value specifications from Flipkart's SSR
    `window.__INITIAL_STATE__` JSON (where modern Flipkart embeds spec rows
    as `label_0.value.text` -> `label_1.value.text`).
    """
    marker = "window.__INITIAL_STATE__"
    idx = html.find(marker)
    if idx == -1:
        return {}
    eq_idx = html.find("=", idx)
    if eq_idx == -1:
        return {}
    start = html.find("{", eq_idx)
    if start == -1:
        return {}

    decoder = json.JSONDecoder()
    try:
        state_obj, _ = decoder.raw_decode(html, start)
    except json.JSONDecodeError:
        return {}

    specs: dict[str, str] = {}

    def _walk(node: Any) -> None:
        if isinstance(node, dict):
            lbl0 = node.get("label_0")
            lbl1 = node.get("label_1")
            if isinstance(lbl0, dict) and isinstance(lbl1, dict):
                v0 = lbl0.get("value")
                v1 = lbl1.get("value")
                if isinstance(v0, dict) and isinstance(v1, dict):
                    raw_k = v0.get("text")
                    raw_v = v1.get("text")
                    if isinstance(raw_k, str):
                        key = _clean_text(raw_k).rstrip(":")
                        if isinstance(raw_v, list):
                            val = _clean_text(", ".join(str(x) for x in raw_v if x))
                        elif isinstance(raw_v, str):
                            val = _clean_text(raw_v)
                        else:
                            val = ""
                        if (
                            2 <= len(key) <= 60
                            and 1 <= len(val) <= 450
                            and key not in specs
                            and not key.lower().startswith(("http", "₹"))
                        ):
                            specs[key] = val
            for child in node.values():
                if isinstance(child, (dict, list)):
                    _walk(child)
        elif isinstance(node, list):
            for item in node:
                if isinstance(item, (dict, list)):
                    _walk(item)

    _walk(state_obj)
    return specs


def parse_flipkart_html(
    html: str,
    *,
    canonical_url: str,
    listing_id: str,
) -> ExtractedListing:
    soup = BeautifulSoup(html, "lxml")
    ld_product = _extract_json_ld_product(soup)

    title_el = (
        soup.select_one("span.VU-ZEz")
        or soup.select_one("span.B_NuCI")
        or soup.select_one("h1")
    )
    og_title_el = soup.find("meta", attrs={"property": "og:title"})
    title = (
        _clean_text(title_el.get_text(" ", strip=True) if title_el else None)
        or _clean_text(str(ld_product.get("name") or ""))
        or _clean_text(
            str(og_title_el.get("content") or "") if og_title_el else None
        )
        or _clean_text(soup.title.string if soup.title and soup.title.string else None)
    )
    if not title:
        raise ListingParseError(
            "Could not extract product title from Flipkart listing HTML."
        )

    # Price: DOM selectors first, then JSON-LD offers.price
    price_inr: float | None = None
    for selector in ("div.Nx9bqj", "div._30jeq3", "[data-testid='price']"):
        el = soup.select_one(selector)
        if el:
            parsed = _parse_inr_price(el.get_text(" ", strip=True))
            if parsed is not None:
                price_inr = parsed
                break
    if price_inr is None:
        offers = ld_product.get("offers")
        if isinstance(offers, list) and offers:
            offers = offers[0]
        if isinstance(offers, dict):
            raw_price = offers.get("price") or offers.get("lowPrice")
            if raw_price is not None:
                price_inr = _parse_inr_price(str(raw_price))

    # Specifications from Flipkart key-value tables + SSR __INITIAL_STATE__
    specs: dict[str, str] = {}
    for row in soup.select("table tr"):
        cells = row.find_all(["th", "td"])
        if len(cells) >= 2:
            key = _clean_text(cells[0].get_text(" ", strip=True)).rstrip(":")
            val = _clean_text(cells[1].get_text(" ", strip=True))
            if key and val and key not in specs:
                specs[key] = val

    for key, val in _extract_flipkart_initial_state_specs(html).items():
        if key not in specs:
            specs[key] = val

    # Supplemental structured fields from JSON-LD when DOM spec tables aren't SSR'd
    ld_brand_obj = ld_product.get("brand")
    ld_brand = (
        ld_brand_obj.get("name")
        if isinstance(ld_brand_obj, dict)
        else (ld_brand_obj if isinstance(ld_brand_obj, str) else None)
    )
    if ld_brand and "Brand" not in specs:
        specs["Brand"] = _clean_text(str(ld_brand))
    if isinstance(ld_product.get("sku"), str) and "SKU" not in specs:
        specs["SKU"] = _clean_text(ld_product["sku"])
    if isinstance(ld_product.get("mpn"), str) and "Model Number" not in specs:
        specs["Model Number"] = _clean_text(ld_product["mpn"])

    # Highlights
    highlights: list[str] = []
    for li in soup.select("div.xFVion li, div._2418kt li, ul.highlights li"):
        text = _clean_text(li.get_text(" ", strip=True))
        if text and text not in highlights:
            highlights.append(text)
    if not highlights and isinstance(ld_product.get("description"), str):
        desc = _clean_text(ld_product["description"])
        if desc:
            highlights.append(desc[:220])

    brand = _clean_brand(specs.get("Brand")) or _clean_brand(
        str(ld_brand) if ld_brand else None
    )
    if not brand:
        first_word = title.split()[0] if title.split() else None
        brand = _clean_brand(first_word)

    model_number = (
        specs.get("Model Number")
        or specs.get("Model Name")
        or (str(ld_product["mpn"]).strip() if isinstance(ld_product.get("mpn"), str) else None)
    )

    img = soup.select_one("img.DByuf4") or soup.select_one("img._396cs4")
    image_url = None
    if img:
        src = img.get("src")
        if isinstance(src, str) and src.startswith("http"):
            image_url = src
    if image_url is None:
        ld_img = ld_product.get("image")
        if isinstance(ld_img, list) and ld_img and isinstance(ld_img[0], str):
            image_url = ld_img[0]
        elif isinstance(ld_img, str) and ld_img.startswith("http"):
            image_url = ld_img

    return ExtractedListing(
        marketplace="flipkart",
        listing_id=listing_id,
        canonical_url=canonical_url,
        title=title,
        brand=brand,
        model_number=model_number,
        price_inr=price_inr,
        image_url=image_url,
        specs=specs,
        highlights=highlights[:8],
    )


def parse_marketplace_html(
    marketplace: Marketplace,
    html: str,
    *,
    canonical_url: str,
    listing_id: str,
) -> ExtractedListing:
    if marketplace == "amazon_in":
        return parse_amazon_in_html(
            html, canonical_url=canonical_url, listing_id=listing_id
        )
    if marketplace == "flipkart":
        return parse_flipkart_html(
            html, canonical_url=canonical_url, listing_id=listing_id
        )
    raise ListingParseError(f"Unsupported marketplace: {marketplace}")
