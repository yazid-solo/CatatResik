/**
 * Sumber tunggal integrasi WhatsApp CatatResik:
 * generator link `wa.me` (dengan fallback tanpa nomor), validasi URL,
 * 3 template pesan sopan, dan utilitas salin pesan.
 */

import { formatDateTimeWIB, formatQty, formatRupiah, LAUNDRY_STATUS_LABEL, PAYMENT_METHOD_LABEL } from "./format";
import type { Transaction } from "./types";

export type WaTemplateId = "nota" | "ambil_lunas" | "selesai_pengingat";

export interface WaTemplateOption {
  id: WaTemplateId;
  label: string;
  description: string;
}

export const WA_TEMPLATES: WaTemplateOption[] = [
  { id: "nota", label: "Nota Digital", description: "Rincian nota & total tagihan" },
  { id: "ambil_lunas", label: "Kabar Ambil (Lunas)", description: "Cucian siap diambil, sudah lunas" },
  { id: "selesai_pengingat", label: "Kabar Selesai + Pengingat Bayar", description: "Cucian selesai & sisa tagihan" },
];

const WA_URL_PATTERN = /^https:\/\/wa\.me\/(?:\d{9,15})?\?text=[^\s]*$/;
const MAX_WA_MESSAGE_CHARS = 1800;

function sanitizeWaMessage(message: string): string {
  return message
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "")
    .slice(0, MAX_WA_MESSAGE_CHARS);
}

/** Normalisasi nomor Indonesia menjadi format internasional `628...`, atau `null` bila tidak valid. */
export function normalizeWaNumber(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let digits = raw.replace(/\D+/g, "");
  if (!digits) return null;
  if (digits.startsWith("0")) digits = `62${digits.slice(1)}`;
  else if (digits.startsWith("8")) digits = `62${digits}`;
  if (digits.length < 9 || digits.length > 15) return null;
  return digits;
}

/** Format tampilan nomor WA seragam (`+628...`) atau `null` bila belum ada / tidak valid. */
export function formatWaDisplay(phone: string | null | undefined): string | null {
  const normalized = normalizeWaNumber(phone);
  return normalized ? `+${normalized}` : null;
}

/** Validasi input nomor WA (kosong diizinkan untuk menghapus/melewati nomor). */
export function validateWaInput(raw: string): {
  valid: boolean;
  normalized: string | null;
  error: string | null;
} {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: true, normalized: null, error: null };
  }
  const normalized = normalizeWaNumber(trimmed);
  if (!normalized) {
    return {
      valid: false,
      normalized: null,
      error: "Nomor WA tidak valid. Gunakan format 08... atau 628...",
    };
  }
  return { valid: true, normalized, error: null };
}

/**
 * Bangun link WhatsApp:
 * - ada nomor  -> `https://wa.me/62812...?text=...`
 * - tanpa nomor -> `https://wa.me/?text=...` (pengguna memilih kontak di WhatsApp)
 */
export function buildWaLink(phone: string | null | undefined, message: string): string {
  const normalized = normalizeWaNumber(phone);
  const encoded = encodeURIComponent(sanitizeWaMessage(message));
  return normalized ? `https://wa.me/${normalized}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

/** Validasi ketat sebelum membuka link eksternal WhatsApp. */
export function isSafeWaUrl(url: string): boolean {
  return WA_URL_PATTERN.test(url);
}

/** Buka WhatsApp di tab baru setelah URL lolos validasi. Mengembalikan `false` bila ditolak. */
export function openWhatsApp(url: string): boolean {
  if (!isSafeWaUrl(url)) return false;
  const win = window.open(url, "_blank", "noopener,noreferrer");
  if (!win) {
    window.location.assign(url);
  }
  return true;
}

function greetingName(tx: Transaction): string {
  const name = tx.customer_name?.trim();
  return name ? `Halo ${name}` : "Halo Kak";
}

function itemLines(tx: Transaction): string[] {
  const items = Array.isArray(tx.items_json) ? tx.items_json : [];
  return items.map((item) => {
    const name = item.name?.trim() || "Item";
    const qty = formatQty(item.qty ?? 1, item.unit ?? "pcs");
    const subtotal = formatRupiah(item.subtotal_idr ?? item.line_total_idr ?? 0);
    if (item.unit_price_idr !== null && item.unit_price_idr !== undefined) {
      return `• ${qty} ${name} x ${formatRupiah(item.unit_price_idr)} = ${subtotal}`;
    }
    return `• ${qty} ${name} = ${subtotal}`;
  });
}

function paymentLine(tx: Transaction): string {
  if (tx.payment_status === "LUNAS") {
    const method = tx.payment_method ? ` (${PAYMENT_METHOD_LABEL[tx.payment_method]})` : "";
    return `Pembayaran: LUNAS${method}`;
  }
  return "Pembayaran: BELUM BAYAR";
}

/** Template 1 — Nota Digital. */
export function buildNotaMessage(tx: Transaction, shopName: string): string {
  const lines = [
    `${greetingName(tx)}, terima kasih sudah mempercayakan cucian di ${shopName}.`,
    "",
    `Nota ${tx.receipt_code} · ${formatDateTimeWIB(tx.created_at)} WIB`,
    ...itemLines(tx),
    `Total: ${formatRupiah(tx.total_idr)}`,
    paymentLine(tx),
  ];
  if (tx.laundry_status) {
    lines.push(`Status cucian: ${LAUNDRY_STATUS_LABEL[tx.laundry_status]}`);
  }
  lines.push("", "Mohon simpan pesan ini sebagai nota digital. Terima kasih.");
  return lines.join("\n");
}

/** Template 2 — Kabar Ambil (sudah lunas). */
export function buildAmbilLunasMessage(tx: Transaction, shopName: string): string {
  const method = tx.payment_method ? ` via ${PAYMENT_METHOD_LABEL[tx.payment_method]}` : "";
  return [
    `${greetingName(tx)}, cucian Anda dengan nota ${tx.receipt_code} sudah selesai dan siap diambil di ${shopName}.`,
    `Pembayaran ${formatRupiah(tx.total_idr)} sudah kami terima (LUNAS${method}).`,
    "",
    "Silakan diambil kapan saja pada jam buka. Terima kasih.",
  ].join("\n");
}

/** Template 3 — Kabar Selesai + Pengingat Bayar (pengingat hanya bila belum lunas). */
export function buildSelesaiPengingatMessage(tx: Transaction, shopName: string): string {
  const lines = [
    `${greetingName(tx)}, cucian Anda dengan nota ${tx.receipt_code} sudah selesai dan siap diambil di ${shopName}.`,
  ];
  if (tx.payment_status === "BELUM_BAYAR") {
    lines.push(
      `Total tagihan ${formatRupiah(tx.total_idr)} belum dibayar. Pembayaran bisa tunai saat pengambilan atau via QRIS/transfer.`,
    );
  } else {
    lines.push(`Pembayaran ${formatRupiah(tx.total_idr)} sudah lunas.`);
  }
  lines.push("", "Terima kasih.");
  return lines.join("\n");
}

export function buildWaMessage(templateId: WaTemplateId, tx: Transaction, shopName: string): string {
  switch (templateId) {
    case "ambil_lunas":
      return buildAmbilLunasMessage(tx, shopName);
    case "selesai_pengingat":
      return buildSelesaiPengingatMessage(tx, shopName);
    case "nota":
    default:
      return buildNotaMessage(tx, shopName);
  }
}

/** Template yang paling relevan untuk kondisi transaksi saat ini. */
export function suggestWaTemplate(tx: Transaction): WaTemplateId {
  if (tx.laundry_status === "SELESAI") {
    return tx.payment_status === "LUNAS" ? "ambil_lunas" : "selesai_pengingat";
  }
  return "nota";
}

/** Salin teks ke clipboard (Clipboard API + fallback textarea untuk browser lama). */
export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // lanjut ke fallback
  }
  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}
