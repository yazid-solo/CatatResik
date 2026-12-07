"""CatatResik FastAPI Application Entrypoint (Local Uvicorn & Vercel Python Functions)."""

from __future__ import annotations

import logging
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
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
    expose_headers=["Content-Disposition", "Retry-After"],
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


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(
    _request: Request,
    exc: RequestValidationError,
) -> JSONResponse:
    """Return user-friendly Indonesian validation messages without leaking schema internals."""
    detail = "Data yang dimasukkan belum sesuai. Mohon periksa kembali isian Anda."
    errors = exc.errors()
    if errors:
        first = errors[0]
        err_type = str(first.get("type") or "")
        loc = first.get("loc") or ()
        raw_msg = str(first.get("msg") or "").strip()

        if err_type == "value_error" and raw_msg:
            cleaned = raw_msg.split(",", 1)[1].strip() if raw_msg.lower().startswith("value error,") else raw_msg
            if cleaned:
                detail = cleaned
        elif err_type == "string_too_short" and "password" in loc:
            detail = "Kata sandi minimal 6 karakter."
        elif err_type == "missing":
            detail = "Mohon lengkapi seluruh kolom yang wajib diisi."

    return JSONResponse(status_code=422, content={"detail": detail})


@app.exception_handler(Exception)
async def unhandled_exception_handler(_request: Request, exc: Exception) -> JSONResponse:
    """Prevent leaking stack traces, SQL strings, or environment secrets on unexpected errors."""
    logger.error("Unhandled backend exception: %s", type(exc).__name__)
    return JSONResponse(
        status_code=500,
        content={"detail": "Terjadi gangguan sementara. Silakan coba lagi beberapa saat lagi."},
    )


@app.get("/", include_in_schema=False)
def root_probe() -> dict[str, str]:
    """Friendly root endpoint so opening the Vercel Backend URL directly shows active status."""
    return {
        "service": "catatresik-api",
        "status": "ok",
        "health": "/health",
        "docs": "/docs",
    }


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
