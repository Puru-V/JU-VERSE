from __future__ import annotations

import asyncio
import json
import logging
from dataclasses import dataclass
from typing import Any

import httpx
from tenacity import (
    AsyncRetrying,
    retry_if_exception_type,
    stop_after_attempt,
    wait_exponential,
)

from app.core.config import Settings, get_settings

logger = logging.getLogger(__name__)


class ScrapingdogError(Exception):
    """Base error for Scrapingdog client operations."""


class ScrapingdogNotConfiguredError(ScrapingdogError):
    """Raised when SCRAPINGDOG_API_KEY is missing."""


class ScrapingdogNotFoundError(ScrapingdogError):
    """Raised when a marketplace product endpoint returns HTTP 404."""


class ScrapingdogTransientError(ScrapingdogError):
    """Retryable transient error (network failure or 5xx/429)."""


@dataclass(frozen=True)
class ScrapingdogAccountStatus:
    valid: bool
    status_code: int
    requests_used: int | None = None
    request_limit: int | None = None
    remaining_credits: int | None = None
    message: str | None = None


@dataclass(frozen=True)
class GoogleSearchResult:
    title: str
    link: str
    snippet: str = ""
    position: int | None = None


@dataclass(frozen=True)
class GoogleAIModeResult:
    text_blocks: list[str]
    references: list[dict[str, Any]]
    raw: dict[str, Any]


def _flatten_chatgpt_content(content: Any) -> str:
    """Flatten Scrapingdog ChatGPT assistant blocks (paragraphs, code blocks, lists) to text."""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts: list[str] = []
        for block in content:
            if isinstance(block, str):
                parts.append(block)
            elif isinstance(block, dict):
                for key in ("text", "code", "content", "value"):
                    val = block.get(key)
                    if isinstance(val, str) and val.strip():
                        parts.append(val)
                items = block.get("items")
                if isinstance(items, list):
                    for item in items:
                        flattened = _flatten_chatgpt_content(item)
                        if flattened:
                            parts.append(flattened)
        return "\n".join(parts)
    if isinstance(content, dict):
        for key in ("text", "code", "content", "answer", "response"):
            val = content.get(key)
            if val:
                return _flatten_chatgpt_content(val)
    return ""


class ScrapingdogClient:
    """
    Configurable async HTTPX client for future Scrapingdog API integrations.
    Uses a single SCRAPINGDOG_API_KEY locally and stays extensible for future adapters.
    """

    def __init__(
        self,
        api_key: str | None = None,
        base_url: str = "https://api.scrapingdog.com",
        timeout_seconds: float = 20.0,
        max_retries: int = 2,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self._api_key = api_key.strip() if api_key else None
        self._base_url = base_url.rstrip("/")
        self._timeout = httpx.Timeout(timeout_seconds)
        self._max_retries = max(1, max_retries)
        self._transport = transport
        self._client: httpx.AsyncClient | None = None
        self.scrape_call_count: int = 0
        self.google_search_call_count: int = 0
        self.chatgpt_call_count: int = 0

    @property
    def total_api_calls(self) -> int:
        return (
            self.scrape_call_count
            + self.google_search_call_count
            + self.chatgpt_call_count
        )

    @classmethod
    def from_settings(cls, settings: Settings | None = None) -> ScrapingdogClient:
        cfg = settings or get_settings()
        return cls(
            api_key=cfg.scrapingdog_api_key,
            base_url=cfg.scrapingdog_base_url,
            timeout_seconds=cfg.scrapingdog_timeout_seconds,
        )

    @property
    def is_configured(self) -> bool:
        return bool(self._api_key)

    async def __aenter__(self) -> ScrapingdogClient:
        self._ensure_client()
        return self

    async def __aexit__(self, *_: object) -> None:
        await self.aclose()

    def _ensure_client(self) -> httpx.AsyncClient:
        if self._client is None or self._client.is_closed:
            self._client = httpx.AsyncClient(
                base_url=self._base_url,
                timeout=self._timeout,
                transport=self._transport,
                headers={"Accept": "application/json"},
            )
        return self._client

    async def aclose(self) -> None:
        if self._client is not None and not self._client.is_closed:
            await self._client.aclose()
            self._client = None

    async def _request_json(self, method: str, path: str, params: dict[str, Any]) -> httpx.Response:
        client = self._ensure_client()
        async for attempt in AsyncRetrying(
            stop=stop_after_attempt(self._max_retries),
            wait=wait_exponential(multiplier=0.5, min=0.5, max=4.0),
            retry=retry_if_exception_type((httpx.TransportError, ScrapingdogTransientError)),
            reraise=True,
        ):
            with attempt:
                response = await client.request(method, path, params=params)
                if response.status_code in {429, 500, 502, 503, 504}:
                    raise ScrapingdogTransientError(
                        f"Transient Scrapingdog status {response.status_code}"
                    )
                return response
        raise ScrapingdogError("Unexpected retry exit.")

    async def validate_credentials(self) -> ScrapingdogAccountStatus:
        """
        Zero-credit credential validation via Scrapingdog's /account endpoint.
        Never called automatically on startup or /health.
        """
        if not self._api_key:
            raise ScrapingdogNotConfiguredError(
                "SCRAPINGDOG_API_KEY is not configured in backend/.env."
            )

        response = await self._request_json(
            "GET",
            "/account",
            params={"api_key": self._api_key},
        )

        if response.status_code != 200:
            return ScrapingdogAccountStatus(
                valid=False,
                status_code=response.status_code,
                message=f"Scrapingdog rejected credentials (HTTP {response.status_code}).",
            )

        data = response.json()
        used = data.get("requestUsed")
        limit = data.get("requestLimit")
        remaining = (
            max(0, int(limit) - int(used))
            if isinstance(limit, int) and isinstance(used, int)
            else None
        )
        return ScrapingdogAccountStatus(
            valid=True,
            status_code=response.status_code,
            requests_used=used if isinstance(used, int) else None,
            request_limit=limit if isinstance(limit, int) else None,
            remaining_credits=remaining,
            message="Scrapingdog credentials verified (0 credits consumed).",
        )

    async def fetch_product_page_html(
        self,
        url: str,
        *,
        dynamic: bool = False,
        wait_ms: int | None = None,
    ) -> str:
        """
        Fetch a web page HTML via Scrapingdog General Scraper (/scrape).
        Tracks scrape_call_count so tests and live checks can verify 0 calls on reuse.
        """
        if not self._api_key:
            raise ScrapingdogNotConfiguredError(
                "SCRAPINGDOG_API_KEY is not configured in backend/.env."
            )

        self.scrape_call_count += 1
        params: dict[str, Any] = {
            "api_key": self._api_key,
            "url": url,
            "dynamic": "true" if dynamic else "false",
        }
        if dynamic and wait_ms is not None and wait_ms > 0:
            params["wait"] = min(int(wait_ms), 35000)

        response = await self._request_json(
            "GET",
            "/scrape",
            params=params,
        )

        if response.status_code != 200:
            raise ScrapingdogError(
                f"Scrapingdog failed to fetch listing (HTTP {response.status_code})."
            )

        html = response.text
        if not html or not html.strip():
            raise ScrapingdogError("Scrapingdog returned an empty response body.")
        return html

    async def fetch_instamart_product(
        self,
        spin_id: str,
        *,
        pincode: str | None = None,
        lat: float | None = None,
        lng: float | None = None,
    ) -> dict[str, Any]:
        """
        Fetch structured Instamart product JSON via Scrapingdog /swiggy/instamart/product.
        Always uses catalog spin_id (not store sku_id) and delivery pincode or lat/lng.
        """
        if not self._api_key:
            raise ScrapingdogNotConfiguredError(
                "SCRAPINGDOG_API_KEY is not configured in backend/.env."
            )

        self.scrape_call_count += 1
        params: dict[str, Any] = {
            "api_key": self._api_key,
            "product_id": spin_id,
        }
        if pincode:
            params["pincode"] = pincode
        elif lat is not None and lng is not None:
            params["lat"] = lat
            params["lng"] = lng

        response = await self._request_json(
            "GET",
            "/swiggy/instamart/product",
            params=params,
        )
        if response.status_code == 404:
            raise ScrapingdogNotFoundError(
                "Scrapingdog Instamart product API failed (HTTP 404)."
            )
        if response.status_code != 200:
            raise ScrapingdogError(
                f"Scrapingdog Instamart product API failed (HTTP {response.status_code})."
            )
        try:
            data = response.json()
        except ValueError as exc:
            raise ScrapingdogError("Scrapingdog Instamart API returned invalid JSON.") from exc
        if not isinstance(data, dict) or not data:
            raise ScrapingdogError("Scrapingdog Instamart API returned an empty payload.")
        return data

    async def search_instamart_products(
        self,
        query: str,
        *,
        pincode: str | None = None,
        lat: float | None = None,
        lng: float | None = None,
    ) -> dict[str, Any]:
        """
        Search Swiggy Instamart via Scrapingdog /swiggy/instamart/search.
        Used to resolve catalog spin_id when a /stores/instamart/item/<id> URL
        contains Swiggy's product_id/sku_id instead of spin_id.
        """
        if not self._api_key:
            raise ScrapingdogNotConfiguredError(
                "SCRAPINGDOG_API_KEY is not configured in backend/.env."
            )
        cleaned_query = query.strip()
        if not cleaned_query:
            return {"products": []}

        self.scrape_call_count += 1
        params: dict[str, Any] = {
            "api_key": self._api_key,
            "query": cleaned_query,
        }
        if pincode:
            params["pincode"] = pincode
        elif lat is not None and lng is not None:
            params["lat"] = lat
            params["lng"] = lng

        response = await self._request_json(
            "GET",
            "/swiggy/instamart/search",
            params=params,
        )
        if response.status_code != 200:
            raise ScrapingdogError(
                f"Scrapingdog Instamart search API failed (HTTP {response.status_code})."
            )
        try:
            data = response.json()
        except ValueError as exc:
            raise ScrapingdogError(
                "Scrapingdog Instamart search API returned invalid JSON."
            ) from exc
        if not isinstance(data, dict):
            return {"products": []}
        return data

    async def fetch_blinkit_product(
        self,
        product_id: str,
        *,
        pincode: str | None = None,
        lat: float | None = None,
        lng: float | None = None,
    ) -> dict[str, Any]:
        """
        Fetch structured Blinkit product JSON via Scrapingdog /blinkit/product
        using product_id and delivery pincode or lat/lon.
        """
        if not self._api_key:
            raise ScrapingdogNotConfiguredError(
                "SCRAPINGDOG_API_KEY is not configured in backend/.env."
            )

        self.scrape_call_count += 1
        params: dict[str, Any] = {
            "api_key": self._api_key,
            "product_id": product_id,
        }
        if pincode:
            params["pincode"] = pincode
        elif lat is not None and lng is not None:
            params["lat"] = lat
            params["lon"] = lng

        response = await self._request_json(
            "GET",
            "/blinkit/product",
            params=params,
        )
        if response.status_code != 200:
            raise ScrapingdogError(
                f"Scrapingdog Blinkit product API failed (HTTP {response.status_code})."
            )
        try:
            data = response.json()
        except ValueError as exc:
            raise ScrapingdogError("Scrapingdog Blinkit API returned invalid JSON.") from exc
        if not isinstance(data, dict) or not data:
            raise ScrapingdogError("Scrapingdog Blinkit API returned an empty payload.")
        return data

    async def query_google_ai_mode(
        self,
        query: str,
        *,
        country: str = "in",
    ) -> GoogleAIModeResult:
        """
        Query Scrapingdog Google AI Mode SERP API (GET /google/ai_mode).
        Returns synthesized text blocks alongside grounded source references.
        """
        if not self._api_key:
            raise ScrapingdogNotConfiguredError(
                "SCRAPINGDOG_API_KEY is not configured in backend/.env."
            )

        self.google_search_call_count += 1
        response = await self._request_json(
            "GET",
            "/google/ai_mode",
            params={
                "api_key": self._api_key,
                "query": query,
                "country": country,
            },
        )
        if response.status_code != 200:
            raise ScrapingdogError(
                f"Scrapingdog Google AI Mode API failed (HTTP {response.status_code})."
            )
        try:
            data = response.json()
        except ValueError as exc:
            raise ScrapingdogError("Scrapingdog Google AI Mode returned invalid JSON.") from exc
        if not isinstance(data, dict):
            raise ScrapingdogError("Scrapingdog Google AI Mode returned unexpected payload.")

        blocks: list[str] = []
        for blk in data.get("text_blocks") or []:
            if not isinstance(blk, dict):
                continue
            snippet = blk.get("snippet")
            if isinstance(snippet, str) and snippet.strip():
                blocks.append(snippet.strip())
            for item in blk.get("list") or blk.get("items") or []:
                if isinstance(item, dict):
                    item_text = item.get("snippet") or item.get("text") or item.get("title")
                    if isinstance(item_text, str) and item_text.strip():
                        blocks.append(f"- {item_text.strip()}")
                elif isinstance(item, str) and item.strip():
                    blocks.append(f"- {item.strip()}")

        refs = [r for r in (data.get("references") or []) if isinstance(r, dict)]
        return GoogleAIModeResult(text_blocks=blocks, references=refs, raw=data)

    async def google_search(
        self,
        query: str,
        *,
        country: str = "in",
        domain: str = "google.co.in",
        page: int = 0,
    ) -> list[GoogleSearchResult]:
        """Search Google via Scrapingdog /google API (5 credits/call)."""
        if not self._api_key:
            raise ScrapingdogNotConfiguredError(
                "SCRAPINGDOG_API_KEY is not configured in backend/.env."
            )

        self.google_search_call_count += 1
        response = await self._request_json(
            "GET",
            "/google",
            params={
                "api_key": self._api_key,
                "query": query,
                "country": country,
                "domain": domain,
                "page": page,
            },
        )
        if response.status_code != 200:
            raise ScrapingdogError(
                f"Scrapingdog Google Search failed (HTTP {response.status_code})."
            )

        data = response.json()
        raw_results = data.get("organic_results") or []
        results: list[GoogleSearchResult] = []
        for idx, item in enumerate(raw_results):
            if not isinstance(item, dict):
                continue
            link = str(item.get("link") or "").strip()
            title = str(item.get("title") or "").strip()
            snippet = str(item.get("snippet") or "").strip()
            if link:
                results.append(
                    GoogleSearchResult(
                        title=title or link,
                        link=link,
                        snippet=snippet,
                        position=item.get("rank") or (idx + 1),
                    )
                )
        return results

    async def query_chatgpt(
        self,
        prompt: str,
        *,
        timeout_seconds: float = 15.0,
    ) -> str:
        """
        Query Scrapingdog ChatGPT Scraper API (/chatgpt/, 10 credits/call).
        Uses a single bounded attempt (no retries) so slow ChatGPT responses
        never starve the overall investigation timeout.
        """
        if not self._api_key:
            raise ScrapingdogNotConfiguredError(
                "SCRAPINGDOG_API_KEY is not configured in backend/.env."
            )

        self.chatgpt_call_count += 1
        client = self._ensure_client()
        try:
            response = await client.get(
                "/chatgpt/",
                params={
                    "api_key": self._api_key,
                    "prompt": prompt,
                },
                timeout=httpx.Timeout(timeout_seconds),
            )
        except httpx.TimeoutException as exc:
            raise ScrapingdogError(
                f"Scrapingdog ChatGPT timed out after {timeout_seconds:.0f}s."
            ) from exc
        except httpx.HTTPError as exc:
            raise ScrapingdogError(
                f"Scrapingdog ChatGPT transport error ({exc.__class__.__name__})."
            ) from exc

        if response.status_code != 200:
            raise ScrapingdogError(
                f"Scrapingdog ChatGPT API failed (HTTP {response.status_code})."
            )

        data = response.json()
        # Standard Scrapingdog ChatGPT response: {"conversation": [{"role": "assistant", "content": [...]}]}
        conversation = data.get("conversation")
        if isinstance(conversation, list):
            assistant_chunks: list[str] = []
            for turn in conversation:
                if isinstance(turn, dict) and turn.get("role") == "assistant":
                    text = _flatten_chatgpt_content(turn.get("content"))
                    if text.strip():
                        assistant_chunks.append(text.strip())
            if assistant_chunks:
                return "\n".join(assistant_chunks)

        # Fallback response shapes
        for key in ("markdown", "answer", "response", "text", "output"):
            val = data.get(key)
            if val:
                flattened = _flatten_chatgpt_content(val)
                if flattened.strip():
                    return flattened.strip()

        raise ScrapingdogError("Scrapingdog ChatGPT API returned no assistant content.")


async def _cli_check() -> int:
    settings = get_settings()
    if not settings.is_scrapingdog_configured:
        print(
            json.dumps(
                {
                    "configured": False,
                    "valid": False,
                    "message": "SCRAPINGDOG_API_KEY is not set in backend/.env.",
                },
                indent=2,
            )
        )
        return 1

    async with ScrapingdogClient.from_settings(settings) as client:
        result = await client.validate_credentials()
        print(
            json.dumps(
                {
                    "configured": True,
                    "valid": result.valid,
                    "status_code": result.status_code,
                    "requests_used": result.requests_used,
                    "request_limit": result.request_limit,
                    "remaining_credits": result.remaining_credits,
                    "message": result.message,
                },
                indent=2,
            )
        )
        return 0 if result.valid else 1


if __name__ == "__main__":
    raise SystemExit(asyncio.run(_cli_check()))
