from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Literal
from urllib.parse import parse_qs, urlparse

Marketplace = Literal["amazon_in", "flipkart", "instamart", "blinkit"]

AMAZON_IN_HOSTS = frozenset({"amazon.in", "www.amazon.in", "m.amazon.in"})
FLIPKART_HOSTS = frozenset({"flipkart.com", "www.flipkart.com", "dl.flipkart.com"})
SWIGGY_HOSTS = frozenset({"swiggy.com", "www.swiggy.com", "m.swiggy.com"})
INSTAMART_HOSTS = frozenset({"instamart.in", "www.instamart.in"})
BLINKIT_HOSTS = frozenset({"blinkit.com", "www.blinkit.com", "m.blinkit.com"})

# Strict product-detail patterns:
# Amazon India: /dp/<ASIN>, /<slug>/dp/<ASIN>, /gp/product/<ASIN>, /gp/aw/d/<ASIN>
AMAZON_PRODUCT_REGEX = re.compile(
    r"(?:^|/)(?:dp|gp/product|gp/aw/d)/([A-Z0-9]{10})(?:/|$)",
    re.IGNORECASE,
)

# Flipkart: /<slug>/p/<item-id> or /p/<item-id>
FLIPKART_PRODUCT_REGEX = re.compile(
    r"^(?:/[^/]+)?/p/([a-zA-Z0-9]{6,64})(?:/|$)",
)

# Swiggy Instamart:
#   swiggy.com/instamart/item/<spin_id>
#   swiggy.com/stores/instamart/item/<spin_id>
#   swiggy.com/(stores/)?instamart/p/<slug>-<spin_id> or /p/<slug>/<spin_id>
#   instamart.in/item/<spin_id>
#   instamart.in/p/<slug>-<spin_id> or /p/<slug>/<spin_id>
INSTAMART_SWIGGY_REGEX = re.compile(
    r"^/(?:stores/)?instamart/(?:item/|p/(?:[^/]+/|[^/]+-))([A-Z0-9]{8,20})(?:/|$)",
    re.IGNORECASE,
)
INSTAMART_APEX_REGEX = re.compile(
    r"^/(?:item/|p/(?:[^/]+/|[^/]+-))([A-Z0-9]{8,20})(?:/|$)",
    re.IGNORECASE,
)

# Blinkit: /prn/<slug>/prid/<product_id> or /prid/<product_id>
BLINKIT_PRODUCT_REGEX = re.compile(
    r"^(?:/prn/[^/]+)?/prid/(\d{3,16})(?:/|$)",
)

PINCODE_REGEX = re.compile(r"^[1-9]\d{5}$")
SCOPED_PIN_REGEX = re.compile(r"@pin:([1-9]\d{5})$")
SCOPED_GEO_REGEX = re.compile(r"@geo:(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$")


@dataclass(frozen=True)
class ValidatedProductUrl:
    marketplace: Marketplace
    product_id: str
    canonical_url: str
    original_url: str


class ProductUrlValidationError(ValueError):
    """Raised when a URL or PIN code is invalid for supported marketplaces."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


def requires_pincode(marketplace: Marketplace) -> bool:
    return marketplace in {"instamart", "blinkit"}


def validate_pincode(raw_pincode: str | None) -> str:
    cleaned = (raw_pincode or "").strip()
    if not PINCODE_REGEX.fullmatch(cleaned):
        raise ProductUrlValidationError(
            "invalid_pincode",
            "Enter a valid 6-digit Indian delivery PIN code (e.g., 560001) for Instamart and Blinkit listings.",
        )
    return cleaned


def validate_location(
    raw_pincode: str | None = None,
    lat: float | None = None,
    lng: float | None = None,
) -> tuple[str | None, float | None, float | None, str]:
    """
    Validate delivery location for Instamart/Blinkit: accepts either a 6-digit Indian
    PIN code OR valid lat/lng coordinates read from the logged-in page.
    Returns (pincode, lat, lng, location_key).
    """
    cleaned_pin = (raw_pincode or "").strip()
    if cleaned_pin:
        pin = validate_pincode(cleaned_pin)
        return pin, None, None, pin

    if lat is not None and lng is not None:
        if -90.0 <= lat <= 90.0 and -180.0 <= lng <= 180.0 and (lat != 0.0 or lng != 0.0):
            lat_r = round(float(lat), 4)
            lng_r = round(float(lng), 4)
            return None, lat_r, lng_r, f"geo:{lat_r:.3f},{lng_r:.3f}"

    raise ProductUrlValidationError(
        "invalid_pincode",
        "Set your delivery location on Instamart/Blinkit or enter a 6-digit Indian PIN code (e.g., 560001).",
    )


def build_listing_cache_key(
    marketplace: Marketplace,
    product_id: str,
    location_key: str | None = None,
) -> str:
    if location_key:
        return f"listing:{marketplace}:{product_id}:{location_key}"
    return f"listing:{marketplace}:{product_id}"


def build_scoped_listing_id(
    marketplace: Marketplace,
    product_id: str,
    location_key: str | None = None,
) -> str:
    if requires_pincode(marketplace) and location_key:
        if location_key.startswith("geo:"):
            return f"{product_id}@{location_key}"
        return f"{product_id}@pin:{location_key}"
    return product_id


def extract_pincode_from_listing_id(listing_id: str) -> str | None:
    match = SCOPED_PIN_REGEX.search(listing_id)
    return match.group(1) if match else None


def extract_geo_from_listing_id(listing_id: str) -> tuple[float, float] | None:
    match = SCOPED_GEO_REGEX.search(listing_id)
    if not match:
        return None
    return float(match.group(1)), float(match.group(2))


def strip_pincode_from_listing_id(listing_id: str) -> str:
    cleaned = SCOPED_PIN_REGEX.sub("", listing_id)
    return SCOPED_GEO_REGEX.sub("", cleaned)


def validate_product_url(raw_url: str) -> ValidatedProductUrl:
    """
    Strictly validate supported Amazon India, Flipkart, Swiggy Instamart,
    and Blinkit individual product-detail URLs.
    Rejects homepages, search pages, category pages, and unsupported domains.
    """
    url = raw_url.strip()
    if not url:
        raise ProductUrlValidationError("empty_url", "Product URL cannot be empty.")

    parsed = urlparse(url)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise ProductUrlValidationError(
            "invalid_url", "URL must be a valid http or https web address."
        )

    host = (parsed.hostname or "").lower()
    path = parsed.path or "/"
    query_params = parse_qs(parsed.query)

    if host in AMAZON_IN_HOSTS:
        match = AMAZON_PRODUCT_REGEX.search(path)
        if not match:
            raise ProductUrlValidationError(
                "not_product_page",
                "This Amazon India page is not a product-detail page. Open a specific product listing.",
            )
        asin = match.group(1).upper()
        return ValidatedProductUrl(
            marketplace="amazon_in",
            product_id=asin,
            canonical_url=f"https://www.amazon.in/dp/{asin}",
            original_url=url,
        )

    if host in FLIPKART_HOSTS:
        match = FLIPKART_PRODUCT_REGEX.match(path)
        if not match:
            raise ProductUrlValidationError(
                "not_product_page",
                "This Flipkart page is not a product-detail page. Open a specific product listing.",
            )
        item_id = match.group(1)
        pid_values = query_params.get("pid")
        pid = pid_values[0].strip() if pid_values and pid_values[0].strip() else None

        clean_path = path.rstrip("/")
        canonical = f"https://www.flipkart.com{clean_path}"
        if pid:
            canonical = f"{canonical}?pid={pid}"

        return ValidatedProductUrl(
            marketplace="flipkart",
            product_id=pid or item_id,
            canonical_url=canonical,
            original_url=url,
        )

    if host in SWIGGY_HOSTS:
        if not (path.startswith("/instamart") or path.startswith("/stores/instamart")):
            raise ProductUrlValidationError(
                "not_product_page",
                "Open a specific Swiggy Instamart product page (/instamart/item/...) to investigate.",
            )
        match = INSTAMART_SWIGGY_REGEX.match(path)
        if not match:
            raise ProductUrlValidationError(
                "not_product_page",
                "This Instamart page is not a product-detail page. Open an individual product page.",
            )
        # Always use catalog spin_id (never store-specific sku_id)
        spin_from_query = (query_params.get("spin_id") or [""])[0].strip()
        spin_id = (
            spin_from_query
            if re.fullmatch(r"[A-Za-z0-9]{6,32}", spin_from_query)
            else match.group(1)
        )
        return ValidatedProductUrl(
            marketplace="instamart",
            product_id=spin_id,
            canonical_url=f"https://www.swiggy.com/instamart/item/{spin_id}",
            original_url=url,
        )

    if host in INSTAMART_HOSTS:
        match = INSTAMART_APEX_REGEX.match(path)
        if not match:
            raise ProductUrlValidationError(
                "not_product_page",
                "This Instamart page is not a product-detail page. Open an individual product page.",
            )
        spin_from_query = (query_params.get("spin_id") or [""])[0].strip()
        spin_id = (
            spin_from_query
            if re.fullmatch(r"[A-Za-z0-9]{6,32}", spin_from_query)
            else match.group(1)
        )
        return ValidatedProductUrl(
            marketplace="instamart",
            product_id=spin_id,
            canonical_url=f"https://www.swiggy.com/instamart/item/{spin_id}",
            original_url=url,
        )

    if host in BLINKIT_HOSTS:
        match = BLINKIT_PRODUCT_REGEX.match(path)
        if not match:
            raise ProductUrlValidationError(
                "not_product_page",
                "This Blinkit page is not a product-detail page. Open an individual product listing (/prn/.../prid/...).",
            )
        prid = match.group(1)
        clean_path = path.rstrip("/")
        return ValidatedProductUrl(
            marketplace="blinkit",
            product_id=prid,
            canonical_url=f"https://blinkit.com{clean_path}",
            original_url=url,
        )

    raise ProductUrlValidationError(
        "unsupported_domain",
        "Only Amazon India (amazon.in), Flipkart (flipkart.com), Swiggy Instamart, and Blinkit product pages are supported.",
    )
