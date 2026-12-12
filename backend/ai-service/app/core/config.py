from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    service_name: str = "medicore-ai-service"
    version: str = "0.1.0"
    environment: str = "development"
    # Shared secret the NestJS API sends in the X-Internal-Key header.
    # Empty means "not configured": internal endpoints then refuse every call.
    internal_api_key: str = ""


@lru_cache
def get_settings() -> Settings:
    return Settings()
