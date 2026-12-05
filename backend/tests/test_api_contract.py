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
from app.schemas.transactions import (
    TransactionContactUpdateRequest,
    TransactionCreateRequest,
    TransactionLineItem,
)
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
        "/api/v1/transactions/{transaction_id}/contact",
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
    with pytest.raises(ValueError):
        sanitize_wa_number("bukan-nomor")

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


def test_transaction_contact_update_schema_and_endpoint() -> None:
    from types import SimpleNamespace
    from uuid import uuid4

    from app.core.auth import AuthenticatedContext, ShopContext, get_current_shop

    # Schema validation
    assert TransactionContactUpdateRequest(customer_wa="0812-3456-7890").customer_wa == "6281234567890"
    assert TransactionContactUpdateRequest(customer_wa="   ").customer_wa is None
    assert TransactionContactUpdateRequest(customer_wa=None).customer_wa is None
    with pytest.raises(ValueError):
        TransactionContactUpdateRequest(customer_wa="1234")
    with pytest.raises(ValueError):
        TransactionContactUpdateRequest(customer_wa="abc")

    shop_id = str(uuid4())
    income_id = str(uuid4())
    expense_id = str(uuid4())
    other_id = str(uuid4())

    rows: dict[str, dict[str, object]] = {
        income_id: {
            "id": income_id,
            "shop_id": shop_id,
            "receipt_code": "#CR-001",
            "type": "PEMASUKAN",
            "customer_name": "Leni",
            "customer_wa": None,
            "items_json": [{"name": "Cuci Setrika", "qty": 2, "unit": "kg", "unit_price_idr": 7000, "subtotal_idr": 14000}],
            "total_idr": 14000,
            "payment_status": "LUNAS",
            "payment_method": "TUNAI",
            "laundry_status": "DIPROSES",
            "source_type": "SUARA",
            "ai_transcript": None,
            "notes": None,
            "receipt_image_path": None,
            "payment_proof_path": None,
            "created_at": "2026-12-06T00:22:00+07:00",
            "updated_at": "2026-12-06T00:22:00+07:00",
            "completed_at": None,
            "paid_at": "2026-12-06T00:22:00+07:00",
        },
        expense_id: {
            "id": expense_id,
            "shop_id": shop_id,
            "receipt_code": "#CR-002",
            "type": "PENGELUARAN",
            "customer_name": "Toko Sabun",
            "customer_wa": None,
            "items_json": [{"name": "Deterjen", "qty": 1, "unit": "jerigen", "line_total_idr": 50000, "subtotal_idr": 50000}],
            "total_idr": 50000,
            "payment_status": "LUNAS",
            "payment_method": "TUNAI",
            "laundry_status": None,
            "source_type": "MANUAL",
            "ai_transcript": None,
            "notes": None,
            "receipt_image_path": None,
            "payment_proof_path": None,
            "created_at": "2026-12-06T00:25:00+07:00",
            "updated_at": "2026-12-06T00:25:00+07:00",
            "completed_at": None,
            "paid_at": "2026-12-06T00:25:00+07:00",
        },
    }

    class _FakeTable:
        def __init__(self) -> None:
            self._mode = "select"
            self._payload: dict[str, object] = {}
            self._filters: dict[str, str] = {}

        def select(self, _cols: str) -> "_FakeTable":
            self._mode = "select"
            return self

        def update(self, payload: dict[str, object]) -> "_FakeTable":
            self._mode = "update"
            self._payload = payload
            return self

        def eq(self, col: str, val: str) -> "_FakeTable":
            self._filters[col] = val
            return self

        def limit(self, _n: int) -> "_FakeTable":
            return self

        def execute(self) -> SimpleNamespace:
            tx_id = self._filters.get("id", "")
            req_shop = self._filters.get("shop_id", "")
            row = rows.get(tx_id)
            if not row or row["shop_id"] != req_shop:
                return SimpleNamespace(data=[])
            if self._mode == "update":
                row.update(self._payload)
            return SimpleNamespace(data=[dict(row)])

    class _FakeDB:
        def table(self, name: str) -> _FakeTable:
            assert name == "transactions"
            return _FakeTable()

    fake_ctx = ShopContext(
        auth=AuthenticatedContext(
            user_id=str(uuid4()),
            email="owner@laundry.id",
            access_token="fake-jwt",
            db=_FakeDB(),  # type: ignore[arg-type]
        ),
        shop={"id": shop_id, "shop_name": "Laundry Zazed"},
    )

    # Unauthenticated request must fail 401
    unauth = client.patch(f"/api/v1/transactions/{income_id}/contact", json={"customer_wa": "081234567890"})
    assert unauth.status_code == 401

    app.dependency_overrides[get_current_shop] = lambda: fake_ctx
    try:
        # 1. Add WA when previously empty
        add_res = client.patch(
            f"/api/v1/transactions/{income_id}/contact",
            json={"customer_wa": "0812-3456-7890"},
        )
        assert add_res.status_code == 200
        assert add_res.json()["customer_wa"] == "6281234567890"

        # 2. Edit existing WA to a different number
        edit_res = client.patch(
            f"/api/v1/transactions/{income_id}/contact",
            json={"customer_wa": "+62 857 9988 7766"},
        )
        assert edit_res.status_code == 200
        assert edit_res.json()["customer_wa"] == "6285799887766"

        # 3. Clear WA with empty string
        clear_res = client.patch(
            f"/api/v1/transactions/{income_id}/contact",
            json={"customer_wa": ""},
        )
        assert clear_res.status_code == 200
        assert clear_res.json()["customer_wa"] is None

        # 4. Reject invalid WA format
        bad_res = client.patch(
            f"/api/v1/transactions/{income_id}/contact",
            json={"customer_wa": "0812"},
        )
        assert bad_res.status_code == 422

        # 5. Reject missing customer_wa key (prevent accidental wipe)
        empty_body = client.patch(f"/api/v1/transactions/{income_id}/contact", json={})
        assert empty_body.status_code == 422

        # 6. Reject PENGELUARAN transaction
        exp_res = client.patch(
            f"/api/v1/transactions/{expense_id}/contact",
            json={"customer_wa": "081234567890"},
        )
        assert exp_res.status_code == 400

        # 7. Return 404 for unknown/cross-tenant transaction
        missing_res = client.patch(
            f"/api/v1/transactions/{other_id}/contact",
            json={"customer_wa": "081234567890"},
        )
        assert missing_res.status_code == 404
    finally:
        app.dependency_overrides.pop(get_current_shop, None)


def test_transaction_search_has_proof_and_proof_persistence() -> None:
    from types import SimpleNamespace
    from uuid import uuid4

    from app.core.auth import AuthenticatedContext, ShopContext, get_current_shop
    from app.routers.transactions import _apply_or_groups, _build_search_or_clause

    # 1. OpenAPI exposes search & has_proof parameters on GET /api/v1/transactions
    openapi = client.get("/openapi.json").json()
    tx_params = {p["name"] for p in openapi["paths"]["/api/v1/transactions"]["get"]["parameters"]}
    assert "search" in tx_params
    assert "has_proof" in tx_params

    # 2. Search builder sanitizes PostgREST injection metacharacters & LIKE wildcards
    clause = _build_search_or_clause("Leni,id.eq.1,()\"' 50%_off")
    assert clause is not None
    assert "id.eq.1" in clause  # treated strictly as literal ilike text, no extra operator split
    assert "(" not in clause and ")" not in clause
    assert "\\%" in clause and "\\_" in clause

    wa_clause = _build_search_or_clause("081234567890")
    assert wa_clause is not None
    assert "customer_wa.ilike.*81234567890*" in wa_clause

    # 3. Multiple OR groups combine with AND cleanly
    recorded_or: list[str] = []

    class _RecorderQuery:
        def or_(self, expr: str) -> "_RecorderQuery":
            recorded_or.append(expr)
            return self

    _apply_or_groups(_RecorderQuery(), ["a.eq.1,b.eq.2"])
    assert recorded_or[-1] == "a.eq.1,b.eq.2"
    _apply_or_groups(_RecorderQuery(), ["a.eq.1,b.eq.2", "c.eq.3,d.eq.4"])
    assert recorded_or[-1] == "and(or(a.eq.1,b.eq.2),or(c.eq.3,d.eq.4))"

    # 4. POST /api/v1/transactions/{id}/proof uploads JPEG to Storage AND persists column separately
    shop_id = str(uuid4())
    tx_id = str(uuid4())
    tx_row: dict[str, object] = {
        "id": tx_id,
        "shop_id": shop_id,
        "receipt_image_path": None,
        "payment_proof_path": None,
    }
    uploaded_objects: dict[str, bytes] = {}

    class _FakeBucket:
        def upload(self, *, path: str, file: bytes, file_options: dict[str, str]) -> dict[str, str]:
            assert file_options["content-type"] == "image/jpeg"
            uploaded_objects[path] = file
            return {"Key": f"receipts/{path}"}

        def create_signed_url(self, path: str, expires_in: int) -> dict[str, str]:
            assert expires_in == 300
            return {"signedURL": f"https://example.supabase.co/storage/v1/object/sign/receipts/{path}?token=t"}

    class _FakeStorage:
        def from_(self, bucket_id: str) -> _FakeBucket:
            assert bucket_id == "receipts"
            return _FakeBucket()

    class _FakeTxTable:
        def __init__(self) -> None:
            self._mode = "select"
            self._payload: dict[str, object] = {}
            self._filters: dict[str, str] = {}

        def select(self, _cols: str) -> "_FakeTxTable":
            self._mode = "select"
            return self

        def update(self, payload: dict[str, object]) -> "_FakeTxTable":
            self._mode = "update"
            self._payload = payload
            return self

        def eq(self, col: str, val: str) -> "_FakeTxTable":
            self._filters[col] = val
            return self

        def limit(self, _n: int) -> "_FakeTxTable":
            return self

        def execute(self) -> SimpleNamespace:
            if self._filters.get("id") != tx_id or self._filters.get("shop_id") != shop_id:
                return SimpleNamespace(data=[])
            if self._mode == "update":
                tx_row.update(self._payload)
            return SimpleNamespace(data=[dict(tx_row)])

    class _FakeDB:
        storage = _FakeStorage()

        def table(self, name: str) -> _FakeTxTable:
            assert name == "transactions"
            return _FakeTxTable()

    fake_ctx = ShopContext(
        auth=AuthenticatedContext(
            user_id=str(uuid4()),
            email="owner@laundry.id",
            access_token="fake-jwt",
            db=_FakeDB(),  # type: ignore[arg-type]
        ),
        shop={"id": shop_id, "shop_name": "Laundry Zazed"},
    )

    valid_jpeg = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00"

    app.dependency_overrides[get_current_shop] = lambda: fake_ctx
    try:
        res_receipt = client.post(
            f"/api/v1/transactions/{tx_id}/proof",
            files={"file": ("nota.jpg", valid_jpeg, "image/jpeg")},
            data={"kind": "receipt"},
        )
        assert res_receipt.status_code == 201
        receipt_path = f"{shop_id}/{tx_id}_receipt.jpg"
        assert res_receipt.json()["path"] == receipt_path
        assert tx_row["receipt_image_path"] == receipt_path
        assert tx_row["payment_proof_path"] is None

        # Attaching payment proof MUST NOT overwrite receipt_image_path
        res_payment = client.post(
            f"/api/v1/transactions/{tx_id}/proof",
            files={"file": ("qris.jpg", valid_jpeg, "image/jpeg")},
            data={"kind": "payment"},
        )
        assert res_payment.status_code == 201
        payment_path = f"{shop_id}/{tx_id}_payment.jpg"
        assert res_payment.json()["path"] == payment_path
        assert tx_row["receipt_image_path"] == receipt_path
        assert tx_row["payment_proof_path"] == payment_path
        assert receipt_path in uploaded_objects and payment_path in uploaded_objects
    finally:
        app.dependency_overrides.pop(get_current_shop, None)


