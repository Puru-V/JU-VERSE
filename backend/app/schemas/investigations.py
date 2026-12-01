from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field

from app.schemas.afterbuy import AfterBuyResult
from app.schemas.specpolice import SpecPoliceResult
from app.services.url_validator import Marketplace

InvestigationStatus = Literal[
    "queued",
    "fetching_listing",
    "verifying_specs",
    "estimating_costs",
    "completed",
    "failed",
]


class CreateInvestigationRequest(BaseModel):
    url: str = Field(..., min_length=1, max_length=2048)
    force_refresh: bool = Field(default=False)
    pincode: str | None = Field(default=None, max_length=16)
    lat: float | None = Field(default=None, ge=-90.0, le=90.0)
    lng: float | None = Field(default=None, ge=-180.0, le=180.0)
    page_title: str | None = Field(default=None, max_length=300)


class ListingSnapshot(BaseModel):
    marketplace: Marketplace
    listing_id: str
    canonical_url: str
    title: str
    brand: str | None = None
    model_number: str | None = None
    price_inr: float | None = None
    currency: str = "INR"
    image_url: str | None = None
    pincode: str | None = None
    specs: dict[str, str] = Field(default_factory=dict)
    highlights: list[str] = Field(default_factory=list)
    fetched_at: str


class InvestigationSource(BaseModel):
    title: str
    url: str
    source_type: Literal[
        "marketplace_listing",
        "manufacturer_official",
        "manufacturer_manual",
        "other",
    ] = "marketplace_listing"
    marketplace: Marketplace | None = None
    fetched_at: str


class InvestigationResponse(BaseModel):
    id: str
    marketplace: Marketplace
    listing_id: str
    canonical_url: str
    status: InvestigationStatus
    progress_pct: int = Field(ge=0, le=100)
    reused: bool = False
    deduplicated: bool = False
    storage_backend: Literal["postgres", "memory"]
    listing: ListingSnapshot | None = None
    # Populated in Phase 3A (SpecPolice) and Phase 3B (AfterBuy)
    spec_result: SpecPoliceResult | None = None
    cost_result: AfterBuyResult | None = None
    sources: list[InvestigationSource] = Field(default_factory=list)
    error_code: str | None = None
    error_message: str | None = None
    created_at: datetime
    updated_at: datetime
    completed_at: datetime | None = None
    expires_at: datetime | None = None
