"""Smart QRIS Auto-Matcher and customer WhatsApp history lookup."""

from __future__ import annotations

import re
from collections.abc import Sequence
from difflib import SequenceMatcher
from typing import Any

from supabase import Client

from app.core.utils import escape_postgrest_like
from app.schemas.ai import QrisMatchCandidate, QrisMatchResult
from app.schemas.transactions import PaymentMethod

_HONORIFICS: frozenset[str] = frozenset(
    {
        "mas",
        "mbak",
        "mba",
        "pak",
        "bapak",
        "bpk",
        "bu",
        "ibu",
        "kak",
        "kakak",
        "bang",
        "abang",
        "dek",
        "dik",
        "adek",
        "sdr",
        "sdri",
        "tn",
        "ny",
    }
)


def normalize_person_name(name: str | None) -> str:
    """Normalize Indonesian customer/sender names by removing honorifics & punctuation."""
    if not name:
        return ""
    cleaned = re.sub(r"[^a-zA-Z0-9\s]+", " ", name.lower())
    tokens = [tok for tok in cleaned.split() if tok and tok not in _HONORIFICS]
    return " ".join(tokens)


def compute_name_similarity(sender_name: str | None, customer_name: str | None) -> float:
    """Compute normalized name similarity between QRIS sender and laundry customer (0.0-1.0)."""
    norm_sender = normalize_person_name(sender_name)
    norm_customer = normalize_person_name(customer_name)
    if not norm_sender or not norm_customer:
        return 0.0

    if norm_sender == norm_customer:
        return 1.0

    sender_tokens = set(norm_sender.split())
    customer_tokens = set(norm_customer.split())

    # Full token containment handles "Mas Andi" vs "ANDI PRATAMA" from bank/QRIS proofs.
    if sender_tokens.issubset(customer_tokens) or customer_tokens.issubset(sender_tokens):
        return 0.92

    overlap = len(sender_tokens & customer_tokens)
    union = len(sender_tokens | customer_tokens)
    jaccard = overlap / union if union else 0.0
    seq_ratio = SequenceMatcher(None, norm_sender, norm_customer).ratio()

    return round(min(1.0, max(seq_ratio, (0.55 * jaccard) + (0.45 * seq_ratio))), 4)


def match_qris_payment(
    *,
    amount_idr: int | None,
    sender_name: str | None,
    unpaid_transactions: Sequence[dict[str, Any]],
    ai_suggested_tx_id: str | None = None,
    ai_confidence: float | None = None,
    payment_method: PaymentMethod | None = "QRIS",
) -> QrisMatchResult:
    """Rank active BELUM_BAYAR bills matching a payment proof to prevent double revenue."""
    candidates: list[QrisMatchCandidate] = []

    for tx in unpaid_transactions:
        tx_id = str(tx["id"])
        tx_total = int(tx.get("total_idr") or 0)
        tx_customer = tx.get("customer_name")
        tx_wa = tx.get("customer_wa")
        tx_code = str(tx.get("receipt_code") or "")
        tx_created = str(tx.get("created_at")) if tx.get("created_at") is not None else None

        amount_exact = amount_idr is not None and tx_total == amount_idr
        amount_score = 0.0
        reason_parts: list[str] = []

        if amount_idr is not None and amount_idr > 0:
            if amount_exact:
                amount_score = 0.65
                reason_parts.append(f"Nominal cocok persis (Rp{tx_total:,})".replace(",", "."))
            else:
                diff = abs(tx_total - amount_idr)
                tolerance = max(1000, int(round(tx_total * 0.02)))
                if diff <= tolerance:
                    amount_score = 0.35
                    reason_parts.append(
                        f"Nominal mendekati (selisih Rp{diff:,})".replace(",", ".")
                    )

        name_sim = compute_name_similarity(sender_name, tx_customer)
        name_score = 0.30 * name_sim
        if name_sim >= 0.7:
            reason_parts.append("Nama pelanggan cocok")
        elif name_sim >= 0.45:
            reason_parts.append("Nama pelanggan mirip")

        ai_bonus = 0.0
        if ai_suggested_tx_id and ai_suggested_tx_id.strip() == tx_id:
            conf = float(ai_confidence) if ai_confidence is not None else 0.8
            ai_bonus = 0.05 * max(0.0, min(1.0, conf))

        total_score = round(min(1.0, amount_score + name_score + ai_bonus), 4)

        # Require meaningful amount match or strong name + near amount match
        if total_score < 0.50:
            continue

        candidates.append(
            QrisMatchCandidate(
                transaction_id=tx_id,
                receipt_code=tx_code,
                customer_name=tx_customer,
                customer_wa=tx_wa,
                total_idr=tx_total,
                created_at=tx_created,
                score=total_score,
                amount_exact=amount_exact,
                name_similarity=round(name_sim, 4),
                reason="; ".join(reason_parts) or "Kandidat tagihan belum bayar cocok",
            )
        )

    candidates.sort(
        key=lambda c: (c.amount_exact, c.score, c.name_similarity, c.created_at or ""),
        reverse=True,
    )

    best_match = candidates[0] if (candidates and candidates[0].score >= 0.60) else None

    return QrisMatchResult(
        is_payment_proof=True,
        detected_amount_idr=amount_idr,
        sender_name=sender_name,
        payment_method=payment_method or "QRIS",
        best_match=best_match,
        candidates=candidates[:5],
    )


def lookup_customer_wa_from_history(
    db: Client,
    shop_id: str,
    customer_name: str | None,
) -> str | None:
    """Auto-lookup most recent customer_wa from the shop's own transaction history (RLS-scoped)."""
    if not customer_name or not customer_name.strip():
        return None

    target_raw = customer_name.strip()
    target_norm = normalize_person_name(target_raw)
    if not target_norm:
        return None

    try:
        # Fast path using partial index idx_tx_shop_cust_wa (escape SQL LIKE wildcards)
        exact_res = (
            db.table("transactions")
            .select("customer_name, customer_wa, created_at")
            .eq("shop_id", shop_id)
            .not_.is_("customer_wa", "null")
            .ilike("customer_name", escape_postgrest_like(target_raw))
            .order("created_at", desc=True)
            .limit(1)
            .execute()
        )
        exact_rows = exact_res.data or []
        if exact_rows and exact_rows[0].get("customer_wa"):
            return str(exact_rows[0]["customer_wa"])

        # Fallback: match honorific-stripped name across recent customers with WA numbers
        recent_res = (
            db.table("transactions")
            .select("customer_name, customer_wa, created_at")
            .eq("shop_id", shop_id)
            .not_.is_("customer_wa", "null")
            .order("created_at", desc=True)
            .limit(100)
            .execute()
        )
        for row in recent_res.data or []:
            wa = row.get("customer_wa")
            if not wa:
                continue
            if normalize_person_name(row.get("customer_name")) == target_norm:
                return str(wa)
    except Exception:
        return None

    return None

