from __future__ import annotations

from fastapi import APIRouter

from app.api.v1.products import router as products_router
from app.api.v1.status import router as status_router

v1_router = APIRouter(prefix="/api/v1")
v1_router.include_router(status_router)
v1_router.include_router(products_router)
