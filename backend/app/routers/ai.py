"""Multimodal AI extraction endpoint (Audio & Photo) with deterministic pricing & QRIS matching."""

from __future__ import annotations

import mimetypes
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Literal

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status
from fastapi.concurrency import run_in_threadpool

from app.core.auth import ShopContext, get_current_shop
from app.core.config import Settings, get_settings
from app.core.rate_limit import enforce_ai_rate_limit
from app.core.utils import (
    ALLOWED_AUDIO_MIME_TYPES,
    ALLOWED_IMAGE_MIME_TYPES,
    MAX_UPLOAD_BYTES,
    normalize_mime_type,
    sanitize_wa_number,
    verify_media_magic_bytes,
)
from app.schemas.ai import AIExtractResponse, QrisMatchResult
from app.schemas.transactions import SourceType
from app.services.gemini_service import (
    detect_prompt_injection_signal,
    extract_multimodal_with_gemini,
)
from app.services.pricing_engine import calculate_extraction_pricing
from app.services.qris_matcher import lookup_customer_wa_from_history, match_qris_payment

router = APIRouter(prefix="/api/v1/ai", tags=["AI Extraction"])

_SUPPORTED_EXTRACT_MIMES = ALLOWED_AUDIO_MIME_TYPES | ALLOWED_IMAGE_MIME_TYPES


def _detect_upload_mime(file: UploadFile) -> str:
    mime = normalize_mime_type(file.content_type)
    if mime in _SUPPORTED_EXTRACT_MIMES:
        return mime

    if file.filename:
        guessed, _ = mimetypes.guess_type(file.filename)
        guessed_norm = normalize_mime_type(guessed)
        if guessed_norm in _SUPPORTED_EXTRACT_MIMES:
            return guessed_norm
        lower_name = file.filename.lower()
        if lower_name.endswith(".webm"):
            return "audio/webm"
        if lower_name.endswith(".m4a") or lower_name.endswith(".mp4"):
            return "audio/mp4"
        if lower_name.endswith(".webp"):
            return "image/webp"

    raise HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail="Jenis berkas tidak didukung. Gunakan rekaman suara langsung atau foto nota (JPG/PNG).",
    )


def _resolve_source_type(is_audio: bool, doc_type: str) -> SourceType:
    if is_audio:
        return "SUARA"
    if doc_type == "PENGELUARAN":
        return "FOTO_STRUK"
    if doc_type == "BUKTI_BAYAR":
        return "BUKTI_QRIS"
    return "FOTO_NOTA"


_CATALOG_CACHE_TTL_SECONDS = 60.0
_CATALOG_CACHE_MAX_SHOPS = 128
_catalog_cache_lock = threading.Lock()
_catalog_cache: dict[str, tuple[float, list[dict[str, Any]]]] = {}


def invalidate_catalog_cache(shop_id: str | None = None) -> None:
    """Invalidate cached active price catalog whenever prices are created, updated, or deleted."""
    with _catalog_cache_lock:
        if shop_id is None:
            _catalog_cache.clear()
        else:
            _catalog_cache.pop(shop_id, None)


def _load_active_catalog(shop_ctx: ShopContext) -> list[dict[str, Any]]:
    now_mono = time.monotonic()
    with _catalog_cache_lock:
        cached = _catalog_cache.get(shop_ctx.shop_id)
        if cached is not None and cached[0] > now_mono:
            return [dict(item) for item in cached[1]]

    try:
        prices_res = (
            shop_ctx.db.table("service_prices")
            .select(
                "id, name, category, unit, pricing_type, price_idr, "
                "min_price_idr, max_price_idr, quick_prices, aliases, is_active"
            )
            .eq("shop_id", shop_ctx.shop_id)
            .eq("is_active", True)
            .execute()
        )
        rows = prices_res.data or []
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Gagal memuat daftar harga toko. Silakan coba lagi.",
        ) from exc

    with _catalog_cache_lock:
        if len(_catalog_cache) >= _CATALOG_CACHE_MAX_SHOPS:
            oldest_key = min(_catalog_cache.items(), key=lambda item: item[1][0])[0]
            _catalog_cache.pop(oldest_key, None)
        _catalog_cache[shop_ctx.shop_id] = (time.monotonic() + _CATALOG_CACHE_TTL_SECONDS, [dict(r) for r in rows])
    return rows


def _load_recent_unpaid(shop_ctx: ShopContext) -> list[dict[str, Any]]:
    try:
        unpaid_res = (
            shop_ctx.db.table("transactions")
            .select("id, receipt_code, customer_name, customer_wa, total_idr, created_at")
            .eq("shop_id", shop_ctx.shop_id)
            .eq("type", "PEMASUKAN")
            .eq("payment_status", "BELUM_BAYAR")
            .order("created_at", desc=True)
            .limit(20)
            .execute()
        )
        return unpaid_res.data or []
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Gagal memeriksa daftar tagihan belum bayar. Silakan coba lagi.",
        ) from exc


def _run_extraction_pipeline(
    *,
    raw_bytes: bytes,
    mime_type: str,
    is_audio: bool,
    is_image: bool,
    hint_text: str | None,
    shop_ctx: ShopContext,
    settings: Settings,
) -> AIExtractResponse:
    """Execute blocking DB + Gemini I/O inside FastAPI's worker threadpool (never freezes event loop)."""
    # 1 & 2. Load catalog and (for images) unpaid bills concurrently to cut pre-Gemini latency.
    if is_image:
        with ThreadPoolExecutor(max_workers=2) as pool:
            catalog_future = pool.submit(_load_active_catalog, shop_ctx)
            unpaid_future = pool.submit(_load_recent_unpaid, shop_ctx)
            active_catalog = catalog_future.result()
            unpaid_transactions = unpaid_future.result()
    else:
        active_catalog = _load_active_catalog(shop_ctx)
        unpaid_transactions = []

    # 3. Invoke Gemini Interactions API (store=False, thinking_level='low', bounded timeout & fallback)
    gemini_result = extract_multimodal_with_gemini(
        file_bytes=raw_bytes,
        mime_type=mime_type,
        shop_name=shop_ctx.shop_name,
        catalog=active_catalog,
        unpaid_transactions=unpaid_transactions,
        hint_text=hint_text,
        settings=settings,
    )
    extracted = gemini_result.output

    # 4. Run 100% deterministic Python pricing engine (AI NEVER calculates final totals)
    pricing = calculate_extraction_pricing(extracted, active_catalog)

    # 5. Smart QRIS Auto-Matcher for payment proofs (anti double revenue)
    qris_match: QrisMatchResult | None = None
    if extracted.doc_type == "BUKTI_BAYAR":
        qris_match = match_qris_payment(
            amount_idr=extracted.written_total_idr,
            sender_name=extracted.customer_name,
            unpaid_transactions=unpaid_transactions,
            ai_suggested_tx_id=extracted.matched_unpaid_transaction_id,
            ai_confidence=extracted.match_confidence,
            payment_method=extracted.payment_method or "QRIS",
        )

    # 6. Resolve customer WhatsApp number (extracted from note OR history lookup)
    customer_wa: str | None = None
    customer_wa_source: Literal["extracted", "history_lookup", "none"] = "none"

    if extracted.customer_wa:
        try:
            sanitized = sanitize_wa_number(extracted.customer_wa)
            if sanitized:
                customer_wa = sanitized
                customer_wa_source = "extracted"
        except ValueError:
            customer_wa = None

    if customer_wa is None and extracted.doc_type == "ORDER_LAUNDRY" and extracted.customer_name:
        looked_up = lookup_customer_wa_from_history(
            shop_ctx.db, shop_ctx.shop_id, extracted.customer_name
        )
        if looked_up:
            customer_wa = looked_up
            customer_wa_source = "history_lookup"
    elif (
        customer_wa is None
        and qris_match is not None
        and qris_match.best_match is not None
        and qris_match.best_match.customer_wa
    ):
        customer_wa = qris_match.best_match.customer_wa
        customer_wa_source = "history_lookup"

    source_type = _resolve_source_type(is_audio=is_audio, doc_type=extracted.doc_type)

    warnings = list(pricing.warnings)
    if detect_prompt_injection_signal(
        hint_text,
        extracted.transcript_or_summary,
        extracted.customer_name,
        extracted.warning_note,
        *(item.raw_label for item in extracted.items),
        *(exp.name for exp in extracted.expense_items),
    ):
        injection_warn = (
            "Catatan ini memuat teks yang tidak biasa; "
            "mohon periksa ulang seluruh rincian dan nominal sebelum menyimpan."
        )
        if injection_warn not in warnings:
            warnings.insert(0, injection_warn)

    return AIExtractResponse(
        doc_type=extracted.doc_type,
        source_type=source_type,
        transcript_or_summary=extracted.transcript_or_summary.strip(),
        customer_name=extracted.customer_name.strip() if extracted.customer_name else None,
        customer_wa=customer_wa,
        customer_wa_source=customer_wa_source,
        pricing=pricing,
        qris_match=qris_match,
        warnings=warnings,
        model_used=gemini_result.model_used,
        latency_ms=gemini_result.latency_ms,
        raw_ai_json=gemini_result.raw_json,
    )


@router.post(
    "/extract",
    response_model=AIExtractResponse,
    summary="Ekstrak suara atau foto nota/struk/QRIS dengan Gemini 4 + Deterministic Pricing Engine",
)
async def extract_from_media(
    file: UploadFile = File(..., description="File rekaman suara atau foto nota/struk/QRIS (maks 4 MB)"),
    hint_text: str | None = Form(default=None, max_length=300),
    shop_ctx: ShopContext = Depends(get_current_shop),
    settings: Settings = Depends(get_settings),
) -> AIExtractResponse:
    """Run multimodal AI extraction off the event loop followed by deterministic pricing & QRIS matching."""
    enforce_ai_rate_limit(shop_ctx.auth.user_id)

    mime_type = _detect_upload_mime(file)
    is_audio = mime_type in ALLOWED_AUDIO_MIME_TYPES
    is_image = mime_type in ALLOWED_IMAGE_MIME_TYPES

    raw_bytes = await file.read(MAX_UPLOAD_BYTES + 1)
    if not raw_bytes:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Foto atau rekaman suara kosong. Silakan ulangi.",
        )
    if len(raw_bytes) > MAX_UPLOAD_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Ukuran foto atau rekaman terlalu besar (maksimal 4 MB). Coba ulangi dengan ukuran lebih kecil.",
        )
    if not verify_media_magic_bytes(raw_bytes, mime_type):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Foto atau rekaman tidak dapat dibaca. Pastikan berkas tidak rusak lalu coba lagi.",
        )

    return await run_in_threadpool(
        _run_extraction_pipeline,
        raw_bytes=raw_bytes,
        mime_type=mime_type,
        is_audio=is_audio,
        is_image=is_image,
        hint_text=hint_text,
        shop_ctx=shop_ctx,
        settings=settings,
    )

