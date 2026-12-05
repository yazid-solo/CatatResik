"""Daily and weekly Tutup Kas reconciliation summary backed by v_daily_cashflow."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.core.auth import ShopContext, get_current_shop
from app.core.utils import today_wib
from app.schemas.shop import DailyCashflowPoint, ReportPeriod, ReportSummaryResponse

router = APIRouter(prefix="/api/v1/reports", tags=["Reports & Tutup Kas"])


def _fetch_cashflow_rows(shop_ctx: ShopContext, start_date: date, end_date: date) -> list[dict[str, Any]]:
    res = (
        shop_ctx.db.table("v_daily_cashflow")
        .select(
            "cash_date, tanggal_wib, masuk_tunai, masuk_non_tunai, "
            "keluar_tunai, keluar_non_tunai, total_pengeluaran, "
            "saldo_laci_tunai, laba_bersih_kas"
        )
        .eq("shop_id", shop_ctx.shop_id)
        .gte("cash_date", start_date.isoformat())
        .lte("cash_date", end_date.isoformat())
        .order("cash_date", desc=False)
        .execute()
    )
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


@router.get(
    "/summary",
    response_model=ReportSummaryResponse,
    summary="Ringkasan Tutup Kas harian/mingguan (Saldo Laci Tunai vs QRIS/Transfer + Piutang Aktif)",
)
def get_cashflow_summary(
    period: ReportPeriod = Query(
        default="daily",
        description="Periode Tutup Kas: 'daily' (Hari Ini WIB) atau 'weekly' (7 Hari Terakhir WIB)",
    ),
    shop_ctx: ShopContext = Depends(get_current_shop),
) -> ReportSummaryResponse:
    """Read v_daily_cashflow (security_invoker=true) plus active BELUM_BAYAR receivables concurrently."""
    end_date = today_wib()
    start_date = end_date if period == "daily" else (end_date - timedelta(days=6))

    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            cashflow_future = pool.submit(_fetch_cashflow_rows, shop_ctx, start_date, end_date)
            unpaid_future = pool.submit(_fetch_unpaid_rows, shop_ctx)
            cashflow_rows = cashflow_future.result()
            unpaid_rows, unpaid_count = unpaid_future.result()
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Gagal memuat laporan Tutup Kas dari database.",
        ) from exc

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

    total_piutang_aktif = sum(int(row.get("total_idr") or 0) for row in unpaid_rows)

    return ReportSummaryResponse(
        period=period,
        start_date=start_date,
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

