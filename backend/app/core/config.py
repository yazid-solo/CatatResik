"""Application configuration loaded via Pydantic Settings."""

from functools import lru_cache
from pathlib import Path

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

_BACKEND_ROOT = Path(__file__).resolve().parents[2]
_ENV_FILE = _BACKEND_ROOT / ".env"


class Settings(BaseSettings):
    """Server-only configuration for CatatResik FastAPI backend."""

    model_config = SettingsConfigDict(
        env_file=str(_ENV_FILE),
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    supabase_url: str = Field(default="", description="Supabase project URL")
    supabase_publishable_key: str = Field(
        default="",
        description="Supabase publishable/anon key (NEVER service_role)",
    )
    gemini_api_key: str = Field(default="", description="Primary Google AI Studio auth key")
    gemini_api_key_fallback: str = Field(
        default="",
        description="Optional fallback Google AI Studio auth key for 429/503 rotation",
    )
    gemini_model: str = Field(
        default="gemini-4-hydrogen",
        description="Primary multimodal Gemini model",
    )
    gemini_fallback_model: str = Field(
        default="gemini-3.5-flash-lite",
        description="Fallback Gemini model for 429/503 resilience",
    )
    allowed_origins: str = Field(
        default="http://localhost:3000",
        description="Comma-separated strict CORS origins (wildcard '*' is forbidden)",
    )
    ai_rate_limit_requests: int = Field(
        default=20,
        ge=1,
        le=300,
        description="Maximum /api/v1/ai/extract calls per user per window",
    )
    ai_rate_limit_window_seconds: int = Field(
        default=60,
        ge=10,
        le=3600,
        description="Sliding window duration in seconds for AI rate limiter",
    )

    @field_validator("allowed_origins")
    @classmethod
    def _reject_wildcard_origins(cls, value: str) -> str:
        origins = [item.strip() for item in value.split(",") if item.strip()]
        if any(origin == "*" for origin in origins):
            raise ValueError("ALLOWED_ORIGINS tidak boleh mengandung wildcard '*'.")
        return value

    @property
    def allowed_origins_list(self) -> list[str]:
        origins = [item.strip().rstrip("/") for item in self.allowed_origins.split(",") if item.strip()]
        return [origin for origin in origins if origin != "*"]

    @property
    def is_supabase_configured(self) -> bool:
        return bool(self.supabase_url.strip() and self.supabase_publishable_key.strip())

    @property
    def is_gemini_configured(self) -> bool:
        return bool(self.gemini_api_key.strip() or self.gemini_api_key_fallback.strip())


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return cached Settings instance."""
    return Settings()
