from __future__ import annotations

import re
from collections.abc import Callable
from typing import Any

from app.db.repository import InvestigationRecord
from app.schemas.afterbuy import AfterBuyResult, UsagePresetId
from app.schemas.compare import (
    CompareItemSummary,
    CompareResponse,
    CompareRow,
    CompareSourceLink,
    RecentInvestigationItem,
)
from app.services.afterbuy import AfterBuyService
from app.services.specpolice import CATEGORY_KEYWORDS

UNPRICED_LABEL = "Price unavailable · Running costs only"
CATEGORY_UNAVAILABLE_LABEL = "Category unavailable"

COMPARABLE_CATEGORIES: frozenset[str] = frozenset(
    {
        "smartphones",
        "printers",
        "laptops",
        "televisions",
        "air_conditioners",
        "refrigerators",
        "washing_machines",
        "water_purifiers",
        "audio_wearables",
        "packaged_food",
    }
)

CATEGORY_DISPLAY_NAMES: dict[str, str] = {
    "smartphones": "smartphones",
    "printers": "printers",
    "laptops": "laptops",
    "televisions": "televisions",
    "air_conditioners": "air conditioners",
    "refrigerators": "refrigerators",
    "washing_machines": "washing machines",
    "water_purifiers": "water purifiers",
    "audio_wearables": "audio & wearables",
    "packaged_food": "packaged food",
}

NOISY_SPEC_KEY_PREFIXES: tuple[str, ...] = (
    "delivery ",
    "seller:",
    "name and address of",
    "all details",
    "try on",
    "product highlights",
)


def is_comparable_category(category: str | None) -> bool:
    if not category:
        return False
    return category.strip().lower() in COMPARABLE_CATEGORIES


def format_category_name(category: str | None) -> str:
    if not category:
        return CATEGORY_UNAVAILABLE_LABEL
    norm = category.strip().lower()
    return CATEGORY_DISPLAY_NAMES.get(norm, norm.replace("_", " "))


def _resolve_record_category(record: InvestigationRecord) -> str:
    spec = record.spec_result if isinstance(record.spec_result, dict) else None
    if spec is not None:
        identity = spec.get("identity")
        if isinstance(identity, dict):
            cat = str(identity.get("category") or "").strip().lower()
            if is_comparable_category(cat):
                return cat
            # Explicit 'other' from SpecPolice means category is unavailable
            if cat == "other":
                return "other"

    cost = record.cost_result if isinstance(record.cost_result, dict) else None
    if cost is not None:
        cat = str(cost.get("category") or "").strip().lower()
        if is_comparable_category(cat):
            return cat

    # Fallback for records created without SpecPolice (infer from listing text if recognizable)
    listing = record.listing_snapshot if isinstance(record.listing_snapshot, dict) else {}
    if listing:
        specs = listing.get("specs") if isinstance(listing.get("specs"), dict) else {}
        highlights = listing.get("highlights") if isinstance(listing.get("highlights"), list) else []
        haystack = " ".join(
            [
                str(listing.get("title") or ""),
                str(listing.get("brand") or ""),
                str(listing.get("model_number") or ""),
                " ".join(str(h) for h in highlights),
                " ".join(f"{k} {v}" for k, v in specs.items()),
            ]
        ).lower()
        for category, keywords in CATEGORY_KEYWORDS:
            if any(kw in haystack for kw in keywords):
                return category

    return "other"


def _is_missing_value(value: str | None) -> bool:
    if value is None:
        return True
    cleaned = value.strip().lower()
    return cleaned in {"", "—", "-", "--", "n/a", "na", "none", "null", "unknown"}


def _filter_non_empty_rows(rows: list[CompareRow]) -> list[CompareRow]:
    return [
        row
        for row in rows
        if any(not _is_missing_value(v) for v in row.values.values())
    ]


def _fmt_inr(value: float | None) -> str:
    if value is None:
        return "—"
    return f"₹{round(value):,}"


def _short_label(title: str, marketplace: str) -> str:
    words = title.replace("(", " ").replace(")", " ").split()
    snippet = " ".join(words[:4]).strip()
    tag = {
        "amazon_in": "AMZ",
        "flipkart": "FK",
        "instamart": "IM",
        "blinkit": "BLK",
    }.get(marketplace, marketplace.upper())
    return f"{snippet} ({tag})" if snippet else tag


def _unique_min_winner(
    candidates: list[CompareItemSummary],
    value_fn: Callable[[CompareItemSummary], float],
) -> CompareItemSummary | None:
    """
    Return the sole winner with the strictly lowest rounded INR value among at least
    2 eligible candidates. Returns None if fewer than 2 candidates exist or if costs tie.
    """
    if len(candidates) < 2:
        return None
    scored = [(round(value_fn(item)), item) for item in candidates]
    min_val = min(val for val, _ in scored)
    winners = [item for val, item in scored if val == min_val]
    if len(winners) != 1:
        return None
    return winners[0]


def _unique_most_verified(
    items: list[CompareItemSummary],
) -> CompareItemSummary | None:
    if len(items) < 2:
        return None
    scored = [
        (
            (
                -item.contradiction_claims,
                1 if item.spec_verdict == "verified" else 0,
                item.matched_claims,
            ),
            item,
        )
        for item in items
    ]
    best_key = max(key for key, _ in scored)
    if best_key[2] <= 0:
        return None
    winners = [item for key, item in scored if key == best_key]
    if len(winners) != 1:
        return None
    return winners[0]


def _lookup_spec(specs: dict[str, str], aliases: tuple[str, ...]) -> str | None:
    lowered = {k.strip().lower(): v.strip() for k, v in specs.items() if v and str(v).strip()}
    for alias in aliases:
        if alias in lowered and not _is_missing_value(lowered[alias]):
            return lowered[alias]
    for key_l, val in lowered.items():
        if any(alias in key_l for alias in aliases) and not _is_missing_value(val):
            return val
    return None


def _lookup_claim_value(spec_result: dict[str, Any], attr_names: tuple[str, ...]) -> str | None:
    claims = spec_result.get("claims") if isinstance(spec_result, dict) else None
    if not isinstance(claims, list):
        return None
    wanted = {a.lower() for a in attr_names}
    for claim in claims:
        if not isinstance(claim, dict):
            continue
        attr = str(claim.get("attribute") or "").strip().lower()
        if attr not in wanted:
            continue
        # Prefer verified/official value on contradictions or matches when concise
        status = str(claim.get("status") or "")
        official = claim.get("official_value")
        marketplace = claim.get("marketplace_value")
        if status in {"Contradiction", "Matched"} and isinstance(official, str) and official.strip():
            return official.strip()[:120]
        if isinstance(marketplace, str) and marketplace.strip():
            return marketplace.strip()[:120]
    return None


def _extract_laptop_cpu(title: str, specs: dict[str, str]) -> str | None:
    # Prefer rich model string from title when specs only say "Athlon" or "Intel Core 3"
    title_patterns = (
        r"\b(Intel\s+(?:\([^)]+\)\s*)?Core\s+(?:Ultra\s+\d|i[3579]|3|5|7|9)[\w\-\s]{0,16}?)(?=\s*[-–,/|(]|$)",
        r"\b(AMD\s+(?:Ryzen\s+[3579]|Athlon(?:\s+Silver|\s+Gold)?)\s+[\w\-]+)",
        r"\b(Apple\s+M[1-5](?:\s+(?:Pro|Max|Ultra))?)\b",
        r"\b(Snapdragon\s+X\s+(?:Elite|Plus))\b",
    )
    for pat in title_patterns:
        m = re.search(pat, title, re.IGNORECASE)
        if m:
            return re.sub(r"\s+", " ", m.group(1)).strip()

    spec_val = _lookup_spec(
        specs,
        ("cpu model", "processor type", "processor", "processor name", "chipset", "processor brand"),
    )
    if spec_val:
        return spec_val[:80]
    return None


def _extract_laptop_ram(title: str, specs: dict[str, str]) -> str | None:
    spec_val = _lookup_spec(specs, ("ram memory installed size", "ram", "system memory"))
    if spec_val:
        # Enrich with DDR4/DDR5 from title if specs just say "8 GB"
        m_ddr = re.search(r"\b(LPDDR[45]X?|DDR[45])\b", title, re.IGNORECASE)
        if m_ddr and m_ddr.group(1).lower() not in spec_val.lower():
            return f"{spec_val} {m_ddr.group(1).upper()}"
        return spec_val
    m = re.search(r"\b(\d{1,2}\s*GB(?:\s+(?:LPDDR[45]X?|DDR[45]))?)\s*(?:RAM)?\b", title, re.IGNORECASE)
    return m.group(1).strip() if m else None


def _extract_laptop_storage(title: str, specs: dict[str, str]) -> str | None:
    spec_val = _lookup_spec(
        specs,
        ("ssd capacity", "hard disk size", "storage", "internal storage", "memory storage capacity"),
    )
    if spec_val:
        if "ssd" in title.lower() and "ssd" not in spec_val.lower() and "hdd" not in spec_val.lower():
            return f"{spec_val} SSD"
        return spec_val
    m = re.search(r"\b((?:256|512)\s*GB|[124]\s*TB)\s*(?:NVMe\s+)?(?:PCIe\s+)?(SSD|HDD|eMMC)\b", title, re.IGNORECASE)
    return f"{m.group(1)} {m.group(2).upper()}" if m else None


def _extract_printer_ink_type(
    title: str,
    specs: dict[str, str],
    cost: AfterBuyResult,
) -> str | None:
    spec_val = _lookup_spec(
        specs,
        ("print technology", "printer technology", "ink type", "printing technology"),
    )
    if spec_val:
        return spec_val[:60]

    combined = f"{title} {' '.join(specs.values())}".lower()
    if any(k in combined for k in ("ink tank", "ecotank", "smart tank", "megatank", "in-tank", "inktank")):
        return "Ink Tank"
    if any(k in combined for k in ("laser", "toner", "laserjet")):
        return "Laser Toner"
    if any(k in combined for k in ("cartridge", "deskjet", "inkjet", "pixma")):
        return "Ink Cartridge"

    for assumption in cost.assumptions:
        if assumption.key.lower() == "printer architecture" and not _is_missing_value(assumption.value):
            return assumption.value
    return None


def _extract_printer_cost_per_page(
    title: str,
    specs: dict[str, str],
    cost: AfterBuyResult,
) -> str | None:
    spec_val = _lookup_spec(specs, ("cost per page", "page cost", "black page cost", "color page cost"))
    if spec_val:
        return spec_val[:60]

    # Check explicit listing page costs (e.g. "Color Page Cost 0.33 Rs, Black 0.09")
    m_color = re.search(r"color\s+page\s+cost\s*(?:₹|rs\.?\s*)?(\d+(?:\.\d+)?)", title, re.IGNORECASE)
    m_black = re.search(r"black\s*(?:page\s+cost)?\s*(?:₹|rs\.?\s*)?(\d+(?:\.\d+)?)", title, re.IGNORECASE)
    if m_black and m_color:
        return f"₹{m_black.group(1)} B&W / ₹{m_color.group(1)} Color"
    if m_black:
        return f"₹{m_black.group(1)}/page (B&W)"
    if m_color:
        return f"₹{m_color.group(1)}/page (Color)"

    # Fall back to AfterBuy's transparent India benchmark note (e.g. "benchmark ₹0.20/page")
    for assumption in cost.assumptions:
        if assumption.key.lower() == "printer architecture":
            m_bench = re.search(r"₹\d+(?:\.\d+)?/page", assumption.note)
            if m_bench:
                return f"~{m_bench.group(0)} (est.)"
    return None


def _extract_printer_duplex(
    title: str,
    specs: dict[str, str],
    spec_result: dict[str, Any],
) -> str | None:
    claim_val = _lookup_claim_value(spec_result, ("duplex printing", "duplex"))
    if claim_val:
        return claim_val

    spec_val = _lookup_spec(specs, ("duplex printing", "auto duplex", "duplex", "double sided printing"))
    if spec_val:
        return spec_val[:60]

    title_l = title.lower()
    if "auto duplex" in title_l or "automatic duplex" in title_l or "auto-duplex" in title_l:
        return "Auto Duplex"
    if "manual duplex" in title_l:
        return "Manual Duplex"
    return None


def _extract_smartphone_camera(specs: dict[str, str]) -> str | None:
    val = _lookup_spec(specs, ("primary camera", "rear camera", "main camera", "camera"))
    if not val:
        return None
    # Keep concise camera headline for side-panel readability
    return val.split(",")[0].strip()[:60]


def _extract_sources(rec: InvestigationRecord) -> list[CompareSourceLink]:
    seen_urls: set[str] = set()
    links: list[CompareSourceLink] = []
    raw_sources = rec.sources if isinstance(rec.sources, list) else []
    for src in raw_sources:
        if not isinstance(src, dict):
            continue
        url = str(src.get("url") or "").strip()
        if not url or url in seen_urls:
            continue
        seen_urls.add(url)
        links.append(
            CompareSourceLink(
                title=str(src.get("title") or url).strip()[:120],
                url=url,
                source_type=str(src.get("source_type") or "other"),
            )
        )
    if not links and rec.canonical_url:
        mp_label = "Amazon India" if rec.marketplace == "amazon_in" else "Flipkart"
        links.append(
            CompareSourceLink(
                title=f"{mp_label} Listing",
                url=rec.canonical_url,
                source_type="marketplace_listing",
            )
        )
    return links


def _is_noisy_spec_key(key: str) -> bool:
    k_l = key.strip().lower()
    if not k_l or len(k_l) > 40:
        return True
    if any(k_l.startswith(prefix) for prefix in NOISY_SPEC_KEY_PREFIXES):
        return True
    if re.fullmatch(r"[\d.,%+\s]+", k_l):
        return True
    return False


def _row_has_difference(row: CompareRow) -> bool:
    present = {
        re.sub(r"\s+", " ", v).strip().lower()
        for v in row.values.values()
        if not _is_missing_value(v)
    }
    return len(present) > 1


def record_to_recent_item(
    record: InvestigationRecord,
    afterbuy: AfterBuyService | None = None,
) -> RecentInvestigationItem:
    listing = record.listing_snapshot or {}
    spec = record.spec_result or {}
    cost = record.cost_result

    category = _resolve_record_category(record)
    category_available = is_comparable_category(category)
    is_food = category == "packaged_food"

    if cost is None and listing and not is_food:
        engine = afterbuy or AfterBuyService()
        cost = engine.estimate(
            listing_snapshot=listing,
            spec_result=spec or None,
            preset="moderate",
        ).model_dump(mode="json")

    raw_price = listing.get("price_inr")
    price_val = (
        float(raw_price)
        if isinstance(raw_price, (int, float)) and raw_price > 0
        else None
    )

    unpriced_note = "Price unavailable" if is_food else UNPRICED_LABEL

    return RecentInvestigationItem(
        investigation_id=record.id,
        marketplace=record.marketplace,  # type: ignore[arg-type]
        listing_id=record.listing_id,
        canonical_url=record.canonical_url,
        title=str(listing.get("title") or record.listing_id),
        brand=listing.get("brand"),
        category=category,
        category_available=category_available,
        price_available=price_val is not None,
        cost_basis_note=None if price_val is not None else unpriced_note,
        upfront_price_inr=price_val,
        year_3_tco_inr=(
            cost.get("year_3_total_inr")
            if not is_food and price_val is not None and isinstance(cost, dict)
            else None
        ),
        spec_verdict=spec.get("verdict") if isinstance(spec, dict) else None,
        completed_at=record.completed_at,
    )


class CompareService:
    """
    Phase 4 side-by-side comparator.
    Enforces same-category comparison only, recalculates AfterBuy TCO under one shared
    UsagePresetId with 0 Scrapingdog/LLM calls, surfaces buying-decision metrics and
    category-specific key specs first, and keeps extra detail in collapsed sections.
    """

    def __init__(self, afterbuy: AfterBuyService | None = None) -> None:
        self._afterbuy = afterbuy or AfterBuyService()

    def compare(
        self,
        records: list[InvestigationRecord],
        *,
        preset: UsagePresetId = "moderate",
    ) -> CompareResponse:
        # 1. Enforce known, matching category across all compared products
        resolved_categories: list[tuple[InvestigationRecord, str]] = [
            (rec, _resolve_record_category(rec)) for rec in records
        ]
        unknown_recs = [
            rec for rec, cat in resolved_categories if not is_comparable_category(cat)
        ]
        if unknown_recs:
            titles = ", ".join(
                str((r.listing_snapshot or {}).get("title") or r.listing_id)[:40]
                for r in unknown_recs
            )
            raise ValueError(
                f"{CATEGORY_UNAVAILABLE_LABEL}: cannot compare products without a detected category ({titles})."
            )

        distinct_categories = list(dict.fromkeys(cat for _, cat in resolved_categories))
        if len(distinct_categories) > 1:
            readable = ", ".join(format_category_name(c) for c in distinct_categories)
            raise ValueError(
                f"Only products in the same category can be compared (received: {readable})."
            )

        shared_category = distinct_categories[0]

        items: list[CompareItemSummary] = []
        spec_maps: dict[str, dict[str, str]] = {}
        cost_maps: dict[str, AfterBuyResult] = {}
        spec_result_maps: dict[str, dict[str, Any]] = {}

        for rec, category in resolved_categories:
            listing = rec.listing_snapshot or {}
            spec: dict[str, Any] = rec.spec_result or {}
            counts = spec.get("counts") if isinstance(spec, dict) else {}
            hidden_lims = spec.get("hidden_limitations") if isinstance(spec, dict) else []

            cost = self._afterbuy.estimate(
                listing_snapshot=listing,
                spec_result=spec or None,
                preset=preset,
            )

            price_available = cost.upfront_price_inr is not None
            title = str(listing.get("title") or rec.listing_id)
            items.append(
                CompareItemSummary(
                    investigation_id=rec.id,
                    short_label=_short_label(title, rec.marketplace),
                    marketplace=rec.marketplace,  # type: ignore[arg-type]
                    listing_id=rec.listing_id,
                    canonical_url=rec.canonical_url,
                    title=title,
                    brand=listing.get("brand"),
                    category=category,
                    price_available=price_available,
                    cost_basis_note=None if price_available else UNPRICED_LABEL,
                    upfront_price_inr=cost.upfront_price_inr,
                    year_1_tco_inr=cost.year_1_total_inr,
                    year_3_tco_inr=cost.year_3_total_inr,
                    year_5_tco_inr=cost.year_5_total_inr,
                    ongoing_3yr_inr=cost.ongoing_3yr_inr,
                    monthly_effective_3yr_inr=cost.monthly_effective_3yr_inr,
                    spec_verdict=str(spec.get("verdict") or "unavailable"),
                    matched_claims=int(counts.get("matched", 0)) if isinstance(counts, dict) else 0,
                    contradiction_claims=int(counts.get("contradiction", 0)) if isinstance(counts, dict) else 0,
                    hidden_limitations_count=len(hidden_lims) if isinstance(hidden_lims, list) else 0,
                    sources=_extract_sources(rec),
                )
            )
            raw_specs = listing.get("specs")
            spec_maps[rec.id] = (
                {str(k): str(v) for k, v in raw_specs.items()}
                if isinstance(raw_specs, dict)
                else {}
            )
            cost_maps[rec.id] = cost
            spec_result_maps[rec.id] = spec

        # Ensure short_labels are unique across compared items
        label_counts: dict[str, int] = {}
        for item in items:
            label_counts[item.short_label] = label_counts.get(item.short_label, 0) + 1
        for item in items:
            if label_counts[item.short_label] > 1:
                suffix = item.listing_id[-4:].upper()
                item.short_label = f"{item.short_label[:-1]} · {suffix})"

        # Packaged food uses nutrition/value comparison instead of 3-year ownership TCO
        if shared_category == "packaged_food":
            return self._compare_packaged_food(
                items=items,
                spec_maps=spec_maps,
                spec_result_maps=spec_result_maps,
                preset=preset,
            )

        # Eligible priced items ONLY for total ownership cost rankings & savings claims
        priced_items = [i for i in items if i.price_available and i.upfront_price_inr is not None]
        unpriced_items = [i for i in items if not i.price_available]

        lowest_upfront = _unique_min_winner(
            priced_items, lambda i: i.upfront_price_inr or 0.0
        )
        lowest_3yr = _unique_min_winner(priced_items, lambda i: i.year_3_tco_inr)
        lowest_5yr = _unique_min_winner(priced_items, lambda i: i.year_5_tco_inr)
        lowest_ongoing = _unique_min_winner(items, lambda i: i.ongoing_3yr_inr)
        lowest_monthly = _unique_min_winner(
            priced_items, lambda i: i.monthly_effective_3yr_inr
        )

        most_verified = _unique_most_verified(items)
        fewest_contradictions = _unique_min_winner(
            items, lambda i: float(i.contradiction_claims)
        )

        primary_cost_rows: list[CompareRow] = [
            CompareRow(
                metric="Upfront Price",
                values={
                    i.investigation_id: (
                        _fmt_inr(i.upfront_price_inr)
                        if i.price_available
                        else UNPRICED_LABEL
                    )
                    for i in items
                },
                winner_id=lowest_upfront.investigation_id if lowest_upfront else None,
            ),
            CompareRow(
                metric="3-Year TCO",
                values={
                    i.investigation_id: (
                        _fmt_inr(i.year_3_tco_inr)
                        if i.price_available
                        else f"Price unavailable · {_fmt_inr(i.ongoing_3yr_inr)} running"
                    )
                    for i in items
                },
                winner_id=lowest_3yr.investigation_id if lowest_3yr else None,
            ),
        ]

        detail_rows: list[CompareRow] = _filter_non_empty_rows(
            [
                CompareRow(
                    metric="5-Year TCO",
                    values={
                        i.investigation_id: (
                            _fmt_inr(i.year_5_tco_inr)
                            if i.price_available
                            else f"Price unavailable · {_fmt_inr(i.year_5_tco_inr)} running"
                        )
                        for i in items
                    },
                    winner_id=lowest_5yr.investigation_id if lowest_5yr else None,
                ),
                CompareRow(
                    metric="3-Yr Ongoing",
                    values={i.investigation_id: _fmt_inr(i.ongoing_3yr_inr) for i in items},
                    winner_id=lowest_ongoing.investigation_id if lowest_ongoing else None,
                ),
                CompareRow(
                    metric="Effective / Month (3Y)",
                    values={
                        i.investigation_id: (
                            f"{_fmt_inr(i.monthly_effective_3yr_inr)}/mo"
                            if i.price_available
                            else f"{_fmt_inr(i.monthly_effective_3yr_inr)}/mo (running)"
                        )
                        for i in items
                    },
                    winner_id=lowest_monthly.investigation_id if lowest_monthly else None,
                ),
                CompareRow(
                    metric="SpecPolice Verdict",
                    values={
                        i.investigation_id: i.spec_verdict.replace("_", " ").title()
                        for i in items
                    },
                    winner_id=most_verified.investigation_id if most_verified else None,
                ),
                CompareRow(
                    metric="Verified Claims",
                    values={i.investigation_id: str(i.matched_claims) for i in items},
                    winner_id=most_verified.investigation_id if most_verified else None,
                ),
                CompareRow(
                    metric="Contradictions",
                    values={i.investigation_id: str(i.contradiction_claims) for i in items},
                    winner_id=(
                        fewest_contradictions.investigation_id
                        if fewest_contradictions
                        else None
                    ),
                ),
                CompareRow(
                    metric="Hidden Limitations",
                    values={
                        i.investigation_id: str(i.hidden_limitations_count)
                        for i in items
                    },
                    winner_id=None,
                ),
            ]
        )

        key_spec_rows = self._build_key_spec_rows(
            category=shared_category,
            items=items,
            spec_maps=spec_maps,
            cost_maps=cost_maps,
            spec_result_maps=spec_result_maps,
        )

        full_spec_rows = self._build_full_spec_rows(
            items=items,
            spec_maps=spec_maps,
        )

        # Preserve combined `rows` for backward compatibility (all non-empty)
        combined_rows = _filter_non_empty_rows(
            primary_cost_rows + detail_rows + key_spec_rows
        )

        takeaway = self._build_takeaway(
            priced_items=priced_items,
            unpriced_items=unpriced_items,
            lowest_upfront=lowest_upfront,
            lowest_3yr=lowest_3yr,
            most_verified=most_verified,
            preset=preset,
        )

        return CompareResponse(
            preset=preset,
            category=shared_category,
            items=items,
            rows=combined_rows,
            key_spec_rows=key_spec_rows,
            detail_rows=detail_rows,
            full_spec_rows=full_spec_rows,
            lowest_upfront_id=lowest_upfront.investigation_id if lowest_upfront else None,
            lowest_3yr_tco_id=lowest_3yr.investigation_id if lowest_3yr else None,
            most_verified_id=most_verified.investigation_id if most_verified else None,
            takeaway=takeaway,
        )

    def _compare_packaged_food(
        self,
        *,
        items: list[CompareItemSummary],
        spec_maps: dict[str, dict[str, str]],
        spec_result_maps: dict[str, dict[str, Any]],
        preset: UsagePresetId,
    ) -> CompareResponse:
        """
        Food-native comparison for packaged_food: compares nutrition (protein, calories,
        carbs, fat, added sugars), pack size, unit price, cost/g protein, allergens, and
        Trustified lab report status — with ZERO 3-year electricity/TCO calculations.
        """
        for item in items:
            item.cost_basis_note = None if item.price_available else "Price unavailable"
            item.year_1_tco_inr = item.upfront_price_inr or 0.0
            item.year_3_tco_inr = item.upfront_price_inr or 0.0
            item.year_5_tco_inr = item.upfront_price_inr or 0.0
            item.ongoing_3yr_inr = 0.0
            item.monthly_effective_3yr_inr = 0.0

        def _food_check(inv_id: str) -> dict[str, Any]:
            sp = spec_result_maps.get(inv_id) or {}
            fc = sp.get("food_check")
            return fc if isinstance(fc, dict) else {}

        def _lab_ev(inv_id: str) -> dict[str, Any] | None:
            sp = spec_result_maps.get(inv_id) or {}
            ev = sp.get("lab_evidence")
            return ev if isinstance(ev, dict) else None

        def _extract_nutrient(item: CompareItemSummary, nutrient: str) -> tuple[str, float | None]:
            fc = _food_check(item.investigation_id)
            for comp in fc.get("comparisons") or []:
                if not isinstance(comp, dict):
                    continue
                if str(comp.get("nutrient") or "").lower() == nutrient.lower():
                    val = comp.get("listing_value") or comp.get("official_value")
                    if isinstance(val, str) and val.strip():
                        m = re.search(r"(\d+(?:\.\d+)?)", val)
                        return val.strip(), (float(m.group(1)) if m else None)
            if nutrient == "Protein":
                for claim in fc.get("nutrition_claims") or []:
                    m = re.search(r"(\d+(?:\.\d+)?)\s*g\s+protein", str(claim), re.IGNORECASE)
                    if m:
                        return f"{m.group(1)} g", float(m.group(1))
                m_title = re.search(r"(\d+(?:\.\d+)?)\s*g\s+protein", item.title, re.IGNORECASE)
                if m_title:
                    return f"{m_title.group(1)} g", float(m_title.group(1))
            return "—", None

        protein_vals: dict[str, str] = {}
        protein_nums: dict[str, float] = {}
        pack_vals: dict[str, str] = {}
        unit_price_vals: dict[str, str] = {}
        unit_price_nums: dict[str, float] = {}
        cost_per_g_vals: dict[str, str] = {}
        cost_per_g_nums: dict[str, float] = {}
        energy_vals: dict[str, str] = {}
        carbs_vals: dict[str, str] = {}
        fat_vals: dict[str, str] = {}
        added_sugar_vals: dict[str, str] = {}
        allergen_vals: dict[str, str] = {}
        lab_vals: dict[str, str] = {}

        for item in items:
            iid = item.investigation_id
            fc = _food_check(iid)
            lab = _lab_ev(iid)

            p_str, p_num = _extract_nutrient(item, "Protein")
            protein_vals[iid] = p_str
            if p_num is not None:
                protein_nums[iid] = p_num

            pack_raw = fc.get("pack_size") or fc.get("official_pack_size")
            pack_vals[iid] = str(pack_raw) if pack_raw else "—"

            u_lbl = fc.get("price_per_100_unit_label")
            u_num = fc.get("price_per_100_unit_inr")
            unit_price_vals[iid] = str(u_lbl) if u_lbl else "—"
            if isinstance(u_num, (int, float)) and u_num > 0:
                unit_price_nums[iid] = float(u_num)

            cpg = fc.get("price_per_gram_protein_inr")
            if isinstance(cpg, (int, float)) and cpg > 0:
                cost_per_g_vals[iid] = f"₹{cpg:.2f} / g"
                cost_per_g_nums[iid] = float(cpg)
            else:
                cost_per_g_vals[iid] = "—"

            energy_vals[iid], _ = _extract_nutrient(item, "Energy")
            carbs_vals[iid], _ = _extract_nutrient(item, "Carbohydrates")
            fat_vals[iid], _ = _extract_nutrient(item, "Total Fat")
            added_sugar_vals[iid], _ = _extract_nutrient(item, "Added Sugars")

            allergens = fc.get("allergen_claims")
            allergen_vals[iid] = (
                ", ".join(str(a) for a in allergens)
                if isinstance(allergens, list) and allergens
                else "—"
            )

            if lab is not None:
                v = str(lab.get("verdict") or "unknown").upper()
                lab_vals[iid] = f"Trustified {v} (Historical)"
            else:
                lab_vals[iid] = "—"

        # Sole highest protein winner (if >= 2 numeric values and strictly highest)
        highest_protein_id: str | None = None
        if len(protein_nums) >= 2:
            max_p = max(protein_nums.values())
            top = [iid for iid, val in protein_nums.items() if val == max_p]
            if len(top) == 1:
                highest_protein_id = top[0]

        lowest_unit_price_id: str | None = None
        if len(unit_price_nums) >= 2:
            min_u = min(unit_price_nums.values())
            top = [iid for iid, val in unit_price_nums.items() if val == min_u]
            if len(top) == 1:
                lowest_unit_price_id = top[0]

        lowest_cpg_id: str | None = None
        if len(cost_per_g_nums) >= 2:
            min_c = min(cost_per_g_nums.values())
            top = [iid for iid, val in cost_per_g_nums.items() if val == min_c]
            if len(top) == 1:
                lowest_cpg_id = top[0]

        priced_items = [i for i in items if i.price_available and i.upfront_price_inr is not None]
        lowest_upfront = _unique_min_winner(priced_items, lambda i: i.upfront_price_inr or 0.0)

        key_spec_rows = _filter_non_empty_rows(
            [
                CompareRow(metric="Protein", values=protein_vals, winner_id=highest_protein_id),
                CompareRow(metric="Pack Size", values=pack_vals),
                CompareRow(metric="Unit Price", values=unit_price_vals, winner_id=lowest_unit_price_id),
                CompareRow(metric="Cost / g Protein", values=cost_per_g_vals, winner_id=lowest_cpg_id),
                CompareRow(metric="Calories", values=energy_vals),
                CompareRow(metric="Carbohydrates", values=carbs_vals),
                CompareRow(metric="Total Fat", values=fat_vals),
                CompareRow(metric="Added Sugars", values=added_sugar_vals),
                CompareRow(metric="Allergens", values=allergen_vals),
                CompareRow(metric="Lab Report", values=lab_vals),
            ]
        )

        detail_rows = _filter_non_empty_rows(
            [
                CompareRow(
                    metric="Label Check",
                    values={
                        i.investigation_id: str(_food_check(i.investigation_id).get("verdict") or "Unable to verify")
                        for i in items
                    },
                ),
                CompareRow(
                    metric="Flavour",
                    values={
                        i.investigation_id: str(_food_check(i.investigation_id).get("flavour") or "—")
                        for i in items
                    },
                ),
                CompareRow(
                    metric="Barcode",
                    values={
                        i.investigation_id: str(_food_check(i.investigation_id).get("barcode") or "—")
                        for i in items
                    },
                ),
                CompareRow(
                    metric="Trustified Batch",
                    values={
                        i.investigation_id: str((_lab_ev(i.investigation_id) or {}).get("tested_batch") or "—")
                        for i in items
                    },
                ),
                CompareRow(
                    metric="Trustified Lab",
                    values={
                        i.investigation_id: str((_lab_ev(i.investigation_id) or {}).get("lab_name") or "—")
                        for i in items
                    },
                ),
            ]
        )

        full_spec_rows = self._build_full_spec_rows(items=items, spec_maps=spec_maps)

        # Build crisp food-native takeaway (NEVER TCO / running costs)
        by_id = {i.investigation_id: i for i in items}
        lab_note = ""
        lab_holders = [i.short_label for i in items if _lab_ev(i.investigation_id) is not None]
        if lab_holders and len(lab_holders) < len(items):
            lab_note = f" {', '.join(lab_holders)} has an independent Trustified report (historical context)."

        if lowest_cpg_id is not None:
            winner = by_id[lowest_cpg_id]
            takeaway = (
                f"{winner.short_label} offers the best protein value "
                f"({cost_per_g_vals[lowest_cpg_id]} protein · {protein_vals[lowest_cpg_id]}).{lab_note}"
            )
        elif highest_protein_id is not None:
            winner = by_id[highest_protein_id]
            others = [
                f"{protein_vals[iid]}" for iid in protein_nums if iid != highest_protein_id
            ]
            takeaway = (
                f"{winner.short_label} lists more protein per pack "
                f"({protein_vals[highest_protein_id]} vs {', '.join(others)}).{lab_note}"
            )
        elif len(protein_nums) >= 2:
            takeaway = (
                f"Both products list equal protein ({next(iter(protein_vals.values()))}) "
                f"— compare unit price, pack size, and allergens below.{lab_note}"
            )
        else:
            takeaway = f"Compare pack size, nutrition claims, and label status below.{lab_note}".strip()

        price_row = CompareRow(
            metric="Price",
            values={
                i.investigation_id: (
                    _fmt_inr(i.upfront_price_inr) if i.price_available else "Price unavailable"
                )
                for i in items
            },
            winner_id=lowest_upfront.investigation_id if lowest_upfront else None,
        )

        return CompareResponse(
            preset=preset,
            category="packaged_food",
            items=items,
            rows=_filter_non_empty_rows([price_row] + key_spec_rows + detail_rows),
            key_spec_rows=key_spec_rows,
            detail_rows=detail_rows,
            full_spec_rows=full_spec_rows,
            lowest_upfront_id=lowest_upfront.investigation_id if lowest_upfront else None,
            lowest_3yr_tco_id=None,
            most_verified_id=None,
            takeaway=takeaway,
        )

    def _build_key_spec_rows(
        self,
        *,
        category: str,
        items: list[CompareItemSummary],
        spec_maps: dict[str, dict[str, str]],
        cost_maps: dict[str, AfterBuyResult],
        spec_result_maps: dict[str, dict[str, Any]],
    ) -> list[CompareRow]:
        candidates: list[CompareRow] = []

        if category == "laptops":
            candidates.append(
                CompareRow(
                    metric="CPU",
                    values={
                        i.investigation_id: _extract_laptop_cpu(i.title, spec_maps[i.investigation_id]) or "—"
                        for i in items
                    },
                )
            )
            candidates.append(
                CompareRow(
                    metric="RAM",
                    values={
                        i.investigation_id: _extract_laptop_ram(i.title, spec_maps[i.investigation_id]) or "—"
                        for i in items
                    },
                )
            )
            candidates.append(
                CompareRow(
                    metric="Storage",
                    values={
                        i.investigation_id: _extract_laptop_storage(i.title, spec_maps[i.investigation_id]) or "—"
                        for i in items
                    },
                )
            )
            os_row = CompareRow(
                metric="OS",
                values={
                    i.investigation_id: _lookup_spec(
                        spec_maps[i.investigation_id], ("operating system", "os")
                    )
                    or "—"
                    for i in items
                },
            )
            if _row_has_difference(os_row):
                candidates.append(os_row)
            return _filter_non_empty_rows(candidates)[:4]

        if category == "printers":
            candidates.append(
                CompareRow(
                    metric="Ink Type",
                    values={
                        i.investigation_id: _extract_printer_ink_type(
                            i.title, spec_maps[i.investigation_id], cost_maps[i.investigation_id]
                        )
                        or "—"
                        for i in items
                    },
                )
            )
            candidates.append(
                CompareRow(
                    metric="Cost per Page",
                    values={
                        i.investigation_id: _extract_printer_cost_per_page(
                            i.title, spec_maps[i.investigation_id], cost_maps[i.investigation_id]
                        )
                        or "—"
                        for i in items
                    },
                )
            )
            candidates.append(
                CompareRow(
                    metric="Duplex Printing",
                    values={
                        i.investigation_id: _extract_printer_duplex(
                            i.title, spec_maps[i.investigation_id], spec_result_maps[i.investigation_id]
                        )
                        or "—"
                        for i in items
                    },
                )
            )
            conn_row = CompareRow(
                metric="Connectivity",
                values={
                    i.investigation_id: _lookup_spec(
                        spec_maps[i.investigation_id],
                        ("connectivity", "connectivity technology", "interface support", "wireless"),
                    )
                    or "—"
                    for i in items
                },
            )
            if _row_has_difference(conn_row):
                candidates.append(conn_row)
            return _filter_non_empty_rows(candidates)[:4]

        if category == "smartphones":
            candidates.extend(
                [
                    CompareRow(
                        metric="Storage",
                        values={
                            i.investigation_id: _lookup_spec(
                                spec_maps[i.investigation_id],
                                ("internal storage", "memory storage capacity", "storage", "rom"),
                            )
                            or "—"
                            for i in items
                        },
                    ),
                    CompareRow(
                        metric="RAM",
                        values={
                            i.investigation_id: _lookup_spec(
                                spec_maps[i.investigation_id],
                                ("ram", "ram memory installed size"),
                            )
                            or "—"
                            for i in items
                        },
                    ),
                    CompareRow(
                        metric="Camera",
                        values={
                            i.investigation_id: _extract_smartphone_camera(spec_maps[i.investigation_id])
                            or "—"
                            for i in items
                        },
                    ),
                    CompareRow(
                        metric="Battery",
                        values={
                            i.investigation_id: _lookup_spec(
                                spec_maps[i.investigation_id],
                                ("battery capacity", "battery", "battery power"),
                            )
                            or "—"
                            for i in items
                        },
                    ),
                ]
            )
            return _filter_non_empty_rows(candidates)[:4]

        # Generic known category fallback: top shared non-empty specs, prioritizing differences
        shared = self._build_full_spec_rows(items=items, spec_maps=spec_maps, min_present=2)
        differing = [r for r in shared if _row_has_difference(r)]
        same = [r for r in shared if not _row_has_difference(r)]
        return (differing + same)[:4]

    def _build_full_spec_rows(
        self,
        *,
        items: list[CompareItemSummary],
        spec_maps: dict[str, dict[str, str]],
        min_present: int = 1,
    ) -> list[CompareRow]:
        key_counts: dict[str, int] = {}
        canonical_key_label: dict[str, str] = {}
        for smap in spec_maps.values():
            seen_in_item: set[str] = set()
            for raw_k, raw_v in smap.items():
                if _is_noisy_spec_key(raw_k) or _is_missing_value(raw_v):
                    continue
                k_l = raw_k.strip().lower()
                if k_l in seen_in_item:
                    continue
                seen_in_item.add(k_l)
                key_counts[k_l] = key_counts.get(k_l, 0) + 1
                canonical_key_label.setdefault(k_l, raw_k.strip())

        # Prioritize keys present on more products first
        ordered_keys = sorted(
            (k for k, cnt in key_counts.items() if cnt >= min_present),
            key=lambda k: (-key_counts[k], canonical_key_label[k].lower()),
        )

        rows: list[CompareRow] = []
        for k_l in ordered_keys[:20]:
            label = canonical_key_label[k_l]
            values: dict[str, str] = {}
            for item in items:
                smap = spec_maps[item.investigation_id]
                matched_val = next(
                    (
                        v.strip()
                        for rk, v in smap.items()
                        if rk.strip().lower() == k_l and not _is_missing_value(v)
                    ),
                    "—",
                )
                values[item.investigation_id] = matched_val[:120] if matched_val != "—" else "—"
            rows.append(CompareRow(metric=label, values=values, winner_id=None))

        return _filter_non_empty_rows(rows)

    def _build_takeaway(
        self,
        *,
        priced_items: list[CompareItemSummary],
        unpriced_items: list[CompareItemSummary],
        lowest_upfront: CompareItemSummary | None,
        lowest_3yr: CompareItemSummary | None,
        most_verified: CompareItemSummary | None,
        preset: UsagePresetId,
    ) -> str:
        unpriced_note = ""
        if unpriced_items:
            labels = ", ".join(i.short_label for i in unpriced_items)
            unpriced_note = (
                f" Excluded {labels} from total ownership cost rankings and savings "
                f"claims ({UNPRICED_LABEL})."
            )

        spec_note = (
            f" {most_verified.short_label} has the strongest official spec verification "
            f"({most_verified.matched_claims} matched, {most_verified.contradiction_claims} conflicts)."
            if most_verified is not None
            else ""
        )

        # Fewer than 2 priced items -> cannot rank total ownership cost or claim savings
        if len(priced_items) < 2:
            return (
                f"Total ownership cost ranking requires purchase prices for at least 2 products "
                f"({preset} usage).{unpriced_note}{spec_note}"
            ).strip()

        # Tied on 3-year TCO across priced items -> no sole winner
        if lowest_3yr is None:
            tied_val = min(i.year_3_tco_inr for i in priced_items)
            return (
                f"Priced products tie on 3-year total ownership cost ({_fmt_inr(tied_val)} "
                f"at {preset} usage) — no sole cost winner.{unpriced_note}{spec_note}"
            ).strip()

        # Highlight TCO crossover when higher-upfront priced product wins 3-year TCO
        if (
            lowest_upfront is not None
            and lowest_upfront.investigation_id != lowest_3yr.investigation_id
            and lowest_upfront.upfront_price_inr is not None
            and lowest_3yr.upfront_price_inr is not None
        ):
            upfront_diff = lowest_3yr.upfront_price_inr - lowest_upfront.upfront_price_inr
            tco_savings = lowest_upfront.year_3_tco_inr - lowest_3yr.year_3_tco_inr
            if upfront_diff > 0 and tco_savings > 0:
                return (
                    f"{lowest_3yr.short_label} costs ₹{round(upfront_diff):,} more upfront than "
                    f"{lowest_upfront.short_label}, but saves ₹{round(tco_savings):,} over 3 years "
                    f"({preset} usage) due to lower ongoing costs.{unpriced_note}"
                ).strip()

        # Standard lowest 3-year TCO winner (computed ONLY across priced_items)
        other_priced = [
            i for i in priced_items if i.investigation_id != lowest_3yr.investigation_id
        ]
        max_savings = max(
            (o.year_3_tco_inr - lowest_3yr.year_3_tco_inr for o in other_priced),
            default=0.0,
        )
        if max_savings > 0:
            return (
                f"{lowest_3yr.short_label} has the lowest 3-year TCO ({_fmt_inr(lowest_3yr.year_3_tco_inr)} "
                f"at {preset} usage — saving up to ₹{round(max_savings):,}).{unpriced_note}{spec_note}"
            ).strip()
        return (
            f"Priced products tie on 3-year TCO ({_fmt_inr(lowest_3yr.year_3_tco_inr)} "
            f"at {preset} usage).{unpriced_note}{spec_note}"
        ).strip()
