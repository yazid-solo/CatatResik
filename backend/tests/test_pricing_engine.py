"""Unit tests for Deterministic Pricing Engine (pricing_engine.py)."""

from __future__ import annotations

import pytest

from app.schemas.ai import (
    AIExtractedExpenseItem,
    AIExtractedOrderItem,
    GeminiExtractionOutput,
)
from app.schemas.transactions import TransactionLineItem
from app.services.pricing_engine import (
    calculate_extraction_pricing,
    recalculate_transaction_items,
)

WF_EXPRESS_CATALOG = [
    {
        "id": "svc-r1",
        "name": "One day (R1)",
        "category": "kiloan",
        "unit": "kg",
        "pricing_type": "fixed",
        "price_idr": 8000,
        "min_price_idr": None,
        "max_price_idr": None,
        "quick_prices": [],
        "aliases": ["r1", "one day", "1 hari", "sehari", "besok jadi"],
        "is_active": True,
    },
    {
        "id": "svc-r2",
        "name": "Two Day (R2)",
        "category": "kiloan",
        "unit": "kg",
        "pricing_type": "fixed",
        "price_idr": 7000,
        "min_price_idr": None,
        "max_price_idr": None,
        "quick_prices": [],
        "aliases": ["r2", "two day", "2 hari", "reguler", "cuci setrika reguler"],
        "is_active": True,
    },
    {
        "id": "svc-sprei",
        "name": "Sprei",
        "category": "satuan",
        "unit": "pcs",
        "pricing_type": "range",
        "price_idr": None,
        "min_price_idr": 8000,
        "max_price_idr": 15000,
        "quick_prices": [8000, 10000, 12000, 15000],
        "aliases": ["sprei", "seprei"],
        "is_active": True,
    },
    {
        "id": "svc-bc",
        "name": "Bed Cover",
        "category": "satuan",
        "unit": "pcs",
        "pricing_type": "range",
        "price_idr": None,
        "min_price_idr": 25000,
        "max_price_idr": 40000,
        "quick_prices": [25000, 30000, 35000, 40000],
        "aliases": ["bed cover", "bc", "bedcover"],
        "is_active": True,
    },
    {
        "id": "svc-draft-delivery",
        "name": "Antar-Jemput",
        "category": "antar_jemput",
        "unit": "trip",
        "pricing_type": "range",
        "price_idr": None,
        "min_price_idr": None,
        "max_price_idr": None,
        "quick_prices": [],
        "aliases": ["antar jemput", "ongkir"],
        "is_active": False,
    },
]


def test_wf_express_r1_3_5kg_plus_bed_cover_range_picker() -> None:
    """WF Express real tariff scenario: 'Mas Andi 3,5 kilo R1 sama bed cover satu, belum bayar'."""
    extracted = GeminiExtractionOutput(
        doc_type="ORDER_LAUNDRY",
        transcript_or_summary="Mas Andi 3,5 kilo R1 sama bed cover satu, belum bayar",
        customer_name="Mas Andi",
        items=[
            AIExtractedOrderItem(
                matched_service_id="svc-r1",
                raw_label="R1",
                qty=3.5,
                unit="kg",
                explicit_unit_price=None,
            ),
            AIExtractedOrderItem(
                matched_service_id="svc-bc",
                raw_label="bed cover",
                qty=1,
                unit="pcs",
                explicit_unit_price=None,
            ),
        ],
        payment_status="BELUM_BAYAR",
        payment_method=None,
    )

    result = calculate_extraction_pricing(extracted, WF_EXPRESS_CATALOG)

    assert result.transaction_type == "PEMASUKAN"
    assert result.payment_status == "BELUM_BAYAR"
    assert result.has_unpriced_items is True
    assert len(result.items) == 2

    r1_item = result.items[0]
    assert r1_item.service_name == "One day (R1)"
    assert r1_item.unit_price_idr == 8000
    assert r1_item.subtotal_idr == 28000
    assert r1_item.needs_price_pick is False

    bc_item = result.items[1]
    assert bc_item.service_name == "Bed Cover"
    assert bc_item.pricing_type == "range"
    assert bc_item.unit_price_idr is None
    assert bc_item.subtotal_idr is None
    assert bc_item.needs_price_pick is True
    assert bc_item.min_price_idr == 25000
    assert bc_item.max_price_idr == 40000
    assert bc_item.quick_prices == [25000, 30000, 35000, 40000]

    # Partial sum includes priced R1 only until user taps a quick price (e.g. 30rb -> 58rb)
    assert result.calculated_total_idr == 28000


def test_range_item_with_explicit_unit_price_skips_picker() -> None:
    """'Mbak Nisa 4 kilo R2 sama sprei 12 ribu, sudah bayar QRIS' -> Rp40.000."""
    extracted = GeminiExtractionOutput(
        doc_type="ORDER_LAUNDRY",
        transcript_or_summary="Mbak Nisa 4 kilo R2 sama sprei 12 ribu, sudah bayar QRIS",
        customer_name="Mbak Nisa",
        items=[
            AIExtractedOrderItem(
                matched_service_id="svc-r2",
                raw_label="R2",
                qty=4.0,
                unit="kg",
                explicit_unit_price=None,
            ),
            AIExtractedOrderItem(
                matched_service_id="svc-sprei",
                raw_label="sprei",
                qty=1.0,
                unit="pcs",
                explicit_unit_price=12000,
            ),
        ],
        payment_status="LUNAS",
        payment_method="QRIS",
    )

    result = calculate_extraction_pricing(extracted, WF_EXPRESS_CATALOG)

    assert result.has_unpriced_items is False
    assert result.calculated_total_idr == 40000
    assert result.items[1].needs_price_pick is False
    assert result.items[1].subtotal_idr == 12000
    assert result.payment_status == "LUNAS"
    assert result.payment_method == "QRIS"


def test_pengeluaran_two_jerigen_70k_not_double_multiplied() -> None:
    """PENGELUARAN uses line_total_idr directly: 2 jerigen 70rb + plastik 25rb = 95rb (NOT 165rb)."""
    extracted = GeminiExtractionOutput(
        doc_type="PENGELUARAN",
        transcript_or_summary="Beli pewangi 2 jerigen 70 ribu sama plastik packing 25 ribu",
        expense_items=[
            AIExtractedExpenseItem(
                name="Pewangi",
                qty=2,
                unit="jerigen",
                line_total_idr=70000,
            ),
            AIExtractedExpenseItem(
                name="Plastik packing",
                qty=1,
                unit="pack",
                line_total_idr=25000,
            ),
        ],
        payment_method=None,
    )

    result = calculate_extraction_pricing(extracted, WF_EXPRESS_CATALOG)

    assert result.transaction_type == "PENGELUARAN"
    assert result.payment_status == "LUNAS"
    assert result.payment_method == "TUNAI"
    assert result.calculated_total_idr == 95000
    assert result.expense_items[0].line_total_idr == 70000
    assert result.expense_items[0].subtotal_idr == 70000
    assert result.expense_items[1].subtotal_idr == 25000


def test_pengeluaran_allows_qris_or_transfer_payment_method() -> None:
    extracted = GeminiExtractionOutput(
        doc_type="PENGELUARAN",
        transcript_or_summary="Beli deterjen 50 ribu bayar QRIS",
        expense_items=[
            AIExtractedExpenseItem(name="Deterjen", qty=1, unit="jerigen", line_total_idr=50000)
        ],
        payment_method="QRIS",
    )

    result = calculate_extraction_pricing(extracted, WF_EXPRESS_CATALOG)

    assert result.payment_method == "QRIS"
    assert result.calculated_total_idr == 50000


def test_custom_non_catalog_items_with_and_without_price() -> None:
    """Non-catalog items (matched_service_id=None) work cleanly with or without explicit price."""
    extracted = GeminiExtractionOutput(
        doc_type="ORDER_LAUNDRY",
        transcript_or_summary="Jas 1 harga 20 ribu sama karpet 1",
        customer_name="Pak Budi",
        items=[
            AIExtractedOrderItem(
                matched_service_id=None,
                raw_label="Jas",
                qty=1,
                unit="pcs",
                explicit_unit_price=20000,
            ),
            AIExtractedOrderItem(
                matched_service_id=None,
                raw_label="Karpet",
                qty=1,
                unit="pcs",
                explicit_unit_price=None,
            ),
        ],
    )

    result = calculate_extraction_pricing(extracted, WF_EXPRESS_CATALOG)

    assert len(result.items) == 2
    jas = result.items[0]
    assert jas.is_custom is True
    assert jas.matched_service_id is None
    assert jas.pricing_type == "custom"
    assert jas.subtotal_idr == 20000
    assert jas.needs_price_pick is False

    karpet = result.items[1]
    assert karpet.is_custom is True
    assert karpet.matched_service_id is None
    assert karpet.subtotal_idr is None
    assert karpet.needs_price_pick is True
    assert result.has_unpriced_items is True
    assert result.calculated_total_idr == 20000


def test_written_total_discrepancy_detected_on_paper_receipt() -> None:
    """Detect mismatch between handwritten paper total (Rp25.000) and catalog total (Rp28.000)."""
    extracted = GeminiExtractionOutput(
        doc_type="ORDER_LAUNDRY",
        transcript_or_summary="Nota tulis tangan 3,5 kg R1 tertulis total 25.000",
        customer_name="Mas Andi",
        items=[
            AIExtractedOrderItem(
                matched_service_id="svc-r1",
                raw_label="R1",
                qty=3.5,
                unit="kg",
                explicit_unit_price=None,
            )
        ],
        written_total_idr=25000,
        payment_status="BELUM_BAYAR",
    )

    result = calculate_extraction_pricing(extracted, WF_EXPRESS_CATALOG)

    assert result.calculated_total_idr == 28000
    assert result.written_total_idr == 25000
    assert result.discrepancy is not None
    assert result.discrepancy.written_total_idr == 25000
    assert result.discrepancy.calculated_total_idr == 28000
    assert result.discrepancy.difference_idr == 3000
    assert "Rp25.000" in result.discrepancy.message
    assert "Rp28.000" in result.discrepancy.message


def test_alias_fallback_resolves_catalog_even_if_service_id_omitted() -> None:
    """If Gemini misses matched_service_id but extracts raw_label='R1', deterministic lookup recovers it."""
    extracted = GeminiExtractionOutput(
        doc_type="ORDER_LAUNDRY",
        transcript_or_summary="2 kg R1",
        items=[
            AIExtractedOrderItem(
                matched_service_id=None,
                raw_label="R1",
                qty=2.0,
                unit="kg",
                explicit_unit_price=None,
            )
        ],
    )

    result = calculate_extraction_pricing(extracted, WF_EXPRESS_CATALOG)

    assert result.items[0].matched_service_id == "svc-r1"
    assert result.items[0].is_custom is False
    assert result.calculated_total_idr == 16000


def test_recalculate_transaction_items_enforces_server_math() -> None:
    """Server recalculation overrides tampered client subtotals for both PEMASUKAN and PENGELUARAN."""
    income_items = [
        TransactionLineItem(
            service_id="svc-r1",
            name="One day (R1)",
            qty=3.5,
            unit="kg",
            unit_price_idr=8000,
            subtotal_idr=1,  # tampered client value must be ignored
        ),
        TransactionLineItem(
            service_id="svc-bc",
            name="Bed Cover",
            qty=1,
            unit="pcs",
            unit_price_idr=30000,
            subtotal_idr=999999,  # tampered client value must be ignored
        ),
    ]
    normalized_income, income_total = recalculate_transaction_items("PEMASUKAN", income_items)
    assert income_total == 58000
    assert normalized_income[0]["subtotal_idr"] == 28000
    assert normalized_income[1]["subtotal_idr"] == 30000

    expense_items = [
        TransactionLineItem(
            name="Pewangi",
            qty=2,
            unit="jerigen",
            line_total_idr=70000,
            subtotal_idr=0,
        ),
        TransactionLineItem(
            name="Plastik packing",
            qty=1,
            unit="pack",
            line_total_idr=25000,
            subtotal_idr=0,
        ),
    ]
    normalized_expense, expense_total = recalculate_transaction_items("PENGELUARAN", expense_items)
    assert expense_total == 95000
    assert normalized_expense[0]["subtotal_idr"] == 70000
    assert normalized_expense[0]["line_total_idr"] == 70000


def test_inactive_draft_service_not_auto_matched() -> None:
    """Draft service (is_active=False) like Antar-Jemput without confirmed price is ignored in active lookup."""
    extracted = GeminiExtractionOutput(
        doc_type="ORDER_LAUNDRY",
        transcript_or_summary="Antar jemput 1 trip",
        items=[
            AIExtractedOrderItem(
                matched_service_id="svc-draft-delivery",
                raw_label="antar jemput",
                qty=1,
                unit="trip",
                explicit_unit_price=None,
            )
        ],
    )

    result = calculate_extraction_pricing(extracted, WF_EXPRESS_CATALOG)
    assert result.items[0].is_custom is True
    assert result.items[0].needs_price_pick is True
    assert result.items[0].matched_service_id is None


def test_empty_noisy_extraction_flags_unpriced_and_adds_helpful_warning() -> None:
    """When noisy audio or blurry receipt yields no items, warn clearly instead of silent Rp0."""
    extracted = GeminiExtractionOutput(
        doc_type="ORDER_LAUNDRY",
        transcript_or_summary="Suara sekitar terlalu ramai",
        items=[],
    )

    result = calculate_extraction_pricing(extracted, WF_EXPRESS_CATALOG)
    assert result.calculated_total_idr == 0
    assert result.has_unpriced_items is True
    assert len(result.warnings) >= 1
    assert "Belum ada item layanan" in result.warnings[0]

