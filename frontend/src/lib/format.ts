/**
 * Sumber tunggal formatter CatatResik: Rupiah, berat/kuantitas, tanggal & jam WIB,
 * serta label enum Bahasa Indonesia. Jangan menduplikasi formatter di komponen.
 */

import type {
  LaundryStatus,
  PaymentMethod,
  PaymentStatus,
  ServiceCategory,
  ServiceUnit,
  SourceType,
  StoredLineItem,
  Transaction,
} from "./types";

export const WIB_TIMEZONE = "Asia/Jakarta";
const LOCALE = "id-ID";

const integerFormatter = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 0 });
const qtyFormatter = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 2 });

/** `58000` -> `Rp58.000`, `-70000` -> `-Rp70.000`. */
export function formatRupiah(amount: number | null | undefined): string {
  const value = Math.round(Number(amount ?? 0));
  const formatted = integerFormatter.format(Math.abs(value));
  return value < 0 ? `-Rp${formatted}` : `Rp${formatted}`;
}

/** Label tombol pilih cepat: `25000` -> `25rb`, `1500000` -> `1,5jt`. */
export function formatRupiahShort(amount: number): string {
  if (amount >= 1_000_000) {
    return `${qtyFormatter.format(amount / 1_000_000)}jt`;
  }
  if (amount >= 1_000) {
    return `${qtyFormatter.format(amount / 1_000)}rb`;
  }
  return integerFormatter.format(amount);
}

/** Angka tanpa simbol mata uang untuk input (`58000` -> `58.000`). */
export function formatNumberId(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || Number.isNaN(amount)) return "";
  return integerFormatter.format(Math.round(amount));
}

/** Parsing input Rupiah bebas (`58.000`, `58rb`, `Rp 58000`) menjadi integer, atau `null`. */
export function parseRupiahInput(raw: string): number | null {
  const text = raw.trim().toLowerCase();
  if (!text) return null;
  const multiplier = /(rb|ribu|k)$/.test(text) ? 1_000 : /(jt|juta)$/.test(text) ? 1_000_000 : 1;
  const numericPart = text.replace(/(rb|ribu|k|jt|juta)$/, "").replace(/rp/g, "").trim();
  const normalized = multiplier > 1 ? numericPart.replace(/\./g, "").replace(",", ".") : numericPart.replace(/[.,\s]/g, "");
  const value = Number(normalized);
  if (!Number.isFinite(value) || value < 0) return null;
  return Math.round(value * multiplier);
}

/** Parsing input kuantitas (`3,5` atau `3.5`) menjadi number positif, atau `null`. */
export function parseQtyInput(raw: string): number | null {
  const value = Number(raw.trim().replace(",", "."));
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.round(value * 100) / 100;
}

/** `3.5, "kg"` -> `3,5 kg`. */
export function formatQty(qty: number | null | undefined, unit?: string | null): string {
  const value = qtyFormatter.format(Number(qty ?? 0));
  return unit ? `${value} ${unit}` : value;
}

function toDate(value: string | Date): Date | null {
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/** Tanggal panjang WIB: `Sabtu, 5 Des 2026`. */
export function formatDateWIB(value: string | Date = new Date()): string {
  const date = toDate(value);
  if (!date) return "-";
  return new Intl.DateTimeFormat(LOCALE, {
    timeZone: WIB_TIMEZONE,
    weekday: "long",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(date);
}

/** Tanggal ringkas WIB: `5 Des`. */
export function formatShortDateWIB(value: string | Date): string {
  const date = toDate(value);
  if (!date) return "-";
  return new Intl.DateTimeFormat(LOCALE, {
    timeZone: WIB_TIMEZONE,
    day: "numeric",
    month: "short",
  }).format(date);
}

/** Jam WIB: `14.10`. */
export function formatTimeWIB(value: string | Date): string {
  const date = toDate(value);
  if (!date) return "-";
  return new Intl.DateTimeFormat(LOCALE, {
    timeZone: WIB_TIMEZONE,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

/** Tanggal + jam WIB: `5 Des, 14.10`. */
export function formatDateTimeWIB(value: string | Date): string {
  return `${formatShortDateWIB(value)}, ${formatTimeWIB(value)}`;
}

/** Tanggal ISO (YYYY-MM-DD) hari ini di zona WIB — untuk filter `date_wib`. */
export function todayWIBISO(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: WIB_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** Jumlah hari utuh sejak `value` (minimal 0). */
export function daysSince(value: string | Date, now: Date = new Date()): number {
  const date = toDate(value);
  if (!date) return 0;
  const elapsed = now.getTime() - date.getTime();
  return Math.max(0, Math.floor(elapsed / 86_400_000));
}

/** `0` -> `hari ini`, `1` -> `kemarin`, `4` -> `4 hari lalu`. */
export function formatDaysAgo(days: number): string {
  if (days <= 0) return "hari ini";
  if (days === 1) return "kemarin";
  return `${days} hari lalu`;
}

/** Tanggal WIB ISO `2026-12-05` -> `5 Des 2026`. */
export function formatIsoDateLabel(isoDate: string): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const utcNoon = new Date(Date.UTC(y, (m ?? 1) - 1, d ?? 1, 5));
  return new Intl.DateTimeFormat(LOCALE, {
    timeZone: WIB_TIMEZONE,
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(utcNoon);
}

/** Tanggal WIB ISO `2026-12-05` -> `Sab, 5 Des`. */
export function formatIsoDayLabel(isoDate: string): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const utcNoon = new Date(Date.UTC(y, (m ?? 1) - 1, d ?? 1, 5));
  return new Intl.DateTimeFormat(LOCALE, {
    timeZone: WIB_TIMEZONE,
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(utcNoon);
}

/** Tanggal WIB ISO `2026-12-05` -> `Desember 2026`. */
export function formatIsoMonthYearLabel(isoDate: string): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const utcNoon = new Date(Date.UTC(y, (m ?? 1) - 1, d ?? 1, 5));
  return new Intl.DateTimeFormat(LOCALE, {
    timeZone: WIB_TIMEZONE,
    month: "long",
    year: "numeric",
  }).format(utcNoon);
}

/** Bulan berjalan WIB dalam format `YYYY-MM` (misal `2026-12`). */
export function currentMonthWIB(now: Date = new Date()): string {
  return todayWIBISO(now).slice(0, 7);
}

/** Geser `YYYY-MM` sebanyak `deltaMonths` bulan (contoh: `shiftYearMonth("2026-01", -1)` -> `"2025-12"`). */
export function shiftYearMonth(yearMonth: string, deltaMonths: number): string {
  const [rawY, rawM] = yearMonth.split("-").map(Number);
  const totalMonths = (rawY || 2026) * 12 + ((rawM || 1) - 1) + deltaMonths;
  const nextYear = Math.floor(totalMonths / 12);
  const nextMonth = ((totalMonths % 12) + 12) % 12;
  return `${String(nextYear).padStart(4, "0")}-${String(nextMonth + 1).padStart(2, "0")}`;
}

/** Format `YYYY-MM` -> `November 2026`. */
export function formatYearMonthLabel(yearMonth: string): string {
  return formatIsoMonthYearLabel(`${yearMonth}-01`);
}

/** Detik -> `00:04`. */
export function formatDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

/** Ukuran file manusiawi: `412 KB`. */
export function formatFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${qtyFormatter.format(bytes / (1024 * 1024))} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/* ------------------------------ Label Enum ------------------------------ */

export const PAYMENT_STATUS_LABEL: Record<PaymentStatus, string> = {
  LUNAS: "Lunas",
  BELUM_BAYAR: "Belum Bayar",
};

export const PAYMENT_METHOD_LABEL: Record<PaymentMethod, string> = {
  TUNAI: "Tunai",
  QRIS: "QRIS",
  TRANSFER: "Transfer",
};

export const LAUNDRY_STATUS_LABEL: Record<LaundryStatus, string> = {
  DIPROSES: "Diproses",
  SELESAI: "Selesai",
  DIAMBIL: "Diambil",
};

export const SOURCE_TYPE_LABEL: Record<SourceType, string> = {
  SUARA: "Suara",
  FOTO_NOTA: "Foto nota",
  FOTO_STRUK: "Foto struk",
  BUKTI_QRIS: "Bukti bayar",
  MANUAL: "Manual",
};

export const CATEGORY_LABEL: Record<ServiceCategory, string> = {
  kiloan: "Kiloan",
  satuan: "Satuan",
  express: "Express",
  antar_jemput: "Antar-Jemput",
  lainnya: "Lainnya",
};

export const UNIT_LABEL: Record<ServiceUnit, string> = {
  kg: "kg",
  pcs: "pcs",
  trip: "trip",
};

/* ------------------------------ Ringkasan Transaksi ------------------------------ */

/** Nama tampilan transaksi: nama pelanggan, atau nama barang pertama untuk pengeluaran. */
export function transactionTitle(tx: Pick<Transaction, "type" | "customer_name" | "items_json">): string {
  if (tx.customer_name?.trim()) return tx.customer_name.trim();
  const items = Array.isArray(tx.items_json) ? tx.items_json : [];
  const firstName = items[0]?.name?.trim();
  if (tx.type === "PENGELUARAN") return firstName || "Pengeluaran";
  return firstName ? `Pelanggan (${firstName})` : "Pelanggan";
}

/** Ringkasan rincian 1 baris: `3,5 kg One day (R1) · 1 pcs Bed Cover`. */
export function summarizeItems(items: StoredLineItem[] | null | undefined, maxItems = 3): string {
  if (!Array.isArray(items) || !items.length) return "Tanpa rincian";
  const parts = items.slice(0, maxItems).map((item) => {
    const name = item.name?.trim() || "Item";
    if (item.qty && item.unit) return `${formatQty(item.qty, item.unit)} ${name}`;
    return name;
  });
  const rest = items.length - maxItems;
  return rest > 0 ? `${parts.join(" · ")} · +${rest} lainnya` : parts.join(" · ");
}
