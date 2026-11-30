from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

from app.schemas.afterbuy import UsagePresetId
from app.services.url_validator import Marketplace


class RecentInvestigationItem(BaseModel):
    investigation_id: str
    marketplace: Marketplace
    listing_id: str
    canonical_url: str
    title: str
    brand: str | None = None
    category: str = "other"
    category_available: bool = False
    price_available: bool = True
    cost_basis_note: str | None = None
    upfront_price_inr: float | None = None
    year_3_tco_inr: float | None = None
    spec_verdict: str | None = None
    completed_at: datetime | None = None


class CompareRequest(BaseModel):
    investigation_ids: list[str] = Field(..., min_length=2, max_length=3)
    preset: UsagePresetId = "moderate"


class CompareSourceLink(BaseModel):
    title: str
    url: str
    source_type: str = "other"


class CompareItemSummary(BaseModel):
    investigation_id: str
    short_label: str
    marketplace: Marketplace
    listing_id: str
    canonical_url: str
    title: str
    brand: str | None = None
    category: str = "other"
    price_available: bool = True
    cost_basis_note: str | None = None
    upfront_price_inr: float | None = None
    year_1_tco_inr: float
    year_3_tco_inr: float
    year_5_tco_inr: float
    ongoing_3yr_inr: float
    monthly_effective_3yr_inr: float
    spec_verdict: str
    matched_claims: int = 0
    contradiction_claims: int = 0
    hidden_limitations_count: int = 0
    sources: list[CompareSourceLink] = Field(default_factory=list)


class CompareRow(BaseModel):
    metric: str
    values: dict[str, str]
    winner_id: str | None = None


class CompareResponse(BaseModel):
    preset: UsagePresetId
    category: str = "other"
    currency: Literal["INR"] = "INR"
    items: list[CompareItemSummary]
    rows: list[CompareRow]
    key_spec_rows: list[CompareRow] = Field(default_factory=list)
    detail_rows: list[CompareRow] = Field(default_factory=list)
    full_spec_rows: list[CompareRow] = Field(default_factory=list)
    lowest_upfront_id: str | None = None
    lowest_3yr_tco_id: str | None = None
    most_verified_id: str | None = None
    takeaway: str
