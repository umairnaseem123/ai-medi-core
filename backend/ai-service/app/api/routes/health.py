from fastapi import APIRouter, Depends

from app.api.dependencies import require_internal_key
from app.core.config import Settings, get_settings

router = APIRouter()


@router.get("/health")
def health(settings: Settings = Depends(get_settings)) -> dict:
    return {
        "status": "ok",
        "service": settings.service_name,
        "version": settings.version,
    }


@router.get("/internal/ping", dependencies=[Depends(require_internal_key)])
def ping() -> dict:
    return {"status": "ok"}
