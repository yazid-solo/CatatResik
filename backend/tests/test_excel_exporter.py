"""Unit and security tests for CatatResik OOXML Excel (.xlsx) report exporter."""

from __future__ import annotations

import io
import xml.etree.ElementTree as ET
import zipfile
from datetime import date
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient

from app.core.auth import AuthenticatedContext, ShopContext, get_current_shop
from app.main import app
from app.schemas.shop import DailyCashflowPoint, ReportSummaryResponse
from app.services.excel_exporter import (
    XLSX_MEDIA_TYPE,
    build_export_filename,
    generate_report_xlsx,
    sanitize_excel_text,
)

client = TestClient(app)

_REQUIRED_XLSX_PARTS = {
    "[Content_Types].xml",
    "_rels/.rels",
    "xl/workbook.xml",
    "xl/_rels/workbook.xml.rels",
    "xl/styles.xml",
    "xl/worksheets/sheet1.xml",
    "xl/worksheets/sheet2.xml",
}


def _sample_summary(period: str = "monthly") -> ReportSummaryResponse:
    return ReportSummaryResponse(
        period=period,  # type: ignore[arg-type]
        start_date=date(2026, 11, 1),
        end_date=date(2026, 11, 30),
        timezone="Asia/Jakarta",
        masuk_tunai=120000,
        masuk_non_tunai=85000,
        total_pemasukan_lunas=205000,
        keluar_tunai=35000,
        keluar_non_tunai=15000,
        total_pengeluaran=50000,
        saldo_laci_tunai=85000,
        laba_bersih_kas=155000,
        total_piutang_aktif=40000,
        unpaid_count=2,
        daily_breakdown=[
            DailyCashflowPoint(
                cash_date=date(2026, 11, 15),
                tanggal_wib=date(2026, 11, 15),
                masuk_tunai=120000,
                masuk_non_tunai=85000,
                keluar_tunai=35000,
                keluar_non_tunai=15000,
                total_pengeluaran=50000,
                saldo_laci_tunai=85000,
                laba_bersih_kas=155000,
            )
        ],
    )


def test_sanitize_excel_text_neutralizes_formula_injection_and_control_chars() -> None:
    """All OWASP Excel Formula/DDE prefixes must be prefixed with apostrophe and control chars stripped."""
    assert sanitize_excel_text("=CMD|' /C calc'!A0").startswith("'")
    assert sanitize_excel_text("+SUM(A1:A10)").startswith("'")
    assert sanitize_excel_text("-2+3").startswith("'")
    assert sanitize_excel_text("@HYPERLINK(\"http://evil.invalid\")").startswith("'")
    assert sanitize_excel_text("  =1+1").startswith("'")
    assert "\x00" not in sanitize_excel_text("Bu Sari\x00\x0b\x0c")
    assert sanitize_excel_text("6281234567890") == "6281234567890"


def test_generate_report_xlsx_is_valid_ooxml_with_two_sheets_and_safe_cells() -> None:
    """Generated .xlsx must be a valid ZIP with well-formed XML in every part and safe text cells."""
    summary = _sample_summary("monthly")
    transactions = [
        {
            "receipt_code": "#CR-001",
            "type": "PEMASUKAN",
            "customer_name": "=HYPERLINK(\"http://evil.test\",\"Klik\")",
            "customer_wa": "6281234567890",
            "items_json": [
                {"name": "One day (R1)", "qty": 3.5, "unit": "kg", "subtotal_idr": 28000},
                {"name": "Bed Cover", "qty": 1, "unit": "pcs", "subtotal_idr": 30000},
            ],
            "total_idr": 58000,
            "payment_status": "LUNAS",
            "payment_method": "QRIS",
            "laundry_status": "SELESAI",
            "source_type": "SUARA",
            "notes": "Catatan\x00aman & <bersih>",
            "receipt_image_path": "53f7014c-0edd-449e-89f3-d71b9dd28050/tx1_receipt.jpg",
            "payment_proof_path": "53f7014c-0edd-449e-89f3-d71b9dd28050/tx1_payment.jpg",
            "created_at": "2026-11-15T07:10:00Z",
            "paid_at": "2026-11-15T08:00:00Z",
        }
    ]

    raw_bytes = generate_report_xlsx(
        shop_name="Laundry WF Express",
        summary=summary,
        transactions=transactions,
    )
    assert raw_bytes[:2] == b"PK"

    with zipfile.ZipFile(io.BytesIO(raw_bytes), "r") as zf:
        names = set(zf.namelist())
        assert _REQUIRED_XLSX_PARTS.issubset(names)

        # Every XML part must parse cleanly with zero malformed XML errors.
        for name in _REQUIRED_XLSX_PARTS:
            ET.fromstring(zf.read(name))

        workbook_xml = zf.read("xl/workbook.xml").decode("utf-8")
        assert "Ringkasan Tutup Kas" in workbook_xml
        assert "Rincian Transaksi" in workbook_xml

        sheet1_xml = zf.read("xl/worksheets/sheet1.xml").decode("utf-8")
        assert "Laundry WF Express" in sheet1_xml
        assert "<v>85000</v>" in sheet1_xml  # saldo_laci_tunai
        assert "<v>155000</v>" in sheet1_xml  # laba_bersih_kas

        sheet2_xml = zf.read("xl/worksheets/sheet2.xml").decode("utf-8")
        assert "#CR-001" in sheet2_xml
        assert "6281234567890" in sheet2_xml
        # Formula injection payload must be escaped with leading apostrophe
        assert "'=HYPERLINK(" in sheet2_xml
        assert "3,5 kg One day (R1); 1 pcs Bed Cover" in sheet2_xml
        assert "Foto Nota + Bukti Bayar" in sheet2_xml


def test_build_export_filename_for_all_periods() -> None:
    daily = _sample_summary("daily")
    daily.start_date = date(2026, 12, 5)
    daily.end_date = date(2026, 12, 5)
    assert build_export_filename(daily) == "CatatResik_Laporan_Harian_2026-12-05.xlsx"

    weekly = _sample_summary("weekly")
    weekly.start_date = date(2026, 11, 29)
    weekly.end_date = date(2026, 12, 5)
    assert build_export_filename(weekly) == "CatatResik_Laporan_Mingguan_2026-11-29_sd_2026-12-05.xlsx"

    monthly = _sample_summary("monthly")
    assert build_export_filename(monthly) == "CatatResik_Laporan_Bulanan_2026-11.xlsx"

    all_time = _sample_summary("all")
    all_time.end_date = date(2026, 12, 6)
    assert build_export_filename(all_time) == "CatatResik_Laporan_Keseluruhan_2026-12-06.xlsx"


def test_export_endpoint_requires_auth_and_returns_xlsx_attachment() -> None:
    """GET /api/v1/reports/export rejects anonymous calls and serves valid .xlsx under RLS."""
    unauth = client.get("/api/v1/reports/export?period=daily")
    assert unauth.status_code == 401

    fake_shop_ctx = ShopContext(
        auth=AuthenticatedContext(
            user_id="user-xlsx-1",
            email="wfexpress@gmail.com",
            access_token="tok",
            db=MagicMock(),
        ),
        shop={"id": "53f7014c-0edd-449e-89f3-d71b9dd28050", "shop_name": "Laundry WF Express"},
    )

    app.dependency_overrides[get_current_shop] = lambda: fake_shop_ctx
    try:
        with (
            patch("app.routers.reports._fetch_cashflow_rows", return_value=[]),
            patch("app.routers.reports._fetch_unpaid_rows", return_value=([], 0)),
            patch("app.routers.reports._fetch_period_transactions", return_value=[]),
        ):
            res = client.get("/api/v1/reports/export?period=monthly&month=2026-11")
    finally:
        app.dependency_overrides.pop(get_current_shop, None)

    assert res.status_code == 200
    assert res.headers["content-type"].startswith(XLSX_MEDIA_TYPE)
    assert 'filename="CatatResik_Laporan_Bulanan_2026-11.xlsx"' in res.headers["content-disposition"]
    assert res.headers["cache-control"] == "no-store"
    assert res.content[:2] == b"PK"

