from __future__ import annotations

from fastapi.testclient import TestClient


def test_health_endpoint(client: TestClient) -> None:
    response = client.get("/health")
    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "ok"
    assert data["service"] == "Parakh360 API"
    assert "timestamp" in data


def test_status_endpoint_without_credentials(client: TestClient) -> None:
    response = client.get("/api/v1/status")
    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "ok"
    assert data["phase"] == "phase-1-foundation"
    assert data["database"]["configured"] is False
    assert data["database"]["status"] == "not_configured"
    assert data["scrapingdog"]["configured"] is False
    assert "api_key" not in str(data).lower()
