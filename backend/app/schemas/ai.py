"""Pydantic v2 schemas for Gemini Structured Output and AI extraction responses."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator

from app.core.utils import MAX_IDR_AMOUNT, MAX_ITEM_QTY, MAX_ITEMS_PER_TRANSACTION
from app.schemas.transactions import PaymentMethod, PaymentStatus, SourceType, TransactionType

AIDocType = Literal["ORDER_LAUNDRY", "PENGELUARAN", "BUKTI_BAYAR"]


class AIExtractedOrderItem(BaseModel):
    """Single laundry service line extracted by Gemini (without final arithmetic)."""

    matched_service_id: str | None = Field(
        default=None,
        description="UUID service_prices yang cocok dari katalog toko, atau null jika item di luar katalog.",
    )
    raw_label: str = Field(
        ...,
        min_length=1,
        description="Nama atau singkatan layanan persis seperti diucapkan atau tertulis di nota.",
    )
    qty: float = Field(
        default=1.0,
        gt=0,
        le=MAX_ITEM_QTY,
        description="Kuantitas berat (kg) atau jumlah satuan (pcs/trip).",
    )
    unit: str = Field(
        default="pcs",
        min_length=1,
        description="Satuan item: kg, pcs, atau trip.",
    )
    explicit_unit_price: int | None = Field(
        default=None,
        ge=0,
        le=MAX_IDR_AMOUNT,
        description=(
            "Harga satuan (Rupiah) HANYA jika disebut secara eksplisit oleh pengguna atau tertulis per item. "
            "Wajib null jika tidak disebutkan."
        ),
    )


class AIExtractedExpenseItem(BaseModel):
    """Single expense line extracted by Gemini using line_total_idr (NOT unit price)."""

    name: str = Field(
        ...,
        min_length=1,
        description="Nama barang atau kebutuhan operasional yang dibeli (misal: Pewangi, Plastik packing).",
    )
    qty: float = Field(
        default=1.0,
        gt=0,
        le=MAX_ITEM_QTY,
        description="Jumlah unit barang jika disebutkan, default 1.",
    )
    unit: str = Field(
        default="pcs",
        min_length=1,
        description="Satuan barang jika disebutkan (misal: jerigen, pcs, pack, botol, liter).",
    )
    line_total_idr: int = Field(
        ...,
        ge=0,
        le=MAX_IDR_AMOUNT,
        description=(
            "TOTAL nominal pengeluaran per baris dalam Rupiah (BUKAN harga satuan). "
            "Format: 'beli pewangi 2 jerigen 70 ribu' -> qty=2, unit='jerigen', line_total_idr=70000."
        ),
    )


class GeminiExtractionOutput(BaseModel):
    """Structured Output schema enforced on Gemini Interactions API responses."""

    doc_type: AIDocType = Field(
        ...,
        description="Jenis catatan: ORDER_LAUNDRY, PENGELUARAN, atau BUKTI_BAYAR.",
    )
    transcript_or_summary: str = Field(
        ...,
        min_length=1,
        description="Transkrip bersih dari rekaman suara atau ringkasan isi nota/struk/bukti bayar.",
    )
    customer_name: str | None = Field(
        default=None,
        description="Nama pelanggan untuk ORDER_LAUNDRY atau nama pengirim untuk BUKTI_BAYAR.",
    )
    customer_wa: str | None = Field(
        default=None,
        description="Nomor HP/WhatsApp pelanggan jika tertulis jelas di nota; null jika tidak ada.",
    )
    items: list[AIExtractedOrderItem] = Field(
        default_factory=list,
        description="Daftar layanan laundry khusus ORDER_LAUNDRY; kosong untuk PENGELUARAN/BUKTI_BAYAR.",
    )
    expense_items: list[AIExtractedExpenseItem] = Field(
        default_factory=list,
        description="Daftar belanja bahan/operasional khusus PENGELUARAN; kosong untuk ORDER_LAUNDRY/BUKTI_BAYAR.",
    )
    written_total_idr: int | None = Field(
        default=None,
        ge=0,
        le=MAX_IDR_AMOUNT,
        description=(
            "Total yang tertulis manual pada foto nota/struk atau nominal transfer pada BUKTI_BAYAR; "
            "null jika tidak tertulis."
        ),
    )
    payment_status: PaymentStatus | None = Field(
        default=None,
        description="LUNAS atau BELUM_BAYAR jika disebutkan atau terlihat jelas.",
    )
    payment_method: PaymentMethod | None = Field(
        default=None,
        description="TUNAI, QRIS, atau TRANSFER jika disebutkan atau terlihat jelas.",
    )
    matched_unpaid_transaction_id: str | None = Field(
        default=None,
        description=(
            "UUID tagihan BELUM_BAYAR dari daftar kandidat yang paling cocok dengan BUKTI_BAYAR; "
            "null jika bukan BUKTI_BAYAR atau tidak ada kecocokan."
        ),
    )
    match_confidence: float | None = Field(
        default=None,
        ge=0.0,
        le=1.0,
        description="Skor keyakinan kecocokan BUKTI_BAYAR antara 0.0 hingga 1.0.",
    )
    warning_note: str | None = Field(
        default=None,
        description="Peringatan singkat bila ada tulisan kurang jelas atau harga rentang belum disebutkan.",
    )

    @field_validator("items", "expense_items")
    @classmethod
    def _cap_extracted_items(cls, value: list[Any]) -> list[Any]:
        # Validate cardinality in Python rather than JSON Schema maxItems,
        # because large maxItems on nested arrays triggers Gemini 400 INVALID_ARGUMENT.
        if len(value) > MAX_ITEMS_PER_TRANSACTION:
            return value[:MAX_ITEMS_PER_TRANSACTION]
        return value


class PricedOrderItem(BaseModel):
    """Deterministically priced order item calculated strictly by Python."""

    matched_service_id: str | None = None
    service_name: str
    raw_label: str
    category: str | None = None
    qty: float
    unit: str
    pricing_type: Literal["fixed", "range", "custom"]
    unit_price_idr: int | None = None
    subtotal_idr: int | None = None
    needs_price_pick: bool = False
    min_price_idr: int | None = None
    max_price_idr: int | None = None
    quick_prices: list[int] = Field(default_factory=list)
    is_custom: bool = False
    price_warning: str | None = None


class PricedExpenseItem(BaseModel):
    """Deterministically totaled expense line item (never multiplied by qty)."""

    name: str
    qty: float = 1.0
    unit: str = "pcs"
    line_total_idr: int
    subtotal_idr: int


class TotalDiscrepancy(BaseModel):
    """Discrepancy between paper receipt written total and Python catalog calculation."""

    written_total_idr: int
    calculated_total_idr: int
    difference_idr: int
    message: str


class PricingResult(BaseModel):
    """Deterministic pricing computation result from pricing_engine.py."""

    transaction_type: TransactionType
    items: list[PricedOrderItem] = Field(default_factory=list)
    expense_items: list[PricedExpenseItem] = Field(default_factory=list)
    calculated_total_idr: int = 0
    has_unpriced_items: bool = False
    written_total_idr: int | None = None
    discrepancy: TotalDiscrepancy | None = None
    payment_status: PaymentStatus
    payment_method: PaymentMethod | None = None
    warnings: list[str] = Field(default_factory=list)


class QrisMatchCandidate(BaseModel):
    """Unpaid bill candidate matched against an uploaded QRIS/transfer proof."""

    transaction_id: str
    receipt_code: str
    customer_name: str | None = None
    customer_wa: str | None = None
    total_idr: int
    created_at: str | None = None
    score: float = Field(ge=0.0, le=1.0)
    amount_exact: bool
    name_similarity: float = Field(ge=0.0, le=1.0)
    reason: str


class QrisMatchResult(BaseModel):
    """Smart QRIS Auto-Matcher result preventing double revenue recording."""

    is_payment_proof: bool = False
    detected_amount_idr: int | None = None
    sender_name: str | None = None
    payment_method: PaymentMethod | None = None
    best_match: QrisMatchCandidate | None = None
    candidates: list[QrisMatchCandidate] = Field(default_factory=list)


class AIExtractResponse(BaseModel):
    """Unified response payload returned by POST /api/v1/ai/extract."""

    doc_type: AIDocType
    source_type: SourceType
    transcript_or_summary: str
    customer_name: str | None = None
    customer_wa: str | None = None
    customer_wa_source: Literal["extracted", "history_lookup", "none"] = "none"
    pricing: PricingResult
    qris_match: QrisMatchResult | None = None
    warnings: list[str] = Field(default_factory=list)
    model_used: str
    latency_ms: int = Field(ge=0)
    raw_ai_json: dict[str, Any]

