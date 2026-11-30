from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

from app.schemas.specpolice import ProductCategory

UsagePresetId = Literal["light", "moderate", "heavy"]
CostCategory = Literal["upfront", "accessories", "consumables", "energy", "maintenance"]
InputSourceType = Literal["listing_price", "specpolice_finding", "india_benchmark"]


class UsagePresetOption(BaseModel):
    id: UsagePresetId
    label: str
    description: str
    parameters: dict[str, float | int | str] = Field(default_factory=dict)


class CostLineItem(BaseModel):
    category: CostCategory
    label: str
    year_1_inr: float
    year_3_inr: float
    year_5_inr: float
    source_type: InputSourceType
    note: str


class YearlyCostPoint(BaseModel):
    year: int = Field(ge=1, le=5)
    label: str
    upfront_inr: float
    ongoing_inr: float
    cumulative_inr: float


class CostAssumption(BaseModel):
    key: str
    value: str
    source_type: InputSourceType
    note: str


class AfterBuyResult(BaseModel):
    category: ProductCategory
    currency: Literal["INR"] = "INR"
    selected_preset: UsagePresetId = "moderate"
    available_presets: list[UsagePresetOption] = Field(default_factory=list)
    upfront_price_inr: float | None = None
    missing_essentials_inr: float = 0.0
    year_1_total_inr: float
    year_3_total_inr: float
    year_5_total_inr: float
    ongoing_3yr_inr: float
    ongoing_5yr_inr: float
    monthly_effective_3yr_inr: float
    cost_driver_summary: str
    breakdown: list[CostLineItem] = Field(default_factory=list)
    yearly_projection: list[YearlyCostPoint] = Field(default_factory=list)
    assumptions: list[CostAssumption] = Field(default_factory=list)
    computed_at: str


class RecalculateCostsRequest(BaseModel):
    preset: UsagePresetId = "moderate"
    electricity_tariff_inr: float | None = Field(default=None, gt=0.0, le=50.0)
