"""Unit tests for Smart QRIS Auto-Matcher (qris_matcher.py)."""

from __future__ import annotations

from app.services.qris_matcher import (
    compute_name_similarity,
    match_qris_payment,
    normalize_person_name,
)

UNPAID_BILLS = [
    {
        "id": "tx-andi-58k",
        "receipt_code": "#CR-014",
        "customer_name": "Mas Andi",
        "customer_wa": "6281234567890",
        "total_idr": 58000,
        "created_at": "2026-12-05T08:00:00+00:00",
    },
    {
        "id": "tx-nisa-58k",
        "receipt_code": "#CR-015",
        "customer_name": "Mbak Nisa",
        "customer_wa": "6281999888777",
        "total_idr": 58000,
        "created_at": "2026-12-05T09:00:00+00:00",
    },
    {
        "id": "tx-bagus-40k",
        "receipt_code": "#CR-016",
        "customer_name": "Mas Bagus",
        "customer_wa": None,
        "total_idr": 40000,
        "created_at": "2026-12-05T10:00:00+00:00",
    },
]


def test_normalize_person_name_strips_indonesian_honorifics() -> None:
    assert normalize_person_name("Mas Andi") == "andi"
    assert normalize_person_name("Mbak Nisa Rahma") == "nisa rahma"
    assert normalize_person_name("Bpk. Hendra") == "hendra"
    assert normalize_person_name("  ") == ""


def test_name_similarity_matches_first_name_against_full_bank_sender_name() -> None:
    sim = compute_name_similarity("ANDI PRATAMA", "Mas Andi")
    assert sim >= 0.90
    assert compute_name_similarity("Budi Santoso", "Mbak Nisa") < 0.40


def test_qris_match_breaks_same_amount_tie_by_sender_name() -> None:
    """Smart QRIS tie-breaking: QRIS Rp58.000 from 'ANDI PRATAMA' picks Mas Andi over Mbak Nisa."""
    result = match_qris_payment(
        amount_idr=58000,
        sender_name="ANDI PRATAMA",
        unpaid_transactions=UNPAID_BILLS,
        ai_suggested_tx_id="tx-andi-58k",
        ai_confidence=0.96,
        payment_method="QRIS",
    )

    assert result.is_payment_proof is True
    assert result.best_match is not None
    assert result.best_match.transaction_id == "tx-andi-58k"
    assert result.best_match.receipt_code == "#CR-014"
    assert result.best_match.amount_exact is True
    assert result.best_match.score >= 0.90
    assert len(result.candidates) == 2  # Both 58k bills surfaced, Mas Andi ranked #1


def test_qris_match_exact_amount_without_sender_name() -> None:
    """Some QRIS receipts omit sender name; exact amount alone still suggests the unpaid bill."""
    result = match_qris_payment(
        amount_idr=40000,
        sender_name=None,
        unpaid_transactions=UNPAID_BILLS,
        payment_method="QRIS",
    )

    assert result.best_match is not None
    assert result.best_match.transaction_id == "tx-bagus-40k"
    assert result.best_match.amount_exact is True
    assert result.best_match.score >= 0.60


def test_qris_match_no_candidate_when_amount_unrelated() -> None:
    """Unrelated transfer amount must NOT falsely match an existing unpaid bill."""
    result = match_qris_payment(
        amount_idr=125000,
        sender_name="Rina Wijaya",
        unpaid_transactions=UNPAID_BILLS,
        payment_method="TRANSFER",
    )

    assert result.best_match is None
    assert result.candidates == []

