from __future__ import annotations

import pytest

from app.services.url_validator import (
    ProductUrlValidationError,
    validate_product_url,
)


@pytest.mark.parametrize(
    ("raw_url", "expected_marketplace", "expected_id", "expected_canonical"),
    [
        (
            "https://www.amazon.in/Apple-iPhone-15-128-GB/dp/B0CHX2F5QT?ref=sr_1_1",
            "amazon_in",
            "B0CHX2F5QT",
            "https://www.amazon.in/dp/B0CHX2F5QT",
        ),
        (
            "https://amazon.in/gp/product/b0chx2f5qt/",
            "amazon_in",
            "B0CHX2F5QT",
            "https://www.amazon.in/dp/B0CHX2F5QT",
        ),
        (
            "https://m.amazon.in/gp/aw/d/B09G9BL5CP?psc=1",
            "amazon_in",
            "B09G9BL5CP",
            "https://www.amazon.in/dp/B09G9BL5CP",
        ),
        (
            "https://www.flipkart.com/apple-iphone-15-black-128-gb/p/itm6ac6485515ae4?pid=MOBGTAGPTB3VS24W&lid=LST",
            "flipkart",
            "MOBGTAGPTB3VS24W",
            "https://www.flipkart.com/apple-iphone-15-black-128-gb/p/itm6ac6485515ae4?pid=MOBGTAGPTB3VS24W",
        ),
        (
            "https://flipkart.com/p/itm6ac6485515ae4",
            "flipkart",
            "itm6ac6485515ae4",
            "https://www.flipkart.com/p/itm6ac6485515ae4",
        ),
    ],
)
def test_validate_supported_product_urls(
    raw_url: str,
    expected_marketplace: str,
    expected_id: str,
    expected_canonical: str,
) -> None:
    result = validate_product_url(raw_url)
    assert result.marketplace == expected_marketplace
    assert result.product_id == expected_id
    assert result.canonical_url == expected_canonical


@pytest.mark.parametrize(
    "bad_url",
    [
        "",
        "not-a-url",
        "https://www.google.com/",
        "https://www.amazon.com/dp/B0CHX2F5QT",
        "https://www.amazon.in/",
        "https://www.amazon.in/s?k=iphone+15",
        "https://www.amazon.in/gp/browse.html?node=1389401031",
        "https://www.flipkart.com/",
        "https://www.flipkart.com/search?q=iphone+15",
        "https://www.flipkart.com/mobiles/pr?sid=tyy,4io",
    ],
)
def test_reject_unsupported_or_non_product_urls(bad_url: str) -> None:
    with pytest.raises(ProductUrlValidationError):
        validate_product_url(bad_url)
