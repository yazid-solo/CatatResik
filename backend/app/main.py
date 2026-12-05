"""CatatResik FastAPI Application Entrypoint (Local Uvicorn & Vercel Python Functions)."""

from __future__ import annotations

import logging
from typing import Any

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.core.config import get_settings
from app.routers import ai, auth, onboarding, prices, reports, transactions

logger = logging.getLogger(__name__)
settings = get_settings()

app = FastAPI(
    title="CatatResik API",
    version="1.0.0",
    description=(
        "Backend API produksi CatatResik (Tim TechVibe — Jogja AI Innovation Sprint 2026): "
        "pembukuan UMKM laundry multi-tenant berbasis AI multimodal Gemini 4 + Deterministic Pricing Engine "
        "+ Supabase RLS."
    ),
)

# Strict CORS allowlist from ALLOWED_ORIGINS (wildcard '*' is explicitly rejected in Settings).
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins_list,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "Accept"],
    expose_headers=["Content-Disposition"],
)


@app.middleware("http")
async def add_security_headers(request: Request, call_next: Any) -> Any:
    """Attach defensive HTTP security headers and prevent caching of sensitive API responses."""
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
        response.headers["Pragma"] = "no-cache"
    return response


@app.exception_handler(Exception)
async def unhandled_exception_handler(_request: Request, exc: Exception) -> JSONResponse:
    """Prevent leaking stack traces, SQL strings, or environment secrets on unexpected errors."""
    logger.error("Unhandled backend exception: %s", type(exc).__name__)
    return JSONResponse(
        status_code=500,
        content={"detail": "Terjadi kesalahan internal pada server. Silakan coba lagi."},
    )


@app.get("/health", tags=["Health"], summary="Cek kesehatan server dan kesiapan konfigurasi")
def health_check() -> dict[str, Any]:
    """Public health probe (never exposes API keys, passwords, or internal secrets)."""
    cfg = get_settings()
    return {
        "status": "ok",
        "service": "catatresik-api",
        "version": "1.0.0",
        "timezone": "Asia/Jakarta",
        "checks": {
            "supabase_configured": cfg.is_supabase_configured,
            "gemini_configured": cfg.is_gemini_configured,
        },
    }


app.include_router(auth.router)
app.include_router(onboarding.router)
app.include_router(ai.router)
app.include_router(transactions.router)
app.include_router(prices.router)
app.include_router(reports.router)
