"""Deterministic Pricing Engine (100% pure Python — AI never computes final totals)."""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any

from app.core.utils import MAX_IDR_AMOUNT
from app.schemas.ai import (
    AIExtractedOrderItem,
    GeminiExtractionOutput,
    PricedExpenseItem,
    PricedOrderItem,
    PricingResult,
    TotalDiscrepancy,
)
from app.schemas.transactions import TransactionLineItem, TransactionType


def format_idr(amount: int) -> str:
    """Format integer Rupiah amount using Indonesian dot thousands separator."""
    return f"Rp{amount:,}".replace(",", ".")


def _normalize_label(text: str) -> str:
    return " ".join(text.strip().lower().split())


def _resolve_catalog_service(
    item: AIExtractedOrderItem,
    catalog_by_id: dict[str, dict[str, Any]],
    catalog_by_alias: dict[str, dict[str, Any]],
) -> dict[str, Any] | None:
    """Resolve an extracted item against the shop's active service catalog.

    1. Exact UUID match on matched_service_id.
    2. Deterministic fallback match on normalized service name or aliases.
    3. Returns None for custom non-catalog items.
    """
    if item.matched_service_id:
        direct = catalog_by_id.get(item.matched_service_id.strip())
        if direct is not None:
            return direct

    normalized_label = _normalize_label(item.raw_label)
    if normalized_label:
        by_alias = catalog_by_alias.get(normalized_label)
        if by_alias is not None:
            return by_alias

    return None


def _build_catalog_indexes(
    catalog: Sequence[dict[str, Any]],
) -> tuple[dict[str, dict[str, Any]], dict[str, dict[str, Any]]]:
    by_id: dict[str, dict[str, Any]] = {}
    by_alias: dict[str, dict[str, Any]] = {}

    for svc in catalog:
        if not svc.get("is_active", True):
            continue
        svc_id = str(svc["id"])
        by_id[svc_id] = svc

        name_key = _normalize_label(str(svc.get("name", "")))
        if name_key and name_key not in by_alias:
            by_alias[name_key] = svc

        for alias in svc.get("aliases") or []:
            alias_key = _normalize_label(str(alias))
            if alias_key and alias_key not in by_alias:
                by_alias[alias_key] = svc

    return by_id, by_alias


def _build_quick_prices(service: dict[str, Any]) -> list[int]:
    quick_prices = [int(p) for p in (service.get("quick_prices") or []) if p is not None and int(p) >= 0]
    if quick_prices:
        return sorted(set(quick_prices))

    min_p = service.get("min_price_idr")
    max_p = service.get("max_price_idr")
    if min_p is not None and max_p is not None:
        if min_p == max_p:
            return [int(min_p)]
        return [int(min_p), int(max_p)]
    return []


def _build_discrepancy(written_total_idr: int | None, calculated_total_idr: int) -> TotalDiscrepancy | None:
    if written_total_idr is None:
        return None
    if written_total_idr == calculated_total_idr:
        return None

    diff = calculated_total_idr - written_total_idr
    message = (
        f"Di nota tertulis {format_idr(written_total_idr)}, "
        f"hitungan katalog {format_idr(calculated_total_idr)} "
        f"(selisih {format_idr(abs(diff))})."
    )
    return TotalDiscrepancy(
        written_total_idr=written_total_idr,
        calculated_total_idr=calculated_total_idr,
        difference_idr=diff,
        message=message,
    )


def calculate_extraction_pricing(
    extracted: GeminiExtractionOutput,
    catalog: Sequence[dict[str, Any]],
) -> PricingResult:
    """Compute deterministic line subtotals, range-picker flags, and grand total."""
    warnings: list[str] = []
    if extracted.warning_note:
        warnings.append(extracted.warning_note.strip())

    if extracted.doc_type == "PENGELUARAN":
        return _price_expense(extracted, warnings)

    if extracted.doc_type == "BUKTI_BAYAR":
        return PricingResult(
            transaction_type="PEMASUKAN",
            items=[],
            expense_items=[],
            calculated_total_idr=extracted.written_total_idr or 0,
            has_unpriced_items=extracted.written_total_idr is None,
            written_total_idr=extracted.written_total_idr,
            discrepancy=None,
            payment_status="LUNAS",
            payment_method=extracted.payment_method or "QRIS",
            warnings=warnings,
        )

    return _price_laundry_order(extracted, catalog, warnings)


def _price_laundry_order(
    extracted: GeminiExtractionOutput,
    catalog: Sequence[dict[str, Any]],
    warnings: list[str],
) -> PricingResult:
    by_id, by_alias = _build_catalog_indexes(catalog)
    priced_items: list[PricedOrderItem] = []

    for raw_item in extracted.items:
        service = _resolve_catalog_service(raw_item, by_id, by_alias)

        if service is None:
            # Custom non-catalog item fallback (matched_service_id = None)
            if raw_item.explicit_unit_price is not None:
                unit_price = int(raw_item.explicit_unit_price)
                subtotal = int(round(raw_item.qty * unit_price))
                priced_items.append(
                    PricedOrderItem(
                        matched_service_id=None,
                        service_name=raw_item.raw_label.strip(),
                        raw_label=raw_item.raw_label.strip(),
                        category="lainnya",
                        qty=raw_item.qty,
                        unit=raw_item.unit.strip(),
                        pricing_type="custom",
                        unit_price_idr=unit_price,
                        subtotal_idr=subtotal,
                        needs_price_pick=False,
                        is_custom=True,
                    )
                )
            else:
                msg = f"Item '{raw_item.raw_label.strip()}' di luar katalog belum memiliki harga satuan."
                warnings.append(msg)
                priced_items.append(
                    PricedOrderItem(
                        matched_service_id=None,
                        service_name=raw_item.raw_label.strip(),
                        raw_label=raw_item.raw_label.strip(),
                        category="lainnya",
                        qty=raw_item.qty,
                        unit=raw_item.unit.strip(),
                        pricing_type="custom",
                        unit_price_idr=None,
                        subtotal_idr=None,
                        needs_price_pick=True,
                        is_custom=True,
                        price_warning=msg,
                    )
                )
            continue

        svc_id = str(service["id"])
        svc_name = str(service["name"])
        svc_unit = str(service.get("unit") or raw_item.unit).strip()
        svc_category = service.get("category")
        pricing_type = str(service.get("pricing_type") or "fixed")

        if pricing_type == "range":
            min_price = service.get("min_price_idr")
            max_price = service.get("max_price_idr")
            quick_prices = _build_quick_prices(service)

            if raw_item.explicit_unit_price is not None:
                unit_price = int(raw_item.explicit_unit_price)
                subtotal = int(round(raw_item.qty * unit_price))
                price_warning: str | None = None
                if (
                    min_price is not None
                    and max_price is not None
                    and not (int(min_price) <= unit_price <= int(max_price))
                ):
                    price_warning = (
                        f"Harga {svc_name} ({format_idr(unit_price)}) di luar rentang katalog "
                        f"({format_idr(int(min_price))} - {format_idr(int(max_price))})."
                    )
                    warnings.append(price_warning)

                priced_items.append(
                    PricedOrderItem(
                        matched_service_id=svc_id,
                        service_name=svc_name,
                        raw_label=raw_item.raw_label.strip(),
                        category=svc_category,
                        qty=raw_item.qty,
                        unit=svc_unit,
                        pricing_type="range",
                        unit_price_idr=unit_price,
                        subtotal_idr=subtotal,
                        needs_price_pick=False,
                        min_price_idr=int(min_price) if min_price is not None else None,
                        max_price_idr=int(max_price) if max_price is not None else None,
                        quick_prices=quick_prices,
                        is_custom=False,
                        price_warning=price_warning,
                    )
                )
            else:
                range_label = (
                    f"{format_idr(int(min_price))} - {format_idr(int(max_price))}"
                    if min_price is not None and max_price is not None
                    else "tarif toko"
                )
                msg = f"Pilih tarif {svc_name} ({range_label})."
                if msg not in warnings:
                    warnings.append(msg)

                priced_items.append(
                    PricedOrderItem(
                        matched_service_id=svc_id,
                        service_name=svc_name,
                        raw_label=raw_item.raw_label.strip(),
                        category=svc_category,
                        qty=raw_item.qty,
                        unit=svc_unit,
                        pricing_type="range",
                        unit_price_idr=None,
                        subtotal_idr=None,
                        needs_price_pick=True,
                        min_price_idr=int(min_price) if min_price is not None else None,
                        max_price_idr=int(max_price) if max_price is not None else None,
                        quick_prices=quick_prices,
                        is_custom=False,
                        price_warning=msg,
                    )
                )
        else:
            # Fixed catalog service: ALWAYS enforce authoritative catalog price (prevents prompt
            # injection in audio/photo from silently overriding fixed rates to Rp0/Rp1).
            # If input explicitly mentioned a conflicting rate, surface a visible HITL warning.
            catalog_price = service.get("price_idr")
            unit_price_opt = (
                int(catalog_price)
                if catalog_price is not None
                else (int(raw_item.explicit_unit_price) if raw_item.explicit_unit_price is not None else None)
            )
            if unit_price_opt is None:
                msg = f"Tarif tetap layanan '{svc_name}' belum diisi."
                warnings.append(msg)
                priced_items.append(
                    PricedOrderItem(
                        matched_service_id=svc_id,
                        service_name=svc_name,
                        raw_label=raw_item.raw_label.strip(),
                        category=svc_category,
                        qty=raw_item.qty,
                        unit=svc_unit,
                        pricing_type="fixed",
                        unit_price_idr=None,
                        subtotal_idr=None,
                        needs_price_pick=True,
                        is_custom=False,
                        price_warning=msg,
                    )
                )
            else:
                price_warning = None
                if (
                    catalog_price is not None
                    and raw_item.explicit_unit_price is not None
                    and int(raw_item.explicit_unit_price) != int(catalog_price)
                ):
                    price_warning = (
                        f"Tarif katalog '{svc_name}' adalah {format_idr(int(catalog_price))} "
                        f"(pada catatan tertulis {format_idr(int(raw_item.explicit_unit_price))} — "
                        "tetap memakai tarif katalog; ubah manual bila memang diskon)."
                    )
                    warnings.append(price_warning)

                subtotal = int(round(raw_item.qty * unit_price_opt))
                priced_items.append(
                    PricedOrderItem(
                        matched_service_id=svc_id,
                        service_name=svc_name,
                        raw_label=raw_item.raw_label.strip(),
                        category=svc_category,
                        qty=raw_item.qty,
                        unit=svc_unit,
                        pricing_type="fixed",
                        unit_price_idr=unit_price_opt,
                        subtotal_idr=subtotal,
                        needs_price_pick=False,
                        is_custom=False,
                        price_warning=price_warning,
                    )
                )

    calculated_total = sum(
        item.subtotal_idr for item in priced_items if item.subtotal_idr is not None
    )
    if calculated_total > MAX_IDR_AMOUNT:
        warnings.append(
            f"Total hitungan ({format_idr(calculated_total)}) melebihi batas wajar "
            f"{format_idr(MAX_IDR_AMOUNT)}. Mohon periksa kembali jumlah atau tarif item."
        )
    has_unpriced = any(item.needs_price_pick for item in priced_items) or len(priced_items) == 0

    if not priced_items and not warnings:
        warnings.append(
            "Belum ada item layanan yang terbaca jelas. Anda dapat mengulang rekaman/foto atau menambah item secara manual."
        )

    discrepancy: TotalDiscrepancy | None = None
    if not has_unpriced:
        discrepancy = _build_discrepancy(extracted.written_total_idr, calculated_total)
        if discrepancy is not None:
            warnings.append(discrepancy.message)

    payment_status = extracted.payment_status or "BELUM_BAYAR"
    payment_method = extracted.payment_method
    if payment_status == "LUNAS" and payment_method is None:
        payment_method = "TUNAI"

    return PricingResult(
        transaction_type="PEMASUKAN",
        items=priced_items,
        expense_items=[],
        calculated_total_idr=calculated_total,
        has_unpriced_items=has_unpriced,
        written_total_idr=extracted.written_total_idr,
        discrepancy=discrepancy,
        payment_status=payment_status,
        payment_method=payment_method,
        warnings=_dedupe_strings(warnings),
    )


def _price_expense(
    extracted: GeminiExtractionOutput,
    warnings: list[str],
) -> PricingResult:
    priced_expenses: list[PricedExpenseItem] = []

    for exp in extracted.expense_items:
        # CRITICAL: line_total_idr is ALREADY the total for the line (never multiply by qty).
        line_total = int(exp.line_total_idr)
        priced_expenses.append(
            PricedExpenseItem(
                name=exp.name.strip(),
                qty=exp.qty,
                unit=exp.unit.strip(),
                line_total_idr=line_total,
                subtotal_idr=line_total,
            )
        )

    if not priced_expenses and extracted.written_total_idr is not None:
        fallback_name = extracted.transcript_or_summary.strip()[:80] or "Pengeluaran Operasional"
        line_total = int(extracted.written_total_idr)
        priced_expenses.append(
            PricedExpenseItem(
                name=fallback_name,
                qty=1.0,
                unit="pcs",
                line_total_idr=line_total,
                subtotal_idr=line_total,
            )
        )

    calculated_total = sum(item.line_total_idr for item in priced_expenses)
    if calculated_total > MAX_IDR_AMOUNT:
        warnings.append(
            f"Total pengeluaran ({format_idr(calculated_total)}) melebihi batas wajar "
            f"{format_idr(MAX_IDR_AMOUNT)}. Mohon periksa kembali nominal item."
        )
    discrepancy = (
        _build_discrepancy(extracted.written_total_idr, calculated_total)
        if priced_expenses
        else None
    )
    if discrepancy is not None:
        warnings.append(discrepancy.message)

    return PricingResult(
        transaction_type="PENGELUARAN",
        items=[],
        expense_items=priced_expenses,
        calculated_total_idr=calculated_total,
        has_unpriced_items=len(priced_expenses) == 0,
        written_total_idr=extracted.written_total_idr,
        discrepancy=discrepancy,
        payment_status="LUNAS",
        payment_method=extracted.payment_method or "TUNAI",
        warnings=_dedupe_strings(warnings),
    )


def recalculate_transaction_items(
    tx_type: TransactionType,
    items: Sequence[TransactionLineItem],
) -> tuple[list[dict[str, Any]], int]:
    """Recalculate item subtotals and transaction total strictly on the server.

    - PEMASUKAN: subtotal_idr = round(qty * unit_price_idr)
    - PENGELUARAN: uses line_total_idr directly (no qty multiplication)
    """
    normalized_items: list[dict[str, Any]] = []
    grand_total = 0

    for item in items:
        if tx_type == "PEMASUKAN":
            if item.unit_price_idr is None:
                raise ValueError(f"Layanan '{item.name}' wajib memiliki tarif satuan.")
            unit_price = int(item.unit_price_idr)
            subtotal = int(round(item.qty * unit_price))
            grand_total += subtotal
            normalized_items.append(
                {
                    "service_id": item.service_id,
                    "name": item.name,
                    "qty": item.qty,
                    "unit": item.unit,
                    "unit_price_idr": unit_price,
                    "subtotal_idr": subtotal,
                    "is_custom": item.is_custom or (item.service_id is None),
                }
            )
        else:
            if item.line_total_idr is not None:
                line_total = int(item.line_total_idr)
            elif item.unit_price_idr is not None:
                line_total = int(round(item.qty * item.unit_price_idr))
            else:
                raise ValueError(f"Item pengeluaran '{item.name}' wajib memiliki nominal total.")
            grand_total += line_total
            normalized_items.append(
                {
                    "service_id": None,
                    "name": item.name,
                    "qty": item.qty,
                    "unit": item.unit,
                    "line_total_idr": line_total,
                    "subtotal_idr": line_total,
                    "is_custom": True,
                }
            )

    if grand_total > MAX_IDR_AMOUNT:
        raise ValueError(
            f"Total transaksi ({format_idr(grand_total)}) melebihi batas wajar maksimal "
            f"{format_idr(MAX_IDR_AMOUNT)}."
        )

    return normalized_items, grand_total


def _dedupe_strings(values: Sequence[str]) -> list[str]:
    result: list[str] = []
    seen: set[str] = set()
    for val in values:
        cleaned = val.strip()
        if cleaned and cleaned not in seen:
            seen.add(cleaned)
            result.append(cleaned)
    return result

