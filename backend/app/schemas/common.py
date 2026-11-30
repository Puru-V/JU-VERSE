from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field


class HealthResponse(BaseModel):
    status: Literal["ok"] = "ok"
    service: str
    version: str
    timestamp: datetime


class DatabaseStatus(BaseModel):
    configured: bool
    status: Literal["not_configured", "connected", "error"]
    detail: str | None = None


class ScrapingdogStatus(BaseModel):
    configured: bool
    base_url: str


class SystemStatusResponse(BaseModel):
    status: Literal["ok", "degraded"]
    service: str
    version: str
    environment: str
    phase: str = "phase-1-foundation"
    database: DatabaseStatus
    scrapingdog: ScrapingdogStatus
    timestamp: datetime


class ProductValidateRequest(BaseModel):
    url: str = Field(..., min_length=1, max_length=2048)


class ProductValidateResponse(BaseModel):
    supported: Literal[True] = True
    marketplace: Literal["amazon_in", "flipkart"]
    product_id: str
    canonical_url: str
    phase: str = "phase-1-foundation"
    message: str
