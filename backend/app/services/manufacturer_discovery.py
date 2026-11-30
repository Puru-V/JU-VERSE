from __future__ import annotations

import logging
import re
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any
from urllib.parse import urlparse

from bs4 import BeautifulSoup

from app.clients.scrapingdog import (
    GoogleSearchResult,
    ScrapingdogClient,
    ScrapingdogError,
)
from app.db.cache import CacheStore

logger = logging.getLogger(__name__)

# Known official manufacturer root domains (India & global)
BRAND_OFFICIAL_DOMAINS: dict[str, tuple[str, ...]] = {
    "apple": ("apple.com",),
    "samsung": ("samsung.com",),
    "oneplus": ("oneplus.in", "oneplus.com"),
    "xiaomi": ("mi.com", "xiaomi.com"),
    "redmi": ("mi.com", "xiaomi.com"),
    "poco": ("poco.in", "po.co", "mi.com"),
    "realme": ("realme.com",),
    "vivo": ("vivo.com",),
    "iqoo": ("iqoo.com", "vivo.com"),
    "oppo": ("oppo.com",),
    "nothing": ("nothing.tech",),
    "motorola": ("motorola.in", "motorola.com"),
    "google": ("store.google.com", "support.google.com"),
    "hp": ("hp.com",),
    "canon": ("canon.co.in", "in.canon", "canon.com", "canon-europe.com", "usa.canon.com"),
    "epson": ("epson.co.in", "epson.com", "epson.eu"),
    "brother": ("brother.in", "brother.com", "brother-usa.com", "support.brother.com"),
    "dell": ("dell.com",),
    "lenovo": ("lenovo.com",),
    "asus": ("asus.com",),
    "acer": ("acer.com",),
    "lg": ("lg.com",),
    "sony": ("sony.co.in", "sony.com"),
    "whirlpool": ("whirlpoolindia.com", "whirlpool.com"),
    "bosch": ("bosch-home.in", "bosch-home.com"),
    "daikin": ("daikinindia.com", "daikin.com"),
    "voltas": ("voltas.com",),
    "kent": ("kent.co.in",),
    "eureka forbes": ("eurekaforbes.com",),
    "aquaguard": ("eurekaforbes.com",),
    "boat": ("boat-lifestyle.com",),
    "jbl": ("in.jbl.com", "jbl.com"),
    # Packaged food manufacturers
    "amul": ("amul.com", "shop.amul.com"),
    "epigamia": ("epigamia.com",),
    "yogabar": ("yogabars.in",),
    "saffola": ("saffola.in", "marico.com"),
    "quaker": ("quaker.co.in", "quakeroats.com"),
    "kellogg's": ("kelloggs.in", "kelloggs.com"),
    "kelloggs": ("kelloggs.in", "kelloggs.com"),
    "nestle": ("nestle.in", "nestle.com"),
    "britannia": ("britannia.co.in",),
    "muscleblaze": ("muscleblaze.com",),
    "the whole truth": ("thewholetruthfoods.com",),
    "whole truth": ("thewholetruthfoods.com",),
    "pintola": ("pintola.in",),
}

# Third-party retail / aggregator / review domains to exclude from official sources
EXCLUDED_THIRD_PARTY_DOMAINS = frozenset(
    {
        "amazon.in",
        "amazon.com",
        "flipkart.com",
        "swiggy.com",
        "instamart.in",
        "blinkit.com",
        "zeptonow.com",
        "bigbasket.com",
        "trustified.in",
        "croma.com",
        "reliancedigital.in",
        "vijaysales.com",
        "tatacliq.com",
        "jiomart.com",
        "snapdeal.com",
        "gsmarena.com",
        "91mobiles.com",
        "smartprix.com",
        "gadgets360.com",
        "mysmartprice.com",
        "pricebaba.com",
        "wikipedia.org",
        "youtube.com",
        "reddit.com",
        "quora.com",
        "indiamart.com",
    }
)

LIMITATION_KEYWORDS = (
    "sold separately",
    "not included",
    "does not include",
    "without charger",
    "power adapter sold separately",
    "cable not included",
    "usb cable sold separately",
    "manual duplex",
    "starter cartridge",
    "starter ink",
    "yield",
    "india only",
    "regional",
    "varies by region",
    "supports up to",
    "water resistant",
    "splash resistant",
    "not waterproof",
    "non-removable",
    "no expandable",
    "no microsd",
)


@dataclass
class OfficialSourceDocument:
    url: str
    title: str
    source_type: str  # "manufacturer_official" | "manufacturer_manual"
    specs: dict[str, str] = field(default_factory=dict)
    text_excerpt: str = ""
    limitation_notes: list[str] = field(default_factory=list)
    retrieved_at: str = field(
        default_factory=lambda: datetime.now(timezone.utc).isoformat()
    )

    def to_dict(self) -> dict[str, Any]:
        return {
            "url": self.url,
            "title": self.title,
            "source_type": self.source_type,
            "specs": dict(self.specs),
            "text_excerpt": self.text_excerpt,
            "limitation_notes": list(self.limitation_notes),
            "retrieved_at": self.retrieved_at,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> OfficialSourceDocument:
        return cls(
            url=str(data["url"]),
            title=str(data.get("title") or data["url"]),
            source_type=str(data.get("source_type") or "manufacturer_official"),
            specs=dict(data.get("specs") or {}),
            text_excerpt=str(data.get("text_excerpt") or ""),
            limitation_notes=list(data.get("limitation_notes") or []),
            retrieved_at=str(
                data.get("retrieved_at") or datetime.now(timezone.utc).isoformat()
            ),
        )


@dataclass
class ManufacturerDiscoveryResult:
    cache_key: str
    cache_hit: bool
    documents: list[OfficialSourceDocument] = field(default_factory=list)
    search_queries: list[str] = field(default_factory=list)


def _clean_text(value: str | None) -> str:
    if not value:
        return ""
    cleaned = value.replace("\u200e", "").replace("\u200f", "").replace("\ufeff", "")
    return re.sub(r"\s+", " ", cleaned).strip()


def _normalize_key_part(value: str | None) -> str:
    if not value:
        return "unknown"
    return re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-") or "unknown"


def build_manufacturer_cache_key(
    brand: str | None,
    model: str | None,
    regional_variant: str | None = None,
) -> str:
    region = (regional_variant or "india").lower()
    if region.startswith("india"):
        region = "india"
    return (
        f"mfr:{_normalize_key_part(brand)}"
        f":{_normalize_key_part(model)}"
        f":{_normalize_key_part(region)}"
    )


def _host_matches_domain(host: str, domain: str) -> bool:
    host_l = host.lower().strip(".")
    domain_l = domain.lower().strip(".")
    return host_l == domain_l or host_l.endswith(f".{domain_l}")


def is_official_manufacturer_url(url: str, brand: str | None) -> tuple[bool, bool]:
    """
    Determine if `url` belongs to the product's official manufacturer.
    Returns (is_official, is_manual_or_support).
    """
    parsed = urlparse(url)
    host = (parsed.hostname or "").lower()
    if not host:
        return False, False

    for excluded in EXCLUDED_THIRD_PARTY_DOMAINS:
        if _host_matches_domain(host, excluded):
            return False, False

    path_and_host = f"{host}{parsed.path.lower()}"
    is_manual_or_support = any(
        token in path_and_host
        for token in (
            "support.",
            "/support",
            "/manual",
            "/manuals",
            "/kb/",
            "datasheet",
            "spec-sheet",
            ".pdf",
            "/docs/",
        )
    )

    if not brand:
        return False, is_manual_or_support

    brand_key = brand.strip().lower()
    known_domains = BRAND_OFFICIAL_DOMAINS.get(brand_key)
    if known_domains:
        for domain in known_domains:
            if _host_matches_domain(host, domain):
                return True, is_manual_or_support
        return False, False

    # Dynamic brand-host check for brands not in static map
    brand_slug = re.sub(r"[^a-z0-9]", "", brand_key)
    if len(brand_slug) >= 3:
        host_labels = host.split(".")
        if any(label == brand_slug or label.startswith(f"{brand_slug}-") for label in host_labels[:-1]):
            return True, is_manual_or_support

    return False, False


# Generic brand catalog/category paths that list many products instead of one spec sheet
CATALOG_PATH_SEGMENTS = (
    "/listings",
    "/category/",
    "/categories/",
    "/collection/",
    "/collections/",
    "/all-products",
    "/shop/laptops",
    "/shop/mobiles",
    "/shop/printers",
    "/shop/cat",
    "/search",
    "/compare",
    "/deals",
    "/offers",
    "/accessories",
)

# High-value official technical specification & datasheet subdomains/paths
HIGH_VALUE_SPEC_PATTERNS = (
    "support.apple.com",
    "support.hp.com",
    "h20195.www2.hp.com",
    "psref.lenovo.com",
    "support.lenovo.com",
    "support.brother.com",
    "quickspecs",
    "datasheet",
    "tech-specs",
    "techspecs",
    "/specs",
    "/specifications",
    "/pdp/",
)


def _score_candidate(
    result: GoogleSearchResult,
    *,
    brand: str | None,
    model: str | None,
    model_number: str | None,
) -> int:
    is_official, is_support = is_official_manufacturer_url(result.link, brand)
    if not is_official:
        return -1

    parsed = urlparse(result.link)
    link_l = result.link.lower()
    path_l = (parsed.path or "/").lower().rstrip("/")
    text_l = f"{result.title} {result.snippet} {link_l}".lower()

    # Reject bare brand homepages or obvious multi-product catalog/listing pages
    if path_l in ("", "/in", "/in-en", "/en-in", "/us", "/en"):
        return -1
    has_exact_mpn_in_url = bool(
        model_number and len(model_number) >= 5 and model_number.lower() in link_l
    )
    if not has_exact_mpn_in_url and any(seg in path_l for seg in CATALOG_PATH_SEGMENTS):
        return -1

    score = 100
    if any(pat in link_l for pat in HIGH_VALUE_SPEC_PATTERNS):
        score += 30
    if any(tok in link_l for tok in ("/in/", ".in/", "co.in", "en-in", "india")):
        score += 15
    if any(tok in text_l for tok in ("spec", "specs", "technical specifications", "tech specs", "datasheet")):
        score += 20
    if is_support:
        score += 10
    if model_number and len(model_number) >= 4 and model_number.lower() in text_l:
        score += 30
    if model:
        model_tokens = [t for t in re.split(r"\W+", model.lower()) if len(t) >= 2]
        matched_tokens = sum(1 for tok in model_tokens if tok in text_l)
        score += min(28, matched_tokens * 7)
    if link_l.endswith(".pdf"):
        score -= 8
    return score


SECTION_SPEC_HEADERS = (
    "Rear Camera",
    "Front Camera",
    "Chipset",
    "Processor",
    "Memory",
    "Storage",
    "Display",
    "Battery & Charging",
    "Battery",
    "Network & Connectivity",
    "Operating System",
    "Package Contents",
    "In the Box",
    "Duplex Printing",
    "Print Speed",
)

SECTION_HEADER_REGEX = re.compile(
    r"\b(" + "|".join(re.escape(h) for h in SECTION_SPEC_HEADERS) + r")\b"
)


def extract_text_section_specs(body_text: str) -> dict[str, str]:
    """Extract spec key-value sections from prose/div-based official pages (e.g. Xiaomi India)."""
    if not body_text:
        return {}
    specs: dict[str, str] = {}
    matches = list(SECTION_HEADER_REGEX.finditer(body_text))
    for i, match in enumerate(matches):
        sec_key = match.group(1)
        if sec_key in specs:
            continue
        start_pos = match.end()
        end_pos = (
            matches[i + 1].start()
            if i + 1 < len(matches)
            else min(len(body_text), start_pos + 320)
        )
        sec_val = _clean_text(body_text[start_pos:end_pos]).lstrip(":- ")
        if 2 <= len(sec_val) <= 320:
            specs[sec_key] = sec_val
    return specs


def parse_official_page_html(
    html: str,
    *,
    url: str,
    fallback_title: str,
    source_type: str,
) -> OfficialSourceDocument:
    soup = BeautifulSoup(html, "lxml")

    for tag in soup(["script", "style", "noscript", "svg"]):
        tag.decompose()

    title_text = _clean_text(
        soup.title.string if soup.title and soup.title.string else fallback_title
    )

    specs: dict[str, str] = {}

    # 1. Extract table rows (th/td or 2+ td cells)
    for row in soup.select("table tr"):
        cells = row.find_all(["th", "td"])
        if len(cells) >= 2:
            key = _clean_text(cells[0].get_text(" ", strip=True)).rstrip(":")
            val = _clean_text(cells[1].get_text(" ", strip=True))
            if 1 < len(key) <= 80 and 0 < len(val) <= 300 and key not in specs:
                specs[key] = val

    # 2. Extract definition lists (<dt>/<dd>)
    for dt in soup.select("dl dt"):
        dd = dt.find_next_sibling("dd")
        if dd:
            key = _clean_text(dt.get_text(" ", strip=True)).rstrip(":")
            val = _clean_text(dd.get_text(" ", strip=True))
            if 1 < len(key) <= 80 and 0 < len(val) <= 300 and key not in specs:
                specs[key] = val

    # 3. Extract heading-based spec sections (<h2>/<h3> followed by <p>/<ul>, e.g. Apple Support)
    for heading in soup.select("h2, h3, h4"):
        key = _clean_text(heading.get_text(" ", strip=True)).rstrip(":")
        if not (2 <= len(key) <= 60) or key in specs:
            continue
        collected: list[str] = []
        sibling = heading.find_next_sibling()
        steps = 0
        while sibling is not None and steps < 4:
            if sibling.name in ("h1", "h2", "h3", "h4"):
                break
            if sibling.name in ("p", "ul", "ol", "div"):
                snippet = _clean_text(sibling.get_text(" ", strip=True))
                if snippet:
                    collected.append(snippet)
            sibling = sibling.find_next_sibling()
            steps += 1
        if collected:
            joined = " | ".join(collected)[:280]
            specs[key] = joined

    # 4. Extract colon-delimited spec list items (<li>Key: Value</li>)
    for li in soup.select("li"):
        text = _clean_text(li.get_text(" ", strip=True))
        if ":" in text and len(text) <= 220:
            k, v = text.split(":", 1)
            k = k.strip()
            v = v.strip()
            if 2 <= len(k) <= 50 and 1 <= len(v) <= 180 and k not in specs:
                specs[k] = v

    # 4. Extract limitation/footnote notes from paragraphs and list items
    limitation_notes: list[str] = []
    for el in soup.select("p, li, small, footer, div.footnote, div.note"):
        text = _clean_text(el.get_text(" ", strip=True))
        if not text or len(text) < 18 or len(text) > 320:
            continue
        text_l = text.lower()
        if any(kw in text_l for kw in LIMITATION_KEYWORDS):
            if text not in limitation_notes:
                limitation_notes.append(text)
            if len(limitation_notes) >= 8:
                break

    body_text = _clean_text(soup.get_text(" ", strip=True))
    excerpt = body_text[:5500]

    # 5. Fallback section extraction from body text for div-based official pages (e.g. Xiaomi India)
    if len(specs) < 4 and body_text:
        for sec_key, sec_val in extract_text_section_specs(body_text).items():
            if sec_key not in specs:
                specs[sec_key] = sec_val

    return OfficialSourceDocument(
        url=url,
        title=title_text or fallback_title,
        source_type=source_type,
        specs=specs,
        text_excerpt=excerpt,
        limitation_notes=limitation_notes,
        retrieved_at=datetime.now(timezone.utc).isoformat(),
    )


def parse_ai_mode_official_document(
    text_blocks: list[str],
    references: list[dict[str, Any]],
    *,
    brand: str | None,
    model: str | None,
    model_number: str | None = None,
) -> OfficialSourceDocument | None:
    """
    Bounded AI Mode Official-Spec Rescue parser.
    STRICT ANTI-FABRICATION RULE:
    Accepts Google AI Mode text ONLY when `references[]` cites a real official
    manufacturer URL for `brand` (never third-party retailers/blogs or ungrounded text).
    """
    if not text_blocks or not references or not brand:
        return None

    best_score = -1
    best_ref: dict[str, Any] | None = None
    best_is_support = False

    for ref in references:
        link = str(ref.get("link") or "").strip()
        if not link:
            continue
        candidate = GoogleSearchResult(
            title=str(ref.get("title") or link),
            link=link,
            snippet=str(ref.get("snippet") or ""),
        )
        score = _score_candidate(
            candidate,
            brand=brand,
            model=model,
            model_number=model_number,
        )
        if score > best_score:
            _, is_support = is_official_manufacturer_url(link, brand)
            best_score = score
            best_ref = ref
            best_is_support = is_support

    if best_ref is None or best_score < 0:
        return None

    joined_lines: list[str] = []
    specs: dict[str, str] = {}
    limitation_notes: list[str] = []

    for block in text_blocks:
        clean_block = _clean_text(block.lstrip("-•* ").replace("**", ""))
        if not clean_block:
            continue
        joined_lines.append(clean_block)

        if ":" in clean_block and len(clean_block) <= 240:
            k, v = clean_block.split(":", 1)
            k = k.strip().rstrip(":")
            v = v.strip()
            if 2 <= len(k) <= 60 and 1 <= len(v) <= 200 and k not in specs:
                specs[k] = v

        low = clean_block.lower()
        if (
            18 <= len(clean_block) <= 320
            and any(kw in low for kw in LIMITATION_KEYWORDS)
            and clean_block not in limitation_notes
            and len(limitation_notes) < 8
        ):
            limitation_notes.append(clean_block)

    full_text = " ".join(joined_lines)
    if len(specs) < 3 and full_text:
        for sec_k, sec_v in extract_text_section_specs(full_text).items():
            if sec_k not in specs:
                specs[sec_k] = sec_v

    if not specs and len(full_text) < 80:
        return None

    official_url = str(best_ref.get("link") or "").strip()
    official_title = _clean_text(str(best_ref.get("title") or official_url))
    return OfficialSourceDocument(
        url=official_url,
        title=official_title or official_url,
        source_type="manufacturer_manual" if best_is_support else "manufacturer_official",
        specs=specs,
        text_excerpt=full_text[:5500],
        limitation_notes=limitation_notes,
        retrieved_at=datetime.now(timezone.utc).isoformat(),
    )


class ManufacturerDiscoveryService:
    """
    Discovers and fetches official manufacturer specifications & fallback support/manual
    documentation using Scrapingdog Google Search + Web Scraper APIs, cached in PostgreSQL TTL.
    When `enable_rescue_agent=True`, performs a bounded 2-step rescue ONLY if the fast static
    path yields no usable official specs:
      1) Single JS-render retry (`dynamic=true`) on an empty official SPA page.
      2) Single Google AI Mode query strictly gated on an official manufacturer reference URL.
    """

    def __init__(
        self,
        *,
        scrapingdog_client: ScrapingdogClient,
        cache_store: CacheStore,
        cache_ttl_hours: int = 168,
        max_pages_to_fetch: int = 1,
        enable_rescue_agent: bool = False,
    ) -> None:
        self._scrapingdog = scrapingdog_client
        self._cache = cache_store
        self._cache_ttl_hours = cache_ttl_hours
        self._max_pages = max(1, min(max_pages_to_fetch, 2))
        self._enable_rescue_agent = enable_rescue_agent

    async def discover_official_specs(
        self,
        *,
        brand: str | None,
        model: str | None,
        model_number: str | None = None,
        regional_variant: str | None = None,
        category: str = "other",
        custom_queries: list[str] | None = None,
        force_refresh: bool = False,
    ) -> ManufacturerDiscoveryResult:
        # Include exact MPN/model_number in cache key when distinct so different SKUs don't collide
        cache_model_part = (
            f"{model or ''} {model_number or ''}".strip()
            if model_number and model_number.lower() not in (model or "").lower()
            else (model or model_number)
        )
        cache_key = build_manufacturer_cache_key(
            brand, cache_model_part, regional_variant
        )

        # 1. Check PostgreSQL TTL cache first (0 Scrapingdog calls on hit)
        if not force_refresh:
            cached = await self._cache.get(cache_key)
            if cached is not None:
                docs = [
                    OfficialSourceDocument.from_dict(d)
                    for d in cached.get("documents", [])
                    if isinstance(d, dict)
                ]
                return ManufacturerDiscoveryResult(
                    cache_key=cache_key,
                    cache_hit=True,
                    documents=docs,
                    search_queries=list(cached.get("search_queries") or []),
                )

        if not brand or not (model or model_number):
            return ManufacturerDiscoveryResult(
                cache_key=cache_key,
                cache_hit=False,
                documents=[],
            )

        if not self._scrapingdog.is_configured:
            return ManufacturerDiscoveryResult(
                cache_key=cache_key,
                cache_hit=False,
                documents=[],
            )

        queries: list[str] = []
        scored_candidates: list[tuple[int, GoogleSearchResult, bool]] = []
        seen_urls: set[str] = set()

        # Primary query: use AI-crafted exact MPN/fingerprint query when available
        if custom_queries and custom_queries[0].strip():
            primary_query = custom_queries[0].strip()
        else:
            primary_parts = [brand, model or ""]
            if model_number and model_number.lower() not in (model or "").lower():
                primary_parts.append(model_number)
            if regional_variant and regional_variant.lower() not in (model or "").lower():
                primary_parts.append(regional_variant)
            primary_query = (
                " ".join(p for p in primary_parts if p).strip()
                + " official specifications India"
            )
        queries.append(primary_query)

        try:
            primary_results = await self._scrapingdog.google_search(primary_query)
        except ScrapingdogError as exc:
            logger.warning("Official spec Google search failed: %s", exc)
            primary_results = []

        for res in primary_results:
            if res.link in seen_urls:
                continue
            score = _score_candidate(
                res, brand=brand, model=model, model_number=model_number
            )
            if score >= 0:
                _, is_support = is_official_manufacturer_url(res.link, brand)
                scored_candidates.append((score, res, is_support))
                seen_urls.add(res.link)

        # Fallback query: official support/datasheet/manual search if primary found no valid official spec page
        if not scored_candidates:
            fallback_query = (
                custom_queries[1].strip()
                if custom_queries and len(custom_queries) > 1 and custom_queries[1].strip()
                else (
                    f"{brand} {model or model_number} "
                    f"{category if category != 'other' else ''} official datasheet OR support specifications"
                ).strip()
            )
            queries.append(fallback_query)
            try:
                fallback_results = await self._scrapingdog.google_search(fallback_query)
            except ScrapingdogError as exc:
                logger.warning("Official support/manual fallback search failed: %s", exc)
                fallback_results = []

            for res in fallback_results:
                if res.link in seen_urls:
                    continue
                score = _score_candidate(
                    res, brand=brand, model=model, model_number=model_number
                )
                if score >= 0:
                    _, is_support = is_official_manufacturer_url(res.link, brand)
                    scored_candidates.append((score, res, is_support))
                    seen_urls.add(res.link)

        scored_candidates.sort(key=lambda item: item[0], reverse=True)

        documents: list[OfficialSourceDocument] = []
        # Fetch top candidate; try 2nd candidate only if 1st yielded sparse specs/text
        for idx, (_, candidate, is_support) in enumerate(scored_candidates[:2]):
            if idx >= self._max_pages and documents:
                best_doc = documents[0]
                if len(best_doc.specs) >= 3 or len(best_doc.text_excerpt) >= 800:
                    break

            if candidate.link.lower().endswith(".pdf"):
                documents.append(
                    OfficialSourceDocument(
                        url=candidate.link,
                        title=candidate.title,
                        source_type="manufacturer_manual",
                        specs={},
                        text_excerpt=candidate.snippet,
                        limitation_notes=[],
                    )
                )
                continue

            try:
                html = await self._scrapingdog.fetch_product_page_html(candidate.link)
                doc = parse_official_page_html(
                    html,
                    url=candidate.link,
                    fallback_title=candidate.title,
                    source_type=(
                        "manufacturer_manual" if is_support else "manufacturer_official"
                    ),
                )
                # Bounded Rescue Step A: 1 JS-render retry when an official brand page returns an empty SPA shell
                if (
                    self._enable_rescue_agent
                    and idx == 0
                    and len(doc.specs) == 0
                    and len(doc.text_excerpt) < 300
                ):
                    try:
                        rendered_html = await self._scrapingdog.fetch_product_page_html(
                            candidate.link,
                            dynamic=True,
                            wait_ms=3000,
                        )
                        rendered_doc = parse_official_page_html(
                            rendered_html,
                            url=candidate.link,
                            fallback_title=candidate.title,
                            source_type=(
                                "manufacturer_manual"
                                if is_support
                                else "manufacturer_official"
                            ),
                        )
                        if len(rendered_doc.specs) > len(doc.specs) or len(
                            rendered_doc.text_excerpt
                        ) > len(doc.text_excerpt):
                            doc = rendered_doc
                    except ScrapingdogError as render_exc:
                        logger.info(
                            "JS-render rescue skipped for %s: %s",
                            candidate.link,
                            render_exc,
                        )

                # Preserve search snippet if page text was still JS-empty
                if len(doc.text_excerpt) < 200 and candidate.snippet:
                    doc.text_excerpt = f"{candidate.snippet}\n{doc.text_excerpt}".strip()
                documents.append(doc)
            except ScrapingdogError as exc:
                logger.warning("Failed to fetch official page %s: %s", candidate.link, exc)
                if candidate.snippet:
                    documents.append(
                        OfficialSourceDocument(
                            url=candidate.link,
                            title=candidate.title,
                            source_type=(
                                "manufacturer_manual"
                                if is_support
                                else "manufacturer_official"
                            ),
                            specs={},
                            text_excerpt=candidate.snippet,
                            limitation_notes=[],
                        )
                    )

        # Bounded Rescue Step B: Google AI Mode official-domain rescue when static/JS discovery yielded no usable specs
        has_usable_doc = any(
            len(d.specs) >= 1 or len(d.text_excerpt) >= 300 for d in documents
        )
        if self._enable_rescue_agent and not has_usable_doc:
            rescue_parts = [brand, model or ""]
            if model_number and model_number.lower() not in (model or "").lower():
                rescue_parts.append(model_number)
            rescue_query = (
                " ".join(p for p in rescue_parts if p).strip()
                + " official technical specifications India"
            )
            queries.append(rescue_query)
            try:
                ai_res = await self._scrapingdog.query_google_ai_mode(
                    rescue_query,
                    country="in",
                )
                rescued_doc = parse_ai_mode_official_document(
                    ai_res.text_blocks,
                    ai_res.references,
                    brand=brand,
                    model=model,
                    model_number=model_number,
                )
                if rescued_doc is not None:
                    documents.insert(0, rescued_doc)
            except ScrapingdogError as ai_exc:
                logger.info("AI Mode official-spec rescue skipped: %s", ai_exc)

        ttl = self._cache_ttl_hours if documents else 6
        await self._cache.set(
            cache_key,
            {
                "documents": [d.to_dict() for d in documents],
                "search_queries": queries,
            },
            ttl_hours=ttl,
        )

        return ManufacturerDiscoveryResult(
            cache_key=cache_key,
            cache_hit=False,
            documents=documents,
            search_queries=queries,
        )
