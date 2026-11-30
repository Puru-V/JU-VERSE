from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Literal
from urllib.parse import parse_qs, urlparse

Marketplace = Literal["amazon_in", "flipkart"]

AMAZON_IN_HOSTS = frozenset({"amazon.in", "www.amazon.in", "m.amazon.in"})
FLIPKART_HOSTS = frozenset({"flipkart.com", "www.flipkart.com", "dl.flipkart.com"})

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


@dataclass(frozen=True)
class ValidatedProductUrl:
    marketplace: Marketplace
    product_id: str
    canonical_url: str
    original_url: str


class ProductUrlValidationError(ValueError):
    """Raised when a URL is not a supported Amazon India or Flipkart product-detail page."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


def validate_product_url(raw_url: str) -> ValidatedProductUrl:
    """
    Strictly validate supported Amazon India and Flipkart product-detail URLs.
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
        query_params = parse_qs(parsed.query)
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

    raise ProductUrlValidationError(
        "unsupported_domain",
        "Only Amazon India (amazon.in) and Flipkart (flipkart.com) product pages are supported.",
    )
