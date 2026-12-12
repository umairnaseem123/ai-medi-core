import hmac

from fastapi import Depends, Header, HTTPException

from app.core.config import Settings, get_settings


def require_internal_key(
    x_internal_key: str | None = Header(default=None),
    settings: Settings = Depends(get_settings),
) -> None:
    """Service-to-service auth: only the NestJS API may call /internal routes."""
    expected = settings.internal_api_key
    if not expected:
        # Fail closed instead of accepting everything
        raise HTTPException(status_code=503, detail="Service key is not configured")
    if not x_internal_key or not hmac.compare_digest(
        x_internal_key.encode(), expected.encode()
    ):
        raise HTTPException(status_code=401, detail="Invalid service key")
