from __future__ import annotations

import asyncio
import json
import logging
import re
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Literal

from bs4 import BeautifulSoup
from pydantic import BaseModel, Field

from app.clients.llm import LLMAdapter, LLMUnavailableError
from app.clients.scrapingdog import ScrapingdogClient, ScrapingdogError
from app.db.cache import CacheStore
from app.schemas.specpolice import (
    ClaimCounts,
    CommunityNotes,
    FoodCheckResult,
    FoodCheckVerdict,
    LabEvidence,
    NutrientComparison,
    ProductIdentity,
    SpecClaim,
    SpecPoliceResult,
    SpecPoliceVerdict,
)
from app.services.buyer_risk import evaluate_buyer_alert
from app.services.community_notes import CommunityNotesService
from app.services.lab_evidence import fetch_trustified_report_evidence
from app.services.listing_parser import ExtractedListing
from app.services.manufacturer_discovery import (
    BRAND_OFFICIAL_DOMAINS,
    ManufacturerDiscoveryService,
    OfficialSourceDocument,
)
from app.services.url_validator import Marketplace

logger = logging.getLogger(__name__)

# Curated Trustified lab report links (kept strictly scoped; start with report 470)
TRUSTIFIED_REPORT_RULES: tuple[tuple[tuple[str, ...], str, str], ...] = (
    (
        ("amul", "blueberry", "protein", "shake"),
        "https://trustified.in/pass-fail/protein-blueberry-shake?report_id=470",
        "trustified:report:470:v2",
    ),
)

KNOWN_FLAVOURS: tuple[str, ...] = (
    "blueberry",
    "chocolate",
    "dark chocolate",
    "vanilla",
    "strawberry",
    "mango",
    "kesar",
    "badam",
    "rose",
    "coffee",
    "butterscotch",
    "masala",
    "plain",
    "classic",
    "unflavoured",
    "unflavored",
    "salted caramel",
    "hazelnut",
    "banana",
    "berry",
    "pista",
    "pistachio",
)

ALLERGEN_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("Contains Milk / Dairy", re.compile(r"\b(?:contains\s+milk|milk\s+solids|milk\s+protein|dairy|whey|casein|lactose)\b", re.IGNORECASE)),
    ("Contains Soy", re.compile(r"\b(?:contains\s+soy|soya|soy\s+lecithin)\b", re.IGNORECASE)),
    ("Contains Nuts / Peanuts", re.compile(r"\b(?:contains\s+(?:tree\s+)?nuts|peanuts?|almonds?|hazelnuts?|cashews?)\b", re.IGNORECASE)),
    ("Contains Gluten / Wheat / Oats", re.compile(r"\b(?:contains\s+gluten|wheat|barley|rye|gluten)\b", re.IGNORECASE)),
    ("Lactose Free", re.compile(r"\blactose[\s\-]?free\b", re.IGNORECASE)),
    ("Gluten Free", re.compile(r"\bgluten[\s\-]?free\b", re.IGNORECASE)),
)

NUTRITION_CLAIM_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(r"\b\d+(?:\.\d+)?\s*g\s+protein\b", re.IGNORECASE),
    re.compile(r"\bhigh\s+protein\b", re.IGNORECASE),
    re.compile(r"\bno\s+added\s+sugar\b", re.IGNORECASE),
    re.compile(r"\bzero\s+added\s+sugar\b", re.IGNORECASE),
    re.compile(r"\blow\s+fat\b", re.IGNORECASE),
    re.compile(r"\bhigh\s+fiber\b|\bhigh\s+fibre\b", re.IGNORECASE),
    re.compile(r"\bzero\s+trans\s+fat\b|\btrans\s+fat\s+free\b", re.IGNORECASE),
)

PACK_SIZE_REGEX = re.compile(
    r"\b(\d+(?:\.\d+)?)\s*(ml|mL|ML|l|L|litre|liter|litres|liters|g|gm|gms|grams|kg|KG)\b"
)

# Nutrient words that immediately follow "<N>g" in product titles (e.g. "20g Protein", "0g Sugar")
# and must NEVER be mistaken for product pack weight!
NUTRIENT_CLAIM_UNIT_REGEX = re.compile(
    r"\b\d+(?:\.\d+)?\s*(?:g|gm|gms|grams|mg)\s+"
    r"(?:protein|carbs?|carbohydrates?|sugars?|added\s+sugars?|fats?|fib(?:er|re)|sodium|caffeine|creatine|bcaa|collagen|electrolytes?)\b",
    re.IGNORECASE,
)

BARCODE_REGEX = re.compile(r"\b(\d{8}|\d{12,14})\b")


@dataclass(frozen=True)
class ServingBasis:
    amount: float
    unit: Literal["ml", "g"]
    label: str


@dataclass(frozen=True)
class NutrientValue:
    nutrient: str
    amount: float
    unit: str  # "kcal", "kj", "g", "mg"
    raw_text: str


@dataclass
class NutritionProfile:
    nutrients: dict[str, NutrientValue] = field(default_factory=dict)
    serving_basis: ServingBasis | None = None
    serving_basis_raw: str | None = None
    pack_size_raw: str | None = None
    allergens: list[str] = field(default_factory=list)


@dataclass
class ExtractedFoodProduct:
    marketplace: Marketplace
    product_id: str
    pincode: str
    canonical_url: str
    product_name: str
    brand: str | None
    price_inr: float | None
    flavour: str | None
    pack_size: str | None
    barcode: str | None
    batch_number: str | None
    image_url: str | None
    nutrition_source: Literal["product_api", "listing_nutrition_section", "unavailable"]
    nutrition_profile: NutritionProfile
    allergen_claims: list[str]
    nutrition_claims: list[str]
    specs: dict[str, str]
    highlights: list[str]
    fetched_at: str


class _GeminiNutrientItem(BaseModel):
    name: str
    value: float
    unit: str


class _GeminiLabelExtraction(BaseModel):
    pack_size: str | None = None
    serving_basis: str | None = None
    serving_size_value: float | None = None
    serving_size_unit: str | None = None
    nutrients: list[_GeminiNutrientItem] = Field(default_factory=list)
    allergens: list[str] = Field(default_factory=list)


def _utcnow_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _parse_float(raw: Any) -> float | None:
    if isinstance(raw, (int, float)) and raw >= 0:
        return float(raw)
    if isinstance(raw, str):
        m = re.search(r"(\d+(?:,\d+)*(?:\.\d+)?)", raw)
        if m:
            try:
                return float(m.group(1).replace(",", ""))
            except ValueError:
                return None
    return None


def _parse_positive_price(raw: Any) -> float | None:
    val = _parse_float(raw)
    if val is None or val <= 0:
        return None
    return val


def parse_pack_size(text: str | None) -> tuple[float, Literal["ml", "g"]] | None:
    """
    Parse pack size string (e.g. '200 mL', '0.5 L', '500 g', '1 kg') to canonical ml/g.
    Ignores nutrient claims such as '20g Protein' or '0g Sugar' so they are never
    confused with pack weight.
    """
    if not text:
        return None
    cleaned = NUTRIENT_CLAIM_UNIT_REGEX.sub(" ", text)
    m = PACK_SIZE_REGEX.search(cleaned)
    if not m:
        return None
    amount = float(m.group(1))
    raw_unit = m.group(2).lower()
    if raw_unit in {"l", "litre", "liter", "litres", "liters"}:
        return round(amount * 1000.0, 2), "ml"
    if raw_unit == "ml":
        return round(amount, 2), "ml"
    if raw_unit == "kg":
        return round(amount * 1000.0, 2), "g"
    return round(amount, 2), "g"


def format_pack_size(amount: float, unit: Literal["ml", "g"]) -> str:
    val_str = str(int(amount)) if amount.is_integer() else f"{amount:g}"
    unit_label = "mL" if unit == "ml" else "g"
    return f"{val_str} {unit_label}"


def parse_serving_basis(
    text: str,
    pack_size: str | None = None,
) -> tuple[ServingBasis | None, str | None]:
    """
    Detect serving basis from nutrition text (e.g. 'per 100 ml', 'per 200 ml',
    'per serving (200 ml)', 'per pack').
    Returns (canonical ServingBasis | None, human-readable raw basis string | None).
    """
    m_explicit = re.search(
        r"per\s+(?:serving\s*\(\s*|pack\s*\(\s*)?(\d+(?:\.\d+)?)\s*(ml|mL|g|gm|gms)\b",
        text,
        re.IGNORECASE,
    )
    if m_explicit:
        amt = float(m_explicit.group(1))
        unit_l = m_explicit.group(2).lower()
        unit: Literal["ml", "g"] = "ml" if unit_l == "ml" else "g"
        if amt > 0:
            label = f"per {int(amt) if amt.is_integer() else amt:g} {'mL' if unit == 'ml' else 'g'}"
            return ServingBasis(amount=amt, unit=unit, label=label), label

    m_serving_size = re.search(
        r"serving\s+size\s*[:\-]?\s*(\d+(?:\.\d+)?)\s*(ml|mL|g|gm|gms)\b",
        text,
        re.IGNORECASE,
    )
    if m_serving_size:
        amt = float(m_serving_size.group(1))
        unit_l = m_serving_size.group(2).lower()
        unit = "ml" if unit_l == "ml" else "g"
        if amt > 0:
            label = f"per {int(amt) if amt.is_integer() else amt:g} {'mL' if unit == 'ml' else 'g'}"
            return ServingBasis(amount=amt, unit=unit, label=label), label

    if re.search(r"\bper\s+(?:pack|bottle|tetra\s*pack|can|unit)\b", text, re.IGNORECASE):
        parsed_pack = parse_pack_size(pack_size)
        if parsed_pack:
            amt, unit = parsed_pack
            label = f"per {format_pack_size(amt, unit)} pack"
            return ServingBasis(amount=amt, unit=unit, label=label), label
        return None, "per pack (size unknown)"

    # Natural prose on brand sites like "In just 200ml pack ... 20g whey protein ... 138kcal"
    m_in_pack = re.search(
        r"\b(?:in\s+(?:just\s+)?|each\s+)(\d+(?:\.\d+)?)\s*(ml|mL|g|gm|gms)\s*(?:pack|bottle|tetra\s*pack|pouch|can)\b",
        text,
        re.IGNORECASE,
    )
    if m_in_pack:
        amt = float(m_in_pack.group(1))
        unit_l = m_in_pack.group(2).lower()
        unit = "ml" if unit_l == "ml" else "g"
        if amt > 0:
            label = f"per {format_pack_size(amt, unit)} pack"
            return ServingBasis(amount=amt, unit=unit, label=label), label

    if re.search(r"\bper\s+serving\b", text, re.IGNORECASE):
        return None, "per serving (size unknown)"

    return None, None


NUTRIENT_PATTERNS: tuple[tuple[str, re.Pattern[str], str], ...] = (
    (
        "Energy",
        re.compile(r"\b(?:energy|calories)\s*[:\-]?\s*(\d+(?:\.\d+)?)\s*(kcal|kj)\b", re.IGNORECASE),
        "kcal",
    ),
    (
        "Protein",
        re.compile(r"\bprotein\s*[:\-]?\s*(\d+(?:\.\d+)?)\s*(g|gm|mg)\b", re.IGNORECASE),
        "g",
    ),
    (
        "Carbohydrates",
        re.compile(r"\b(?:total\s+)?carb(?:ohydrate)?s?\s*[:\-]?\s*(\d+(?:\.\d+)?)\s*(g|gm|mg)\b", re.IGNORECASE),
        "g",
    ),
    (
        "Total Sugars",
        re.compile(r"\b(?:total\s+)?sugars?\s*[:\-]?\s*(\d+(?:\.\d+)?)\s*(g|gm|mg)\b", re.IGNORECASE),
        "g",
    ),
    (
        "Added Sugars",
        re.compile(r"\badded\s+sugars?\s*[:\-]?\s*(\d+(?:\.\d+)?)\s*(g|gm|mg)\b", re.IGNORECASE),
        "g",
    ),
    (
        "Total Fat",
        re.compile(r"\b(?:total\s+)?fats?\s*[:\-]?\s*(\d+(?:\.\d+)?)\s*(g|gm|mg)\b", re.IGNORECASE),
        "g",
    ),
    (
        "Saturated Fat",
        re.compile(r"\bsaturated\s+fat(?:ty\s+acids)?\s*[:\-]?\s*(\d+(?:\.\d+)?)\s*(g|gm|mg)\b", re.IGNORECASE),
        "g",
    ),
    (
        "Dietary Fiber",
        re.compile(r"\b(?:dietary\s+)?fib(?:er|re)\s*[:\-]?\s*(\d+(?:\.\d+)?)\s*(g|gm|mg)\b", re.IGNORECASE),
        "g",
    ),
    (
        "Sodium",
        re.compile(r"\bsodium\s*[:\-]?\s*(\d+(?:\.\d+)?)\s*(mg|g)\b", re.IGNORECASE),
        "mg",
    ),
)

CANONICAL_NUTRIENT_NAMES: dict[str, str] = {
    "energy": "Energy",
    "calories": "Energy",
    "protein": "Protein",
    "carbohydrate": "Carbohydrates",
    "carbohydrates": "Carbohydrates",
    "total carbohydrates": "Carbohydrates",
    "carbs": "Carbohydrates",
    "sugar": "Total Sugars",
    "sugars": "Total Sugars",
    "total sugar": "Total Sugars",
    "total sugars": "Total Sugars",
    "added sugar": "Added Sugars",
    "added sugars": "Added Sugars",
    "fat": "Total Fat",
    "fats": "Total Fat",
    "total fat": "Total Fat",
    "saturated fat": "Saturated Fat",
    "dietary fiber": "Dietary Fiber",
    "dietary fibre": "Dietary Fiber",
    "fiber": "Dietary Fiber",
    "fibre": "Dietary Fiber",
    "sodium": "Sodium",
}


def _normalize_unit(unit: str) -> str:
    u = unit.strip().lower()
    if u in {"gm", "gms", "gram", "grams"}:
        return "g"
    if u in {"kcal", "cal", "calories"}:
        return "kcal"
    if u in {"kj", "kilojoules"}:
        return "kj"
    if u in {"mg", "milligram", "milligrams"}:
        return "mg"
    return u


def _extract_allergens(text: str) -> list[str]:
    found: list[str] = []
    seen: set[str] = set()
    # Explicit "Allergens: ..." line
    m_line = re.search(r"\ballergens?\s*[:\-]\s*([^\n.;]{2,100})", text, re.IGNORECASE)
    if m_line:
        raw = m_line.group(1).strip()
        if raw and raw.lower() not in {"none", "na", "n/a"}:
            found.append(raw)
            seen.add(raw.lower())

    for label, pattern in ALLERGEN_PATTERNS:
        if pattern.search(text) and label.lower() not in seen:
            found.append(label)
            seen.add(label.lower())
    return found


def _extract_nutrition_claims(text: str) -> list[str]:
    claims: list[str] = []
    seen: set[str] = set()
    for pat in NUTRITION_CLAIM_PATTERNS:
        for m in pat.finditer(text):
            val = re.sub(r"\s+", " ", m.group(0)).strip()
            if val.lower() not in seen:
                claims.append(val)
                seen.add(val.lower())
    return claims


def extract_nutrition_profile(
    text: str,
    *,
    pack_size: str | None = None,
) -> NutritionProfile:
    basis, basis_raw = parse_serving_basis(text, pack_size=pack_size)
    nutrients: dict[str, NutrientValue] = {}

    for canonical_name, pattern, _default_unit in NUTRIENT_PATTERNS:
        m = pattern.search(text)
        if m:
            amt = float(m.group(1))
            unit = _normalize_unit(m.group(2))
            nutrients[canonical_name] = NutrientValue(
                nutrient=canonical_name,
                amount=amt,
                unit=unit,
                raw_text=f"{amt:g} {unit}",
            )

    # Also catch inline claim like "20g whey protein" / "20g protein"
    if "Protein" not in nutrients:
        m_prot = re.search(
            r"\b(\d+(?:\.\d+)?)\s*g\s+(?:(?:whey|milk|plant|soy|high[\-\s]quality)\s+)?protein\b",
            text,
            re.IGNORECASE,
        )
        if m_prot:
            amt = float(m_prot.group(1))
            nutrients["Protein"] = NutrientValue(
                nutrient="Protein",
                amount=amt,
                unit="g",
                raw_text=f"{amt:g} g",
            )
            if basis is None and pack_size:
                parsed_pack = parse_pack_size(pack_size)
                if parsed_pack:
                    p_amt, p_unit = parsed_pack
                    label = f"per {format_pack_size(p_amt, p_unit)} pack"
                    basis = ServingBasis(amount=p_amt, unit=p_unit, label=label)
                    basis_raw = label

    # Catch inline energy like "138kcal" or "138 kcal" in brand product descriptions
    if "Energy" not in nutrients:
        m_kcal = re.search(r"\b(\d+(?:\.\d+)?)\s*(kcal)\b", text, re.IGNORECASE)
        if m_kcal:
            amt = float(m_kcal.group(1))
            nutrients["Energy"] = NutrientValue(
                nutrient="Energy",
                amount=amt,
                unit="kcal",
                raw_text=f"{amt:g} kcal",
            )

    # Catch explicit "no added sugar" / "does not contain added sugar"
    if "Added Sugars" not in nutrients and re.search(
        r"\b(?:no\s+added\s+sugar|zero\s+added\s+sugar|does\s+not\s+contain\s+added\s+sugar)\b",
        text,
        re.IGNORECASE,
    ):
        nutrients["Added Sugars"] = NutrientValue(
            nutrient="Added Sugars",
            amount=0.0,
            unit="g",
            raw_text="0 g",
        )

    # Strip "per 100 ml / per 100 g / serving size ..." before extracting pack size
    # so the serving basis is never mistaken for the product's pack size.
    pack_search_text = re.sub(
        r"\b(?:per\s+(?:serving\s*\(\s*)?\d+(?:\.\d+)?\s*(?:ml|mL|g|gm|gms)\b|serving\s+size\s*[:\-]?\s*\d+(?:\.\d+)?\s*(?:ml|mL|g|gm|gms)\b)",
        " ",
        text,
        flags=re.IGNORECASE,
    )
    parsed_pack_in_text = parse_pack_size(pack_search_text)
    pack_raw = (
        format_pack_size(*parsed_pack_in_text) if parsed_pack_in_text else pack_size
    )

    return NutritionProfile(
        nutrients=nutrients,
        serving_basis=basis,
        serving_basis_raw=basis_raw,
        pack_size_raw=pack_raw,
        allergens=_extract_allergens(text),
    )


def _extract_flavour(title: str, specs: dict[str, str]) -> str | None:
    for key, val in specs.items():
        if key.strip().lower() in {"flavour", "flavor"} and val.strip():
            return val.strip()
    title_l = title.lower()
    for flav in KNOWN_FLAVOURS:
        if re.search(rf"\b{re.escape(flav)}\b", title_l):
            return flav.title()
    return None


def _extract_barcode(product: dict[str, Any], specs: dict[str, str]) -> str | None:
    for key in ("barcode", "ean", "gtin", "upc", "ean_code", "bar_code"):
        val = product.get(key)
        if val is not None and str(val).strip():
            m = BARCODE_REGEX.search(str(val))
            if m:
                return m.group(1)
    for k, v in specs.items():
        if any(tok in k.lower() for tok in ("barcode", "ean", "gtin", "upc")):
            m = BARCODE_REGEX.search(v)
            if m:
                return m.group(1)
    return None


def _extract_batch_number(product: dict[str, Any], specs: dict[str, str]) -> str | None:
    for key in ("batch_number", "batch_no", "batch", "lot_number", "lot_no"):
        val = product.get(key)
        if isinstance(val, str) and val.strip():
            return val.strip()
    for k, v in specs.items():
        if any(tok in k.lower() for tok in ("batch", "lot no", "lot number")) and v.strip():
            return v.strip()
    return None


def _flatten_attributes(raw_attrs: Any) -> dict[str, str]:
    specs: dict[str, str] = {}
    if isinstance(raw_attrs, dict):
        for k, v in raw_attrs.items():
            if v is not None and str(v).strip():
                specs[str(k).strip()] = str(v).strip()
    elif isinstance(raw_attrs, list):
        for item in raw_attrs:
            if not isinstance(item, dict):
                continue
            key = (
                item.get("name")
                or item.get("key")
                or item.get("label")
                or item.get("title")
            )
            val = item.get("value") or item.get("text") or item.get("description")
            if key and val is not None and str(val).strip():
                specs[str(key).strip()] = str(val).strip()
    return specs


def _extract_structured_nutrition_dict(product: dict[str, Any]) -> str:
    parts: list[str] = []
    for key in ("nutrition", "nutritional_info", "nutrition_facts", "nutritional_information"):
        node = product.get(key)
        if isinstance(node, str) and node.strip():
            parts.append(node.strip())
        elif isinstance(node, dict):
            for k, v in node.items():
                if v is not None and str(v).strip():
                    parts.append(f"{k}: {v}")
        elif isinstance(node, list):
            for entry in node:
                if isinstance(entry, dict):
                    k = entry.get("name") or entry.get("label") or entry.get("key")
                    v = entry.get("value") or entry.get("amount")
                    if k and v is not None:
                        parts.append(f"{k}: {v}")
                elif isinstance(entry, str) and entry.strip():
                    parts.append(entry.strip())
    return "\n".join(parts)


def parse_instamart_product_payload(
    payload: dict[str, Any],
    *,
    spin_id: str,
    pincode: str,
    canonical_url: str,
) -> tuple[ExtractedListing, ExtractedFoodProduct]:
    product = payload.get("product") if isinstance(payload.get("product"), dict) else payload
    if not isinstance(product, dict):
        product = {}

    # Always keep catalog spin_id (never replace with store-specific sku_id)
    catalog_spin_id = str(product.get("spin_id") or product.get("product_id") or spin_id).strip() or spin_id
    title = str(product.get("name") or product.get("title") or product.get("display_name") or f"Instamart Item {catalog_spin_id}").strip()
    brand = str(product.get("brand") or "").strip() or None
    variants = product.get("variants") if isinstance(product.get("variants"), list) else []
    first_variant = variants[0] if variants and isinstance(variants[0], dict) else {}

    price_inr = (
        _parse_positive_price(product.get("offer_price"))
        or _parse_positive_price(product.get("sale_price"))
        or _parse_positive_price(product.get("price"))
        or _parse_positive_price(product.get("mrp"))
        or _parse_positive_price(first_variant.get("offer_price"))
        or _parse_positive_price(first_variant.get("price"))
        or _parse_positive_price(first_variant.get("mrp"))
    )

    specs = _flatten_attributes(product.get("attributes") or product.get("specifications"))
    if brand:
        specs.setdefault("Brand", brand)

    raw_qty = (
        product.get("quantity")
        or product.get("pack_size")
        or product.get("unit")
        or first_variant.get("quantity")
        or first_variant.get("unit")
        or specs.get("Quantity")
        or specs.get("Pack Size")
    )
    weight_g = _parse_float(product.get("weight_in_grams"))
    pack_size_str = str(raw_qty).strip() if raw_qty else None
    if not pack_size_str:
        parsed_title_pack = parse_pack_size(title)
        if parsed_title_pack:
            pack_size_str = format_pack_size(*parsed_title_pack)
        elif weight_g and weight_g > 0:
            pack_size_str = format_pack_size(weight_g, "g")
    if pack_size_str:
        specs.setdefault("Pack Size", pack_size_str)

    flavour = _extract_flavour(title, specs)
    if flavour:
        specs.setdefault("Flavour", flavour)

    barcode = _extract_barcode(product, specs)
    if barcode:
        specs.setdefault("Barcode", barcode)
    batch_number = _extract_batch_number(product, specs)
    if batch_number:
        specs.setdefault("Batch Number", batch_number)

    images = product.get("images")
    image_url = (
        str(images[0]).strip()
        if isinstance(images, list) and images and isinstance(images[0], str)
        else (str(product.get("image_url")).strip() if product.get("image_url") else None)
    )

    description = str(product.get("description") or "").strip()
    raw_highlights = product.get("highlights")
    highlights: list[str] = (
        [str(h).strip() for h in raw_highlights if str(h).strip()]
        if isinstance(raw_highlights, list)
        else ([description[:240]] if description else [])
    )

    nutrition_blob = "\n".join(
        part
        for part in (
            _extract_structured_nutrition_dict(product),
            "\n".join(f"{k}: {v}" for k, v in specs.items()),
            description,
            "\n".join(highlights),
            title,
        )
        if part
    )
    profile = extract_nutrition_profile(nutrition_blob, pack_size=pack_size_str)
    allergen_claims = _extract_allergens(nutrition_blob)
    nutrition_claims = _extract_nutrition_claims(nutrition_blob)
    nutrition_source: Literal["product_api", "listing_nutrition_section", "unavailable"] = (
        "product_api" if profile.nutrients else "unavailable"
    )

    now = _utcnow_iso()
    listing = ExtractedListing(
        marketplace="instamart",
        listing_id=f"{catalog_spin_id}@pin:{pincode}",
        canonical_url=canonical_url,
        title=title,
        brand=brand,
        model_number=barcode or catalog_spin_id,
        price_inr=price_inr,
        image_url=image_url,
        specs=specs,
        highlights=highlights[:10],
        fetched_at=now,
    )
    food = ExtractedFoodProduct(
        marketplace="instamart",
        product_id=catalog_spin_id,
        pincode=pincode,
        canonical_url=canonical_url,
        product_name=title,
        brand=brand,
        price_inr=price_inr,
        flavour=flavour,
        pack_size=pack_size_str,
        barcode=barcode,
        batch_number=batch_number,
        image_url=image_url,
        nutrition_source=nutrition_source,
        nutrition_profile=profile,
        allergen_claims=allergen_claims,
        nutrition_claims=nutrition_claims,
        specs=specs,
        highlights=highlights[:10],
        fetched_at=now,
    )
    return listing, food


def parse_blinkit_product_payload(
    payload: dict[str, Any],
    *,
    product_id: str,
    pincode: str,
    canonical_url: str,
) -> tuple[ExtractedListing, ExtractedFoodProduct]:
    product = payload.get("product") if isinstance(payload.get("product"), dict) else payload
    if not isinstance(product, dict):
        product = {}

    prid = str(product.get("product_id") or product_id).strip() or product_id
    title = str(product.get("name") or product.get("title") or f"Blinkit Item {prid}").strip()
    brand = str(product.get("brand") or "").strip() or None
    price_inr = (
        _parse_positive_price(product.get("price"))
        or _parse_positive_price(product.get("mrp"))
    )

    specs = _flatten_attributes(product.get("attributes") or product.get("specifications"))
    if brand:
        specs.setdefault("Brand", brand)

    raw_unit = product.get("unit") or product.get("quantity") or specs.get("Unit") or specs.get("Pack Size")
    pack_size_str = str(raw_unit).strip() if raw_unit else None
    if not pack_size_str:
        parsed_title_pack = parse_pack_size(title)
        if parsed_title_pack:
            pack_size_str = format_pack_size(*parsed_title_pack)
    if pack_size_str:
        specs.setdefault("Pack Size", pack_size_str)

    flavour = _extract_flavour(title, specs)
    if flavour:
        specs.setdefault("Flavour", flavour)

    barcode = _extract_barcode(product, specs)
    if barcode:
        specs.setdefault("Barcode", barcode)
    batch_number = _extract_batch_number(product, specs)
    if batch_number:
        specs.setdefault("Batch Number", batch_number)

    images = product.get("images")
    image_url = (
        str(images[0]).strip()
        if isinstance(images, list) and images and isinstance(images[0], str)
        else (str(product.get("image_url")).strip() if product.get("image_url") else None)
    )

    description = str(product.get("description") or "").strip()
    raw_highlights = product.get("highlights")
    highlights: list[str] = (
        [str(h).strip() for h in raw_highlights if str(h).strip()]
        if isinstance(raw_highlights, list)
        else ([description[:240]] if description else [])
    )

    nutrition_blob = "\n".join(
        part
        for part in (
            _extract_structured_nutrition_dict(product),
            "\n".join(f"{k}: {v}" for k, v in specs.items()),
            description,
            "\n".join(highlights),
            title,
        )
        if part
    )
    profile = extract_nutrition_profile(nutrition_blob, pack_size=pack_size_str)
    allergen_claims = _extract_allergens(nutrition_blob)
    nutrition_claims = _extract_nutrition_claims(nutrition_blob)
    nutrition_source: Literal["product_api", "listing_nutrition_section", "unavailable"] = (
        "product_api" if profile.nutrients else "unavailable"
    )

    now = _utcnow_iso()
    listing = ExtractedListing(
        marketplace="blinkit",
        listing_id=f"{prid}@pin:{pincode}",
        canonical_url=canonical_url,
        title=title,
        brand=brand,
        model_number=barcode or prid,
        price_inr=price_inr,
        image_url=image_url,
        specs=specs,
        highlights=highlights[:10],
        fetched_at=now,
    )
    food = ExtractedFoodProduct(
        marketplace="blinkit",
        product_id=prid,
        pincode=pincode,
        canonical_url=canonical_url,
        product_name=title,
        brand=brand,
        price_inr=price_inr,
        flavour=flavour,
        pack_size=pack_size_str,
        barcode=barcode,
        batch_number=batch_number,
        image_url=image_url,
        nutrition_source=nutrition_source,
        nutrition_profile=profile,
        allergen_claims=allergen_claims,
        nutrition_claims=nutrition_claims,
        specs=specs,
        highlights=highlights[:10],
        fetched_at=now,
    )
    return listing, food


_NON_FOOD_HARDWARE_REGEX = re.compile(
    r"\b(?:mixer|grinder|kettle|toaster|coffee\s+maker|espresso\s+machine|"
    r"purifier|microwave|oven|induction|air\s+fryer|blender|juicer|refrigerator|"
    r"fridge|printer|inkjet|laserjet|laptop|notebook|smartphone|mobile\s+phone|"
    r"iphone|earbuds|headphones|smartwatch|router|monitor|television|cooker|"
    r"kitchen\s+scale|weighing\s+scale|storage\s+container|jar\s+set|lunch\s+box)\b",
    re.IGNORECASE,
)

_GROCERY_BREADCRUMB_REGEX = re.compile(
    r"\b(?:grocery\s*(?:&|and)\s*gourmet\s*foods?|food\s+products|"
    r"cereals?\s*(?:&|and)\s*muesli|jams?,?\s*honey\s*(?:&|and)\s*spreads?|"
    r"nut\s+butters?|snack\s+foods?|diet\s*(?:&|and)\s*nutrition|"
    r"sports?\s+nutrition|protein\s+supplements?|dairy,?\s*cheese|"
    r"tea,?\s*coffee\s*(?:&|and)\s*beverages?)\b",
    re.IGNORECASE,
)

_FOOD_TITLE_REGEX = re.compile(
    r"\b(?:peanut\s+butter|almond\s+butter|muesli|granola|rolled\s+oats|"
    r"corn\s*flakes|whey\s+protein|protein\s+(?:shake|powder|bar|milkshake)|"
    r"dark\s+chocolate|milk\s+chocolate|cow\s+ghee|desi\s+ghee|"
    r"extra\s+virgin\s+olive\s+oil|raw\s+honey|instant\s+noodles|macaroni|"
    r"high\s+protein\s+paneer)\b",
    re.IGNORECASE,
)


def _extract_breadcrumbs_text(html: str) -> str:
    if not html:
        return ""
    soup = BeautifulSoup(html, "lxml")
    parts: list[str] = []
    for selector in (
        "#wayfinding-breadcrumbs_feature_div",
        '[aria-label="breadcrumb"]',
        ".a-breadcrumb",
        'a[href*="/food-products/"]',
        'a[href*="/grocery"]',
    ):
        for el in soup.select(selector):
            txt = re.sub(r"\s+", " ", el.get_text(" ", strip=True)).strip()
            if txt:
                parts.append(txt)
    return " | ".join(parts)


def is_marketplace_food_listing(extracted: ExtractedListing, html: str = "") -> bool:
    """
    Detect packaged-food / grocery listings on Amazon India and Flipkart without
    false-positives on kitchen appliances or electronics.
    """
    if _NON_FOOD_HARDWARE_REGEX.search(extracted.title):
        return False

    breadcrumbs = _extract_breadcrumbs_text(html)
    if breadcrumbs and _NON_FOOD_HARDWARE_REGEX.search(breadcrumbs):
        return False
    if breadcrumbs and _GROCERY_BREADCRUMB_REGEX.search(breadcrumbs):
        return True

    spec_keys_lower = {k.strip().lower() for k in extracted.specs}
    food_spec_hits = spec_keys_lower & {
        "ingredients",
        "allergen information",
        "diet type",
        "fssai",
        "fssai number",
        "each serving contains",
        "protein source",
    }
    if len(food_spec_hits) >= 2:
        return True
    if len(food_spec_hits) >= 1 and _FOOD_TITLE_REGEX.search(extracted.title):
        return True
    if _FOOD_TITLE_REGEX.search(extracted.title) and (
        "flavour" in spec_keys_lower
        or "flavor" in spec_keys_lower
        or "specialty" in spec_keys_lower
        or "net quantity" in spec_keys_lower
    ):
        return True
    return False


def build_food_product_from_marketplace_listing(
    extracted: ExtractedListing,
    html: str = "",
) -> ExtractedFoodProduct:
    """Convert an Amazon India / Flipkart grocery ExtractedListing into ExtractedFoodProduct."""
    specs = dict(extracted.specs)
    raw_pack = (
        specs.get("Pack Size")
        or specs.get("Net Quantity")
        or specs.get("Weight")
        or specs.get("Item Weight")
        or specs.get("Package Weight")
    )
    pack_size_str: str | None = None
    if raw_pack:
        parsed_pack = parse_pack_size(raw_pack)
        pack_size_str = (
            format_pack_size(*parsed_pack) if parsed_pack else raw_pack.strip()
        )
    if not pack_size_str:
        parsed_title_pack = parse_pack_size(extracted.title)
        if parsed_title_pack:
            pack_size_str = format_pack_size(*parsed_title_pack)
    if pack_size_str:
        specs.setdefault("Pack Size", pack_size_str)

    flavour = _extract_flavour(extracted.title, specs)
    if flavour:
        specs.setdefault("Flavour", flavour)

    barcode = _extract_barcode({}, specs)
    batch_number = _extract_batch_number({}, specs)

    html_nutrition = extract_nutrition_section_from_html(html) if html else ""
    nutrition_blob = "\n".join(
        part
        for part in (
            html_nutrition,
            "\n".join(f"{k}: {v}" for k, v in specs.items()),
            "\n".join(extracted.highlights),
            extracted.title,
        )
        if part
    )
    profile = extract_nutrition_profile(nutrition_blob, pack_size=pack_size_str)
    allergen_claims = _extract_allergens(nutrition_blob)
    nutrition_claims = _extract_nutrition_claims(nutrition_blob)
    nutrition_source: Literal["product_api", "listing_nutrition_section", "unavailable"] = (
        "listing_nutrition_section" if profile.nutrients else "unavailable"
    )

    return ExtractedFoodProduct(
        marketplace=extracted.marketplace,
        product_id=extracted.listing_id,
        pincode="national",
        canonical_url=extracted.canonical_url,
        product_name=extracted.title,
        brand=extracted.brand,
        price_inr=extracted.price_inr,
        flavour=flavour,
        pack_size=pack_size_str,
        barcode=barcode,
        batch_number=batch_number,
        image_url=extracted.image_url,
        nutrition_source=nutrition_source,
        nutrition_profile=profile,
        allergen_claims=allergen_claims,
        nutrition_claims=nutrition_claims,
        specs=specs,
        highlights=list(extracted.highlights),
        fetched_at=extracted.fetched_at,
    )


def extract_nutrition_section_from_html(html: str) -> str:
    """Extract text from a listing's Nutrition / Nutritional Information section if present."""
    soup = BeautifulSoup(html, "lxml")
    for tag in soup(["script", "style", "noscript"]):
        tag.decompose()

    snippets: list[str] = []
    for heading in soup.find_all(["h1", "h2", "h3", "h4", "th", "dt", "span", "div", "p"]):
        label = heading.get_text(" ", strip=True)
        if not label or len(label) > 60:
            continue
        if re.search(r"\bnutrition(?:al)?(?:\s+(?:info|information|facts|value|table))?\b", label, re.IGNORECASE):
            parent = heading.parent
            if parent is not None:
                block_text = parent.get_text("\n", strip=True)
                if len(block_text) > len(label) + 8:
                    snippets.append(block_text[:1500])

    if snippets:
        return "\n".join(snippets)
    return soup.get_text("\n", strip=True)[:3000]


def _convert_nutrient_to_canonical_unit(
    nutrient: str,
    amount: float,
    unit: str,
) -> tuple[float, str] | None:
    u = _normalize_unit(unit)
    if nutrient == "Energy":
        if u == "kcal":
            return amount, "kcal"
        if u == "kj":
            return amount / 4.184, "kcal"
        return None
    if nutrient == "Sodium":
        if u == "mg":
            return amount, "mg"
        if u == "g":
            return amount * 1000.0, "mg"
        return None
    # Macros & sugars & fiber -> grams
    if u == "g":
        return amount, "g"
    if u == "mg":
        return amount / 1000.0, "g"
    return None


def _normalize_to_per_100(
    amount: float,
    basis: ServingBasis,
) -> tuple[float, str]:
    scaled = amount * (100.0 / basis.amount)
    unit_suffix = "100 mL" if basis.unit == "ml" else "100 g"
    return round(scaled, 2), unit_suffix


def _compute_unit_value(
    food: ExtractedFoodProduct,
    official_profile: NutritionProfile | None,
) -> tuple[float | None, str | None, float | None]:
    """
    Compute practical food unit-value metrics when positive price and pack/protein
    are known: price per 100 mL (or 100 g) and price per gram of protein.
    """
    if food.price_inr is None or food.price_inr <= 0:
        return None, None, None

    pack = parse_pack_size(food.pack_size)
    if pack is None and official_profile is not None:
        pack = parse_pack_size(official_profile.pack_size_raw)

    price_per_100: float | None = None
    price_per_100_label: str | None = None
    if pack is not None and pack[0] > 0:
        amt, unit = pack
        price_per_100 = round((food.price_inr / amt) * 100.0, 2)
        unit_label = "100 mL" if unit == "ml" else "100 g"
        price_per_100_label = f"₹{price_per_100:g} / {unit_label}"

    # Protein per pack (for cost per gram of protein)
    protein_grams_per_pack: float | None = None
    l_prot = food.nutrition_profile.nutrients.get("Protein")
    if l_prot is not None and l_prot.unit == "g" and l_prot.amount > 0:
        basis = food.nutrition_profile.serving_basis
        if basis is not None and pack is not None and basis.unit == pack[1] and basis.amount > 0:
            protein_grams_per_pack = l_prot.amount * (pack[0] / basis.amount)
        elif basis is None:
            # Inline title claim like "20g Protein" on a single pack
            protein_grams_per_pack = l_prot.amount

    price_per_g_protein: float | None = None
    if protein_grams_per_pack is not None and protein_grams_per_pack > 0:
        price_per_g_protein = round(food.price_inr / protein_grams_per_pack, 2)

    return price_per_100, price_per_100_label, price_per_g_protein


def compare_food_labels(
    *,
    food: ExtractedFoodProduct,
    official_profile: NutritionProfile | None,
    official_label_url: str | None,
    used_gemini_extraction: bool = False,
) -> FoodCheckResult:
    """
    Deterministic comparison of listing nutrition claims against the manufacturer's
    label for the exact pack size using matching units and serving basis.
    """
    missing_fields: list[str] = []
    if not food.brand:
        missing_fields.append("Brand")
    if not food.flavour:
        missing_fields.append("Flavour")
    if not food.pack_size:
        missing_fields.append("Pack size")
    if not food.barcode:
        missing_fields.append("Barcode")
    if not food.batch_number:
        missing_fields.append("Batch number")
    if not food.nutrition_profile.nutrients:
        missing_fields.append("Nutrition facts")
    if not food.allergen_claims:
        missing_fields.append("Allergen claims")

    listing_pack = parse_pack_size(food.pack_size)
    official_pack_raw = official_profile.pack_size_raw if official_profile else None
    official_pack = parse_pack_size(official_pack_raw)

    pack_match: Literal["matched", "mismatch", "unknown"] = "unknown"
    if listing_pack and official_pack:
        if listing_pack[1] == official_pack[1] and abs(listing_pack[0] - official_pack[0]) <= max(
            1.0, 0.02 * max(listing_pack[0], official_pack[0])
        ):
            pack_match = "matched"
        else:
            pack_match = "mismatch"

    unit_100_inr, unit_100_label, price_per_g_prot = _compute_unit_value(
        food, official_profile
    )

    # Case 1: Pack size mismatch -> never falsely match nutrition from a different pack
    if pack_match == "mismatch":
        comparisons: list[NutrientComparison] = []
        all_keys = list(
            dict.fromkeys(
                list(food.nutrition_profile.nutrients.keys())
                + (list(official_profile.nutrients.keys()) if official_profile else [])
            )
        )
        for nutrient in all_keys:
            l_val = food.nutrition_profile.nutrients.get(nutrient)
            o_val = official_profile.nutrients.get(nutrient) if official_profile else None
            comparisons.append(
                NutrientComparison(
                    nutrient=nutrient,
                    listing_value=(
                        f"{l_val.raw_text} ({food.nutrition_profile.serving_basis_raw})"
                        if l_val and food.nutrition_profile.serving_basis_raw
                        else (l_val.raw_text if l_val else None)
                    ),
                    official_value=(
                        f"{o_val.raw_text} ({official_profile.serving_basis_raw})"
                        if o_val and official_profile and official_profile.serving_basis_raw
                        else (o_val.raw_text if o_val else None)
                    ),
                    status="Unable to verify",
                    explanation=(
                        f"Official label pack size ({official_pack_raw}) does not match "
                        f"listing pack size ({food.pack_size})."
                    ),
                )
            )
        return FoodCheckResult(
            verdict="Mismatch found",
            summary=(
                f"Pack size mismatch: listing is {food.pack_size}, whereas the retrieved "
                f"manufacturer label is for {official_pack_raw}. Exact-pack label verification failed."
            ),
            product_name=food.product_name,
            brand=food.brand,
            flavour=food.flavour,
            pack_size=food.pack_size,
            official_pack_size=official_pack_raw,
            pack_size_match="mismatch",
            barcode=food.barcode,
            batch_number=food.batch_number,
            nutrition_source=food.nutrition_source,
            listing_serving_basis=food.nutrition_profile.serving_basis_raw,
            official_serving_basis=official_profile.serving_basis_raw if official_profile else None,
            allergen_claims=food.allergen_claims,
            nutrition_claims=food.nutrition_claims,
            comparisons=comparisons,
            missing_fields=missing_fields,
            official_label_url=official_label_url,
            used_gemini_extraction=used_gemini_extraction,
            price_per_100_unit_inr=unit_100_inr,
            price_per_100_unit_label=unit_100_label,
            price_per_gram_protein_inr=price_per_g_prot,
        )

    # Case 2: Listing omitted nutrition or official label unavailable
    if not food.nutrition_profile.nutrients or official_profile is None or not official_profile.nutrients:
        reason = (
            "Listing did not include structured nutrition values."
            if not food.nutrition_profile.nutrients
            else "Official manufacturer nutrition label for this exact pack could not be retrieved."
        )
        comparisons = []
        for nutrient, l_val in food.nutrition_profile.nutrients.items():
            comparisons.append(
                NutrientComparison(
                    nutrient=nutrient,
                    listing_value=(
                        f"{l_val.raw_text} ({food.nutrition_profile.serving_basis_raw})"
                        if food.nutrition_profile.serving_basis_raw
                        else l_val.raw_text
                    ),
                    official_value=None,
                    status="Unable to verify",
                    explanation="Manufacturer nutrition label unavailable for comparison.",
                )
            )
        return FoodCheckResult(
            verdict="Unable to verify",
            summary=f"Unable to verify nutrition label: {reason}",
            product_name=food.product_name,
            brand=food.brand,
            flavour=food.flavour,
            pack_size=food.pack_size,
            official_pack_size=official_pack_raw,
            pack_size_match=pack_match,
            barcode=food.barcode,
            batch_number=food.batch_number,
            nutrition_source=food.nutrition_source,
            listing_serving_basis=food.nutrition_profile.serving_basis_raw,
            official_serving_basis=official_profile.serving_basis_raw if official_profile else None,
            allergen_claims=food.allergen_claims,
            nutrition_claims=food.nutrition_claims,
            comparisons=comparisons,
            missing_fields=missing_fields,
            official_label_url=official_label_url,
            used_gemini_extraction=used_gemini_extraction,
            price_per_100_unit_inr=unit_100_inr,
            price_per_100_unit_label=unit_100_label,
            price_per_gram_protein_inr=price_per_g_prot,
        )

    # Case 3: Deterministic unit + serving-basis comparison in code
    l_basis = food.nutrition_profile.serving_basis
    o_basis = official_profile.serving_basis
    comparisons = []
    matched_count = 0
    mismatch_count = 0

    ordered_nutrients = list(
        dict.fromkeys(
            list(food.nutrition_profile.nutrients.keys())
            + list(official_profile.nutrients.keys())
        )
    )
    for nutrient in ordered_nutrients:
        l_val = food.nutrition_profile.nutrients.get(nutrient)
        o_val = official_profile.nutrients.get(nutrient)
        l_display = (
            f"{l_val.raw_text} ({food.nutrition_profile.serving_basis_raw})"
            if l_val and food.nutrition_profile.serving_basis_raw
            else (l_val.raw_text if l_val else None)
        )
        o_display = (
            f"{o_val.raw_text} ({official_profile.serving_basis_raw})"
            if o_val and official_profile.serving_basis_raw
            else (o_val.raw_text if o_val else None)
        )

        if l_val is None or o_val is None:
            comparisons.append(
                NutrientComparison(
                    nutrient=nutrient,
                    listing_value=l_display,
                    official_value=o_display,
                    status="Unable to verify",
                    explanation=(
                        "Missing from listing."
                        if l_val is None
                        else "Not stated on retrieved official manufacturer label."
                    ),
                )
            )
            continue

        l_conv = _convert_nutrient_to_canonical_unit(nutrient, l_val.amount, l_val.unit)
        o_conv = _convert_nutrient_to_canonical_unit(nutrient, o_val.amount, o_val.unit)
        if l_conv is None or o_conv is None or l_conv[1] != o_conv[1]:
            comparisons.append(
                NutrientComparison(
                    nutrient=nutrient,
                    listing_value=l_display,
                    official_value=o_display,
                    status="Unable to verify",
                    explanation="Units could not be normalized to a common basis.",
                )
            )
            continue

        canon_unit = l_conv[1]
        # Allow direct per-pack match when listing states an inline pack claim (e.g. "20g Protein")
        # without explicit pack volume (out-of-stock API) and official label states per-pack value.
        official_is_per_pack = bool(
            official_profile.serving_basis_raw
            and "pack" in official_profile.serving_basis_raw.lower()
        )
        if l_basis is None and o_basis is not None and official_is_per_pack and food.pack_size is None:
            l_norm = round(l_conv[0], 2)
            o_norm = round(o_conv[0], 2)
            norm_unit_label = f"{canon_unit} {official_profile.serving_basis_raw}"
        elif l_basis is None or o_basis is None or l_basis.unit != o_basis.unit:
            comparisons.append(
                NutrientComparison(
                    nutrient=nutrient,
                    listing_value=l_display,
                    official_value=o_display,
                    status="Unable to verify",
                    explanation="Serving basis differs or is unspecified; cannot normalize safely.",
                )
            )
            continue
        else:
            l_norm, basis_suffix = _normalize_to_per_100(l_conv[0], l_basis)
            o_norm, _ = _normalize_to_per_100(o_conv[0], o_basis)
            norm_unit_label = f"{canon_unit} per {basis_suffix}"

        tol = (
            max(10.0, 0.10 * max(abs(l_norm), abs(o_norm)))
            if canon_unit == "mg"
            else max(0.5, 0.05 * max(abs(l_norm), abs(o_norm)))
        )

        if abs(l_norm - o_norm) <= tol:
            matched_count += 1
            comparisons.append(
                NutrientComparison(
                    nutrient=nutrient,
                    listing_value=l_display,
                    official_value=o_display,
                    normalized_unit=norm_unit_label,
                    listing_normalized=l_norm,
                    official_normalized=o_norm,
                    status="Matches label",
                    explanation=f"Normalized values align ({l_norm:g} vs {o_norm:g} {norm_unit_label}).",
                )
            )
        else:
            mismatch_count += 1
            comparisons.append(
                NutrientComparison(
                    nutrient=nutrient,
                    listing_value=l_display,
                    official_value=o_display,
                    normalized_unit=norm_unit_label,
                    listing_normalized=l_norm,
                    official_normalized=o_norm,
                    status="Mismatch found",
                    explanation=(
                        f"Listing shows {l_norm:g} {norm_unit_label}, whereas official label "
                        f"states {o_norm:g} {norm_unit_label}."
                    ),
                )
            )

    if mismatch_count > 0:
        verdict: FoodCheckVerdict = "Mismatch found"
        summary = (
            f"Mismatch found on {mismatch_count} nutrient(s) when normalized to the same "
            f"unit and serving basis ({matched_count} matched)."
        )
    elif matched_count > 0:
        verdict = "Matches label"
        summary = (
            f"Listing nutrition matches the official manufacturer label across "
            f"{matched_count} normalized nutrient(s) for this pack."
        )
    else:
        verdict = "Unable to verify"
        summary = "Unable to verify: listing and official serving bases could not be matched."

    return FoodCheckResult(
        verdict=verdict,
        summary=summary,
        product_name=food.product_name,
        brand=food.brand,
        flavour=food.flavour,
        pack_size=food.pack_size,
        official_pack_size=official_pack_raw,
        pack_size_match=pack_match,
        barcode=food.barcode,
        batch_number=food.batch_number,
        nutrition_source=food.nutrition_source,
        listing_serving_basis=food.nutrition_profile.serving_basis_raw,
        official_serving_basis=official_profile.serving_basis_raw,
        allergen_claims=food.allergen_claims,
        nutrition_claims=food.nutrition_claims,
        comparisons=comparisons,
        missing_fields=missing_fields,
        official_label_url=official_label_url,
        used_gemini_extraction=used_gemini_extraction,
        price_per_100_unit_inr=unit_100_inr,
        price_per_100_unit_label=unit_100_label,
        price_per_gram_protein_inr=price_per_g_prot,
    )


def resolve_trustified_report_for_food(food: ExtractedFoodProduct) -> tuple[str, str] | None:
    """Match a packaged food product to a curated Trustified report URL + cache key."""
    haystack = " ".join(
        part for part in (food.brand or "", food.product_name, food.flavour or "") if part
    ).lower()
    for required_tokens, report_url, cache_key in TRUSTIFIED_REPORT_RULES:
        if all(tok in haystack for tok in required_tokens):
            return report_url, cache_key
    return None


class FoodCheckerService:
    """
    Shared packaged-food verification engine for Swiggy Instamart and Blinkit.
    Reuses existing Scrapingdog, ManufacturerDiscovery, Gemini LLMAdapter, and Trustified parser.
    """

    def __init__(
        self,
        *,
        scrapingdog_client: ScrapingdogClient,
        discovery_service: ManufacturerDiscoveryService | None = None,
        llm_adapter: LLMAdapter | None = None,
        cache_store: CacheStore | None = None,
        community_service: CommunityNotesService | None = None,
    ) -> None:
        self._scrapingdog = scrapingdog_client
        self._discovery = discovery_service
        self._llm = llm_adapter
        self._cache_store = cache_store
        self._community = community_service or CommunityNotesService(
            scrapingdog_client=scrapingdog_client,
            cache_store=cache_store,
        )

    async def enrich_listing_nutrition_if_missing(
        self,
        food: ExtractedFoodProduct,
    ) -> ExtractedFoodProduct:
        """If the quick-commerce product API omitted nutrition, try the listing's nutrition section."""
        if food.nutrition_profile.nutrients or food.marketplace in {"amazon_in", "flipkart"}:
            return food
        try:
            html = await self._scrapingdog.fetch_product_page_html(
                food.canonical_url,
                dynamic=False,
            )
        except ScrapingdogError as exc:
            logger.info("Listing nutrition HTML fallback unavailable (%s): %s", food.canonical_url, exc)
            return food

        section_text = extract_nutrition_section_from_html(html)
        fallback_profile = extract_nutrition_profile(section_text, pack_size=food.pack_size)
        if fallback_profile.nutrients:
            food.nutrition_profile = fallback_profile
            food.nutrition_source = "listing_nutrition_section"
            if not food.allergen_claims and fallback_profile.allergens:
                food.allergen_claims = fallback_profile.allergens
        return food

    async def _extract_official_label_with_gemini(
        self,
        doc: OfficialSourceDocument,
    ) -> tuple[NutritionProfile | None, str | None]:
        if self._llm is None or not self._llm.is_enabled:
            return None, None
        excerpt = doc.text_excerpt[:2400].strip()
        if not excerpt:
            return None, None
        prompt = (
            "Extract ONLY the nutrition label fields literally stated in this manufacturer text. "
            "Do NOT guess missing values or decide verdicts. Return ONLY valid JSON matching: "
            '{"pack_size":"200 ml"|null,"serving_basis":"per 100 ml"|null,'
            '"serving_size_value":100|null,"serving_size_unit":"ml"|"g"|null,'
            '"nutrients":[{"name":"Protein","value":10,"unit":"g"}],'
            '"allergens":["Contains Milk"]}. '
            f"Text: {json.dumps(excerpt, ensure_ascii=True)}"
        )
        try:
            response = await asyncio.wait_for(
                self._llm.generate_structured(prompt, _GeminiLabelExtraction),
                timeout=15.0,
            )
        except (TimeoutError, LLMUnavailableError) as exc:
            logger.info("Gemini food label extraction skipped: %s", exc)
            return None, None

        extracted = response.data
        nutrients: dict[str, NutrientValue] = {}
        for item in extracted.nutrients:
            canon = CANONICAL_NUTRIENT_NAMES.get(item.name.strip().lower())
            if not canon:
                continue
            unit = _normalize_unit(item.unit)
            nutrients[canon] = NutrientValue(
                nutrient=canon,
                amount=float(item.value),
                unit=unit,
                raw_text=f"{item.value:g} {unit}",
            )

        basis: ServingBasis | None = None
        basis_raw = extracted.serving_basis
        if extracted.serving_size_value and extracted.serving_size_unit:
            u_l = extracted.serving_size_unit.strip().lower()
            if u_l in {"ml", "g"} and extracted.serving_size_value > 0:
                u_lit: Literal["ml", "g"] = "ml" if u_l == "ml" else "g"
                lbl = f"per {extracted.serving_size_value:g} {'mL' if u_lit == 'ml' else 'g'}"
                basis = ServingBasis(amount=float(extracted.serving_size_value), unit=u_lit, label=lbl)
                basis_raw = lbl
        elif basis_raw:
            basis, basis_raw = parse_serving_basis(basis_raw, pack_size=extracted.pack_size)

        if not nutrients and not extracted.pack_size:
            return None, None
        return (
            NutritionProfile(
                nutrients=nutrients,
                serving_basis=basis,
                serving_basis_raw=basis_raw,
                pack_size_raw=extracted.pack_size,
                allergens=extracted.allergens,
            ),
            response.provider,
        )

    async def _fetch_trustified_if_applicable(
        self,
        food: ExtractedFoodProduct,
    ) -> LabEvidence | None:
        matched = resolve_trustified_report_for_food(food)
        if matched is None:
            return None
        report_url, cache_key = matched

        if self._cache_store is not None:
            cached = await self._cache_store.get(cache_key)
            if isinstance(cached, dict):
                try:
                    ev = LabEvidence.model_validate(cached)
                    # Re-apply current listing's batch match rule cleanly
                    from app.services.lab_evidence import _resolve_batch_context

                    b_status, c_note = _resolve_batch_context(
                        tested_batch=ev.tested_batch,
                        listing_batch=food.batch_number,
                    )
                    return ev.model_copy(
                        update={"batch_match_status": b_status, "context_note": c_note}
                    )
                except Exception:
                    pass

        try:
            evidence = await fetch_trustified_report_evidence(
                self._scrapingdog,
                report_url,
                listing_batch=food.batch_number,
            )
            if evidence is not None and self._cache_store is not None:
                await self._cache_store.set(
                    cache_key,
                    evidence.model_dump(mode="json"),
                    ttl_hours=168,
                )
            return evidence
        except Exception as exc:
            # Trustified failure MUST NOT fail or hide the packaged-food check
            logger.warning("Trustified lab evidence fetch failed (%s): %s", report_url, exc)
            return None

    async def _discover_official_via_ai_mode(
        self,
        food: ExtractedFoodProduct,
        clean_model: str,
    ) -> tuple[NutritionProfile | None, str | None]:
        """Grounded fallback using Scrapingdog Google AI Mode ONLY when official brand domain is cited."""
        if not food.brand:
            return None, None
        allowed_domains = BRAND_OFFICIAL_DOMAINS.get(food.brand.strip().lower(), ())
        if not allowed_domains:
            return None, None
        query = f"{food.brand} {clean_model} official nutrition facts per 100ml per pack"
        try:
            ai_res = await self._scrapingdog.query_google_ai_mode(query, country="in")
        except Exception:
            return None, None

        official_ref_url: str | None = None
        for ref in ai_res.references:
            link = str(ref.get("link") or "").strip()
            if any(dom in link.lower() for dom in allowed_domains):
                official_ref_url = link
                break
        if not official_ref_url:
            return None, None

        combined = "\n".join(ai_res.text_blocks)
        prof = extract_nutrition_profile(combined, pack_size=food.pack_size)
        if not prof.nutrients:
            return None, None
        return prof, official_ref_url

    async def verify_food_product(
        self,
        food: ExtractedFoodProduct,
        *,
        force_refresh: bool = False,
    ) -> tuple[SpecPoliceResult, list[dict[str, Any]]]:
        now_iso = _utcnow_iso()
        await self.enrich_listing_nutrition_if_missing(food)

        # Clean model name: strip parenthetical marketing claims like "(20g Protein)"
        # and avoid duplicating the brand (e.g. "Amul Amul ...").
        clean_name = re.sub(r"\([^)]*\)", " ", food.product_name)
        clean_name = re.sub(r"\s+", " ", clean_name).strip()
        if food.brand and clean_name.lower().startswith(food.brand.lower()):
            clean_name = clean_name[len(food.brand) :].strip()

        official_docs: list[OfficialSourceDocument] = []
        cache_hit = False
        if self._discovery is not None and food.brand:
            model_query = " ".join(
                part for part in (clean_name, food.pack_size or "") if part
            ).strip()
            queries = [
                f"{food.brand} {model_query} nutrition facts official",
                f"{food.brand} {clean_name} official product",
            ]
            discovery_res = await self._discovery.discover_official_specs(
                brand=food.brand,
                model=model_query or clean_name,
                model_number=food.barcode,
                regional_variant="India",
                category="packaged_food",
                custom_queries=queries,
                force_refresh=force_refresh,
            )
            official_docs = discovery_res.documents
            cache_hit = discovery_res.cache_hit

        official_profile: NutritionProfile | None = None
        official_label_url: str | None = None
        used_gemini = False
        llm_provider_used: str | None = None
        if official_docs:
            primary_doc = official_docs[0]
            official_label_url = primary_doc.url
            combined_official = "\n".join(
                [
                    primary_doc.title,
                    "\n".join(f"{k}: {v}" for k, v in primary_doc.specs.items()),
                    primary_doc.text_excerpt,
                ]
            )
            official_profile = extract_nutrition_profile(combined_official)
            if not official_profile.nutrients:
                gemini_profile, provider = await self._extract_official_label_with_gemini(
                    primary_doc
                )
                if gemini_profile is not None:
                    official_profile = gemini_profile
                    used_gemini = True
                    llm_provider_used = provider

        # Grounded fallback via Google AI Mode when official HTML lacked nutrition
        if official_profile is None or not official_profile.nutrients:
            ai_prof, ai_url = await self._discover_official_via_ai_mode(food, clean_name)
            if ai_prof is not None and ai_url:
                official_profile = ai_prof
                official_label_url = ai_url

        food_result = compare_food_labels(
            food=food,
            official_profile=official_profile,
            official_label_url=official_label_url,
            used_gemini_extraction=used_gemini,
        )

        # Fetch Trustified Lab evidence & Reddit/X Community Notes independently (non-overriding)
        lab_evidence, community_notes = await asyncio.gather(
            self._fetch_trustified_if_applicable(food),
            self._community.fetch_notes(
                brand=food.brand,
                product_name=food.product_name,
                force_refresh=force_refresh,
            ),
        )

        # Mirror food label rows into SpecClaim list for consistent Overview summary counts
        claims: list[SpecClaim] = []
        for row in food_result.comparisons:
            if row.status == "Matches label":
                c_status, c_sev = "Matched", "info"
            elif row.status == "Mismatch found":
                c_status, c_sev = "Contradiction", "high"
            else:
                c_status, c_sev = "Unverified", "info"
            claims.append(
                SpecClaim(
                    attribute=row.nutrient,
                    marketplace_value=row.listing_value or "Unavailable",
                    official_value=row.official_value,
                    status=c_status,  # type: ignore[arg-type]
                    severity=c_sev,  # type: ignore[arg-type]
                    explanation=row.explanation,
                    evidence_url=official_label_url,
                    evidence_snippet=row.official_value,
                    retrieved_at=now_iso,
                )
            )

        counts = ClaimCounts(
            matched=sum(1 for c in claims if c.status == "Matched"),
            contradiction=sum(1 for c in claims if c.status == "Contradiction"),
            ambiguous=sum(1 for c in claims if c.status == "Ambiguous"),
            unverified=sum(1 for c in claims if c.status == "Unverified"),
        )

        # SpecPolice verdict reflects ONLY the manufacturer label comparison (never LabEvidence!)
        if food_result.verdict == "Mismatch found":
            sp_verdict: SpecPoliceVerdict = "discrepancies_found"
        elif food_result.verdict == "Matches label":
            sp_verdict = "verified"
        else:
            sp_verdict = "unavailable" if official_label_url is None else "partial"

        identity = ProductIdentity(
            brand=food.brand,
            model=food.product_name,
            model_number=food.barcode or food.product_id,
            regional_variant=f"India (PIN {food.pincode})",
            category="packaged_food",
            variant_match_status=(
                "mismatch_risk"
                if food_result.pack_size_match == "mismatch"
                else ("exact" if food_result.pack_size_match == "matched" else "unknown")
            ),
            variant_warning=(
                f"Pack size mismatch: listing is {food.pack_size} vs official label {food_result.official_pack_size}."
                if food_result.pack_size_match == "mismatch"
                else None
            ),
        )

        extra_sources: list[dict[str, Any]] = [
            {
                "title": doc.title,
                "url": doc.url,
                "source_type": "manufacturer_official",
                "marketplace": None,
                "fetched_at": doc.retrieved_at,
            }
            for doc in official_docs
        ]
        if lab_evidence is not None:
            extra_sources.append(
                {
                    "title": f"{lab_evidence.source_name} Lab Report ({lab_evidence.tested_batch or 'Historical'})",
                    "url": lab_evidence.source_url,
                    "source_type": "other",
                    "marketplace": None,
                    "fetched_at": now_iso,
                }
            )
        if community_notes is not None:
            for c_src in community_notes.sources:
                extra_sources.append(
                    {
                        "title": f"{c_src.platform.title()} Discussion — {c_src.title}",
                        "url": c_src.url,
                        "source_type": "other",
                        "marketplace": None,
                        "fetched_at": community_notes.retrieved_at,
                    }
                )

        buyer_alert = evaluate_buyer_alert(
            identity=identity,
            counts=counts,
            claims=claims,
            internal_contradictions=[],
            food_check=food_result,
            lab_evidence=lab_evidence,
            community_notes=community_notes,
        )

        spec_result = SpecPoliceResult(
            identity=identity,
            verdict=sp_verdict,
            summary=food_result.summary,
            counts=counts,
            claims=claims,
            internal_contradictions=[],
            hidden_limitations=[],
            food_check=food_result,
            lab_evidence=lab_evidence,
            community_notes=community_notes,
            buyer_alert=buyer_alert,
            manufacturer_cache_hit=cache_hit,
            llm_provider_used=llm_provider_used,
            verified_at=now_iso,
        )
        return spec_result, extra_sources
