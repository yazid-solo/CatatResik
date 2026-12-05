"""Contract, security, schema, and OpenAPI verification tests for CatatResik FastAPI app."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from google.genai.interactions import CreateModelInteraction

from app.core.config import Settings, get_settings
from app.core.rate_limit import SlidingWindowRateLimiter
from app.core.utils import (
    build_storage_object_path,
    format_receipt_code,
    normalize_mime_type,
    normalize_receipt_code,
    sanitize_wa_number,
)
from app.main import app
from app.schemas.ai import GeminiExtractionOutput
from app.schemas.shop import EmailRegisterRequest, ServicePriceCreate
from app.schemas.transactions import TransactionCreateRequest, TransactionLineItem
from app.services.gemini_service import _build_attempt_plan, _is_retryable_gemini_error
from app.services.onboarding_service import GENERIC_LAUNDRY_PRESET

client = TestClient(app)


def test_health_endpoint_ok_without_leaking_secrets() -> None:
    response = client.get("/health")
    assert response.status_code == 200
    payload = response.json()
    assert payload["status"] == "ok"
    assert payload["service"] == "catatresik-api"
    assert "checks" in payload
    body_text = response.text.lower()
    assert "password" not in body_text
    assert "aiza" not in body_text
    assert "service_role" not in body_text


def test_docs_and_openapi_expose_all_required_v1_endpoints() -> None:
    docs_res = client.get("/docs")
    assert docs_res.status_code == 200

    openapi_res = client.get("/openapi.json")
    assert openapi_res.status_code == 200
    paths = openapi_res.json()["paths"]

    expected_paths = {
        "/health",
        "/api/v1/auth/register",
        "/api/v1/auth/login",
        "/api/v1/auth/google/url",
        "/api/v1/auth/google/exchange",
        "/api/v1/auth/refresh",
        "/api/v1/auth/me",
        "/api/v1/shops/setup",
        "/api/v1/shops/me",
        "/api/v1/ai/extract",
        "/api/v1/transactions",
        "/api/v1/transactions/proofs/upload",
        "/api/v1/transactions/{transaction_id}",
        "/api/v1/transactions/{transaction_id}/pay",
        "/api/v1/transactions/{transaction_id}/status",
        "/api/v1/transactions/{transaction_id}/proof",
        "/api/v1/transactions/{transaction_id}/proof/{kind}/signed-url",
        "/api/v1/prices",
        "/api/v1/prices/{price_id}",
        "/api/v1/reports/summary",
    }
    missing = expected_paths - set(paths.keys())
    assert not missing, f"Missing OpenAPI endpoints: {missing}"
    assert "/api/v1/auth/demo" not in paths
    assert "/api/v1/auth/demo/reset" not in paths


def test_protected_endpoints_require_bearer_token() -> None:
    protected_calls = [
        ("GET", "/api/v1/auth/me"),
        ("GET", "/api/v1/shops/me"),
        ("GET", "/api/v1/transactions"),
        ("GET", "/api/v1/prices"),
        ("GET", "/api/v1/reports/summary"),
    ]
    for method, path in protected_calls:
        res = client.request(method, path)
        assert res.status_code == 401, f"{method} {path} expected 401, got {res.status_code}"


def test_settings_rejects_wildcard_cors() -> None:
    with pytest.raises(ValueError, match="wildcard"):
        Settings(allowed_origins="*")

    with pytest.raises(ValueError, match="wildcard"):
        Settings(allowed_origins="http://localhost:3000, *")


def test_sliding_window_rate_limiter() -> None:
    limiter = SlidingWindowRateLimiter(max_requests=2, window_seconds=60)
    assert limiter.check_and_record("user-1") == (True, 0)
    assert limiter.check_and_record("user-1") == (True, 0)
    allowed, retry_after = limiter.check_and_record("user-1")
    assert allowed is False
    assert retry_after >= 1
    # Different user has independent quota
    assert limiter.check_and_record("user-2") == (True, 0)


def test_whatsapp_receipt_and_storage_path_helpers() -> None:
    assert sanitize_wa_number("0812-3456-7890") == "6281234567890"
    assert sanitize_wa_number("+62 812 3456 7890") == "6281234567890"
    assert sanitize_wa_number("81234567890") == "6281234567890"
    assert sanitize_wa_number("   ") is None
    with pytest.raises(ValueError):
        sanitize_wa_number("12345")

    assert format_receipt_code(1) == "#CR-001"
    assert normalize_receipt_code("##CR-007") == "#CR-007"
    assert (
        build_storage_object_path("shop-1", "tx-1", "receipt", "image/jpeg")
        == "shop-1/tx-1_receipt.jpg"
    )
    assert (
        build_storage_object_path("shop-1", "tx-1", "payment", "image/png")
        == "shop-1/tx-1_payment.png"
    )


def test_generic_onboarding_preset_excludes_wf_express_local_codes() -> None:
    assert len(GENERIC_LAUNDRY_PRESET) == 6
    for preset in GENERIC_LAUNDRY_PRESET:
        validated = ServicePriceCreate.model_validate(preset)
        combined = " ".join([validated.name.lower(), *validated.aliases])
        assert "r1" not in combined.split()
        assert "r2" not in combined.split()
        assert "express subuh" not in combined


def test_gemini_interactions_request_schema_validates_without_deprecated_params() -> None:
    req = CreateModelInteraction.model_validate(
        {
            "model": "gemini-4-hydrogen",
            "input": [
                {"type": "text", "text": "Ekstrak order"},
                {"type": "audio", "data": "AAAA", "mime_type": "audio/webm"},
            ],
            "system_instruction": "Test instruction",
            "store": False,
            "generation_config": {"thinking_level": "low"},
            "response_format": {
                "type": "text",
                "mime_type": "application/json",
                "schema": GeminiExtractionOutput.model_json_schema(),
            },
        }
    )
    dumped = req.model_dump(by_alias=True, exclude_none=True)
    assert dumped["store"] is False
    assert dumped["generation_config"] == {"thinking_level": "low"}
    assert "temperature" not in dumped["generation_config"]
    assert "top_p" not in dumped["generation_config"]
    assert "top_k" not in dumped["generation_config"]
    assert dumped["response_format"]["mime_type"] == "application/json"
    assert "schema" in dumped["response_format"]


def test_gemini_fallback_plan_and_retryable_error_detection() -> None:
    cfg = Settings(
        gemini_api_key="primary-key",
        gemini_api_key_fallback="fallback-key",
        gemini_model="gemini-4-hydrogen",
        gemini_fallback_model="gemini-3.5-flash-lite",
    )
    plan = _build_attempt_plan(cfg)
    assert plan == [
        ("primary-key", "gemini-4-hydrogen"),
        ("fallback-key", "gemini-4-hydrogen"),
        ("primary-key", "gemini-3.5-flash-lite"),
        ("fallback-key", "gemini-3.5-flash-lite"),
    ]

    assert _is_retryable_gemini_error(RuntimeError("HTTP 429 RESOURCE_EXHAUSTED")) is True
    assert _is_retryable_gemini_error(RuntimeError("HTTP 503 UNAVAILABLE")) is True
    assert _is_retryable_gemini_error(RuntimeError("HTTP 400 INVALID_ARGUMENT")) is False


def test_audio_mime_normalization_for_android_and_ios_mediarecorder() -> None:
    assert normalize_mime_type("audio/webm;codecs=opus") == "audio/webm"
    assert normalize_mime_type("audio/mp4;codecs=mp4a.40.2") == "audio/mp4"
    assert normalize_mime_type("image/jpg") == "image/jpeg"


def test_transaction_create_invariants_and_report_periods() -> None:
    from datetime import date

    from app.routers.reports import resolve_report_date_range

    # PENGELUARAN forces laundry_status=None, payment_status=LUNAS, payment_method=TUNAI by default
    exp_req = TransactionCreateRequest(
        type="PENGELUARAN",
        items=[TransactionLineItem(name="Pewangi", qty=2, unit="jerigen", line_total_idr=70000)],
        source_type="SUARA",
    )
    assert exp_req.laundry_status is None
    assert exp_req.payment_status == "LUNAS"
    assert exp_req.payment_method == "TUNAI"

    # PEMASUKAN + LUNAS without payment_method must fail validation (mirrors DB CHECK constraint)
    with pytest.raises(ValueError, match="payment_method"):
        TransactionCreateRequest(
            type="PEMASUKAN",
            items=[TransactionLineItem(name="One day (R1)", qty=2, unit="kg", unit_price_idr=8000)],
            payment_status="LUNAS",
            payment_method=None,
        )

    # Reports summary exposes daily, weekly, monthly, all + optional month=YYYY-MM
    openapi = client.get("/openapi.json").json()
    params = openapi["paths"]["/api/v1/reports/summary"]["get"]["parameters"]
    period_param = next(p for p in params if p["name"] == "period")
    month_param = next(p for p in params if p["name"] == "month")
    schema_ref = period_param["schema"]
    assert schema_ref.get("enum") == ["daily", "weekly", "monthly", "all"]
    assert month_param["required"] is False

    assert resolve_report_date_range("all", date(2026, 12, 6)) == (None, date(2026, 12, 6))
    assert resolve_report_date_range("daily", date(2026, 12, 5)) == (date(2026, 12, 5), date(2026, 12, 5))
    assert resolve_report_date_range("weekly", date(2026, 12, 5)) == (date(2026, 11, 29), date(2026, 12, 5))
    assert resolve_report_date_range("monthly", date(2026, 12, 5)) == (date(2026, 12, 1), date(2026, 12, 5))
    assert resolve_report_date_range("monthly", date(2026, 12, 5), month="2026-12") == (
        date(2026, 12, 1),
        date(2026, 12, 5),
    )
    # Previous month & leap-year February boundaries
    assert resolve_report_date_range("monthly", date(2026, 12, 5), month="2026-11") == (
        date(2026, 11, 1),
        date(2026, 11, 30),
    )
    assert resolve_report_date_range("monthly", date(2026, 12, 5), month="2026-02") == (
        date(2026, 2, 1),
        date(2026, 2, 28),
    )
    assert resolve_report_date_range("monthly", date(2026, 12, 5), month="2024-02") == (
        date(2024, 2, 1),
        date(2024, 2, 29),
    )
    with pytest.raises(ValueError, match="melebihi bulan berjalan"):
        resolve_report_date_range("monthly", date(2026, 12, 5), month="2027-01")


def test_email_register_schema_validation() -> None:
    req = EmailRegisterRequest(
        shop_name="  Laundry Bersih Jogja  ",
        email="  Owner@LaundryJogja.id  ",
        password="password123",
        wa_number="0812-3456-7890",
    )
    assert req.shop_name == "Laundry Bersih Jogja"
    assert req.email == "owner@laundryjogja.id"
    assert req.wa_number == "6281234567890"

    with pytest.raises(ValueError, match="email"):
        EmailRegisterRequest(shop_name="Laundry", email="bukan-email", password="password123")

    with pytest.raises(ValueError):
        EmailRegisterRequest(shop_name="Laundry", email="owner@laundryjogja.id", password="123")


def test_google_oauth_pkce_url_generation_and_open_redirect_protection() -> None:
    test_settings = Settings(
        supabase_url="https://projectref.supabase.co",
        supabase_publishable_key="sb_publishable_test_key",
        allowed_origins="http://localhost:3000,https://catatresik.vercel.app",
    )
    app.dependency_overrides[get_settings] = lambda: test_settings
    try:
        # 1. Default redirect_to uses ALLOWED_ORIGINS[0]/auth/callback + generates PKCE s256 challenge
        ok_res = client.post("/api/v1/auth/google/url", json={})
        assert ok_res.status_code == 200
        body = ok_res.json()
        assert body["provider"] == "google"
        assert body["redirect_to"] == "http://localhost:3000/auth/callback"
        assert "provider=google" in body["url"]
        assert "code_challenge_method=s256" in body["url"]
        assert len(body["code_verifier"]) >= 43

        # 2. Explicitly allowed production origin succeeds
        prod_res = client.post(
            "/api/v1/auth/google/url",
            json={"redirect_to": "https://catatresik.vercel.app/auth/callback"},
        )
        assert prod_res.status_code == 200
        assert prod_res.json()["redirect_to"] == "https://catatresik.vercel.app/auth/callback"

        # 3. Disallowed external origin is blocked (anti open-redirect)
        evil_res = client.post(
            "/api/v1/auth/google/url",
            json={"redirect_to": "https://untrusted.invalid/steal"},
        )
        assert evil_res.status_code == 400
    finally:
        app.dependency_overrides.pop(get_settings, None)


