"""Pydantic v2 schemas for transactions, payment settlement, laundry status, and storage."""

from __future__ import annotations

import json
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator, model_validator

from app.core.utils import (
    MAX_AUDIT_JSON_BYTES,
    MAX_IDR_AMOUNT,
    MAX_ITEM_QTY,
    MAX_ITEMS_PER_TRANSACTION,
    sanitize_wa_number,
)

TransactionType = Literal["PEMASUKAN", "PENGELUARAN"]
PaymentStatus = Literal["LUNAS", "BELUM_BAYAR"]
PaymentMethod = Literal["TUNAI", "QRIS", "TRANSFER"]
LaundryStatus = Literal["DIPROSES", "SELESAI", "DIAMBIL"]
SourceType = Literal["SUARA", "FOTO_NOTA", "FOTO_STRUK", "BUKTI_QRIS", "MANUAL"]
ProofKind = Literal["receipt", "payment"]


class TransactionLineItem(BaseModel):
    """Single order or expense item stored in transactions.items_json."""

    service_id: str | None = Field(
        default=None,
        description="UUID service_prices jika cocok katalog, atau null untuk item non-katalog/pengeluaran",
    )
    name: str = Field(..., min_length=1, max_length=160)
    qty: float = Field(default=1.0, gt=0, le=MAX_ITEM_QTY)
    unit: str = Field(default="pcs", min_length=1, max_length=24)
    unit_price_idr: int | None = Field(default=None, ge=0, le=MAX_IDR_AMOUNT)
    line_total_idr: int | None = Field(
        default=None,
        ge=0,
        le=MAX_IDR_AMOUNT,
        description="Total nominal per baris khusus PENGELUARAN (bukan harga satuan)",
    )
    subtotal_idr: int = Field(default=0, ge=0, le=MAX_IDR_AMOUNT)
    is_custom: bool = False

    @field_validator("name", "unit")
    @classmethod
    def _strip_text(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Nama dan satuan item tidak boleh kosong.")
        return cleaned


class AIAuditPayload(BaseModel):
    """Optional AI extraction telemetry persisted to public.ai_audit_logs."""

    source_type: SourceType | None = None
    raw_ai_json: dict[str, Any]
    was_edited: bool = False
    latency_ms: int | None = Field(default=None, ge=0, le=600_000)

    @field_validator("raw_ai_json")
    @classmethod
    def _cap_raw_ai_json_size(cls, value: dict[str, Any]) -> dict[str, Any]:
        encoded = json.dumps(value, ensure_ascii=False).encode("utf-8")
        if len(encoded) > MAX_AUDIT_JSON_BYTES:
            raise ValueError("Data riwayat catatan melebihi batas ukuran 32 KB.")
        return value


class TransactionCreateRequest(BaseModel):
    """Payload for POST /api/v1/transactions (total is ALWAYS recalculated server-side)."""

    type: TransactionType
    customer_name: str | None = Field(default=None, max_length=120)
    customer_wa: str | None = Field(default=None, max_length=32)
    items: list[TransactionLineItem] = Field(..., min_length=1, max_length=MAX_ITEMS_PER_TRANSACTION)
    payment_status: PaymentStatus = "BELUM_BAYAR"
    payment_method: PaymentMethod | None = None
    laundry_status: LaundryStatus | None = None
    source_type: SourceType = "MANUAL"
    ai_transcript: str | None = Field(default=None, max_length=4000)
    notes: str | None = Field(default=None, max_length=500)
    receipt_image_path: str | None = Field(default=None, max_length=300)
    payment_proof_path: str | None = Field(default=None, max_length=300)
    audit: AIAuditPayload | None = None

    @field_validator("customer_name", "ai_transcript", "notes", "receipt_image_path", "payment_proof_path")
    @classmethod
    def _clean_optional_text(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @field_validator("customer_wa")
    @classmethod
    def _clean_customer_wa(cls, value: str | None) -> str | None:
        return sanitize_wa_number(value)

    @model_validator(mode="after")
    def _enforce_db_invariants(self) -> "TransactionCreateRequest":
        if self.type == "PEMASUKAN":
            if self.laundry_status is None:
                self.laundry_status = "DIPROSES"
            if self.payment_status == "LUNAS" and self.payment_method is None:
                raise ValueError(
                    "Pesanan berstatus Lunas wajib memilih metode pembayaran (Tunai, QRIS, atau Transfer)."
                )
            for item in self.items:
                if item.unit_price_idr is None:
                    raise ValueError(
                        f"Layanan '{item.name}' wajib memiliki tarif satuan."
                    )
        else:
            # PENGELUARAN: non-cucian pelanggan (laundry_status MUST be NULL),
            # langsung tercatat sebagai kas keluar (LUNAS) dengan metode default TUNAI.
            self.laundry_status = None
            self.payment_status = "LUNAS"
            if self.payment_method is None:
                self.payment_method = "TUNAI"
            for item in self.items:
                if item.line_total_idr is None and item.unit_price_idr is None:
                    raise ValueError(
                        f"Item pengeluaran '{item.name}' wajib memiliki nominal total."
                    )

        return self


class TransactionPayRequest(BaseModel):
    """Payload for PATCH /api/v1/transactions/{id}/pay (settlement without double revenue)."""

    payment_method: PaymentMethod
    payment_proof_path: str | None = Field(default=None, max_length=300)
    notes: str | None = Field(default=None, max_length=500)

    @field_validator("payment_proof_path", "notes")
    @classmethod
    def _clean_text(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class TransactionStatusUpdateRequest(BaseModel):
    """Payload for PATCH /api/v1/transactions/{id}/status."""

    laundry_status: LaundryStatus


class TransactionContactUpdateRequest(BaseModel):
    """Payload for PATCH /api/v1/transactions/{id}/contact (add, change, or clear customer WA)."""

    customer_wa: str | None = Field(..., max_length=32)

    @field_validator("customer_wa")
    @classmethod
    def _clean_customer_wa(cls, value: str | None) -> str | None:
        return sanitize_wa_number(value)


class TransactionResponse(BaseModel):
    """Serialized transaction record returned to Frontend."""

    id: str
    shop_id: str
    receipt_code: str
    type: TransactionType
    customer_name: str | None = None
    customer_wa: str | None = None
    items_json: list[dict[str, Any]] = Field(default_factory=list)
    total_idr: int
    payment_status: PaymentStatus
    payment_method: PaymentMethod | None = None
    laundry_status: LaundryStatus | None = None
    source_type: SourceType
    ai_transcript: str | None = Field(default=None, max_length=4000)
    notes: str | None = None
    receipt_image_path: str | None = None
    payment_proof_path: str | None = None
    created_at: datetime
    updated_at: datetime | None = None
    completed_at: datetime | None = None
    paid_at: datetime | None = None
    days_since_completed: int | None = None
    is_stale_unpicked: bool = False


class TransactionListResponse(BaseModel):
    """List wrapper for GET /api/v1/transactions."""

    items: list[TransactionResponse]
    count: int


class StorageUploadResponse(BaseModel):
    """Result after uploading a receipt or payment proof to private bucket 'receipts'."""

    path: str
    kind: ProofKind
    signed_url: str
    expires_in: int


class SignedUrlResponse(BaseModel):
    """Short-lived (5-minute) signed URL for private bucket 'receipts'."""

    path: str
    signed_url: str
    expires_in: int

