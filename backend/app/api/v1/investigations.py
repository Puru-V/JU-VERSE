from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request, Response, status

from app.schemas.afterbuy import AfterBuyResult, RecalculateCostsRequest
from app.schemas.investigations import (
    CreateInvestigationRequest,
    InvestigationResponse,
    InvestigationSource,
    ListingSnapshot,
)
from app.schemas.specpolice import SpecPoliceResult
from app.services.investigations import InvestigationOutcome, InvestigationService
from app.services.url_validator import ProductUrlValidationError

router = APIRouter(prefix="/investigations", tags=["investigations"])


def _get_service(request: Request) -> InvestigationService:
    service = getattr(request.app.state, "investigation_service", None)
    if service is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Investigation service is not initialized.",
        )
    return service


def _to_response(outcome: InvestigationOutcome) -> InvestigationResponse:
    rec = outcome.record
    listing = (
        ListingSnapshot.model_validate(rec.listing_snapshot)
        if rec.listing_snapshot
        else None
    )
    spec_result = (
        SpecPoliceResult.model_validate(rec.spec_result)
        if rec.spec_result
        else None
    )
    cost_result = (
        AfterBuyResult.model_validate(rec.cost_result)
        if rec.cost_result
        else None
    )
    sources = [InvestigationSource.model_validate(s) for s in rec.sources]
    return InvestigationResponse(
        id=rec.id,
        marketplace=rec.marketplace,  # type: ignore[arg-type]
        listing_id=rec.listing_id,
        canonical_url=rec.canonical_url,
        status=rec.status,
        progress_pct=rec.progress_pct,
        reused=outcome.reused,
        deduplicated=outcome.deduplicated,
        storage_backend=outcome.storage_backend,  # type: ignore[arg-type]
        listing=listing,
        spec_result=spec_result,
        cost_result=cost_result,
        sources=sources,
        error_code=rec.error_code,
        error_message=rec.error_message,
        created_at=rec.created_at,
        updated_at=rec.updated_at,
        completed_at=rec.completed_at,
        expires_at=rec.expires_at,
    )


@router.post("", response_model=InvestigationResponse)
async def create_investigation(
    payload: CreateInvestigationRequest,
    request: Request,
    response: Response,
) -> InvestigationResponse:
    service = _get_service(request)
    try:
        outcome = await service.start_or_reuse(
            payload.url, force_refresh=payload.force_refresh
        )
    except ProductUrlValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=exc.message,
        ) from exc

    response.status_code = (
        status.HTTP_200_OK
        if (outcome.reused or outcome.deduplicated)
        else status.HTTP_202_ACCEPTED
    )
    return _to_response(outcome)


@router.get("/{investigation_id}", response_model=InvestigationResponse)
async def get_investigation(
    investigation_id: str,
    request: Request,
) -> InvestigationResponse:
    service = _get_service(request)
    outcome = await service.get_by_id(investigation_id)
    if outcome is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Investigation not found.",
        )
    return _to_response(outcome)


@router.post("/{investigation_id}/retry", response_model=InvestigationResponse)
async def retry_investigation(
    investigation_id: str,
    request: Request,
    response: Response,
) -> InvestigationResponse:
    service = _get_service(request)
    outcome = await service.retry_by_id(investigation_id)
    if outcome is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Investigation not found.",
        )
    response.status_code = (
        status.HTTP_200_OK if outcome.deduplicated else status.HTTP_202_ACCEPTED
    )
    return _to_response(outcome)


@router.post("/{investigation_id}/costs", response_model=InvestigationResponse)
async def recalculate_investigation_costs(
    investigation_id: str,
    payload: RecalculateCostsRequest,
    request: Request,
) -> InvestigationResponse:
    """Instant, 0-credit AfterBuy recalculation when toggling Light/Moderate/Heavy presets."""
    service = _get_service(request)
    outcome = await service.recalculate_costs(
        investigation_id,
        preset=payload.preset,
        electricity_tariff_inr=payload.electricity_tariff_inr,
    )
    if outcome is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Completed investigation with listing data not found.",
        )
    return _to_response(outcome)
