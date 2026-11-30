from __future__ import annotations

import httpx
import pytest

from app.clients.scrapingdog import (
    ScrapingdogClient,
    ScrapingdogNotConfiguredError,
)


@pytest.mark.asyncio
async def test_scrapingdog_missing_key_raises() -> None:
    client = ScrapingdogClient(api_key=None)
    assert client.is_configured is False
    with pytest.raises(ScrapingdogNotConfiguredError):
        await client.validate_credentials()


@pytest.mark.asyncio
async def test_scrapingdog_validate_credentials_success_mocked() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/account"
        assert request.url.params["api_key"] == "test-key"
        return httpx.Response(
            200,
            json={"requestUsed": 100, "requestLimit": 50000},
        )

    transport = httpx.MockTransport(handler)
    async with ScrapingdogClient(api_key="test-key", transport=transport) as client:
        result = await client.validate_credentials()

    assert result.valid is True
    assert result.status_code == 200
    assert result.requests_used == 100
    assert result.request_limit == 50000
    assert result.remaining_credits == 49900


@pytest.mark.asyncio
async def test_scrapingdog_validate_credentials_invalid_key_mocked() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(401, json={"message": "Invalid API key"})

    transport = httpx.MockTransport(handler)
    async with ScrapingdogClient(api_key="bad-key", transport=transport) as client:
        result = await client.validate_credentials()

    assert result.valid is False
    assert result.status_code == 401
