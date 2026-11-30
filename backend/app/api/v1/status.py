from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter

from app.core.config import get_settings
from app.db.session import check_db_health
from app.schemas.common import (
    DatabaseStatus,
    ScrapingdogStatus,
    SystemStatusResponse,
)

router = APIRouter(tags=["status"])


@router.get("/status", response_model=SystemStatusResponse)
async def system_status() -> SystemStatusResponse:
    settings = get_settings()
    db_state, db_detail = await check_db_health()

    overall_status = "degraded" if db_state == "error" else "ok"

    return SystemStatusResponse(
        status=overall_status,
        service=settings.app_name,
        version=settings.app_version,
        environment=settings.app_env,
        database=DatabaseStatus(
            configured=settings.is_database_configured,
            status=db_state,  # type: ignore[arg-type]
            detail=db_detail,
        ),
        scrapingdog=ScrapingdogStatus(
            configured=settings.is_scrapingdog_configured,
            base_url=settings.scrapingdog_base_url,
        ),
        timestamp=datetime.now(timezone.utc),
    )
