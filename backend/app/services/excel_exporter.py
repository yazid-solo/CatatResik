"""Dependency-free, ECMA-376 compliant Excel (.xlsx) report exporter for CatatResik.

Generates a clean two-sheet workbook:
  1. `Ringkasan Tutup Kas` — shop metadata, cash-drawer vs QRIS/Transfer reconciliation,
     net cash profit, active receivables snapshot, and daily breakdown table.
  2. `Rincian Transaksi` — itemized transactions in the selected period (WIB timestamps,
     text-preserved WhatsApp numbers, numeric Rupiah totals).

Security guarantees:
  - Strict OWASP Excel Formula/DDE Injection neutralization on all untrusted string cells.
  - Illegal XML 1.0 control characters stripped before serialization.
"""

from __future__ import annotations

import io
import re
import zipfile
from collections.abc import Sequence
from datetime import datetime
from typing import Any
from xml.sax.saxutils import escape as xml_escape

from app.core.utils import WIB, normalize_receipt_code, now_utc
from app.schemas.shop import ReportSummaryResponse

XLSX_MEDIA_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"

_ILLEGAL_XML_CHARS_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")

_MONTH_NAMES_ID: tuple[str, ...] = (
    "",
    "Januari",
    "Februari",
    "Maret",
    "April",
    "Mei",
    "Juni",
    "Juli",
    "Agustus",
    "September",
    "Oktober",
    "November",
    "Desember",
)

_PAYMENT_METHOD_LABELS: dict[str, str] = {
    "TUNAI": "Tunai",
    "QRIS": "QRIS",
    "TRANSFER": "Transfer",
}

_PAYMENT_STATUS_LABELS: dict[str, str] = {
    "LUNAS": "Lunas",
    "BELUM_BAYAR": "Belum Bayar",
}

_LAUNDRY_STATUS_LABELS: dict[str, str] = {
    "DIPROSES": "Diproses",
    "SELESAI": "Selesai",
    "DIAMBIL": "Diambil",
}

_SOURCE_TYPE_LABELS: dict[str, str] = {
    "SUARA": "Suara",
    "FOTO_NOTA": "Foto Nota",
    "FOTO_STRUK": "Foto Struk",
    "BUKTI_QRIS": "Bukti QRIS",
    "MANUAL": "Manual",
}

# Style indices matching xl/styles.xml cellXfs
STYLE_TEXT = 0
STYLE_TITLE = 1
STYLE_SUBTITLE = 2
STYLE_SECTION = 3
STYLE_TABLE_HEADER = 4
STYLE_CURRENCY = 5
STYLE_TOTAL_LABEL = 6
STYLE_TOTAL_CURRENCY = 7
STYLE_HIGHLIGHT_LABEL = 8
STYLE_HIGHLIGHT_CURRENCY = 9
STYLE_INT = 10
STYLE_CELL_BORDER = 11
STYLE_CURRENCY_BORDER = 12


def sanitize_excel_text(value: Any) -> str:
    """Clean illegal XML chars and neutralize Excel Formula/DDE injection prefixes."""
    if value is None:
        return ""
    text = _ILLEGAL_XML_CHARS_RE.sub(" ", str(value)).strip()
    if not text:
        return ""
    stripped_leading = text.lstrip(" ")
    if stripped_leading.startswith(_FORMULA_PREFIXES):
        return f"'{text}"
    return text


def _col_letter(col_idx_1based: int) -> str:
    """Convert 1-based column index to Excel column letters (1 -> A, 27 -> AA)."""
    letters: list[str] = []
    n = col_idx_1based
    while n > 0:
        n, rem = divmod(n - 1, 26)
        letters.append(chr(65 + rem))
    return "".join(reversed(letters))


def _format_date_id(d: Any) -> str:
    if d is None:
        return "-"
    return f"{d.day} {_MONTH_NAMES_ID[d.month]} {d.year}"


def _format_datetime_wib(raw_value: Any) -> str:
    if not raw_value:
        return "-"
    try:
        if isinstance(raw_value, datetime):
            dt = raw_value
        else:
            text = str(raw_value).strip()
            if text.endswith("Z"):
                text = f"{text[:-1]}+00:00"
            dt = datetime.fromisoformat(text)
        dt_wib = dt.astimezone(WIB)
        return dt_wib.strftime("%d/%m/%Y %H:%M")
    except Exception:
        return sanitize_excel_text(raw_value)


def _summarize_items_for_excel(items_json: Any) -> str:
    if not isinstance(items_json, list) or not items_json:
        return "-"
    parts: list[str] = []
    for item in items_json:
        if not isinstance(item, dict):
            continue
        name = str(item.get("name") or "Item").strip()
        qty = item.get("qty")
        unit = str(item.get("unit") or "").strip()
        if qty is not None and unit:
            qty_str = f"{qty:g}".replace(".", ",") if isinstance(qty, (int, float)) else str(qty)
            parts.append(f"{qty_str} {unit} {name}")
        else:
            parts.append(name)
    return "; ".join(parts) if parts else "-"


def _build_cell_xml(row_idx: int, col_idx: int, value: Any, style_idx: int) -> str:
    ref = f"{_col_letter(col_idx)}{row_idx}"
    if value is None or value == "":
        return f'<c r="{ref}" s="{style_idx}"/>'
    if isinstance(value, bool):
        return f'<c r="{ref}" t="inlineStr" s="{style_idx}"><is><t>{"Ya" if value else "Tidak"}</t></is></c>'
    if isinstance(value, (int, float)):
        return f'<c r="{ref}" s="{style_idx}"><v>{value}</v></c>'
    safe_text = xml_escape(sanitize_excel_text(value))
    return f'<c r="{ref}" t="inlineStr" s="{style_idx}"><is><t xml:space="preserve">{safe_text}</t></is></c>'


def _build_sheet_xml(
    rows: Sequence[Sequence[tuple[Any, int]]],
    col_widths: Sequence[float],
    freeze_row: int = 0,
) -> str:
    cols_xml = "".join(
        f'<col min="{i}" max="{i}" width="{width:.1f}" customWidth="1"/>'
        for i, width in enumerate(col_widths, start=1)
    )

    sheet_views = ""
    if freeze_row > 0:
        sheet_views = (
            "<sheetViews><sheetView workbookViewId=\"0\">"
            f"<pane ySplit=\"{freeze_row}\" topLeftCell=\"A{freeze_row + 1}\" "
            "activePane=\"bottomLeft\" state=\"frozen\"/>"
            "</sheetView></sheetViews>"
        )
    else:
        sheet_views = '<sheetViews><sheetView workbookViewId="0"/></sheetViews>'

    row_xml_parts: list[str] = []
    for row_idx, row_cells in enumerate(rows, start=1):
        if not row_cells:
            row_xml_parts.append(f'<row r="{row_idx}"/>')
            continue
        cells_xml = "".join(
            _build_cell_xml(row_idx, col_idx, val, style_idx)
            for col_idx, (val, style_idx) in enumerate(row_cells, start=1)
        )
        row_xml_parts.append(f'<row r="{row_idx}">{cells_xml}</row>')

    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        f"{sheet_views}"
        f"<cols>{cols_xml}</cols>"
        f'<sheetData>{"".join(row_xml_parts)}</sheetData>'
        "</worksheet>"
    )


def _build_styles_xml() -> str:
    """Clean Utility Ledger palette styles: #0F766E teal header, #F0FDFA highlight, Rupiah numFmt."""
    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        '<numFmts count="1">'
        '<numFmt numFmtId="164" formatCode="&quot;Rp&quot;#,##0;-&quot;Rp&quot;#,##0;&quot;Rp&quot;0"/>'
        "</numFmts>"
        '<fonts count="5">'
        '<font><sz val="10"/><color rgb="FF111827"/><name val="Calibri"/></font>'
        '<font><b/><sz val="14"/><color rgb="FF0F766E"/><name val="Calibri"/></font>'
        '<font><sz val="10"/><color rgb="FF525B65"/><name val="Calibri"/></font>'
        '<font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>'
        '<font><b/><sz val="10"/><color rgb="FF111827"/><name val="Calibri"/></font>'
        "</fonts>"
        '<fills count="5">'
        '<fill><patternFill patternType="none"/></fill>'
        '<fill><patternFill patternType="gray125"/></fill>'
        '<fill><patternFill patternType="solid"><fgColor rgb="FF0F766E"/></patternFill></fill>'
        '<fill><patternFill patternType="solid"><fgColor rgb="FFF0FDFA"/></patternFill></fill>'
        '<fill><patternFill patternType="solid"><fgColor rgb="FFF7F8F6"/></patternFill></fill>'
        "</fills>"
        '<borders count="2">'
        "<border><left/><right/><top/><bottom/><diagonal/></border>"
        '<border>'
        '<left style="thin"><color rgb="FFE5E7E2"/></left>'
        '<right style="thin"><color rgb="FFE5E7E2"/></right>'
        '<top style="thin"><color rgb="FFE5E7E2"/></top>'
        '<bottom style="thin"><color rgb="FFE5E7E2"/></bottom>'
        "<diagonal/>"
        "</border>"
        "</borders>"
        '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
        '<cellXfs count="13">'
        # 0: STYLE_TEXT
        '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
        # 1: STYLE_TITLE
        '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>'
        # 2: STYLE_SUBTITLE
        '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>'
        # 3: STYLE_SECTION
        '<xf numFmtId="0" fontId="4" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>'
        # 4: STYLE_TABLE_HEADER
        '<xf numFmtId="0" fontId="3" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">'
        '<alignment vertical="center" wrapText="1"/></xf>'
        # 5: STYLE_CURRENCY
        '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'
        # 6: STYLE_TOTAL_LABEL
        '<xf numFmtId="0" fontId="4" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>'
        # 7: STYLE_TOTAL_CURRENCY
        '<xf numFmtId="164" fontId="4" fillId="4" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>'
        # 8: STYLE_HIGHLIGHT_LABEL
        '<xf numFmtId="0" fontId="4" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>'
        # 9: STYLE_HIGHLIGHT_CURRENCY
        '<xf numFmtId="164" fontId="4" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>'
        # 10: STYLE_INT
        '<xf numFmtId="3" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/>'
        # 11: STYLE_CELL_BORDER
        '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1"/>'
        # 12: STYLE_CURRENCY_BORDER
        '<xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/>'
        "</cellXfs>"
        "</styleSheet>"
    )


def _period_label_id(summary: ReportSummaryResponse) -> str:
    if summary.period == "all":
        return f"Keseluruhan (s/d {_format_date_id(summary.end_date)})"
    if summary.period == "daily":
        return f"Harian ({_format_date_id(summary.end_date)})"
    if summary.period == "weekly":
        return f"Mingguan 7 Hari ({_format_date_id(summary.start_date)} - {_format_date_id(summary.end_date)})"
    month_name = _MONTH_NAMES_ID[summary.end_date.month]
    return f"Bulanan {month_name} {summary.end_date.year} ({_format_date_id(summary.start_date)} - {_format_date_id(summary.end_date)})"


def build_export_filename(summary: ReportSummaryResponse) -> str:
    """Build a safe ASCII filename for Content-Disposition download."""
    if summary.period == "all":
        return f"CatatResik_Laporan_Keseluruhan_{summary.end_date.isoformat()}.xlsx"
    if summary.period == "daily":
        return f"CatatResik_Laporan_Harian_{summary.end_date.isoformat()}.xlsx"
    if summary.period == "weekly":
        return f"CatatResik_Laporan_Mingguan_{summary.start_date.isoformat()}_sd_{summary.end_date.isoformat()}.xlsx"
    ym = f"{summary.end_date.year:04d}-{summary.end_date.month:02d}"
    return f"CatatResik_Laporan_Bulanan_{ym}.xlsx"


def generate_report_xlsx(
    *,
    shop_name: str,
    summary: ReportSummaryResponse,
    transactions: Sequence[dict[str, Any]],
) -> bytes:
    """Build an in-memory .xlsx workbook containing Ringkasan Tutup Kas & Rincian Transaksi."""
    exported_at_wib = now_utc().astimezone(WIB).strftime("%d/%m/%Y %H:%M WIB")
    period_label = _period_label_id(summary)

    # ---------------- Sheet 1: Ringkasan Tutup Kas ----------------
    sheet1_rows: list[list[tuple[Any, int]]] = [
        [(f"Laporan Tutup Kas — {shop_name}", STYLE_TITLE)],
        [(f"Periode: {period_label} | Zona Waktu: {summary.timezone} | Diunduh: {exported_at_wib}", STYLE_SUBTITLE)],
        [],
        [("RINGKASAN REKONSILIASI KAS", STYLE_SECTION), ("Nominal / Nilai", STYLE_SECTION)],
        [("Masuk Tunai (Lunas)", STYLE_CELL_BORDER), (summary.masuk_tunai, STYLE_CURRENCY_BORDER)],
        [("Keluar Tunai (Ambil dari Laci)", STYLE_CELL_BORDER), (summary.keluar_tunai, STYLE_CURRENCY_BORDER)],
        [("Saldo Laci Tunai (Masuk Tunai - Keluar Tunai)", STYLE_HIGHLIGHT_LABEL), (summary.saldo_laci_tunai, STYLE_HIGHLIGHT_CURRENCY)],
        [("Masuk QRIS / Transfer (Lunas)", STYLE_CELL_BORDER), (summary.masuk_non_tunai, STYLE_CURRENCY_BORDER)],
        [("Keluar QRIS / Transfer", STYLE_CELL_BORDER), (summary.keluar_non_tunai, STYLE_CURRENCY_BORDER)],
        [("Total Pemasukan Lunas", STYLE_TOTAL_LABEL), (summary.total_pemasukan_lunas, STYLE_TOTAL_CURRENCY)],
        [("Total Pengeluaran Bahan", STYLE_TOTAL_LABEL), (summary.total_pengeluaran, STYLE_TOTAL_CURRENCY)],
        [("Laba Bersih Kas", STYLE_HIGHLIGHT_LABEL), (summary.laba_bersih_kas, STYLE_HIGHLIGHT_CURRENCY)],
        [],
        [("SNAPSHOT PIUTANG AKTIF (LINTAS HARI)", STYLE_SECTION), ("Nilai", STYLE_SECTION)],
        [("Total Piutang Aktif (Belum Bayar)", STYLE_CELL_BORDER), (summary.total_piutang_aktif, STYLE_CURRENCY_BORDER)],
        [("Jumlah Tagihan Belum Bayar", STYLE_CELL_BORDER), (summary.unpaid_count, STYLE_INT)],
        [],
        [
            ("Tanggal (WIB)", STYLE_TABLE_HEADER),
            ("Masuk Tunai", STYLE_TABLE_HEADER),
            ("Masuk QRIS/Transfer", STYLE_TABLE_HEADER),
            ("Keluar Tunai", STYLE_TABLE_HEADER),
            ("Keluar QRIS/Transfer", STYLE_TABLE_HEADER),
            ("Total Pengeluaran", STYLE_TABLE_HEADER),
            ("Saldo Laci Tunai", STYLE_TABLE_HEADER),
            ("Laba Bersih Kas", STYLE_TABLE_HEADER),
        ],
    ]

    if summary.daily_breakdown:
        for point in summary.daily_breakdown:
            sheet1_rows.append(
                [
                    (_format_date_id(point.cash_date), STYLE_CELL_BORDER),
                    (point.masuk_tunai, STYLE_CURRENCY_BORDER),
                    (point.masuk_non_tunai, STYLE_CURRENCY_BORDER),
                    (point.keluar_tunai, STYLE_CURRENCY_BORDER),
                    (point.keluar_non_tunai, STYLE_CURRENCY_BORDER),
                    (point.total_pengeluaran, STYLE_CURRENCY_BORDER),
                    (point.saldo_laci_tunai, STYLE_CURRENCY_BORDER),
                    (point.laba_bersih_kas, STYLE_CURRENCY_BORDER),
                ]
            )
        sheet1_rows.append(
            [
                ("TOTAL PERIODE", STYLE_TOTAL_LABEL),
                (summary.masuk_tunai, STYLE_TOTAL_CURRENCY),
                (summary.masuk_non_tunai, STYLE_TOTAL_CURRENCY),
                (summary.keluar_tunai, STYLE_TOTAL_CURRENCY),
                (summary.keluar_non_tunai, STYLE_TOTAL_CURRENCY),
                (summary.total_pengeluaran, STYLE_TOTAL_CURRENCY),
                (summary.saldo_laci_tunai, STYLE_TOTAL_CURRENCY),
                (summary.laba_bersih_kas, STYLE_TOTAL_CURRENCY),
            ]
        )
    else:
        sheet1_rows.append([("Belum ada transaksi lunas pada periode ini.", STYLE_SUBTITLE)])

    sheet1_xml = _build_sheet_xml(
        sheet1_rows,
        col_widths=[38.0, 20.0, 22.0, 18.0, 22.0, 20.0, 20.0, 20.0],
    )

    # ---------------- Sheet 2: Rincian Transaksi ----------------
    sheet2_rows: list[list[tuple[Any, int]]] = [
        [
            ("Kode Nota", STYLE_TABLE_HEADER),
            ("Tanggal Catat (WIB)", STYLE_TABLE_HEADER),
            ("Tanggal Lunas (WIB)", STYLE_TABLE_HEADER),
            ("Jenis", STYLE_TABLE_HEADER),
            ("Pelanggan / Keterangan", STYLE_TABLE_HEADER),
            ("No. WhatsApp", STYLE_TABLE_HEADER),
            ("Rincian Layanan / Barang", STYLE_TABLE_HEADER),
            ("Total (Rp)", STYLE_TABLE_HEADER),
            ("Status Bayar", STYLE_TABLE_HEADER),
            ("Metode Bayar", STYLE_TABLE_HEADER),
            ("Status Cucian", STYLE_TABLE_HEADER),
            ("Sumber Catat", STYLE_TABLE_HEADER),
            ("Bukti Foto", STYLE_TABLE_HEADER),
            ("Catatan", STYLE_TABLE_HEADER),
        ]
    ]

    for row in transactions:
        tx_type = str(row.get("type") or "")
        tx_type_label = "Pengeluaran" if tx_type == "PENGELUARAN" else "Pemasukan"
        customer_or_label = (row.get("customer_name") or "").strip()
        if not customer_or_label:
            items = row.get("items_json") or []
            if isinstance(items, list) and items and isinstance(items[0], dict):
                customer_or_label = str(items[0].get("name") or tx_type_label)
            else:
                customer_or_label = tx_type_label

        wa_raw = str(row.get("customer_wa") or "").strip()
        wa_display = f"+{wa_raw}" if wa_raw and not wa_raw.startswith("+") else (wa_raw or "-")
        # Preserve phone number as text cleanly (leading '+' is sanitized safely by sanitize_excel_text)
        wa_cell = wa_raw if wa_raw else "-"

        payment_status = _PAYMENT_STATUS_LABELS.get(str(row.get("payment_status") or ""), "-")
        payment_method = _PAYMENT_METHOD_LABELS.get(str(row.get("payment_method") or ""), "-")
        laundry_status = _LAUNDRY_STATUS_LABELS.get(str(row.get("laundry_status") or ""), "-")
        source_type = _SOURCE_TYPE_LABELS.get(str(row.get("source_type") or ""), str(row.get("source_type") or "-"))
        total_idr = int(row.get("total_idr") or 0)
        notes = str(row.get("notes") or "").strip() or "-"
        receipt_code = normalize_receipt_code(str(row.get("receipt_code") or ""))
        has_receipt_photo = bool(row.get("receipt_image_path"))
        has_payment_photo = bool(row.get("payment_proof_path"))
        receipt_photo_label = "Foto Struk" if tx_type == "PENGELUARAN" else "Foto Nota"
        if has_receipt_photo and has_payment_photo:
            proof_status = f"{receipt_photo_label} + Bukti Bayar"
        elif has_receipt_photo:
            proof_status = receipt_photo_label
        elif has_payment_photo:
            proof_status = "Bukti Bayar"
        else:
            proof_status = "-"

        sheet2_rows.append(
            [
                (receipt_code, STYLE_CELL_BORDER),
                (_format_datetime_wib(row.get("created_at")), STYLE_CELL_BORDER),
                (_format_datetime_wib(row.get("paid_at")), STYLE_CELL_BORDER),
                (tx_type_label, STYLE_CELL_BORDER),
                (customer_or_label, STYLE_CELL_BORDER),
                (wa_cell if wa_display != "-" else "-", STYLE_CELL_BORDER),
                (_summarize_items_for_excel(row.get("items_json")), STYLE_CELL_BORDER),
                (total_idr, STYLE_CURRENCY_BORDER),
                (payment_status, STYLE_CELL_BORDER),
                (payment_method, STYLE_CELL_BORDER),
                (laundry_status, STYLE_CELL_BORDER),
                (source_type, STYLE_CELL_BORDER),
                (proof_status, STYLE_CELL_BORDER),
                (notes, STYLE_CELL_BORDER),
            ]
        )

    if len(sheet2_rows) == 1:
        sheet2_rows.append([("Belum ada transaksi tercatat pada periode ini.", STYLE_SUBTITLE)])

    sheet2_xml = _build_sheet_xml(
        sheet2_rows,
        col_widths=[14.0, 19.0, 19.0, 14.0, 24.0, 18.0, 38.0, 18.0, 14.0, 14.0, 14.0, 14.0, 24.0, 28.0],
        freeze_row=1,
    )

    content_types_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Override PartName="/xl/workbook.xml" '
        'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
        '<Override PartName="/xl/worksheets/sheet1.xml" '
        'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
        '<Override PartName="/xl/worksheets/sheet2.xml" '
        'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
        '<Override PartName="/xl/styles.xml" '
        'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
        "</Types>"
    )

    root_rels_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" '
        'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" '
        'Target="xl/workbook.xml"/>'
        "</Relationships>"
    )

    workbook_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        "<sheets>"
        '<sheet name="Ringkasan Tutup Kas" sheetId="1" r:id="rId1"/>'
        '<sheet name="Rincian Transaksi" sheetId="2" r:id="rId2"/>'
        "</sheets>"
        "</workbook>"
    )

    workbook_rels_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" '
        'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" '
        'Target="worksheets/sheet1.xml"/>'
        '<Relationship Id="rId2" '
        'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" '
        'Target="worksheets/sheet2.xml"/>'
        '<Relationship Id="rId3" '
        'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" '
        'Target="styles.xml"/>'
        "</Relationships>"
    )

    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, mode="w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", content_types_xml.encode("utf-8"))
        zf.writestr("_rels/.rels", root_rels_xml.encode("utf-8"))
        zf.writestr("xl/workbook.xml", workbook_xml.encode("utf-8"))
        zf.writestr("xl/_rels/workbook.xml.rels", workbook_rels_xml.encode("utf-8"))
        zf.writestr("xl/styles.xml", _build_styles_xml().encode("utf-8"))
        zf.writestr("xl/worksheets/sheet1.xml", sheet1_xml.encode("utf-8"))
        zf.writestr("xl/worksheets/sheet2.xml", sheet2_xml.encode("utf-8"))

    return buffer.getvalue()

