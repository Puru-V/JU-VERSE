from __future__ import annotations

import json
import logging
import re
import time
from dataclasses import dataclass
from typing import Any, TypeVar

import httpx
from pydantic import BaseModel, ValidationError

from app.clients.scrapingdog import ScrapingdogClient, ScrapingdogError
from app.core.config import Settings, get_settings

logger = logging.getLogger(__name__)

TModel = TypeVar("TModel", bound=BaseModel)

JSON_FENCE_REGEX = re.compile(r"```(?:json)?\s*(\{.*?\})\s*```", re.DOTALL)

GEMINI_FALLBACK_MODELS = (
    "gemini-3.1-flash-lite",
    "gemini-flash-lite-latest",
    "gemini-3-flash-preview",
)


class LLMError(Exception):
    """Base error for provider-independent LLM adapter."""


class LLMUnavailableError(LLMError):
    """Raised when neither primary nor fallback LLM provider produces valid structured JSON."""


@dataclass(frozen=True)
class LLMStructuredResponse[TModel]:
    data: TModel
    provider: str
    latency_ms: float


def extract_json_object(raw_text: str) -> dict[str, Any]:
    """Extract and decode the first valid JSON object from raw LLM text."""
    text = raw_text.strip()
    if not text:
        raise LLMError("Empty LLM response text.")

    if text.startswith("{"):
        try:
            obj = json.loads(text)
            if isinstance(obj, dict):
                return obj
        except json.JSONDecodeError:
            pass

    fence_match = JSON_FENCE_REGEX.search(text)
    if fence_match:
        try:
            obj = json.loads(fence_match.group(1))
            if isinstance(obj, dict):
                return obj
        except json.JSONDecodeError:
            pass

    start = text.find("{")
    end = text.rfind("}")
    if start != -1 and end > start:
        candidate = text[start : end + 1]
        try:
            obj = json.loads(candidate)
            if isinstance(obj, dict):
                return obj
        except json.JSONDecodeError as exc:
            raise LLMError(f"Failed to decode JSON from LLM output: {exc}") from exc

    raise LLMError("No JSON object found in LLM output.")


class LLMAdapter:
    """
    Lightweight provider-independent LLM adapter supporting:
      - Gemini REST API (via HTTPX, fast native JSON mode)
      - Scrapingdog ChatGPT API (pluggable)
    All outputs are strictly validated with Pydantic.
    """

    def __init__(
        self,
        *,
        scrapingdog_client: ScrapingdogClient | None = None,
        gemini_api_key: str | None = None,
        gemini_model: str = "gemini-3.1-flash-lite",
        gemini_timeout_seconds: float = 25.0,
        gemini_transport: httpx.AsyncBaseTransport | None = None,
        enabled: bool = True,
        prefer_gemini: bool = False,
    ) -> None:
        self._scrapingdog = scrapingdog_client
        self._gemini_api_key = gemini_api_key.strip() if gemini_api_key else None
        self._gemini_model = gemini_model
        self._gemini_timeout = httpx.Timeout(gemini_timeout_seconds)
        self._gemini_transport = gemini_transport
        self._enabled = enabled
        self._prefer_gemini = prefer_gemini
        self.call_count: int = 0

    @classmethod
    def from_settings(
        cls,
        scrapingdog_client: ScrapingdogClient,
        settings: Settings | None = None,
    ) -> LLMAdapter:
        cfg = settings or get_settings()
        has_gemini = bool(cfg.gemini_api_key and cfg.gemini_api_key.strip())
        # Prefer fast Gemini (~2s JSON mode) when GEMINI_API_KEY is configured,
        # since live testing showed Scrapingdog /chatgpt/ takes ~28s and returns empty bodies.
        return cls(
            scrapingdog_client=scrapingdog_client,
            gemini_api_key=cfg.gemini_api_key,
            gemini_model=cfg.gemini_model,
            gemini_timeout_seconds=cfg.gemini_timeout_seconds,
            enabled=cfg.specpolice_enable_llm,
            prefer_gemini=has_gemini,
        )

    @property
    def is_enabled(self) -> bool:
        return self._enabled

    @property
    def has_gemini_fallback(self) -> bool:
        return bool(self._gemini_api_key)

    async def generate_structured(
        self,
        prompt: str,
        response_model: type[TModel],
    ) -> LLMStructuredResponse[TModel]:
        if not self._enabled:
            raise LLMUnavailableError("LLM adapter is disabled by configuration.")

        errors: list[str] = []
        provider_order = (
            ("gemini", "scrapingdog_chatgpt")
            if self._prefer_gemini
            else ("scrapingdog_chatgpt", "gemini")
        )

        for provider_name in provider_order:
            if provider_name == "gemini":
                if not self._gemini_api_key:
                    continue
                start = time.perf_counter()
                try:
                    self.call_count += 1
                    raw_text, used_model = await self._call_gemini(prompt)
                    payload = extract_json_object(raw_text)
                    validated = response_model.model_validate(payload)
                    latency_ms = round((time.perf_counter() - start) * 1000, 1)
                    return LLMStructuredResponse(
                        data=validated,
                        provider=f"gemini:{used_model}",
                        latency_ms=latency_ms,
                    )
                except (httpx.HTTPError, LLMError, ValidationError, Exception) as exc:
                    err_msg = f"{exc.__class__.__name__}: {exc}".strip(": ")
                    logger.warning("LLM provider (Gemini) failed: %s", err_msg)
                    errors.append(f"gemini: {err_msg}")

            elif provider_name == "scrapingdog_chatgpt":
                if self._scrapingdog is None or not self._scrapingdog.is_configured:
                    continue
                start = time.perf_counter()
                try:
                    self.call_count += 1
                    raw_text = await self._scrapingdog.query_chatgpt(prompt)
                    payload = extract_json_object(raw_text)
                    validated = response_model.model_validate(payload)
                    latency_ms = round((time.perf_counter() - start) * 1000, 1)
                    return LLMStructuredResponse(
                        data=validated,
                        provider="scrapingdog_chatgpt",
                        latency_ms=latency_ms,
                    )
                except (ScrapingdogError, LLMError, ValidationError, Exception) as exc:
                    err_msg = f"{exc.__class__.__name__}: {exc}".strip(": ")
                    logger.warning("LLM provider (Scrapingdog ChatGPT) failed: %s", err_msg)
                    errors.append(f"scrapingdog_chatgpt: {err_msg}")

        raise LLMUnavailableError(
            "No LLM provider produced valid structured output: "
            + ("; ".join(errors) if errors else "no providers configured")
        )

    async def _call_gemini(self, prompt: str) -> tuple[str, str]:
        models_to_try = [self._gemini_model]
        for fb in GEMINI_FALLBACK_MODELS:
            if fb not in models_to_try:
                models_to_try.append(fb)

        body = {
            "contents": [{"parts": [{"text": prompt}]}],
            "generationConfig": {
                "temperature": 0.1,
                "responseMimeType": "application/json",
            },
        }

        last_error: str = "unknown error"
        async with httpx.AsyncClient(
            timeout=self._gemini_timeout,
            transport=self._gemini_transport,
        ) as client:
            for model in models_to_try:
                url = (
                    f"https://generativelanguage.googleapis.com/v1beta/models/"
                    f"{model}:generateContent"
                )
                response = await client.post(
                    url,
                    params={"key": self._gemini_api_key},
                    json=body,
                )
                if response.status_code in (404, 503):
                    last_error = f"HTTP {response.status_code} on {model}"
                    continue
                if response.status_code != 200:
                    raise LLMError(
                        f"Gemini API returned HTTP {response.status_code} on {model}."
                    )
                data = response.json()
                candidates = data.get("candidates") or []
                if not candidates:
                    raise LLMError("Gemini API returned no candidates.")
                parts = candidates[0].get("content", {}).get("parts") or []
                text = "\n".join(
                    str(p.get("text", ""))
                    for p in parts
                    if isinstance(p, dict) and p.get("text")
                )
                if not text.strip():
                    raise LLMError("Gemini API returned empty candidate text.")
                return text, model

        raise LLMError(f"All Gemini models failed ({last_error}).")
