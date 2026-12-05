"use client";

import { Check, Copy, Loader2, MessageCircle, Pencil, Phone, X } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useRef, useState } from "react";

import { ApiError } from "@/lib/api-client";
import { OVERLAY_TRANSITION, SPRING_SHEET } from "@/lib/motion-presets";
import type { Transaction } from "@/lib/types";
import {
  buildWaLink,
  buildWaMessage,
  copyToClipboard,
  formatWaDisplay,
  normalizeWaNumber,
  openWhatsApp,
  suggestWaTemplate,
  validateWaInput,
  WA_TEMPLATES,
  type WaTemplateId,
} from "@/lib/whatsapp";

interface WhatsAppMenuModalProps {
  open: boolean;
  transaction: Transaction | null;
  shopName: string;
  initialTemplate?: WaTemplateId;
  onSaveContact?: (txId: string, customerWa: string | null) => Promise<Transaction>;
  onClose: () => void;
}

/**
 * Sheet kirim pesan WhatsApp 1-klik dengan 3 template sopan:
 * - Nota Digital
 * - Kabar Ambil (Lunas)
 * - Kabar Selesai + Pengingat Bayar
 * Mendukung tambah/ubah nomor WA langsung di modal maupun fallback `https://wa.me/?text=...`.
 */
export function WhatsAppMenuModal({
  open,
  transaction,
  shopName,
  initialTemplate,
  onSaveContact,
  onClose,
}: WhatsAppMenuModalProps) {
  const [selectedTemplate, setSelectedTemplate] = useState<WaTemplateId>("nota");
  const [copied, setCopied] = useState(false);

  const [editingWa, setEditingWa] = useState(false);
  const [waInput, setWaInput] = useState("");
  const [savingWa, setSavingWa] = useState(false);
  const [waError, setWaError] = useState<string | null>(null);
  const [waNotice, setWaNotice] = useState<string | null>(null);

  const noticeTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  const txId = transaction?.id ?? null;

  // Inisialisasi template & mode input WA saat modal dibuka untuk transaksi tertentu
  // (tidak mereset pilihan template saat nomor WA transaksi yang sama diperbarui).
  useEffect(() => {
    if (open && transaction) {
      const savedPhone = normalizeWaNumber(transaction.customer_wa);
      setSelectedTemplate(initialTemplate ?? suggestWaTemplate(transaction));
      setCopied(false);
      setWaInput(savedPhone ?? "");
      setEditingWa(!savedPhone);
      setWaError(null);
      setWaNotice(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, txId, initialTemplate]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open || !transaction) return null;

  const normalizedSavedPhone = normalizeWaNumber(transaction.customer_wa);
  const savedDisplay = formatWaDisplay(normalizedSavedPhone);
  const isEditingMode = editingWa || !normalizedSavedPhone;
  const liveValidation = validateWaInput(waInput);
  const isUnchanged = liveValidation.valid && liveValidation.normalized === normalizedSavedPhone;

  const effectivePhone = isEditingMode
    ? liveValidation.valid
      ? liveValidation.normalized
      : normalizedSavedPhone
    : normalizedSavedPhone;

  const message = buildWaMessage(selectedTemplate, transaction, shopName);

  const showTempNotice = (text: string) => {
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    setWaNotice(text);
    noticeTimerRef.current = window.setTimeout(() => {
      if (mountedRef.current) setWaNotice(null);
    }, 2600);
  };

  const persistWaNumber = async (nextNormalized: string | null): Promise<boolean> => {
    if (!onSaveContact) return false;
    setSavingWa(true);
    setWaError(null);
    try {
      const updated = await onSaveContact(transaction.id, nextNormalized);
      if (!mountedRef.current) return true;
      const persisted = normalizeWaNumber(updated.customer_wa);
      setWaInput(persisted ?? "");
      setEditingWa(!persisted);
      showTempNotice(persisted ? "Nomor WA disimpan ke transaksi." : "Nomor WA dihapus.");
      return true;
    } catch (err: unknown) {
      if (mountedRef.current) {
        setWaError(
          err instanceof ApiError ? err.message : "Gagal menyimpan nomor WA. Silakan coba lagi.",
        );
      }
      return false;
    } finally {
      if (mountedRef.current) {
        setSavingWa(false);
      }
    }
  };

  const handleSaveWaSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingWa) return;
    const check = validateWaInput(waInput);
    if (!check.valid) {
      setWaError(check.error);
      return;
    }
    if (check.normalized === normalizedSavedPhone) {
      if (normalizedSavedPhone) {
        setEditingWa(false);
      }
      setWaError(null);
      return;
    }
    await persistWaNumber(check.normalized);
  };

  const handleOpenWa = () => {
    if (isEditingMode) {
      const check = validateWaInput(waInput);
      if (!check.valid) {
        setWaError(check.error);
        return;
      }
      const url = buildWaLink(check.normalized, message);
      // Buka WhatsApp secara sinkron di dalam event klik agar tidak diblokir popup blocker HP.
      openWhatsApp(url);
      if (onSaveContact && check.normalized !== normalizedSavedPhone && !savingWa) {
        void persistWaNumber(check.normalized);
      }
      return;
    }

    const url = buildWaLink(normalizedSavedPhone, message);
    openWhatsApp(url);
  };

  const handleCopy = async () => {
    const ok = await copyToClipboard(message);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={OVERLAY_TRANSITION}
      className="fixed inset-0 z-50 flex items-end justify-center bg-[#111827]/50 p-0 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Kirim WhatsApp ${transaction.receipt_code}`}
      onClick={onClose}
    >
      <motion.div
        initial={{ opacity: 0, y: 24, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 18, scale: 0.98 }}
        transition={SPRING_SHEET}
        data-lenis-prevent
        className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-t-[20px] border border-[#E5E7E2] bg-[#FFFFFF] p-4 pb-safe shadow-2xl sm:rounded-[16px] sm:p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[#E5E7E2] sm:hidden" />

        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold text-[#525B65]">
              {transaction.receipt_code}
              {transaction.customer_name ? ` · ${transaction.customer_name}` : ""}
            </p>
            <h3 className="text-base font-bold text-[#111827]">Kirim Pesan WhatsApp</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup menu WhatsApp"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] border border-[#E5E7E2] text-[#525B65] hover:bg-[#F7F8F6]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Nomor WA tujuan: tampil + Ubah, atau langsung form Tambah/Ubah */}
        <div className="mt-3 rounded-[12px] border border-[#E5E7E2] bg-[#F7F8F6] p-3">
          {!isEditingMode && savedDisplay ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 text-xs text-[#525B65]">
                <span>Tujuan langsung: </span>
                <strong className="num-tabular font-semibold text-[#111827]">{savedDisplay}</strong>
              </div>
              {onSaveContact && (
                <button
                  type="button"
                  onClick={() => {
                    setWaInput(normalizedSavedPhone ?? "");
                    setWaError(null);
                    setWaNotice(null);
                    setEditingWa(true);
                  }}
                  className="press-feedback inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-[8px] border border-[#E5E7E2] bg-[#FFFFFF] px-2.5 text-xs font-semibold text-[#0F766E] hover:border-[#0F766E]/40 hover:bg-[#F0FDFA]"
                >
                  <Pencil className="h-3.5 w-3.5" />
                  Ubah
                </button>
              )}
            </div>
          ) : (
            <form onSubmit={handleSaveWaSubmit} className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="wa-modal-phone"
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#111827]"
                >
                  <Phone className="h-3.5 w-3.5 text-[#0F766E]" />
                  {normalizedSavedPhone ? "Ubah Nomor WA Pelanggan" : "Nomor WA Pelanggan"}
                </label>
                {!normalizedSavedPhone && (
                  <span className="text-[11px] text-[#525B65]">Belum tercatat</span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  id="wa-modal-phone"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  maxLength={32}
                  value={waInput}
                  disabled={savingWa}
                  onChange={(e) => {
                    setWaInput(e.target.value);
                    if (waError) setWaError(null);
                    if (waNotice) setWaNotice(null);
                  }}
                  placeholder="Format 08... atau 628..."
                  className="num-tabular min-h-[44px] min-w-[170px] flex-1 rounded-[10px] border border-[#E5E7E2] bg-[#FFFFFF] px-3 text-sm text-[#111827] focus:border-[#0F766E] focus:outline-none disabled:opacity-60"
                />
                {onSaveContact && (
                  <button
                    type="submit"
                    disabled={savingWa || isUnchanged}
                    className="press-feedback inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-[10px] bg-[#0F766E] px-3.5 text-xs font-bold text-[#FFFFFF] hover:bg-[#115E59] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {savingWa && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Simpan
                  </button>
                )}
                {normalizedSavedPhone && (
                  <button
                    type="button"
                    disabled={savingWa}
                    onClick={() => {
                      setWaInput(normalizedSavedPhone);
                      setWaError(null);
                      setEditingWa(false);
                    }}
                    className="press-feedback inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-[10px] border border-[#E5E7E2] bg-[#FFFFFF] px-3 text-xs font-semibold text-[#525B65] hover:text-[#111827] disabled:opacity-50"
                  >
                    Batal
                  </button>
                )}
              </div>

              {waError ? (
                <p role="alert" className="text-[11px] font-medium text-[#B91C1C]">
                  {waError}
                </p>
              ) : (
                <p className="text-[11px] leading-snug text-[#525B65]">
                  {normalizedSavedPhone
                    ? "Kosongkan lalu klik Simpan jika ingin menghapus nomor WA dari transaksi ini."
                    : "Isi nomor agar tersimpan otomatis saat klik Simpan atau Buka WhatsApp. Kosongkan jika ingin pilih kontak manual di WhatsApp."}
                </p>
              )}
            </form>
          )}

          {waNotice && (
            <p className="mt-2 inline-flex items-center gap-1 text-[11px] font-semibold text-[#15803D]">
              <Check className="h-3.5 w-3.5" />
              {waNotice}
            </p>
          )}
        </div>

        {/* Pilihan 3 template */}
        <div className="mt-3 grid grid-cols-1 gap-2">
          {WA_TEMPLATES.map((tpl) => {
            const active = selectedTemplate === tpl.id;
            return (
              <button
                key={tpl.id}
                type="button"
                onClick={() => setSelectedTemplate(tpl.id)}
                className={`press-feedback flex min-h-[48px] w-full flex-col items-start justify-center rounded-[12px] border px-3.5 py-2 text-left ${active
                    ? "border-[#0F766E] bg-[#F0FDFA] text-[#0F766E]"
                    : "border-[#E5E7E2] bg-[#FFFFFF] text-[#111827] hover:bg-[#F7F8F6]"
                  }`}
              >
                <span className="text-sm font-semibold">{tpl.label}</span>
                <span className="text-xs text-[#525B65]">{tpl.description}</span>
              </button>
            );
          })}
        </div>

        {/* Pratinjau pesan (teks murni React, anti-XSS) */}
        <div className="mt-3 rounded-[12px] border border-[#E5E7E2] bg-[#F7F8F6] p-3">
          <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#525B65]">
            Pratinjau Pesan
          </p>
          <pre className="whitespace-pre-wrap break-words font-sans text-xs leading-relaxed text-[#111827]">
            {message}
          </pre>
        </div>

        {/* Tombol aksi */}
        <div className="mt-4 flex flex-col gap-2 sm:flex-row">
          <button
            type="button"
            onClick={handleOpenWa}
            className="press-feedback inline-flex min-h-[52px] flex-1 items-center justify-center gap-2 rounded-[12px] bg-[#16A34A] px-4 text-sm font-semibold text-[#FFFFFF] hover:bg-[#15803D]"
          >
            <MessageCircle className="h-5 w-5" />
            {effectivePhone ? "Buka WhatsApp" : "Buka WhatsApp (Pilih Kontak)"}
          </button>
          <button
            type="button"
            onClick={handleCopy}
            className="press-feedback inline-flex min-h-[52px] items-center justify-center gap-2 rounded-[12px] border border-[#E5E7E2] bg-[#FFFFFF] px-4 text-sm font-semibold text-[#111827] hover:bg-[#F7F8F6]"
          >
            {copied ? (
              <>
                <Check className="h-4 w-4 text-[#15803D]" />
                Tersalin
              </>
            ) : (
              <>
                <Copy className="h-4 w-4 text-[#525B65]" />
                Salin Pesan
              </>
            )}
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
}
