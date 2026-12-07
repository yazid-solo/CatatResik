"""Transaction ledger CRUD, payment settlement, laundry status, and private storage proofs."""

from __future__ import annotations

import logging
import mimetypes
import re
from datetime import date, datetime, time, timedelta
from typing import Any
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile, status
from fastapi.concurrency import run_in_threadpool

from app.core.auth import ShopContext, get_current_shop
from app.core.utils import (
    ALLOWED_IMAGE_MIME_TYPES,
    MAX_UPLOAD_BYTES,
    RECEIPTS_BUCKET,
    SIGNED_URL_EXPIRES_IN_SECONDS,
    WIB,
    build_storage_object_path,
    escape_postgrest_like,
    format_receipt_code,
    normalize_mime_type,
    normalize_receipt_code,
    now_utc,
    parse_receipt_sequence,
    verify_media_magic_bytes,
)
from app.schemas.transactions import (
    LaundryStatus,
    PaymentStatus,
    ProofKind,
    SignedUrlResponse,
    StorageUploadResponse,
    TransactionContactUpdateRequest,
    TransactionCreateRequest,
    TransactionListResponse,
    TransactionPayRequest,
    TransactionResponse,
    TransactionStatusUpdateRequest,
    TransactionType,
)
from app.services.pricing_engine import recalculate_transaction_items

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/v1/transactions", tags=["Transactions & Proofs"])

_TX_SELECT_COLUMNS = (
    "id, shop_id, receipt_code, type, customer_name, customer_wa, items_json, "
    "total_idr, payment_status, payment_method, laundry_status, source_type, "
    "ai_transcript, notes, receipt_image_path, payment_proof_path, "
    "created_at, updated_at, completed_at, paid_at"
)


def _parse_iso_datetime(value: Any) -> datetime | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value
    raw = str(value).strip()
    if raw.endswith("Z"):
        raw = f"{raw[:-1]}+00:00"
    return datetime.fromisoformat(raw)


def _enrich_transaction(row: dict[str, Any], reference_now: datetime | None = None) -> TransactionResponse:
    now_dt = reference_now or now_utc()
    days_since_completed: int | None = None
    is_stale_unpicked = False

    if row.get("laundry_status") == "SELESAI":
        ref_dt = _parse_iso_datetime(row.get("completed_at")) or _parse_iso_datetime(row.get("created_at"))
        if ref_dt is not None:
            elapsed = now_dt - ref_dt
            days_since_completed = max(0, int(elapsed.total_seconds() // 86400))
            is_stale_unpicked = elapsed > timedelta(days=3)

    enriched = {
        **row,
        "receipt_code": normalize_receipt_code(str(row["receipt_code"])),
        "days_since_completed": days_since_completed,
        "is_stale_unpicked": is_stale_unpicked,
    }
    return TransactionResponse.model_validate(enriched)


_STRICT_PROOF_PATH_RE = re.compile(
    r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/"
    r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}_"
    r"(receipt|payment)\.(jpg|png|webp)$"
)


def _validate_shop_storage_path(path: str | None, shop_id: str) -> str | None:
    if path is None:
        return None
    cleaned = path.strip()
    if not cleaned:
        return None
    if not _STRICT_PROOF_PATH_RE.match(cleaned) or not cleaned.startswith(f"{shop_id}/"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Bukti foto tidak valid untuk akun toko ini.",
        )
    return cleaned


def _next_receipt_sequence(shop_ctx: ShopContext) -> int:
    # Query only the most recent 25 rows via idx_tx_shop_created (never full-table scan or hit 1000-row cap).
    res = (
        shop_ctx.db.table("transactions")
        .select("receipt_code")
        .eq("shop_id", shop_ctx.shop_id)
        .order("created_at", desc=True)
        .limit(25)
        .execute()
    )
    max_seq = 0
    for row in res.data or []:
        seq = parse_receipt_sequence(str(row.get("receipt_code", "")))
        if seq is not None and seq > max_seq:
            max_seq = seq
    return max_seq + 1


def _extract_signed_url(raw_response: Any) -> str:
    if isinstance(raw_response, dict):
        url = raw_response.get("signedURL") or raw_response.get("signedUrl") or raw_response.get("signed_url")
        if url:
            return str(url)
    else:
        for attr in ("signedURL", "signedUrl", "signed_url"):
            url = getattr(raw_response, attr, None)
            if url:
                return str(url)
    raise HTTPException(
        status_code=status.HTTP_502_BAD_GATEWAY,
        detail="Gagal membuka bukti foto. Silakan coba muat ulang.",
    )


def _detect_image_mime(file: UploadFile) -> str:
    mime = normalize_mime_type(file.content_type)
    if mime in ALLOWED_IMAGE_MIME_TYPES:
        return mime
    if file.filename:
        guessed, _ = mimetypes.guess_type(file.filename)
        guessed_norm = normalize_mime_type(guessed)
        if guessed_norm in ALLOWED_IMAGE_MIME_TYPES:
            return guessed_norm
        if file.filename.lower().endswith(".webp"):
            return "image/webp"
    raise HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail="Bukti foto hanya mendukung format gambar JPG, PNG, atau WebP.",
    )


async def _read_validated_image(file: UploadFile) -> tuple[bytes, str]:
    mime_type = _detect_image_mime(file)
    content = await file.read(MAX_UPLOAD_BYTES + 1)
    if not content:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Foto kosong. Silakan ambil foto ulang.",
        )
    if len(content) > MAX_UPLOAD_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Ukuran foto melebihi batas maksimal 4 MB.",
        )
    if not verify_media_magic_bytes(content, mime_type):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Foto tidak dapat dibaca. Pastikan berkas gambar tidak rusak.",
        )
    return content, mime_type


def _is_duplicate_receipt_code_error(exc: Exception) -> bool:
    text = str(exc).lower()
    return "23505" in text or "transactions_shop_receipt_code_key" in text or "duplicate key" in text


def _build_search_or_clause(raw_search: str | None) -> str | None:
    """Build a PostgREST-safe OR search filter matching customer, receipt code, WA, notes, or transcript."""
    if not raw_search:
        return None
    # Strip control chars and PostgREST logical/quoting metacharacters to prevent filter injection.
    cleaned = re.sub(r"[\x00-\x1f\x7f,()*\"'\\]", " ", raw_search).strip()
    cleaned = " ".join(cleaned.split())
    if not cleaned:
        return None

    escaped = escape_postgrest_like(cleaned[:80])
    clauses = [
        f"customer_name.ilike.*{escaped}*",
        f"receipt_code.ilike.*{escaped}*",
        f"notes.ilike.*{escaped}*",
        f"ai_transcript.ilike.*{escaped}*",
    ]
    digits = re.sub(r"\D+", "", cleaned)
    if len(digits) >= 4:
        wa_fragment = digits[1:] if digits.startswith("0") else digits
        clauses.append(f"customer_wa.ilike.*{wa_fragment[:15]}*")
    return ",".join(clauses)


def _apply_or_groups(query: Any, or_groups: list[str]) -> Any:
    """Apply one or multiple OR condition groups combined cleanly with AND in PostgREST."""
    if not or_groups:
        return query
    if len(or_groups) == 1:
        return query.or_(or_groups[0])
    combined = f"and({','.join(f'or({group})' for group in or_groups)})"
    return query.or_(combined)


@router.get(
    "",
    response_model=TransactionListResponse,
    summary="Ambil daftar transaksi dengan filter independen, pencarian, dan filter bukti foto",
)
def list_transactions(
    payment_status: PaymentStatus | None = Query(default=None),
    laundry_status: LaundryStatus | None = Query(default=None),
    type: TransactionType | None = Query(default=None),
    stale_unpicked_days: int | None = Query(
        default=None,
        ge=1,
        le=365,
        description="Filter cucian SELESAI yang melewati N hari sejak COALESCE(completed_at, created_at)",
    ),
    date_wib: date | None = Query(
        default=None,
        description="Opsional: filter transaksi yang dibuat pada tanggal WIB tertentu (YYYY-MM-DD)",
    ),
    search: str | None = Query(
        default=None,
        max_length=100,
        description="Cari nama pelanggan, kode nota (#CR-001), nomor WA, catatan, atau transkrip",
    ),
    has_proof: bool | None = Query(
        default=None,
        description="True untuk hanya menampilkan transaksi yang memiliki foto nota/struk atau bukti bayar tersimpan",
    ),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    shop_ctx: ShopContext = Depends(get_current_shop),
) -> TransactionListResponse:
    """List transactions for the authenticated shop under RLS.

    Supports independent filters (`stale_unpicked_days`, `search`, `has_proof`, `date_wib`)
    evaluated directly at PostgreSQL level BEFORE pagination.
    """
    now_dt = now_utc()

    try:
        query = (
            shop_ctx.db.table("transactions")
            .select(_TX_SELECT_COLUMNS)
            .eq("shop_id", shop_ctx.shop_id)
        )

        if type is not None:
            query = query.eq("type", type)
        if payment_status is not None:
            query = query.eq("payment_status", payment_status)

        or_groups: list[str] = []
        if stale_unpicked_days is not None:
            cutoff_iso = (now_dt - timedelta(days=stale_unpicked_days)).strftime(
                "%Y-%m-%dT%H:%M:%SZ"
            )
            query = query.eq("laundry_status", "SELESAI")
            or_groups.append(
                f"completed_at.lt.{cutoff_iso},and(completed_at.is.null,created_at.lt.{cutoff_iso})"
            )
        elif laundry_status is not None:
            query = query.eq("laundry_status", laundry_status)

        if has_proof is True:
            or_groups.append("receipt_image_path.not.is.null,payment_proof_path.not.is.null")
        elif has_proof is False:
            query = query.is_("receipt_image_path", "null").is_("payment_proof_path", "null")

        search_clause = _build_search_or_clause(search)
        if search_clause:
            or_groups.append(search_clause)

        query = _apply_or_groups(query, or_groups)

        if date_wib is not None:
            start_wib = datetime.combine(date_wib, time.min, tzinfo=WIB).astimezone(now_dt.tzinfo)
            end_wib = start_wib + timedelta(days=1)
            query = query.gte("created_at", start_wib.isoformat()).lt("created_at", end_wib.isoformat())

        if stale_unpicked_days is not None:
            query = query.order("completed_at", desc=False).order("created_at", desc=False)
        else:
            query = query.order("created_at", desc=True)

        response = query.range(offset, offset + limit - 1).execute()
    except Exception as exc:
        logger.warning("Failed listing transactions shop=%s: %s", shop_ctx.shop_id, type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Gagal memuat daftar transaksi. Silakan coba muat ulang.",
        ) from exc

    rows = response.data or []
    items = [_enrich_transaction(row, now_dt) for row in rows]
    return TransactionListResponse(items=items, count=len(items))


def _upload_standalone_proof_sync(
    *,
    shop_ctx: ShopContext,
    object_path: str,
    content: bytes,
    mime_type: str,
    kind: ProofKind,
) -> StorageUploadResponse:
    try:
        bucket = shop_ctx.db.storage.from_(RECEIPTS_BUCKET)
        bucket.upload(
            path=object_path,
            file=content,
            file_options={"content-type": mime_type, "upsert": "true"},
        )
        signed = bucket.create_signed_url(object_path, SIGNED_URL_EXPIRES_IN_SECONDS)
    except Exception as exc:
        logger.warning(
            "Standalone proof upload failed shop=%s kind=%s: %s",
            shop_ctx.shop_id,
            kind,
            type(exc).__name__,
        )
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Gagal menyimpan bukti foto. Silakan coba lagi.",
        ) from exc

    return StorageUploadResponse(
        path=object_path,
        kind=kind,
        signed_url=_extract_signed_url(signed),
        expires_in=SIGNED_URL_EXPIRES_IN_SECONDS,
    )


@router.post(
    "/proofs/upload",
    response_model=StorageUploadResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Unggah foto nota/bukti bayar ke Private Storage bucket receipts sebelum transaksi disimpan",
)
async def upload_standalone_proof(
    file: UploadFile = File(...),
    kind: ProofKind = Form(default="receipt"),
    shop_ctx: ShopContext = Depends(get_current_shop),
) -> StorageUploadResponse:
    """Upload a receipt or payment image into `{shop_id}/{uuid}_{kind}.{ext}` under RLS."""
    content, mime_type = await _read_validated_image(file)
    temp_id = str(uuid4())
    object_path = build_storage_object_path(shop_ctx.shop_id, temp_id, kind, mime_type)

    return await run_in_threadpool(
        _upload_standalone_proof_sync,
        shop_ctx=shop_ctx,
        object_path=object_path,
        content=content,
        mime_type=mime_type,
        kind=kind,
    )


@router.get(
    "/{transaction_id}",
    response_model=TransactionResponse,
    summary="Ambil detail satu transaksi milik toko",
)
def get_transaction(
    transaction_id: UUID,
    shop_ctx: ShopContext = Depends(get_current_shop),
) -> TransactionResponse:
    """Fetch a single transaction owned by the authenticated shop."""
    try:
        res = (
            shop_ctx.db.table("transactions")
            .select(_TX_SELECT_COLUMNS)
            .eq("id", str(transaction_id))
            .eq("shop_id", shop_ctx.shop_id)
            .limit(1)
            .execute()
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Gagal memuat detail transaksi.",
        ) from exc

    if not (res.data or []):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Transaksi tidak ditemukan.",
        )

    return _enrich_transaction(res.data[0])


@router.post(
    "",
    response_model=TransactionResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Simpan transaksi baru dengan hitung ulang total di server Python & kode nota #CR-001",
)
def create_transaction(
    payload: TransactionCreateRequest,
    shop_ctx: ShopContext = Depends(get_current_shop),
) -> TransactionResponse:
    """Persist a validated transaction, server-recalculated total, unique #CR-xxx code, and optional AI audit log."""
    try:
        normalized_items, calculated_total = recalculate_transaction_items(payload.type, payload.items)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc

    receipt_image_path = _validate_shop_storage_path(payload.receipt_image_path, shop_ctx.shop_id)
    payment_proof_path = _validate_shop_storage_path(payload.payment_proof_path, shop_ctx.shop_id)

    now_dt = now_utc()
    paid_at_iso = now_dt.isoformat() if payload.payment_status == "LUNAS" else None
    completed_at_iso = (
        now_dt.isoformat()
        if payload.type == "PEMASUKAN" and payload.laundry_status in ("SELESAI", "DIAMBIL")
        else None
    )

    inserted_row: dict[str, Any] | None = None
    last_error: Exception | None = None

    for attempt in range(5):
        next_seq = _next_receipt_sequence(shop_ctx) + attempt
        receipt_code = format_receipt_code(next_seq)

        insert_data: dict[str, Any] = {
            "shop_id": shop_ctx.shop_id,
            "receipt_code": receipt_code,
            "type": payload.type,
            "customer_name": payload.customer_name,
            "customer_wa": payload.customer_wa,
            "items_json": normalized_items,
            "total_idr": calculated_total,
            "payment_status": payload.payment_status,
            "payment_method": payload.payment_method,
            "laundry_status": payload.laundry_status,
            "source_type": payload.source_type,
            "ai_transcript": payload.ai_transcript,
            "notes": payload.notes,
            "receipt_image_path": receipt_image_path,
            "payment_proof_path": payment_proof_path,
            "completed_at": completed_at_iso,
            "paid_at": paid_at_iso,
        }

        try:
            res = shop_ctx.db.table("transactions").insert(insert_data).execute()
            if res.data:
                inserted_row = res.data[0]
                break
        except Exception as exc:
            last_error = exc
            if _is_duplicate_receipt_code_error(exc) and attempt < 4:
                continue
            break

    if inserted_row is None:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Gagal menyimpan catatan transaksi. Silakan coba lagi.",
        ) from last_error

    if payload.audit is not None:
        try:
            shop_ctx.db.table("ai_audit_logs").insert(
                {
                    "shop_id": shop_ctx.shop_id,
                    "transaction_id": str(inserted_row["id"]),
                    "source_type": payload.audit.source_type or payload.source_type,
                    "raw_ai_json": payload.audit.raw_ai_json,
                    "was_edited": payload.audit.was_edited,
                    "latency_ms": payload.audit.latency_ms,
                }
            ).execute()
        except Exception as exc:
            logger.warning(
                "Failed to record ai_audit_logs for tx=%s: %s",
                inserted_row["id"],
                type(exc).__name__,
            )

    return _enrich_transaction(inserted_row, now_dt)


@router.patch(
    "/{transaction_id}/pay",
    response_model=TransactionResponse,
    summary="Lunasi tagihan BELUM_BAYAR (idempotent, anti omzet ganda, tidak menimpa foto nota awal)",
)
def pay_transaction(
    transaction_id: UUID,
    payload: TransactionPayRequest,
    shop_ctx: ShopContext = Depends(get_current_shop),
) -> TransactionResponse:
    """Settle a BELUM_BAYAR transaction into LUNAS while preserving receipt_image_path."""
    tx_id = str(transaction_id)
    try:
        existing_res = (
            shop_ctx.db.table("transactions")
            .select(_TX_SELECT_COLUMNS)
            .eq("id", tx_id)
            .eq("shop_id", shop_ctx.shop_id)
            .limit(1)
            .execute()
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Gagal membaca status transaksi.",
        ) from exc

    if not (existing_res.data or []):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Transaksi tidak ditemukan.",
        )

    existing = existing_res.data[0]
    if existing.get("payment_status") == "LUNAS":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Tagihan ini sudah berstatus lunas.",
        )

    payment_proof_path = _validate_shop_storage_path(payload.payment_proof_path, shop_ctx.shop_id)
    now_dt = now_utc()

    update_fields: dict[str, Any] = {
        "payment_status": "LUNAS",
        "payment_method": payload.payment_method,
        "paid_at": now_dt.isoformat(),
    }
    if payment_proof_path is not None:
        update_fields["payment_proof_path"] = payment_proof_path
    if payload.notes is not None:
        update_fields["notes"] = payload.notes

    try:
        updated_res = (
            shop_ctx.db.table("transactions")
            .update(update_fields)
            .eq("id", tx_id)
            .eq("shop_id", shop_ctx.shop_id)
            .eq("payment_status", "BELUM_BAYAR")
            .execute()
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Gagal memperbarui pelunasan transaksi.",
        ) from exc

    if not (updated_res.data or []):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Tagihan ini baru saja dilunasi. Silakan muat ulang daftar.",
        )

    return _enrich_transaction(updated_res.data[0], now_dt)


@router.patch(
    "/{transaction_id}/status",
    response_model=TransactionResponse,
    summary="Ubah status cucian (DIPROSES -> SELESAI [isi completed_at] -> DIAMBIL)",
)
def update_laundry_status(
    transaction_id: UUID,
    payload: TransactionStatusUpdateRequest,
    shop_ctx: ShopContext = Depends(get_current_shop),
) -> TransactionResponse:
    """Update laundry fulfillment status strictly for PEMASUKAN transactions."""
    tx_id = str(transaction_id)
    try:
        existing_res = (
            shop_ctx.db.table("transactions")
            .select(_TX_SELECT_COLUMNS)
            .eq("id", tx_id)
            .eq("shop_id", shop_ctx.shop_id)
            .limit(1)
            .execute()
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Gagal membaca transaksi.",
        ) from exc

    if not (existing_res.data or []):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Transaksi tidak ditemukan.",
        )

    existing = existing_res.data[0]
    if existing.get("type") != "PEMASUKAN":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Status cucian hanya berlaku untuk pesanan laundry.",
        )

    now_dt = now_utc()
    update_fields: dict[str, Any] = {"laundry_status": payload.laundry_status}
    if payload.laundry_status == "DIPROSES":
        update_fields["completed_at"] = None
    elif payload.laundry_status in ("SELESAI", "DIAMBIL"):
        update_fields["completed_at"] = existing.get("completed_at") or now_dt.isoformat()

    try:
        updated_res = (
            shop_ctx.db.table("transactions")
            .update(update_fields)
            .eq("id", tx_id)
            .eq("shop_id", shop_ctx.shop_id)
            .execute()
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Gagal memperbarui status cucian.",
        ) from exc

    if not (updated_res.data or []):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Transaksi tidak ditemukan.",
        )

    return _enrich_transaction(updated_res.data[0], now_dt)


@router.patch(
    "/{transaction_id}/contact",
    response_model=TransactionResponse,
    summary="Tambahkan, ubah, atau kosongkan nomor WhatsApp pelanggan pada transaksi PEMASUKAN",
)
def update_transaction_contact(
    transaction_id: UUID,
    payload: TransactionContactUpdateRequest,
    shop_ctx: ShopContext = Depends(get_current_shop),
) -> TransactionResponse:
    """Update customer_wa on a PEMASUKAN transaction under strict RLS."""
    tx_id = str(transaction_id)
    try:
        existing_res = (
            shop_ctx.db.table("transactions")
            .select(_TX_SELECT_COLUMNS)
            .eq("id", tx_id)
            .eq("shop_id", shop_ctx.shop_id)
            .limit(1)
            .execute()
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Gagal membaca transaksi.",
        ) from exc

    if not (existing_res.data or []):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Transaksi tidak ditemukan.",
        )

    existing = existing_res.data[0]
    if existing.get("type") != "PEMASUKAN":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Nomor WhatsApp pelanggan hanya berlaku untuk pesanan laundry.",
        )

    now_dt = now_utc()
    try:
        updated_res = (
            shop_ctx.db.table("transactions")
            .update({"customer_wa": payload.customer_wa})
            .eq("id", tx_id)
            .eq("shop_id", shop_ctx.shop_id)
            .execute()
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Gagal memperbarui nomor WhatsApp pelanggan.",
        ) from exc

    if not (updated_res.data or []):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Transaksi tidak ditemukan.",
        )

    return _enrich_transaction(updated_res.data[0], now_dt)


def _upload_transaction_proof_sync(
    *,
    shop_ctx: ShopContext,
    tx_id: str,
    content: bytes,
    mime_type: str,
    kind: ProofKind,
) -> StorageUploadResponse:
    try:
        existing_res = (
            shop_ctx.db.table("transactions")
            .select("id")
            .eq("id", tx_id)
            .eq("shop_id", shop_ctx.shop_id)
            .limit(1)
            .execute()
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Gagal memverifikasi transaksi.",
        ) from exc

    if not (existing_res.data or []):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Transaksi tidak ditemukan.",
        )

    object_path = build_storage_object_path(shop_ctx.shop_id, tx_id, kind, mime_type)
    target_column = "receipt_image_path" if kind == "receipt" else "payment_proof_path"

    try:
        bucket = shop_ctx.db.storage.from_(RECEIPTS_BUCKET)
        bucket.upload(
            path=object_path,
            file=content,
            file_options={"content-type": mime_type, "upsert": "true"},
        )
        update_res = (
            shop_ctx.db.table("transactions")
            .update({target_column: object_path})
            .eq("id", tx_id)
            .eq("shop_id", shop_ctx.shop_id)
            .execute()
        )
        if not (update_res.data or []):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Catatan transaksi tidak ditemukan saat menyimpan foto.",
            )
        signed = bucket.create_signed_url(object_path, SIGNED_URL_EXPIRES_IN_SECONDS)
    except HTTPException:
        raise
    except Exception as exc:
        logger.warning(
            "Transaction proof upload failed shop=%s tx=%s kind=%s: %s",
            shop_ctx.shop_id,
            tx_id,
            kind,
            type(exc).__name__,
        )
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Gagal menyimpan bukti foto transaksi. Silakan coba lagi.",
        ) from exc

    return StorageUploadResponse(
        path=object_path,
        kind=kind,
        signed_url=_extract_signed_url(signed),
        expires_in=SIGNED_URL_EXPIRES_IN_SECONDS,
    )


@router.post(
    "/{transaction_id}/proof",
    response_model=StorageUploadResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Unggah foto nota (_receipt) atau bukti bayar (_payment) terpisah untuk transaksi",
)
async def upload_transaction_proof(
    transaction_id: UUID,
    file: UploadFile = File(...),
    kind: ProofKind = Form(...),
    shop_ctx: ShopContext = Depends(get_current_shop),
) -> StorageUploadResponse:
    """Upload receipt or payment proof into Private Storage without overwriting the other proof column."""
    tx_id = str(transaction_id)
    content, mime_type = await _read_validated_image(file)

    return await run_in_threadpool(
        _upload_transaction_proof_sync,
        shop_ctx=shop_ctx,
        tx_id=tx_id,
        content=content,
        mime_type=mime_type,
        kind=kind,
    )


@router.get(
    "/{transaction_id}/proof/{kind}/signed-url",
    response_model=SignedUrlResponse,
    summary="Ambil Signed URL sementara (5 menit) untuk foto nota atau bukti bayar transaksi",
)
def get_transaction_proof_signed_url(
    transaction_id: UUID,
    kind: ProofKind,
    shop_ctx: ShopContext = Depends(get_current_shop),
) -> SignedUrlResponse:
    """Issue a 5-minute signed URL from private bucket 'receipts' for the authenticated shop owner."""
    tx_id = str(transaction_id)
    column = "receipt_image_path" if kind == "receipt" else "payment_proof_path"

    try:
        res = (
            shop_ctx.db.table("transactions")
            .select(f"id, {column}")
            .eq("id", tx_id)
            .eq("shop_id", shop_ctx.shop_id)
            .limit(1)
            .execute()
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Gagal memuat bukti foto transaksi. Silakan coba lagi.",
        ) from exc

    if not (res.data or []):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Transaksi tidak ditemukan.",
        )

    object_path = res.data[0].get(column)
    if not object_path:
        proof_label = "foto nota" if kind == "receipt" else "bukti bayar"
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Transaksi ini belum memiliki {proof_label}.",
        )

    validated_path = _validate_shop_storage_path(str(object_path), shop_ctx.shop_id)
    assert validated_path is not None

    try:
        signed = shop_ctx.db.storage.from_(RECEIPTS_BUCKET).create_signed_url(
            validated_path,
            SIGNED_URL_EXPIRES_IN_SECONDS,
        )
    except Exception as exc:
        logger.warning(
            "Signed URL generation failed shop=%s tx=%s kind=%s: %s",
            shop_ctx.shop_id,
            tx_id,
            kind,
            type(exc).__name__,
        )
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Gagal membuka arsip foto. Silakan coba lagi.",
        ) from exc

    return SignedUrlResponse(
        path=validated_path,
        signed_url=_extract_signed_url(signed),
        expires_in=SIGNED_URL_EXPIRES_IN_SECONDS,
    )
