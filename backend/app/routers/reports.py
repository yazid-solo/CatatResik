"""Daily, weekly, and monthly Tutup Kas reconciliation summary backed by v_daily_cashflow."""

from __future__ import annotations

import calendar
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, time, timedelta, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status

from app.core.auth import ShopContext, get_current_shop
from app.core.utils import WIB, today_wib
from app.schemas.shop import DailyCashflowPoint, ReportPeriod, ReportSummaryResponse
from app.services.excel_exporter import (
    XLSX_MEDIA_TYPE,
    build_export_filename,
    generate_report_xlsx,
)

router = APIRouter(prefix="/api/v1/reports", tags=["Reports & Tutup Kas"])


def _fetch_cashflow_rows(
    shop_ctx: ShopContext,
    start_date: date | None,
    end_date: date | None,
) -> list[dict[str, Any]]:
    query = (
        shop_ctx.db.table("v_daily_cashflow")
        .select(
            "cash_date, tanggal_wib, masuk_tunai, masuk_non_tunai, "
            "keluar_tunai, keluar_non_tunai, total_pengeluaran, "
            "saldo_laci_tunai, laba_bersih_kas"
        )
        .eq("shop_id", shop_ctx.shop_id)
    )
    if start_date is not None:
        query = query.gte("cash_date", start_date.isoformat())
    if end_date is not None:
        query = query.lte("cash_date", end_date.isoformat())
    res = query.order("cash_date", desc=False).execute()
    return res.data or []


def _fetch_unpaid_rows(shop_ctx: ShopContext) -> tuple[list[dict[str, Any]], int]:
    res = (
        shop_ctx.db.table("transactions")
        .select("total_idr", count="exact")
        .eq("shop_id", shop_ctx.shop_id)
        .eq("payment_status", "BELUM_BAYAR")
        .limit(1000)
        .execute()
    )
    rows = res.data or []
    exact_count = res.count if isinstance(res.count, int) else len(rows)
    return rows, exact_count


def resolve_report_date_range(
    period: ReportPeriod,
    end_date: date,
    month: str | None = None,
) -> tuple[date | None, date]:
    """Compute inclusive WIB date range for daily, weekly (7 days), monthly (YYYY-MM), or all-time."""
    if period == "all":
        return None, end_date
    if period == "daily":
        return end_date, end_date
    if period == "weekly":
        return end_date - timedelta(days=6), end_date

    if month is None:
        return end_date.replace(day=1), end_date

    year_str, month_str = month.split("-", 1)
    target_year = int(year_str)
    target_month = int(month_str)
    if target_year < 2000:
        raise ValueError("Tahun bulan laporan tidak valid.")
    if (target_year, target_month) > (end_date.year, end_date.month):
        raise ValueError("Bulan laporan tidak boleh melebihi bulan berjalan.")

    start = date(target_year, target_month, 1)
    if (target_year, target_month) == (end_date.year, end_date.month):
        return start, end_date

    last_day = calendar.monthrange(target_year, target_month)[1]
    return start, date(target_year, target_month, last_day)


def _fetch_period_transactions(
    shop_ctx: ShopContext,
    start_date: date | None,
    end_date: date,
) -> list[dict[str, Any]]:
    """Fetch transactions created OR paid inside [start_date, end_date] WIB (or all-time when start_date is None)."""
    query = (
        shop_ctx.db.table("transactions")
        .select(
            "receipt_code, type, customer_name, customer_wa, items_json, total_idr, "
            "payment_status, payment_method, laundry_status, source_type, notes, "
            "receipt_image_path, payment_proof_path, created_at, paid_at"
        )
        .eq("shop_id", shop_ctx.shop_id)
    )
    if start_date is not None:
        start_utc = datetime.combine(start_date, time.min, tzinfo=WIB).astimezone(timezone.utc)
        end_utc_excl = datetime.combine(end_date + timedelta(days=1), time.min, tzinfo=WIB).astimezone(
            timezone.utc
        )
        start_iso = start_utc.strftime("%Y-%m-%dT%H:%M:%SZ")
        end_iso = end_utc_excl.strftime("%Y-%m-%dT%H:%M:%SZ")
        query = query.or_(
            f"and(paid_at.gte.{start_iso},paid_at.lt.{end_iso}),"
            f"and(created_at.gte.{start_iso},created_at.lt.{end_iso})"
        )

    res = query.order("created_at", desc=True).limit(1000).execute()
    return res.data or []


def _assemble_summary(
    *,
    period: ReportPeriod,
    start_date: date | None,
    end_date: date,
    cashflow_rows: list[dict[str, Any]],
    unpaid_rows: list[dict[str, Any]],
    unpaid_count: int,
) -> ReportSummaryResponse:
    breakdown: list[DailyCashflowPoint] = []
    masuk_tunai = 0
    masuk_non_tunai = 0
    keluar_tunai = 0
    keluar_non_tunai = 0
    total_pengeluaran = 0
    saldo_laci_tunai = 0
    laba_bersih_kas = 0

    for row in cashflow_rows:
        point = DailyCashflowPoint.model_validate(
            {
                "cash_date": row.get("cash_date") or row.get("tanggal_wib"),
                "tanggal_wib": row.get("tanggal_wib") or row.get("cash_date"),
                "masuk_tunai": int(row.get("masuk_tunai") or 0),
                "masuk_non_tunai": int(row.get("masuk_non_tunai") or 0),
                "keluar_tunai": int(row.get("keluar_tunai") or 0),
                "keluar_non_tunai": int(row.get("keluar_non_tunai") or 0),
                "total_pengeluaran": int(row.get("total_pengeluaran") or 0),
                "saldo_laci_tunai": int(row.get("saldo_laci_tunai") or 0),
                "laba_bersih_kas": int(row.get("laba_bersih_kas") or 0),
            }
        )
        breakdown.append(point)
        masuk_tunai += point.masuk_tunai
        masuk_non_tunai += point.masuk_non_tunai
        keluar_tunai += point.keluar_tunai
        keluar_non_tunai += point.keluar_non_tunai
        total_pengeluaran += point.total_pengeluaran
        saldo_laci_tunai += point.saldo_laci_tunai
        laba_bersih_kas += point.laba_bersih_kas

    effective_start = start_date if start_date is not None else (breakdown[0].cash_date if breakdown else end_date)
    total_piutang_aktif = sum(int(row.get("total_idr") or 0) for row in unpaid_rows)

    return ReportSummaryResponse(
        period=period,
        start_date=effective_start,
        end_date=end_date,
        timezone="Asia/Jakarta",
        masuk_tunai=masuk_tunai,
        masuk_non_tunai=masuk_non_tunai,
        total_pemasukan_lunas=masuk_tunai + masuk_non_tunai,
        keluar_tunai=keluar_tunai,
        keluar_non_tunai=keluar_non_tunai,
        total_pengeluaran=total_pengeluaran,
        saldo_laci_tunai=saldo_laci_tunai,
        laba_bersih_kas=laba_bersih_kas,
        total_piutang_aktif=total_piutang_aktif,
        unpaid_count=unpaid_count,
        daily_breakdown=breakdown,
    )


@router.get(
    "/summary",
    response_model=ReportSummaryResponse,
    summary="Ringkasan Tutup Kas harian, mingguan, bulanan, atau keseluruhan (Saldo Laci Tunai vs QRIS/Transfer + Piutang Aktif)",
)
def get_cashflow_summary(
    period: ReportPeriod = Query(
        default="daily",
        description=(
            "Periode Tutup Kas: 'daily' (Hari Ini WIB), 'weekly' (7 Hari Terakhir WIB), "
            "'monthly' (Bulan berjalan atau bulan tertentu via month=YYYY-MM), atau 'all' (Akumulasi keseluruhan)"
        ),
    ),
    month: str | None = Query(
        default=None,
        pattern=r"^\d{4}-(0[1-9]|1[0-2])$",
        description="Opsional (khusus period=monthly): target bulan format YYYY-MM, misal 2026-11 untuk bulan kemarin",
    ),
    shop_ctx: ShopContext = Depends(get_current_shop),
) -> ReportSummaryResponse:
    """Read v_daily_cashflow (security_invoker=true) plus active BELUM_BAYAR receivables concurrently."""
    today = today_wib()
    try:
        start_date, end_date = resolve_report_date_range(period, today, month=month)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc

    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            cashflow_future = pool.submit(_fetch_cashflow_rows, shop_ctx, start_date, end_date)
            unpaid_future = pool.submit(_fetch_unpaid_rows, shop_ctx)
            cashflow_rows = cashflow_future.result()
            unpaid_rows, unpaid_count = unpaid_future.result()
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Gagal memuat laporan Tutup Kas. Silakan coba muat ulang.",
        ) from exc

    return _assemble_summary(
        period=period,
        start_date=start_date,
        end_date=end_date,
        cashflow_rows=cashflow_rows,
        unpaid_rows=unpaid_rows,
        unpaid_count=unpaid_count,
    )


@router.get(
    "/export",
    summary="Unduh laporan Tutup Kas & Rincian Transaksi dalam format Excel (.xlsx)",
)
def export_cashflow_excel(
    period: ReportPeriod = Query(
        default="daily",
        description="Periode laporan Excel: 'daily', 'weekly', atau 'monthly'",
    ),
    month: str | None = Query(
        default=None,
        pattern=r"^\d{4}-(0[1-9]|1[0-2])$",
        description="Opsional (khusus period=monthly): target bulan format YYYY-MM",
    ),
    shop_ctx: ShopContext = Depends(get_current_shop),
) -> Response:
    """Export daily, weekly, or monthly Tutup Kas summary + itemized transactions as .xlsx under RLS."""
    today = today_wib()
    try:
        start_date, end_date = resolve_report_date_range(period, today, month=month)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc

    try:
        with ThreadPoolExecutor(max_workers=3) as pool:
            cashflow_future = pool.submit(_fetch_cashflow_rows, shop_ctx, start_date, end_date)
            unpaid_future = pool.submit(_fetch_unpaid_rows, shop_ctx)
            tx_future = pool.submit(_fetch_period_transactions, shop_ctx, start_date, end_date)
            cashflow_rows = cashflow_future.result()
            unpaid_rows, unpaid_count = unpaid_future.result()
            period_tx = tx_future.result()
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Gagal menyiapkan file Excel laporan. Silakan coba lagi.",
        ) from exc

    summary = _assemble_summary(
        period=period,
        start_date=start_date,
        end_date=end_date,
        cashflow_rows=cashflow_rows,
        unpaid_rows=unpaid_rows,
        unpaid_count=unpaid_count,
    )
    xlsx_bytes = generate_report_xlsx(
        shop_name=shop_ctx.shop_name,
        summary=summary,
        transactions=period_tx,
    )
    filename = build_export_filename(summary)

    return Response(
        content=xlsx_bytes,
        media_type=XLSX_MEDIA_TYPE,
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
        },
    )

