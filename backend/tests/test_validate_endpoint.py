from __future__ import annotations

from fastapi.testclient import TestClient


def test_validate_endpoint_accepts_amazon_india_product(client: TestClient) -> None:
    response = client.post(
        "/api/v1/products/validate",
        json={"url": "https://www.amazon.in/Some-Phone/dp/B0CHX2F5QT?th=1"},
    )
    assert response.status_code == 200
    data = response.json()
    assert data["supported"] is True
    assert data["marketplace"] == "amazon_in"
    assert data["product_id"] == "B0CHX2F5QT"
    assert data["canonical_url"] == "https://www.amazon.in/dp/B0CHX2F5QT"


def test_validate_endpoint_accepts_flipkart_product(client: TestClient) -> None:
    response = client.post(
        "/api/v1/products/validate",
        json={
            "url": "https://www.flipkart.com/sony-wh-1000xm5/p/itm1234567890abc?pid=ACC12345"
        },
    )
    assert response.status_code == 200
    data = response.json()
    assert data["supported"] is True
    assert data["marketplace"] == "flipkart"
    assert data["product_id"] == "ACC12345"


def test_validate_endpoint_rejects_search_page(client: TestClient) -> None:
    response = client.post(
        "/api/v1/products/validate",
        json={"url": "https://www.amazon.in/s?k=laptop"},
    )
    assert response.status_code == 422
    data = response.json()
    assert data["error"] == "http_error"
    assert "not a product-detail page" in data["message"].lower()


def test_validate_endpoint_rejects_unsupported_domain(client: TestClient) -> None:
    response = client.post(
        "/api/v1/products/validate",
        json={"url": "https://www.amazon.com/dp/B0CHX2F5QT"},
    )
    assert response.status_code == 422
