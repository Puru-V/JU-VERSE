from __future__ import annotations

import asyncio
import json
import logging
import re
from datetime import datetime, timezone
from typing import Any

from pydantic import BaseModel, Field

from app.clients.llm import LLMAdapter, LLMUnavailableError
from app.schemas.specpolice import (
    ClaimCounts,
    ClaimSeverity,
    ClaimStatus,
    HiddenLimitation,
    InternalContradiction,
    ProductCategory,
    ProductIdentity,
    SpecClaim,
    SpecPoliceResult,
    SpecPoliceVerdict,
)
from app.services.listing_parser import ExtractedListing
from app.services.manufacturer_discovery import (
    ManufacturerDiscoveryService,
    OfficialSourceDocument,
)

logger = logging.getLogger(__name__)


# Canonical attribute synonym map (focused on smartphones & printers first, extensible to all 9 categories)
ATTRIBUTE_ALIASES: dict[str, tuple[str, ...]] = {
    "Storage": (
        "memory storage capacity",
        "internal storage",
        "storage",
        "rom",
        "storage capacity",
        "capacity",
    ),
    "RAM": ("ram", "ram memory installed size", "system memory"),
    "Display Size": (
        "screen size",
        "display size",
        "display",
        "standing screen display size",
    ),
    "Display Resolution": ("display resolution", "screen resolution", "resolution"),
    "Camera": ("camera", "rear camera", "primary camera", "main camera", "camera system"),
    "Battery": ("battery", "battery capacity", "battery power", "battery power rating"),
    "Processor": ("processor", "chip", "cpu model", "chipset", "processor brand"),
    "Operating System": ("operating system", "os"),
    "Connectivity": (
        "connectivity",
        "connectivity technology",
        "connectivity technologies",
        "wireless",
        "interface",
        "network",
        "cellular technology",
    ),
    "Duplex Printing": ("duplex", "duplex printing", "double sided printing", "auto duplex"),
    "Print Speed": (
        "print speed",
        "max printspeed monochrome",
        "maximum print speed",
        "print speed black",
    ),
    "Print Technology": ("print technology", "printer technology", "printing technology", "ink type"),
    "Print Resolution": ("print resolution", "max print resolution", "maximum print resolution"),
    "Color Output": ("printer output", "color output", "output type"),
    "In the Box": ("what's in the box", "in the box", "included components", "box contents"),
}

CATEGORY_KEYWORDS: tuple[tuple[ProductCategory, tuple[str, ...]], ...] = (
    (
        "printers",
        (
            "printer",
            "ecotank",
            "deskjet",
            "laserjet",
            "pixma",
            "inkjet",
            "ink tank",
            "all-in-one printer",
            "multifunction printer",
            "smart tank",
        ),
    ),
    (
        "smartphones",
        (
            "iphone",
            "smartphone",
            "mobile",
            "galaxy s",
            "galaxy a",
            "galaxy m",
            "oneplus",
            "redmi",
            "pixel ",
            "nothing phone",
            "5g phone",
            "ios",
            "android",
        ),
    ),
    ("laptops", ("laptop", "macbook", "thinkpad", "ideapad", "pavilion", "inspiron", "vivobook")),
    ("televisions", ("smart tv", "oled tv", "qled tv", "4k tv", "led tv", "bravia")),
    ("air_conditioners", ("split ac", "window ac", "inverter ac", "air conditioner")),
    ("refrigerators", ("refrigerator", "frost free", "double door fridge")),
    ("washing_machines", ("washing machine", "front load", "top load washer")),
    ("water_purifiers", ("water purifier", "ro purifier", "aquaguard", "uv purifier")),
    ("audio_wearables", ("earbuds", "headphones", "smartwatch", "airpods", "soundbar")),
)

VARIANT_MODIFIERS = (
    "pro max",
    "pro plus",
    "ultra",
    "plus",
    "pro",
    "lite",
    "mini",
    "max",
    "se",
    "fe",
    "5g",
    "4g",
    "wifi",
    "wi-fi",
    "duplex",
)

STORAGE_REGEX = re.compile(r"\b(\d{2,4})\s*(GB|TB)\b", re.IGNORECASE)
RAM_REGEX = re.compile(r"\b(\d{1,2})\s*GB\s*(?:RAM|LPDDR)", re.IGNORECASE)
CAMERA_MP_REGEX = re.compile(r"\b(\d{2,3})\s*MP\b", re.IGNORECASE)
BATTERY_MAH_REGEX = re.compile(r"\b(\d{4,5})\s*mAh\b", re.IGNORECASE)
SCREEN_INCH_REGEX = re.compile(r"\b([4-8]\.\d)\s*(?:inch|inches|\")\b", re.IGNORECASE)
MODEL_CODE_REGEX = re.compile(
    r"\b([A-Z]{1,4}\d{3,5}[A-Z0-9/\-]{0,6})\b"
)


class _LLMProductIdentity(BaseModel):
    brand: str | None = None
    exact_model: str | None = None
    model_number: str | None = None
    regional_variant: str | None = None
    category: ProductCategory | None = None
    search_queries: list[str] = Field(default_factory=list)


class _LLMSpecClaimDelta(BaseModel):
    attribute: str
    marketplace_value: str
    official_value: str | None = None
    status: ClaimStatus
    severity: ClaimSeverity = "info"
    explanation: str
    evidence_url: str | None = None
    evidence_snippet: str | None = None


class _LLMHiddenLimitation(BaseModel):
    title: str
    explanation: str
    evidence_url: str | None = None


class _LLMSpecReview(BaseModel):
    summary: str | None = None
    claims: list[_LLMSpecClaimDelta] = Field(default_factory=list)
    hidden_limitations: list[_LLMHiddenLimitation] = Field(default_factory=list)


def _utcnow_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _detect_category(listing: ExtractedListing) -> ProductCategory:
    haystack = " ".join(
        [
            listing.title,
            listing.brand or "",
            listing.model_number or "",
            " ".join(listing.highlights),
            " ".join(f"{k} {v}" for k, v in listing.specs.items()),
        ]
    ).lower()

    for category, keywords in CATEGORY_KEYWORDS:
        if any(kw in haystack for kw in keywords):
            return category
    return "other"


def _extract_regional_variant(listing: ExtractedListing) -> str:
    combined = " ".join(
        [
            listing.title,
            listing.model_number or "",
            " ".join(listing.specs.values()),
        ]
    )
    if re.search(r"HN/A\b", combined, re.IGNORECASE):
        return "India (HN/A)"
    if re.search(r"\b(?:IN|IND|India)\b", combined):
        return "India"
    if re.search(r"\b5G\b", combined, re.IGNORECASE):
        return "India (5G)"
    return "India"


def _extract_model_name(listing: ExtractedListing, brand: str | None) -> str:
    spec_model = listing.specs.get("Model Name") or listing.specs.get("Model")
    if spec_model and len(spec_model.strip()) >= 2:
        model = spec_model.strip()
        if brand and model.lower().startswith(brand.lower()):
            model = model[len(brand) :].strip()
        return model or spec_model.strip()

    # Derive clean model from title by stripping parenthetical color/storage suffixes
    title_clean = re.sub(r"\([^)]*\)", " ", listing.title)
    title_clean = re.split(r"[-|,]", title_clean)[0]
    title_clean = re.sub(r"\s+", " ", title_clean).strip()
    if brand and title_clean.lower().startswith(brand.lower()):
        title_clean = title_clean[len(brand) :].strip()
    words = title_clean.split()
    return " ".join(words[:6]).strip() or listing.title[:60]


def identify_product(listing: ExtractedListing) -> ProductIdentity:
    brand = listing.brand
    if brand:
        brand = brand.strip()
        if brand.isupper() and len(brand) > 2:
            brand = brand.title()

    category = _detect_category(listing)
    model = _extract_model_name(listing, brand)
    model_number = listing.model_number

    if not model_number:
        for token in MODEL_CODE_REGEX.findall(listing.title):
            if any(ch.isdigit() for ch in token) and len(token) >= 4:
                model_number = token
                break

    regional_variant = _extract_regional_variant(listing)
    return ProductIdentity(
        brand=brand,
        model=model,
        model_number=model_number,
        regional_variant=regional_variant,
        category=category,
        variant_match_status="unknown",
    )


def detect_internal_contradictions(listing: ExtractedListing) -> list[InternalContradiction]:
    """
    Detect contradictions *within* the marketplace listing itself
    (e.g. title vs. spec table or highlights vs. spec table).
    """
    contradictions: list[InternalContradiction] = []
    title_text = listing.title
    spec_text = " ".join(f"{k}: {v}" for k, v in listing.specs.items())
    title_l = title_text.lower()

    # 1. Storage capacity mismatch between title and storage spec
    title_storage = [
        f"{num} {unit.upper()}"
        for num, unit in STORAGE_REGEX.findall(title_text)
        if not re.search(rf"\b{num}\s*{unit}\s*RAM\b", title_text, re.IGNORECASE)
    ]
    spec_storage_val = _find_spec_by_canonical(listing.specs, "Storage")
    if title_storage and spec_storage_val:
        spec_storage = [
            f"{num} {unit.upper()}" for num, unit in STORAGE_REGEX.findall(spec_storage_val)
        ]
        if spec_storage and title_storage[0].upper() not in {s.upper() for s in spec_storage}:
            contradictions.append(
                InternalContradiction(
                    attribute="Storage",
                    claim_a=f"Listing title states {title_storage[0]}",
                    claim_b=f"Specification table states {spec_storage_val}",
                    explanation=(
                        f"The product title advertises {title_storage[0]} storage, but the "
                        f"marketplace specification table lists {spec_storage_val}. Confirm the "
                        "exact storage variant before ordering."
                    ),
                )
            )

    # 2. RAM mismatch between title and RAM spec
    title_ram = RAM_REGEX.findall(title_text)
    spec_ram_val = _find_spec_by_canonical(listing.specs, "RAM")
    if title_ram and spec_ram_val:
        spec_ram_nums = re.findall(r"\b(\d{1,2})\s*GB\b", spec_ram_val, re.IGNORECASE)
        if spec_ram_nums and title_ram[0] not in spec_ram_nums:
            contradictions.append(
                InternalContradiction(
                    attribute="RAM",
                    claim_a=f"Listing title states {title_ram[0]} GB RAM",
                    claim_b=f"Specification table states {spec_ram_val}",
                    explanation=(
                        f"The title mentions {title_ram[0]} GB RAM while the spec table states "
                        f"{spec_ram_val}."
                    ),
                )
            )

    # 3. Camera MP mismatch between highlights/title and Camera spec
    title_hl_text = f"{title_text} {' '.join(listing.highlights)}"
    hl_mps = [int(x) for x in CAMERA_MP_REGEX.findall(title_hl_text)]
    spec_cam_val = _find_spec_by_canonical(listing.specs, "Camera")
    if hl_mps and spec_cam_val:
        spec_mps = [int(x) for x in CAMERA_MP_REGEX.findall(spec_cam_val)]
        if spec_mps and max(hl_mps) != max(spec_mps) and max(hl_mps) not in spec_mps:
            contradictions.append(
                InternalContradiction(
                    attribute="Camera",
                    claim_a=f"Title/highlights mention {max(hl_mps)} MP camera",
                    claim_b=f"Specification table states {spec_cam_val}",
                    explanation=(
                        f"The listing highlights advertise a {max(hl_mps)} MP sensor, whereas the "
                        f"specification table lists {spec_cam_val}."
                    ),
                )
            )

    # 4. Printer Duplex contradiction (Auto Duplex in title vs Manual Duplex in specs)
    spec_duplex = _find_spec_by_canonical(listing.specs, "Duplex Printing") or spec_text
    if "auto duplex" in title_l or "automatic duplex" in title_l:
        if "manual" in spec_duplex.lower() and "auto" not in spec_duplex.lower():
            contradictions.append(
                InternalContradiction(
                    attribute="Duplex Printing",
                    claim_a="Listing title claims Automatic Duplex printing",
                    claim_b=f"Specification table lists: {spec_duplex[:120]}",
                    explanation=(
                        "The title advertises automatic double-sided (duplex) printing, but the "
                        "specification table indicates manual duplex only."
                    ),
                )
            )

    # 5. Printer Wi-Fi contradiction
    spec_conn = _find_spec_by_canonical(listing.specs, "Connectivity") or ""
    if ("wi-fi" in title_l or "wifi" in title_l) and spec_conn:
        conn_l = spec_conn.lower()
        if ("usb only" in conn_l or "no wi-fi" in conn_l or "no wifi" in conn_l) or (
            "usb" in conn_l and "wi-fi" not in conn_l and "wifi" not in conn_l and "wireless" not in conn_l
        ):
            contradictions.append(
                InternalContradiction(
                    attribute="Connectivity",
                    claim_a="Listing title advertises Wi-Fi connectivity",
                    claim_b=f"Specification table lists connectivity as: {spec_conn}",
                    explanation=(
                        "The title states this printer has Wi-Fi, but the specification table only "
                        f"lists {spec_conn}."
                    ),
                )
            )

    # 6. Printer Color vs Monochrome contradiction
    spec_color = _find_spec_by_canonical(listing.specs, "Color Output") or ""
    if ("color" in title_l or "colour" in title_l) and "monochrome" in spec_color.lower():
        contradictions.append(
            InternalContradiction(
                attribute="Color Output",
                claim_a="Listing title advertises Color printing",
                claim_b=f"Specification table lists: {spec_color}",
                explanation=(
                    "The product title claims color printing, while the specification table "
                    f"states {spec_color}."
                ),
            )
        )

    return contradictions


def _find_spec_by_canonical(specs: dict[str, str], canonical_attr: str) -> str | None:
    aliases = ATTRIBUTE_ALIASES.get(canonical_attr, ())
    lowered = {k.strip().lower(): v for k, v in specs.items()}
    for alias in aliases:
        if alias in lowered:
            return lowered[alias]
    for key_l, val in lowered.items():
        if any(alias in key_l for alias in aliases):
            return val
    return None


def _extract_numeric_tokens(value: str) -> list[str]:
    return re.findall(r"\d+(?:\.\d+)?", value.replace(",", ""))


def _evaluate_variant_match(
    identity: ProductIdentity,
    docs: list[OfficialSourceDocument],
) -> tuple[str, str | None]:
    """
    Detect when the discovered official page appears to describe a different tier/variant
    (e.g., listing is 'iPhone 15' while official page is 'iPhone 15 Pro', or 'L3250' vs 'L3210').
    """
    if not docs:
        return "unknown", None

    listing_model_l = (identity.model or "").lower()
    listing_code_l = (identity.model_number or "").lower()

    doc_titles_l = " ".join(f"{d.title} {d.url}" for d in docs).lower()

    # Check high-signal model tier modifiers (Pro / Ultra / Plus / Max / Lite / Mini)
    for mod in ("pro max", "ultra", "pro", "plus", "mini", "lite"):
        in_listing = bool(re.search(rf"\b{re.escape(mod)}\b", listing_model_l))
        in_doc_title = bool(re.search(rf"\b{re.escape(mod)}\b", doc_titles_l))
        if in_doc_title and not in_listing:
            return (
                "mismatch_risk",
                f"Retrieved official page appears to cover a '{mod.title()}' variant rather than "
                f"the exact '{identity.model}' model. Variant-specific specs are marked Ambiguous.",
            )
        if in_listing and not in_doc_title and mod in ("pro", "ultra", "pro max"):
            return (
                "mismatch_risk",
                f"Listing is for '{identity.model}', but the official page title does not confirm "
                f"the '{mod.title()}' variant.",
            )

    # Check numeric model code mismatch (crucial for printers like L3250 vs L3210, 2331 vs 2332)
    listing_nums = set(re.findall(r"\b[a-z]?\d{3,4}\b", f"{listing_model_l} {listing_code_l}"))
    if listing_nums:
        doc_nums = set(re.findall(r"\b[a-z]?\d{3,4}\b", doc_titles_l))
        if doc_nums and not (listing_nums & doc_nums):
            return (
                "mismatch_risk",
                f"Listing model code ({', '.join(sorted(listing_nums))}) does not match the "
                f"official page model code ({', '.join(sorted(doc_nums))}).",
            )

    # Check regional US-only vs India variant clues
    if "india" in (identity.regional_variant or "").lower():
        if "us model only" in " ".join(d.text_excerpt.lower() for d in docs):
            return (
                "mismatch_risk",
                "Official document references a US-only variant; India regional hardware/bands may differ.",
            )

    return "exact", None


def _compare_values(
    attribute: str,
    marketplace_val: str,
    official_val: str,
    *,
    variant_mismatch: bool,
) -> tuple[ClaimStatus, ClaimSeverity, str]:
    m_clean = re.sub(r"\s+", " ", marketplace_val).strip()
    o_clean = re.sub(r"\s+", " ", official_val).strip()
    m_l = m_clean.lower()
    o_l = o_clean.lower()

    if variant_mismatch:
        return (
            "Ambiguous",
            "warning",
            f"Official source may describe a different variant (marketplace: '{m_clean}', "
            f"official page: '{o_clean}'). Verify exact variant before relying on this spec.",
        )

    # Exact or substring match
    if m_l == o_l or m_l in o_l or o_l in m_l:
        return (
            "Matched",
            "info",
            f"Marketplace {attribute.lower()} ({m_clean}) matches official manufacturer specs ({o_clean}).",
        )

    # Duplex printing semantic comparison
    if attribute == "Duplex Printing":
        m_auto = "auto" in m_l
        o_auto = "auto" in o_l
        m_manual = "manual" in m_l or m_l in {"no", "none"}
        o_manual = "manual" in o_l or o_l in {"no", "none"}
        if m_auto and o_manual:
            return (
                "Contradiction",
                "high",
                f"Marketplace claims '{m_clean}', but the manufacturer specifies '{o_clean}' "
                "(you must flip pages manually).",
            )
        if m_manual and o_manual:
            return (
                "Matched",
                "info",
                f"Both marketplace and manufacturer confirm manual duplex ({o_clean}).",
            )
        if m_auto and o_auto:
            return (
                "Matched",
                "info",
                f"Both marketplace and manufacturer confirm automatic duplex ({o_clean}).",
            )

    # Connectivity comparison (Wi-Fi / USB / 5G)
    if attribute == "Connectivity":
        m_wifi = "wi-fi" in m_l or "wifi" in m_l or "wireless" in m_l
        o_wifi = "wi-fi" in o_l or "wifi" in o_l or "wireless" in o_l
        if m_wifi and not o_wifi and "usb" in o_l:
            return (
                "Contradiction",
                "high",
                f"Marketplace claims wireless/Wi-Fi ({m_clean}), while official specs only list '{o_clean}'.",
            )
        if "5g" in m_l and "4g" in o_l and "5g" not in o_l:
            return (
                "Contradiction",
                "high",
                f"Marketplace claims 5G ({m_clean}), while official specs only list 4G ({o_clean}).",
            )

    # Storage / RAM / Display / Battery / Camera / Print Speed numeric comparisons
    m_nums = _extract_numeric_tokens(m_clean)
    o_nums = _extract_numeric_tokens(o_clean)
    if m_nums and o_nums:
        if attribute == "Storage":
            # Official page often lists all storage tiers (e.g. "128 GB, 256 GB, 512 GB")
            m_storages = {f"{n}{u.upper()}" for n, u in STORAGE_REGEX.findall(m_clean)}
            o_storages = {f"{n}{u.upper()}" for n, u in STORAGE_REGEX.findall(o_clean)}
            if m_storages and o_storages:
                if m_storages & o_storages:
                    return (
                        "Matched",
                        "info",
                        f"Marketplace storage ({m_clean}) is an officially offered tier ({o_clean}).",
                    )
                return (
                    "Contradiction",
                    "high",
                    f"Marketplace lists storage as '{m_clean}', which does not appear in official "
                    f"manufacturer options ({o_clean}).",
                )

        if set(m_nums) & set(o_nums):
            return (
                "Matched",
                "info",
                f"Marketplace {attribute.lower()} ({m_clean}) aligns with official specification ({o_clean}).",
            )

        # Numeric mismatch
        try:
            m_first = float(m_nums[0])
            o_first = float(o_nums[0])
            if abs(m_first - o_first) <= 0.15:
                return (
                    "Matched",
                    "info",
                    f"Marketplace {attribute.lower()} ({m_clean}) matches official measurement ({o_clean}) within rounding.",
                )
            return (
                "Contradiction",
                "high",
                f"Marketplace claims '{m_clean}', whereas official manufacturer documentation "
                f"states '{o_clean}'.",
            )
        except ValueError:
            pass

    # Fallback: partial token overlap -> Ambiguous
    m_words = {w for w in re.findall(r"[a-z0-9]+", m_l) if len(w) > 2}
    o_words = {w for w in re.findall(r"[a-z0-9]+", o_l) if len(w) > 2}
    if m_words and o_words and len(m_words & o_words) / max(1, min(len(m_words), len(o_words))) >= 0.5:
        return (
            "Matched",
            "info",
            f"Marketplace {attribute.lower()} ({m_clean}) is consistent with official specs ({o_clean}).",
        )

    return (
        "Ambiguous",
        "warning",
        f"Marketplace states '{m_clean}' while official specs say '{o_clean}'. Wording differs "
        "enough to warrant a quick check on the official page.",
    )


def _extract_hidden_limitations(docs: list[OfficialSourceDocument]) -> list[HiddenLimitation]:
    limitations: list[HiddenLimitation] = []
    seen: set[str] = set()
    for doc in docs:
        for note in doc.limitation_notes:
            norm = note.lower()
            if norm in seen:
                continue
            seen.add(norm)
            title = "Official Limitation"
            if "power adapter" in norm or "charger" in norm:
                title = "Charger / Power Adapter Not Included"
            elif "usb cable" in norm or "cable not included" in norm:
                title = "Cable Sold Separately"
            elif "manual duplex" in norm:
                title = "Manual Duplex Printing Only"
            elif "starter" in norm or "yield" in norm:
                title = "Starter Consumable Yield Notice"
            elif "microsd" in norm or "expandable" in norm:
                title = "No Expandable Storage"
            elif "water" in norm or "splash" in norm:
                title = "Water Resistance Caveat"

            limitations.append(
                HiddenLimitation(
                    title=title,
                    explanation=note,
                    evidence_url=doc.url,
                    retrieved_at=doc.retrieved_at,
                )
            )
            if len(limitations) >= 6:
                return limitations
    return limitations


class SpecPoliceService:
    """
    Phase 3A SpecPolice verification engine.
    Combines deterministic comparison & internal-contradiction detection with
    optional provider-independent LLM structured review strictly grounded in
    retrieved official manufacturer evidence.
    """

    def __init__(
        self,
        *,
        discovery_service: ManufacturerDiscoveryService,
        llm_adapter: LLMAdapter | None = None,
    ) -> None:
        self._discovery = discovery_service
        self._llm = llm_adapter

    async def verify_listing(
        self,
        listing: ExtractedListing,
        *,
        force_refresh: bool = False,
    ) -> tuple[SpecPoliceResult, list[dict[str, Any]]]:
        now_iso = _utcnow_iso()
        identity = identify_product(listing)
        internal_contradictions = detect_internal_contradictions(listing)

        # Optional fast Gemini identity & precision search-query refinement
        custom_queries: list[str] | None = None
        if (
            self._llm is not None
            and self._llm.is_enabled
            and self._llm.has_gemini_fallback
        ):
            ai_identity = await self._refine_identity_with_llm(listing, identity)
            if ai_identity is not None:
                if ai_identity.brand:
                    identity.brand = ai_identity.brand.strip()
                if ai_identity.exact_model:
                    identity.model = ai_identity.exact_model.strip()
                if ai_identity.model_number:
                    identity.model_number = ai_identity.model_number.strip()
                if ai_identity.regional_variant:
                    identity.regional_variant = ai_identity.regional_variant.strip()
                if ai_identity.category and ai_identity.category != "other":
                    identity.category = ai_identity.category
                if ai_identity.search_queries:
                    custom_queries = [
                        q.strip() for q in ai_identity.search_queries if q.strip()
                    ][:2]

        discovery = await self._discovery.discover_official_specs(
            brand=identity.brand,
            model=identity.model,
            model_number=identity.model_number,
            regional_variant=identity.regional_variant,
            category=identity.category,
            custom_queries=custom_queries,
            force_refresh=force_refresh,
        )
        official_docs = discovery.documents

        variant_status, variant_warning = _evaluate_variant_match(
            identity, official_docs
        )
        identity.variant_match_status = variant_status  # type: ignore[assignment]
        identity.variant_warning = variant_warning
        variant_mismatch = variant_status == "mismatch_risk"

        # Merge official specs with provenance (first doc wins per key)
        official_specs: dict[str, tuple[str, OfficialSourceDocument]] = {}
        for doc in official_docs:
            for k, v in doc.specs.items():
                if k not in official_specs:
                    official_specs[k] = (v, doc)

        # Build canonical marketplace claims from specs (+ title/highlights if specs sparse)
        claims: list[SpecClaim] = []
        handled_attributes: set[str] = set()

        for canonical_attr in ATTRIBUTE_ALIASES:
            m_val = _find_spec_by_canonical(listing.specs, canonical_attr)
            if not m_val:
                continue
            handled_attributes.add(canonical_attr)

            if not official_docs:
                claims.append(
                    SpecClaim(
                        attribute=canonical_attr,
                        marketplace_value=m_val,
                        official_value=None,
                        status="Unverified",
                        severity="info",
                        explanation=(
                            "No official manufacturer specification page was available to verify "
                            f"this {canonical_attr.lower()} claim."
                        ),
                        evidence_url=None,
                        evidence_snippet=None,
                        retrieved_at=now_iso,
                    )
                )
                continue

            o_entry = _find_official_spec(official_specs, canonical_attr)
            if o_entry is None:
                claims.append(
                    SpecClaim(
                        attribute=canonical_attr,
                        marketplace_value=m_val,
                        official_value=None,
                        status="Unverified",
                        severity="info",
                        explanation=(
                            f"Retrieved official manufacturer sources did not specify "
                            f"{canonical_attr.lower()} in a structured field."
                        ),
                        evidence_url=official_docs[0].url,
                        evidence_snippet=None,
                        retrieved_at=official_docs[0].retrieved_at,
                    )
                )
                continue

            o_val, source_doc = o_entry
            claim_status, severity, explanation = _compare_values(
                canonical_attr,
                m_val,
                o_val,
                variant_mismatch=variant_mismatch,
            )
            claims.append(
                SpecClaim(
                    attribute=canonical_attr,
                    marketplace_value=m_val,
                    official_value=o_val,
                    status=claim_status,
                    severity=severity,
                    explanation=explanation,
                    evidence_url=source_doc.url,
                    evidence_snippet=f"{canonical_attr}: {o_val}",
                    retrieved_at=source_doc.retrieved_at,
                )
            )

        # If no canonical attributes matched (e.g., sparse Flipkart JSON-LD), preserve top raw specs as Unverified
        if not claims:
            for k, v in list(listing.specs.items())[:6]:
                claims.append(
                    SpecClaim(
                        attribute=k,
                        marketplace_value=v,
                        official_value=None,
                        status="Unverified",
                        severity="info",
                        explanation=(
                            "Official manufacturer documentation did not provide a directly "
                            "comparable field for this attribute."
                        ),
                        evidence_url=official_docs[0].url if official_docs else None,
                        evidence_snippet=None,
                        retrieved_at=official_docs[0].retrieved_at if official_docs else now_iso,
                    )
                )

        hidden_limitations = _extract_hidden_limitations(official_docs)
        llm_provider_used: str | None = None
        llm_summary: str | None = None

        # Optional grounded LLM review when official docs are available
        if official_docs and self._llm is not None and self._llm.is_enabled:
            llm_review, llm_provider_used = await self._run_grounded_llm_review(
                listing=listing,
                identity=identity,
                official_docs=official_docs,
                deterministic_claims=claims,
            )
            if llm_review is not None:
                llm_summary = llm_review.summary
                claims = _merge_llm_claims(claims, llm_review.claims, official_docs, now_iso, variant_mismatch)
                hidden_limitations = _merge_llm_limitations(
                    hidden_limitations, llm_review.hidden_limitations, official_docs, now_iso
                )

        counts = ClaimCounts(
            matched=sum(1 for c in claims if c.status == "Matched"),
            contradiction=sum(1 for c in claims if c.status == "Contradiction"),
            ambiguous=sum(1 for c in claims if c.status == "Ambiguous"),
            unverified=sum(1 for c in claims if c.status == "Unverified"),
        )

        verdict = _compute_verdict(
            counts=counts,
            internal_contradictions=internal_contradictions,
            has_official_docs=bool(official_docs),
            variant_mismatch=variant_mismatch,
        )
        summary = llm_summary or _build_summary(
            identity=identity,
            verdict=verdict,
            counts=counts,
            internal_contradictions=internal_contradictions,
            hidden_limitations=hidden_limitations,
            has_official_docs=bool(official_docs),
        )

        result = SpecPoliceResult(
            identity=identity,
            verdict=verdict,
            summary=summary,
            counts=counts,
            claims=claims,
            internal_contradictions=internal_contradictions,
            hidden_limitations=hidden_limitations,
            manufacturer_cache_hit=discovery.cache_hit,
            llm_provider_used=llm_provider_used,
            verified_at=now_iso,
        )

        official_sources = [
            {
                "title": doc.title,
                "url": doc.url,
                "source_type": doc.source_type,
                "marketplace": None,
                "fetched_at": doc.retrieved_at,
            }
            for doc in official_docs
        ]

        return result, official_sources

    async def _refine_identity_with_llm(
        self,
        listing: ExtractedListing,
        baseline: ProductIdentity,
    ) -> _LLMProductIdentity | None:
        compact = {
            "title": listing.title[:220],
            "brand": baseline.brand,
            "model": baseline.model,
            "model_number": baseline.model_number,
            "highlights": listing.highlights[:5],
            "specs": dict(list(listing.specs.items())[:10]),
        }
        prompt = (
            "Extract the exact product identity and exact manufacturer model/part number (MPN) "
            "from this Indian e-commerce listing, and craft 2 focused Google search queries to "
            "find the SINGLE official manufacturer specification page or datasheet (avoiding "
            "retail sites and generic category pages). "
            'Return ONLY valid JSON: {"brand":"...","exact_model":"...","model_number":null,'
            '"regional_variant":"India","category":"smartphones|printers|laptops|televisions|'
            'air_conditioners|refrigerators|washing_machines|water_purifiers|audio_wearables|other",'
            '"search_queries":["query1","query2"]}. '
            f"Listing: {json.dumps(compact, ensure_ascii=True)}"
        )
        try:
            response = await asyncio.wait_for(
                self._llm.generate_structured(prompt, _LLMProductIdentity),  # type: ignore[union-attr]
                timeout=12.0,
            )
            return response.data
        except (TimeoutError, LLMUnavailableError) as exc:
            logger.info(
                "LLM identity refinement skipped: %s",
                f"{exc.__class__.__name__}: {exc}".strip(": "),
            )
            return None

    async def _run_grounded_llm_review(
        self,
        *,
        listing: ExtractedListing,
        identity: ProductIdentity,
        official_docs: list[OfficialSourceDocument],
        deterministic_claims: list[SpecClaim],
    ) -> tuple[_LLMSpecReview | None, str | None]:
        # Gemini handles rich JSON payloads cleanly; keep compact if using Scrapingdog GET /chatgpt/
        use_rich_context = bool(self._llm and self._llm.has_gemini_fallback)
        excerpt_limit = 3800 if use_rich_context else 400

        compact_listing = {
            "title": listing.title[:220],
            "brand": identity.brand,
            "model": identity.model,
            "model_number": identity.model_number,
            "highlights": listing.highlights[:6] if use_rich_context else [],
            "specs": dict(list(listing.specs.items())[: (14 if use_rich_context else 8)]),
        }
        compact_official = [
            {
                "url": d.url,
                "title": d.title,
                "specs": dict(list(d.specs.items())[: (24 if use_rich_context else 10)]),
                "excerpt": d.text_excerpt[:excerpt_limit],
                "notes": d.limitation_notes[:5],
            }
            for d in official_docs[:2]
        ]
        prompt = (
            "You are SpecPolice. Compare the marketplace listing's key hardware specifications "
            "(from BOTH specs and highlights: e.g. Processor, RAM, Storage, Display, Camera, "
            "Battery, OS, Connectivity, Duplex, Print Speed, Weight, In the Box) STRICTLY against "
            "the provided official manufacturer documents. Match semantically across unit formats "
            "(e.g. 39.62 cm = 15.6 inch, 128GB = 128 GB). NEVER invent specs, values, or URLs. "
            "Every Matched or Contradiction claim MUST copy an exact url from Official[].url into "
            "evidence_url and include a short quote in evidence_snippet. If the official text does "
            "not state an attribute, mark it Unverified with official_value: null. "
            'Return ONLY valid JSON: {"summary":"...", "claims":[{"attribute":"...",'
            '"marketplace_value":"...","official_value":null,"status":"Matched|Contradiction|'
            'Ambiguous|Unverified","severity":"info|warning|high","explanation":"...",'
            '"evidence_url":"...","evidence_snippet":"..."}], "hidden_limitations":[{"title":"...",'
            '"explanation":"...","evidence_url":"..."}]}. '
            f"Listing: {json.dumps(compact_listing, ensure_ascii=True)} "
            f"Official: {json.dumps(compact_official, ensure_ascii=True)} "
            f"BaselineClaims: {json.dumps([{'attribute': c.attribute, 'marketplace_value': c.marketplace_value, 'status': c.status} for c in deterministic_claims[:8]], ensure_ascii=True)}"
        )

        try:
            response = await asyncio.wait_for(
                self._llm.generate_structured(prompt, _LLMSpecReview),  # type: ignore[union-attr]
                timeout=18.0,
            )
            return response.data, response.provider
        except (TimeoutError, LLMUnavailableError) as exc:
            logger.info(
                "LLM review skipped (falling back to deterministic SpecPolice): %s",
                f"{exc.__class__.__name__}: {exc}".strip(": "),
            )
            return None, None


def _find_official_spec(
    official_specs: dict[str, tuple[str, OfficialSourceDocument]],
    canonical_attr: str,
) -> tuple[str, OfficialSourceDocument] | None:
    aliases = ATTRIBUTE_ALIASES.get(canonical_attr, ())
    lowered = {k.strip().lower(): val for k, val in official_specs.items()}
    for alias in aliases:
        if alias in lowered:
            return lowered[alias]
    for key_l, val in lowered.items():
        if any(alias in key_l for alias in aliases):
            return val
    return None


def _merge_llm_claims(
    baseline: list[SpecClaim],
    llm_claims: list[_LLMSpecClaimDelta],
    official_docs: list[OfficialSourceDocument],
    now_iso: str,
    variant_mismatch: bool,
) -> list[SpecClaim]:
    valid_urls = {d.url: d.retrieved_at for d in official_docs}
    by_attr = {c.attribute.lower(): c for c in baseline}

    for delta in llm_claims:
        # Strict anti-fabrication guard: LLM evidence_url MUST be one of our retrieved official URLs
        if delta.status in ("Matched", "Contradiction") and delta.evidence_url not in valid_urls:
            continue

        status: ClaimStatus = delta.status
        if variant_mismatch and status == "Matched":
            status = "Ambiguous"

        retrieved_at = valid_urls.get(delta.evidence_url or "", now_iso)
        key = delta.attribute.lower()
        if key in by_attr:
            existing = by_attr[key]
            # Upgrade Unverified baseline if LLM found grounded official evidence,
            # or refine explanation without downgrading deterministic Contradiction
            if existing.status == "Unverified" and delta.evidence_url in valid_urls:
                by_attr[key] = SpecClaim(
                    attribute=existing.attribute,
                    marketplace_value=existing.marketplace_value,
                    official_value=delta.official_value,
                    status=status,
                    severity=delta.severity,
                    explanation=delta.explanation,
                    evidence_url=delta.evidence_url,
                    evidence_snippet=delta.evidence_snippet,
                    retrieved_at=retrieved_at,
                )
            elif existing.status == status and delta.explanation:
                by_attr[key] = existing.model_copy(
                    update={"explanation": delta.explanation}
                )
        elif delta.evidence_url in valid_urls:
            by_attr[key] = SpecClaim(
                attribute=delta.attribute,
                marketplace_value=delta.marketplace_value,
                official_value=delta.official_value,
                status=status,
                severity=delta.severity,
                explanation=delta.explanation,
                evidence_url=delta.evidence_url,
                evidence_snippet=delta.evidence_snippet,
                retrieved_at=retrieved_at,
            )

    return list(by_attr.values())


def _merge_llm_limitations(
    baseline: list[HiddenLimitation],
    llm_items: list[_LLMHiddenLimitation],
    official_docs: list[OfficialSourceDocument],
    now_iso: str,
) -> list[HiddenLimitation]:
    valid_urls = {d.url: d.retrieved_at for d in official_docs}
    merged = list(baseline)
    seen_titles = {item.title.lower() for item in merged}

    for item in llm_items:
        if item.evidence_url not in valid_urls:
            continue
        title_l = item.title.lower()
        if title_l in seen_titles or any(
            title_l in existing or existing in title_l for existing in seen_titles
        ):
            continue
        seen_titles.add(title_l)
        merged.append(
            HiddenLimitation(
                title=item.title,
                explanation=item.explanation,
                evidence_url=item.evidence_url,
                retrieved_at=valid_urls.get(item.evidence_url or "", now_iso),
            )
        )
    return merged[:8]


def _compute_verdict(
    *,
    counts: ClaimCounts,
    internal_contradictions: list[InternalContradiction],
    has_official_docs: bool,
    variant_mismatch: bool,
) -> SpecPoliceVerdict:
    if counts.contradiction > 0 or len(internal_contradictions) > 0:
        return "discrepancies_found"
    if not has_official_docs:
        return "unavailable"
    if variant_mismatch or counts.ambiguous > 0:
        return "partial"
    if counts.matched > 0:
        return "verified"
    return "partial"


def _build_summary(
    *,
    identity: ProductIdentity,
    verdict: SpecPoliceVerdict,
    counts: ClaimCounts,
    internal_contradictions: list[InternalContradiction],
    hidden_limitations: list[HiddenLimitation],
    has_official_docs: bool,
) -> str:
    brand = (identity.brand or "").strip()
    model = (identity.model or "Product").strip()
    label = model if (brand and model.lower().startswith(brand.lower())) else f"{brand} {model}".strip()
    if verdict == "discrepancies_found":
        parts = []
        if counts.contradiction:
            parts.append(f"{counts.contradiction} official spec contradiction(s)")
        if internal_contradictions:
            parts.append(f"{len(internal_contradictions)} internal listing contradiction(s)")
        return f"SpecPolice found {' and '.join(parts)} for {label}. Review flagged claims before buying."
    if verdict == "unavailable":
        return (
            f"Official manufacturer specifications could not be retrieved for {label}. "
            "No external claims were fabricated; all marketplace specs are marked Unverified."
        )
    if verdict == "partial":
        if identity.variant_warning:
            return identity.variant_warning
        return (
            f"Partially verified {label}: {counts.matched} matched, {counts.ambiguous} ambiguous, "
            f"{counts.unverified} unverified."
        )
    lim_note = (
        f" Noted {len(hidden_limitations)} official limitation(s) to check."
        if hidden_limitations
        else ""
    )
    return (
        f"Verified {counts.matched} marketplace specification(s) for {label} against official "
        f"manufacturer documentation with no contradictions.{lim_note}"
    )
