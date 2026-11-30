from __future__ import annotations

from fastapi import APIRouter, HTTPException, status

from app.schemas.common import ProductValidateRequest, ProductValidateResponse
from app.services.url_validator import (
    ProductUrlValidationError,
    validate_product_url,
)

router = APIRouter(prefix="/products", tags=["products"])


@router.post("/validate", response_model=ProductValidateResponse)
async def validate_product(payload: ProductValidateRequest) -> ProductValidateResponse:
    """
    Minimal Phase 1 validated test endpoint confirming extension-to-backend
    product URL handoff without running full SpecPolice/AfterBuy investigation.
    """
    try:
        validated = validate_product_url(payload.url)
    except ProductUrlValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=exc.message,
        ) from exc

    return ProductValidateResponse(
        marketplace=validated.marketplace,
        product_id=validated.product_id,
        canonical_url=validated.canonical_url,
        message=(
            "Product URL verified by backend. Full SpecPolice and AfterBuy "
            "investigation will be enabled in the next phase."
        ),
    )
