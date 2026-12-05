"""Regression tests for Backend performance, non-blocking event loop, timeouts, and auth resilience."""

from __future__ import annotations

import asyncio
import base64
import json
import time
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import httpx
import pytest
from fastapi import HTTPException
from fastapi.security import HTTPAuthorizationCredentials
from supabase_auth.errors import AuthApiError, AuthRetryableError

from app.core.auth import (
    _is_transient_auth_error,
    clear_auth_caches,
    get_current_user,
)
from app.core.config import Settings
from app.routers.transactions import _next_receipt_sequence
from app.services.gemini_service import (
    _clear_gemini_routing_state,
    _is_retryable_gemini_error,
    _mark_pair_cooldown,
    _prioritize_attempt_plan,
    extract_multimodal_with_gemini,
)


def _make_fake_jwt(exp: int) -> str:
    header = base64.urlsafe_b64encode(json.dumps({"alg": "HS256"}).encode()).decode().rstrip("=")
    payload = base64.urlsafe_b64encode(json.dumps({"sub": "u-1", "exp": exp}).encode()).decode().rstrip("=")
    return f"{header}.{payload}.sig"


def test_transient_auth_errors_return_503_not_401() -> None:
    """Transient Supabase network/timeout errors must return 503 so users are not logged out."""
    assert _is_transient_auth_error(httpx.ReadTimeout("timeout")) is True
    assert _is_transient_auth_error(httpx.ConnectError("dns fail")) is True
    assert _is_transient_auth_error(AuthRetryableError("retryable", 503)) is True
    assert _is_transient_auth_error(AuthApiError("upstream 503", 503, None)) is True
    assert _is_transient_auth_error(AuthApiError("invalid jwt", 401, None)) is False

    clear_auth_caches()
    test_settings = Settings(
        supabase_url="https://example.supabase.co",
        supabase_publishable_key="sb_publishable_test",
    )
    fake_auth_client = MagicMock()
    fake_auth_client.auth.get_user.side_effect = httpx.ReadTimeout("slow network")

    creds = HTTPAuthorizationCredentials(scheme="Bearer", credentials=_make_fake_jwt(int(time.time()) + 3600))
    with patch("app.core.auth._get_shared_auth_client", return_value=fake_auth_client):
        with pytest.raises(HTTPException) as exc_info:
            get_current_user(credentials=creds, settings=test_settings)
    assert exc_info.value.status_code == 503


def test_auth_cache_deduplicates_get_user_for_same_valid_token() -> None:
    """Repeated requests with the same verified JWT reuse the short-TTL cache."""
    clear_auth_caches()
    test_settings = Settings(
        supabase_url="https://example.supabase.co",
        supabase_publishable_key="sb_publishable_test",
    )
    fake_auth_client = MagicMock()
    fake_auth_client.auth.get_user.return_value = SimpleNamespace(
        user=SimpleNamespace(id="user-123", email="wfexpress@gmail.com")
    )
    fake_user_db = MagicMock()

    token = _make_fake_jwt(int(time.time()) + 3600)
    creds = HTTPAuthorizationCredentials(scheme="Bearer", credentials=token)

    with (
        patch("app.core.auth._get_shared_auth_client", return_value=fake_auth_client),
        patch("app.core.auth.create_user_supabase_client", return_value=fake_user_db) as mock_user_client,
    ):
        ctx1 = get_current_user(credentials=creds, settings=test_settings)
        ctx2 = get_current_user(credentials=creds, settings=test_settings)

    assert ctx1.user_id == "user-123"
    assert ctx2.user_id == "user-123"
    assert fake_auth_client.auth.get_user.call_count == 1
    assert mock_user_client.call_count == 1
    clear_auth_caches()


def test_gemini_passes_finite_timeout_and_returns_504_on_timeout() -> None:
    """Gemini client must enforce a finite timeout and convert timeouts into HTTP 504."""
    assert _is_retryable_gemini_error(httpx.ReadTimeout("timed out")) is True
    assert _is_retryable_gemini_error(TimeoutError("deadline")) is True

    test_settings = Settings(
        gemini_api_key="AQ.test-key",
        gemini_api_key_fallback="",
        gemini_model="gemini-4-hydrogen",
        gemini_fallback_model="",
    )
    fake_client = MagicMock()
    captured_timeouts: list[float | None] = []

    def _timeout_create(**kwargs):
        captured_timeouts.append(kwargs.get("timeout"))
        raise httpx.ReadTimeout("simulated gemini timeout")

    fake_client.interactions.create.side_effect = _timeout_create

    # Valid minimal JPEG magic bytes
    jpeg_bytes = b"\xff\xd8\xff\xe0" + b"\x00" * 32

    with patch("app.services.gemini_service._get_gemini_client", return_value=fake_client):
        with pytest.raises(HTTPException) as exc_info:
            extract_multimodal_with_gemini(
                file_bytes=jpeg_bytes,
                mime_type="image/jpeg",
                shop_name="Laundry WF Express",
                catalog=[],
                settings=test_settings,
            )

    assert exc_info.value.status_code == 504
    assert len(captured_timeouts) == 1
    assert captured_timeouts[0] is not None and 0 < captured_timeouts[0] <= 9.5


def test_gemini_timeout_jumps_straight_to_fast_fallback_model() -> None:
    """When primary model times out, skip remaining keys on congested primary and use fast fallback."""
    _clear_gemini_routing_state()
    test_settings = Settings(
        gemini_api_key="AQ.key-1",
        gemini_api_key_fallback="AQ.key-2",
        gemini_model="gemini-4-hydrogen",
        gemini_fallback_model="gemini-3.5-flash-lite",
    )

    called_models: list[str] = []
    valid_json = json.dumps(
        {
            "doc_type": "ORDER_LAUNDRY",
            "transcript_or_summary": "Bu Sari R1 2 kilo",
            "customer_name": "Bu Sari",
            "items": [{"raw_label": "R1", "qty": 2, "unit": "kg"}],
            "expense_items": [],
        }
    )

    def _fake_create(**kwargs: object) -> SimpleNamespace:
        model = str(kwargs["model"])
        called_models.append(model)
        if model == "gemini-4-hydrogen":
            raise httpx.ReadTimeout("primary congested")
        return SimpleNamespace(output_text=valid_json)

    fake_client = MagicMock()
    fake_client.interactions.create.side_effect = _fake_create
    jpeg_bytes = b"\xff\xd8\xff\xe0" + b"\x00" * 32

    with patch("app.services.gemini_service._get_gemini_client", return_value=fake_client):
        result = extract_multimodal_with_gemini(
            file_bytes=jpeg_bytes,
            mime_type="image/jpeg",
            shop_name="Laundry WF Express",
            catalog=[],
            settings=test_settings,
        )

    assert result.model_used == "gemini-3.5-flash-lite"
    # Must try primary only once, then immediately switch to fast fallback (never waste time on 2nd primary key).
    assert called_models == ["gemini-4-hydrogen", "gemini-3.5-flash-lite"]
    _clear_gemini_routing_state()


def test_gemini_round_robin_and_cooldown_prioritization() -> None:
    """Round-robin spreads load across keys and cooled-down pairs are deprioritized."""
    _clear_gemini_routing_state()
    base = [
        ("k1", "gemini-4-hydrogen"),
        ("k2", "gemini-4-hydrogen"),
        ("k1", "gemini-3.5-flash-lite"),
        ("k2", "gemini-3.5-flash-lite"),
    ]
    first = _prioritize_attempt_plan(base)
    second = _prioritize_attempt_plan(base)
    assert first[0] == ("k1", "gemini-4-hydrogen")
    assert second[0] == ("k2", "gemini-4-hydrogen")

    # Mark (k1, primary) in cooldown -> must be pushed behind healthy pairs
    _mark_pair_cooldown("k1", "gemini-4-hydrogen", seconds=30.0)
    third = _prioritize_attempt_plan(base)
    assert third[0] == ("k2", "gemini-4-hydrogen")
    assert third[-1] == ("k1", "gemini-4-hydrogen")
    _clear_gemini_routing_state()


def test_next_receipt_sequence_uses_bounded_ordered_query() -> None:
    """_next_receipt_sequence must query only recent rows via order+limit, never full-table scan."""
    mock_chain = MagicMock()
    mock_chain.select.return_value = mock_chain
    mock_chain.eq.return_value = mock_chain
    mock_chain.order.return_value = mock_chain
    mock_chain.limit.return_value = mock_chain
    mock_chain.execute.return_value = SimpleNamespace(
        data=[{"receipt_code": "#CR-012"}, {"receipt_code": "#CR-011"}]
    )

    mock_db = MagicMock()
    mock_db.table.return_value = mock_chain
    fake_shop_ctx = SimpleNamespace(shop_id="shop-1", db=mock_db)

    next_seq = _next_receipt_sequence(fake_shop_ctx)  # type: ignore[arg-type]

    assert next_seq == 13
    mock_chain.order.assert_called_once_with("created_at", desc=True)
    mock_chain.limit.assert_called_once_with(25)


def test_ai_extract_does_not_block_asyncio_event_loop() -> None:
    """Slow POST /api/v1/ai/extract must NOT freeze FastAPI's asyncio event loop for /health."""
    from app.core.auth import AuthenticatedContext, ShopContext, get_current_shop
    from app.main import app
    from app.schemas.ai import AIExtractResponse, PricingResult

    fake_shop_ctx = ShopContext(
        auth=AuthenticatedContext(
            user_id="user-perf-1",
            email="wfexpress@gmail.com",
            access_token="tok",
            db=MagicMock(),
        ),
        shop={"id": "53f7014c-0edd-449e-89f3-d71b9dd28050", "shop_name": "Laundry WF Express"},
    )

    def _slow_pipeline(**_kwargs: object) -> AIExtractResponse:
        time.sleep(0.35)
        return AIExtractResponse(
            doc_type="ORDER_LAUNDRY",
            source_type="FOTO_NOTA",
            transcript_or_summary="test",
            customer_name=None,
            customer_wa=None,
            customer_wa_source="none",
            pricing=PricingResult(
                transaction_type="PEMASUKAN",
                items=[],
                expense_items=[],
                calculated_total_idr=0,
                has_unpriced_items=False,
                written_total_idr=None,
                discrepancy=None,
                payment_status="BELUM_BAYAR",
                payment_method=None,
                warnings=[],
            ),
            qris_match=None,
            warnings=[],
            model_used="gemini-4-hydrogen",
            latency_ms=350,
            raw_ai_json={},
        )

    async def _probe() -> tuple[int, int, float]:
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            jpeg_bytes = b"\xff\xd8\xff\xe0" + b"\x00" * 32
            extract_task = asyncio.create_task(
                client.post(
                    "/api/v1/ai/extract",
                    files={"file": ("nota.jpg", jpeg_bytes, "image/jpeg")},
                )
            )
            await asyncio.sleep(0.05)
            t0 = time.perf_counter()
            health_res = await client.get("/health")
            health_elapsed = time.perf_counter() - t0
            extract_res = await extract_task
            return extract_res.status_code, health_res.status_code, health_elapsed

    app.dependency_overrides[get_current_shop] = lambda: fake_shop_ctx
    try:
        with patch("app.routers.ai._run_extraction_pipeline", side_effect=_slow_pipeline):
            extract_status, health_status, health_elapsed = asyncio.run(_probe())
    finally:
        app.dependency_overrides.pop(get_current_shop, None)

    assert extract_status == 200
    assert health_status == 200
    # If extract_from_media blocked the event loop, /health would wait >= 0.30s.
    assert health_elapsed < 0.20


def test_gemini_uses_high_resolution_for_small_text_images_with_400_fallback() -> None:
    """Images must pass resolution='high' for tiny receipt OCR and fall back cleanly if rejected."""
    _clear_gemini_routing_state()
    test_settings = Settings(
        gemini_api_key="AQ.test-key",
        gemini_api_key_fallback="",
        gemini_model="gemini-4-hydrogen",
        gemini_fallback_model="",
    )
    seen_media_blocks: list[dict[str, object]] = []
    seen_instructions: list[str] = []
    valid_json = json.dumps(
        {
            "doc_type": "ORDER_LAUNDRY",
            "transcript_or_summary": "Nota kecil 3,5 kg R1",
            "customer_name": "Bu Ani",
            "items": [{"raw_label": "R1", "qty": 3.5, "unit": "kg"}],
            "expense_items": [],
        }
    )

    def _fake_create(**kwargs: object) -> SimpleNamespace:
        inputs = kwargs["input"]
        assert isinstance(inputs, list)
        media = dict(inputs[1])
        seen_media_blocks.append(media)
        seen_instructions.append(str(kwargs.get("system_instruction", "")))
        if len(seen_media_blocks) == 1:
            raise ValueError("400 INVALID_ARGUMENT: unsupported field resolution")
        return SimpleNamespace(output_text=valid_json)

    fake_client = MagicMock()
    fake_client.interactions.create.side_effect = _fake_create
    jpeg_bytes = b"\xff\xd8\xff\xe0" + b"\x00" * 32

    with patch("app.services.gemini_service._get_gemini_client", return_value=fake_client):
        result = extract_multimodal_with_gemini(
            file_bytes=jpeg_bytes,
            mime_type="image/jpeg",
            shop_name="Laundry WF Express",
            catalog=[],
            settings=test_settings,
        )

    assert result.output.customer_name == "Bu Ani"
    assert seen_media_blocks[0].get("resolution") == "high"
    assert "resolution" not in seen_media_blocks[1]
    assert "TULISAN KECIL" in seen_instructions[0]
    _clear_gemini_routing_state()


def test_gemini_audio_includes_noisy_background_speaker_isolation_rules() -> None:
    """Audio extraction must instruct Gemini to isolate foreground speaker from noisy background chatter."""
    _clear_gemini_routing_state()
    test_settings = Settings(
        gemini_api_key="AQ.test-key",
        gemini_api_key_fallback="",
        gemini_model="gemini-4-hydrogen",
        gemini_fallback_model="",
    )
    captured: dict[str, object] = {}
    valid_json = json.dumps(
        {
            "doc_type": "ORDER_LAUNDRY",
            "transcript_or_summary": "Mas Andi 2 kilo R1",
            "customer_name": "Mas Andi",
            "items": [{"raw_label": "R1", "qty": 2, "unit": "kg"}],
            "expense_items": [],
        }
    )

    def _fake_create(**kwargs: object) -> SimpleNamespace:
        captured["input"] = kwargs["input"]
        captured["system_instruction"] = kwargs["system_instruction"]
        return SimpleNamespace(output_text=valid_json)

    fake_client = MagicMock()
    fake_client.interactions.create.side_effect = _fake_create
    webm_bytes = b"\x1a\x45\xdf\xa3" + b"\x00" * 32

    with patch("app.services.gemini_service._get_gemini_client", return_value=fake_client):
        result = extract_multimodal_with_gemini(
            file_bytes=webm_bytes,
            mime_type="audio/webm",
            shop_name="Laundry WF Express",
            catalog=[],
            settings=test_settings,
        )

    assert result.output.customer_name == "Mas Andi"
    inputs = captured["input"]
    assert isinstance(inputs, list)
    assert inputs[1]["type"] == "audio"
    assert "resolution" not in inputs[1]
    instruction = str(captured["system_instruction"])
    assert "RUANG KASIR BERISIK" in instruction
    assert "pembicara utama" in instruction
    _clear_gemini_routing_state()
