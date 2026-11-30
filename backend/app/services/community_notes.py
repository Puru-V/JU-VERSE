from __future__ import annotations

import logging
import re
from datetime import datetime, timezone
from typing import Literal
from urllib.parse import urlparse

from app.clients.scrapingdog import ScrapingdogClient, ScrapingdogError
from app.db.cache import CacheStore
from app.schemas.specpolice import CommunityNotes, CommunitySourceLink

logger = logging.getLogger(__name__)

POSITIVE_HINTS = (
    "taste",
    "tasty",
    "good",
    "great",
    "smooth",
    "love",
    "liked",
    "value",
    "convenient",
    "affordable",
    "no added sugar",
    "high protein",
    "reliable",
    "solid",
    "recommend",
    "worth",
    "best",
)

WATCHOUT_HINTS = (
    "sweet",
    "artificial",
    "aftertaste",
    "stock",
    "out of stock",
    "unavailable",
    "thick",
    "clump",
    "bloat",
    "stomach",
    "digest",
    "sweetener",
    "expensive",
    "issue",
    "problem",
    "complaint",
    "con",
    "downside",
    "warning",
    "avoid",
    "not great",
    "too ",
    "less ",
    "fake",
)


def _utcnow_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _detect_platform(url: str) -> Literal["reddit", "twitter", "other"]:
    host = (urlparse(url).hostname or "").lower()
    if "reddit.com" in host or host == "redd.it":
        return "reddit"
    if host in {"x.com", "www.x.com", "twitter.com", "www.twitter.com", "mobile.twitter.com"}:
        return "twitter"
    return "other"


def _slugify(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:80]


def _clean_product_query(brand: str | None, product_name: str) -> str:
    cleaned = re.sub(r"\([^)]*\)", " ", product_name)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    if brand and cleaned.lower().startswith(brand.lower()):
        return cleaned
    return " ".join(part for part in (brand, cleaned) if part).strip()


def parse_community_ai_mode_result(
    text_blocks: list[str],
    references: list[dict[str, object]],
) -> CommunityNotes | None:
    """
    Build grounded CommunityNotes strictly from Google AI Mode text_blocks +
    real Reddit / X (Twitter) references. Returns None if no real Reddit/X
    references were cited.
    """
    sources: list[CommunitySourceLink] = []
    seen_urls: set[str] = set()
    for ref in references:
        link = str(ref.get("link") or "").strip()
        if not link or link in seen_urls:
            continue
        platform = _detect_platform(link)
        if platform not in {"reddit", "twitter"}:
            continue
        seen_urls.add(link)
        title = str(ref.get("title") or link).strip()[:120]
        snippet_raw = ref.get("snippet")
        snippet = str(snippet_raw).strip()[:200] if isinstance(snippet_raw, str) and snippet_raw.strip() else None
        sources.append(
            CommunitySourceLink(
                title=title,
                url=link,
                platform=platform,
                snippet=snippet,
            )
        )

    if not sources:
        return None

    paragraphs = [b.strip() for b in text_blocks if b.strip() and not b.strip().startswith("-")]
    bullets = [b.lstrip("- ").strip() for b in text_blocks if b.strip().startswith("-")]

    positives: list[str] = []
    watchouts: list[str] = []

    for item in bullets:
        low = item.lower()
        if any(h in low for h in WATCHOUT_HINTS) and len(watchouts) < 3:
            watchouts.append(item[:180])
        elif any(h in low for h in POSITIVE_HINTS) and len(positives) < 3:
            positives.append(item[:180])

    # Fallback: scan sentences in paragraphs if bullets were empty
    if not positives and not watchouts:
        for para in paragraphs:
            for sent in re.split(r"(?<=[.!?])\s+", para):
                s = sent.strip()
                if len(s) < 18:
                    continue
                low = s.lower()
                if any(h in low for h in WATCHOUT_HINTS) and len(watchouts) < 2:
                    watchouts.append(s[:180])
                elif any(h in low for h in POSITIVE_HINTS) and len(positives) < 2:
                    positives.append(s[:180])

    summary = (
        paragraphs[0][:260]
        if paragraphs
        else f"Found {len(sources)} public Reddit/X discussion(s) mentioning this product."
    )

    return CommunityNotes(
        summary=summary,
        positives=positives[:3],
        watchouts=watchouts[:3],
        sources=sources[:5],
        retrieved_at=_utcnow_iso(),
    )


class CommunityNotesService:
    """
    Fetches cached Reddit & X (Twitter) community discussion notes via
    Scrapingdog's Google AI Mode SERP API (GET /google/ai_mode).
    Strictly informational and non-fatal: never overrides official label/spec verdicts.
    """

    def __init__(
        self,
        *,
        scrapingdog_client: ScrapingdogClient,
        cache_store: CacheStore | None = None,
        cache_ttl_hours: int = 168,
    ) -> None:
        self._scrapingdog = scrapingdog_client
        self._cache = cache_store
        self._ttl_hours = cache_ttl_hours

    async def fetch_notes(
        self,
        *,
        brand: str | None,
        product_name: str,
        force_refresh: bool = False,
    ) -> CommunityNotes | None:
        clean_name = _clean_product_query(brand, product_name)
        if not clean_name:
            return None

        cache_key = f"community:v2:{_slugify(clean_name)}"
        if not force_refresh and self._cache is not None:
            cached = await self._cache.get(cache_key)
            if isinstance(cached, dict):
                try:
                    return CommunityNotes.model_validate(cached)
                except Exception:
                    pass

        query = (
            f"{clean_name} reddit twitter reviews pros cons "
            "fake counterfeit scam seller issues"
        )
        try:
            ai_res = await self._scrapingdog.query_google_ai_mode(query, country="in")
        except ScrapingdogError as exc:
            logger.info("Community notes skipped (Google AI Mode unavailable): %s", exc)
            return None
        except Exception as exc:
            logger.warning("Community notes unexpected error: %s", exc)
            return None

        notes = parse_community_ai_mode_result(ai_res.text_blocks, ai_res.references)
        if notes is not None and self._cache is not None:
            await self._cache.set(
                cache_key,
                notes.model_dump(mode="json"),
                ttl_hours=self._ttl_hours,
            )
        return notes
