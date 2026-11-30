from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

ProductCategory = Literal[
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
    "other",
]

ClaimStatus = Literal["Matched", "Contradiction", "Ambiguous", "Unverified"]
ClaimSeverity = Literal["info", "warning", "high"]
VariantMatchStatus = Literal["exact", "mismatch_risk", "unknown"]
SpecPoliceVerdict = Literal["verified", "discrepancies_found", "partial", "unavailable"]
FoodCheckVerdict = Literal["Matches label", "Mismatch found", "Unable to verify"]


class ProductIdentity(BaseModel):
    brand: str | None = None
    model: str | None = None
    model_number: str | None = None
    regional_variant: str | None = None
    category: ProductCategory = "other"
    variant_match_status: VariantMatchStatus = "unknown"
    variant_warning: str | None = None


class SpecClaim(BaseModel):
    attribute: str
    marketplace_value: str
    official_value: str | None = None
    status: ClaimStatus
    severity: ClaimSeverity = "info"
    explanation: str
    evidence_url: str | None = None
    evidence_snippet: str | None = None
    retrieved_at: str


class InternalContradiction(BaseModel):
    attribute: str
    claim_a: str
    claim_b: str
    explanation: str


class HiddenLimitation(BaseModel):
    title: str
    explanation: str
    evidence_url: str | None = None
    retrieved_at: str


class LabTestCategory(BaseModel):
    name: str
    status: Literal["pass", "fail", "unknown"] = "unknown"
    detail: str | None = None


class LabEvidence(BaseModel):
    source_name: str = "Trustified"
    source_url: str
    product_name: str | None = None
    brand: str | None = None
    verdict: Literal["pass", "fail", "unknown"] = "unknown"
    lab_name: str | None = None
    report_date: str | None = None
    tested_batch: str | None = None
    mfg_date: str | None = None
    exp_date: str | None = None
    test_summary: list[LabTestCategory] = Field(default_factory=list)
    macro_highlights: list[str] = Field(default_factory=list)
    batch_match_status: Literal["matched", "mismatch", "historical_context"] = "historical_context"
    context_note: str


class NutrientComparison(BaseModel):
    nutrient: str
    listing_value: str | None = None
    official_value: str | None = None
    normalized_unit: str | None = None
    listing_normalized: float | None = None
    official_normalized: float | None = None
    status: FoodCheckVerdict
    explanation: str


class FoodCheckResult(BaseModel):
    verdict: FoodCheckVerdict
    summary: str
    product_name: str
    brand: str | None = None
    flavour: str | None = None
    pack_size: str | None = None
    official_pack_size: str | None = None
    pack_size_match: Literal["matched", "mismatch", "unknown"] = "unknown"
    barcode: str | None = None
    batch_number: str | None = None
    nutrition_source: Literal["product_api", "listing_nutrition_section", "unavailable"] = "unavailable"
    listing_serving_basis: str | None = None
    official_serving_basis: str | None = None
    allergen_claims: list[str] = Field(default_factory=list)
    nutrition_claims: list[str] = Field(default_factory=list)
    comparisons: list[NutrientComparison] = Field(default_factory=list)
    missing_fields: list[str] = Field(default_factory=list)
    official_label_url: str | None = None
    used_gemini_extraction: bool = False
    price_per_100_unit_inr: float | None = None
    price_per_100_unit_label: str | None = None
    price_per_gram_protein_inr: float | None = None


class CommunitySourceLink(BaseModel):
    title: str
    url: str
    platform: Literal["reddit", "twitter", "other"] = "other"
    snippet: str | None = None


class CommunityNotes(BaseModel):
    summary: str
    positives: list[str] = Field(default_factory=list)
    watchouts: list[str] = Field(default_factory=list)
    sources: list[CommunitySourceLink] = Field(default_factory=list)
    disclaimer: str = (
        "Community opinions from public Reddit/X discussions (unverified). "
        "Does not override official label checks or independent lab reports."
    )
    retrieved_at: str


class BuyerAlertSignal(BaseModel):
    tier: Literal["verified_spec", "lab_report", "community_pattern"]
    category: Literal[
        "spec_contradiction",
        "internal_contradiction",
        "pack_mismatch",
        "variant_risk",
        "lab_failure",
        "counterfeit_scam_reports",
    ]
    title: str
    detail: str
    verified: bool
    evidence_urls: list[str] = Field(default_factory=list)


class BuyerAlert(BaseModel):
    level: Literal["caution", "high_risk"]
    headline: str
    summary: str
    signals: list[BuyerAlertSignal] = Field(default_factory=list)
    recommended_checks: list[str] = Field(default_factory=list)
    disclaimer: str


class ClaimCounts(BaseModel):
    matched: int = 0
    contradiction: int = 0
    ambiguous: int = 0
    unverified: int = 0


class SpecPoliceResult(BaseModel):
    identity: ProductIdentity
    verdict: SpecPoliceVerdict
    summary: str
    counts: ClaimCounts = Field(default_factory=ClaimCounts)
    claims: list[SpecClaim] = Field(default_factory=list)
    internal_contradictions: list[InternalContradiction] = Field(default_factory=list)
    hidden_limitations: list[HiddenLimitation] = Field(default_factory=list)
    food_check: FoodCheckResult | None = None
    lab_evidence: LabEvidence | None = None
    community_notes: CommunityNotes | None = None
    buyer_alert: BuyerAlert | None = None
    manufacturer_cache_hit: bool = False
    llm_provider_used: str | None = None
    verified_at: str
