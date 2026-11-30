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
    "other",
]

ClaimStatus = Literal["Matched", "Contradiction", "Ambiguous", "Unverified"]
ClaimSeverity = Literal["info", "warning", "high"]
VariantMatchStatus = Literal["exact", "mismatch_risk", "unknown"]
SpecPoliceVerdict = Literal["verified", "discrepancies_found", "partial", "unavailable"]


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
    manufacturer_cache_hit: bool = False
    llm_provider_used: str | None = None
    verified_at: str
