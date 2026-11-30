from __future__ import annotations

import json

import httpx
import pytest
from pydantic import BaseModel

from app.clients.llm import LLMAdapter, LLMUnavailableError, extract_json_object
from app.clients.scrapingdog import ScrapingdogClient


class _SamplePayload(BaseModel):
    verdict: str
    score: int


def test_extract_json_object_handles_fenced_and_plain_json() -> None:
    assert extract_json_object('{"verdict": "ok", "score": 1}')["verdict"] == "ok"
    fenced = 'Here is the JSON:\n```json\n{"verdict": "ok", "score": 2}\n```'
    assert extract_json_object(fenced)["score"] == 2


@pytest.mark.asyncio
async def test_llm_adapter_primary_scrapingdog_chatgpt_success() -> None:
    def sd_handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/chatgpt/"
        return httpx.Response(
            200,
            json={
                "conversation": [
                    {"role": "user", "content": "test"},
                    {
                        "role": "assistant",
                        "content": [
                            {
                                "type": "paragraph",
                                "text": '{"verdict": "verified", "score": 95}',
                            }
                        ],
                    },
                ]
            },
        )

    sd_client = ScrapingdogClient(
        api_key="test-key",
        transport=httpx.MockTransport(sd_handler),
        max_retries=1,
    )
    adapter = LLMAdapter(scrapingdog_client=sd_client, gemini_api_key="gem-key")

    res = await adapter.generate_structured("return json", _SamplePayload)
    assert res.provider == "scrapingdog_chatgpt"
    assert res.data.verdict == "verified"
    assert res.data.score == 95
    assert res.latency_ms >= 0
    assert sd_client.chatgpt_call_count == 1
    await sd_client.aclose()


@pytest.mark.asyncio
async def test_llm_adapter_falls_back_to_gemini_when_primary_fails() -> None:
    def sd_fail(_: httpx.Request) -> httpx.Response:
        return httpx.Response(503, json={"error": "upstream unavailable"})

    def gemini_ok(request: httpx.Request) -> httpx.Response:
        assert "generateContent" in request.url.path
        return httpx.Response(
            200,
            json={
                "candidates": [
                    {
                        "content": {
                            "parts": [
                                {"text": json.dumps({"verdict": "fallback_ok", "score": 88})}
                            ]
                        }
                    }
                ]
            },
        )

    sd_client = ScrapingdogClient(
        api_key="test-key",
        transport=httpx.MockTransport(sd_fail),
        max_retries=1,
    )
    adapter = LLMAdapter(
        scrapingdog_client=sd_client,
        gemini_api_key="gem-key",
        gemini_transport=httpx.MockTransport(gemini_ok),
    )

    res = await adapter.generate_structured("return json", _SamplePayload)
    assert res.provider.startswith("gemini:")
    assert res.data.verdict == "fallback_ok"
    assert res.data.score == 88
    await sd_client.aclose()


@pytest.mark.asyncio
async def test_llm_adapter_raises_when_primary_returns_invalid_schema_and_no_fallback() -> None:
    def sd_bad(_: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "conversation": [
                    {
                        "role": "assistant",
                        "content": [{"type": "paragraph", "text": '{"wrong": true}'}],
                    }
                ]
            },
        )

    sd_client = ScrapingdogClient(
        api_key="test-key",
        transport=httpx.MockTransport(sd_bad),
        max_retries=1,
    )
    adapter = LLMAdapter(scrapingdog_client=sd_client, gemini_api_key=None)

    with pytest.raises(LLMUnavailableError):
        await adapter.generate_structured("return json", _SamplePayload)
    await sd_client.aclose()


@pytest.mark.asyncio
async def test_llm_adapter_prefers_gemini_when_configured() -> None:
    def sd_should_not_run(_: httpx.Request) -> httpx.Response:
        raise AssertionError("Scrapingdog ChatGPT should not be called when Gemini succeeds first")

    def gemini_ok(_: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "candidates": [
                    {
                        "content": {
                            "parts": [
                                {"text": json.dumps({"verdict": "gemini_primary", "score": 99})}
                            ]
                        }
                    }
                ]
            },
        )

    sd_client = ScrapingdogClient(
        api_key="test-key",
        transport=httpx.MockTransport(sd_should_not_run),
        max_retries=1,
    )
    adapter = LLMAdapter(
        scrapingdog_client=sd_client,
        gemini_api_key="gem-key",
        gemini_transport=httpx.MockTransport(gemini_ok),
        prefer_gemini=True,
    )

    res = await adapter.generate_structured("return json", _SamplePayload)
    assert res.provider.startswith("gemini:")
    assert res.data.verdict == "gemini_primary"
    assert sd_client.chatgpt_call_count == 0
    await sd_client.aclose()
