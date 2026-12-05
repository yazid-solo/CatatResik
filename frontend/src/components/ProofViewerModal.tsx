"use client";

import {
  Camera,
  CheckCircle2,
  ExternalLink,
  Image as ImageIcon,
  Loader2,
  ReceiptText,
  RefreshCw,
  ShieldCheck,
  X,
} from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useId, useRef, useState } from "react";

import { ApiError, getProofSignedUrl, isSafeSignedUrl } from "@/lib/api-client";
import { transactionTitle } from "@/lib/format";
import { CONTENT_TRANSITION, OVERLAY_TRANSITION, SPRING_SHEET, SPRING_TAB } from "@/lib/motion-presets";
import type { ProofKind, Transaction } from "@/lib/types";

interface ProofViewerModalProps {
  open: boolean;
  transaction: Transaction;
  initialKind: ProofKind;
  attachingProof?: boolean;
  onReplaceProof?: (kind: ProofKind) => void;
  onClose: () => void;
}

/**
 * Modal pratinjau arsip foto nota/struk (`_receipt`) dan bukti bayar (`_payment`) dari Private Storage.
 * - Meminta Signed URL 5 menit dari Backend dan memvalidasi URL wajib `https://` + origin Supabase.
 * - Mendukung pindah tab antara Foto Nota/Struk dan Bukti Bayar tanpa menutup modal.
 * - Mendukung unggah/ganti foto langsung agar arsip bukti selalu lengkap di database.
 */
export function ProofViewerModal({
  open,
  transaction,
  initialKind,
  attachingProof = false,
  onReplaceProof,
  onClose,
}: ProofViewerModalProps) {
  const [activeKind, setActiveKind] = useState<ProofKind>(initialKind);
  const [signedUrl, setSignedUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const wasAttachingRef = useRef(false);
  const tabGroupId = useId();

  const isExpense = transaction.type === "PENGELUARAN";
  const receiptLabel = isExpense ? "Foto Struk" : "Foto Nota";
  const activePath =
    activeKind === "receipt" ? transaction.receipt_image_path : transaction.payment_proof_path;

  useEffect(() => {
    if (open) {
      setActiveKind(initialKind);
    }
  }, [open, initialKind, transaction.id]);

  // Saat penggantian foto selesai, minta Signed URL baru meski path file sama ({tx_id}_receipt.jpg).
  useEffect(() => {
    if (wasAttachingRef.current && !attachingProof) {
      setReloadTick((n) => n + 1);
    }
    wasAttachingRef.current = attachingProof;
  }, [attachingProof]);

  useEffect(() => {
    if (!open || !activePath) {
      setSignedUrl(null);
      setError(null);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    setSignedUrl(null);

    getProofSignedUrl(transaction.id, activeKind)
      .then((res) => {
        if (cancelled) return;
        if (!isSafeSignedUrl(res.signed_url)) {
          setError("Tautan bukti foto tidak valid (harus menggunakan HTTPS).");
          return;
        }
        setSignedUrl(res.signed_url);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(
          err instanceof ApiError
            ? err.message
            : "Gagal memuat foto bukti dari penyimpanan aman.",
        );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, transaction.id, activeKind, activePath, reloadTick]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const title = activeKind === "receipt" ? `${receiptLabel} Tersimpan` : "Bukti Bayar Tersimpan";
  const customerLabel = transactionTitle(transaction);

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={OVERLAY_TRANSITION}
      className="fixed inset-0 z-40 flex items-end justify-center bg-[#111827]/55 p-0 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`${title} ${transaction.receipt_code}`}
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

        <div className="flex items-start justify-between gap-3 border-b border-[#E5E7E2] pb-3">
          <div className="min-w-0">
            <p className="truncate text-xs font-semibold text-[#525B65]">
              {transaction.receipt_code} · {customerLabel}
            </p>
            <h3 className="text-base font-bold text-[#111827]">{title}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup pratinjau foto"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] border border-[#E5E7E2] bg-[#FFFFFF] text-[#525B65] hover:bg-[#F7F8F6]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Switch 2 Arsip Bukti Terpisah: Foto Nota/Struk vs Bukti Bayar (layoutId geser halus) */}
        <div
          role="tablist"
          aria-label="Pilih jenis bukti foto"
          className="mt-3 grid grid-cols-2 gap-1.5 rounded-[12px] border border-[#E5E7E2] bg-[#F7F8F6] p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeKind === "receipt"}
            onClick={() => setActiveKind("receipt")}
            className={`relative flex min-h-[40px] items-center justify-center gap-1.5 rounded-[9px] px-2 text-xs font-semibold transition-colors ${
              activeKind === "receipt"
                ? "text-[#0F766E]"
                : "text-[#525B65] hover:text-[#111827]"
            }`}
          >
            {activeKind === "receipt" && (
              <motion.span
                layoutId={`proof-tab-${tabGroupId}`}
                transition={SPRING_TAB}
                aria-hidden="true"
                className="absolute inset-0 rounded-[9px] bg-[#FFFFFF] shadow-xs"
              />
            )}
            <ReceiptText className="relative z-10 h-3.5 w-3.5 shrink-0" />
            <span className="relative z-10">{receiptLabel}</span>
            {transaction.receipt_image_path && (
              <CheckCircle2 className="relative z-10 h-3.5 w-3.5 shrink-0 text-[#15803D]" />
            )}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeKind === "payment"}
            onClick={() => setActiveKind("payment")}
            className={`relative flex min-h-[40px] items-center justify-center gap-1.5 rounded-[9px] px-2 text-xs font-semibold transition-colors ${
              activeKind === "payment"
                ? "text-[#0F766E]"
                : "text-[#525B65] hover:text-[#111827]"
            }`}
          >
            {activeKind === "payment" && (
              <motion.span
                layoutId={`proof-tab-${tabGroupId}`}
                transition={SPRING_TAB}
                aria-hidden="true"
                className="absolute inset-0 rounded-[9px] bg-[#FFFFFF] shadow-xs"
              />
            )}
            <ImageIcon className="relative z-10 h-3.5 w-3.5 shrink-0" />
            <span className="relative z-10">Bukti Bayar</span>
            {transaction.payment_proof_path && (
              <CheckCircle2 className="relative z-10 h-3.5 w-3.5 shrink-0 text-[#15803D]" />
            )}
          </button>
        </div>

        <div className="mt-3.5">
          {!activePath ? (
            <div className="flex min-h-[210px] flex-col items-center justify-center gap-3 rounded-[12px] border border-dashed border-[#E5E7E2] bg-[#F7F8F6] p-6 text-center">
              <div className="flex h-11 w-11 items-center justify-center rounded-full bg-[#FFFFFF] text-[#525B65] shadow-xs">
                {activeKind === "receipt" ? (
                  <ReceiptText className="h-5 w-5" />
                ) : (
                  <ImageIcon className="h-5 w-5" />
                )}
              </div>
              <div>
                <p className="text-sm font-semibold text-[#111827]">
                  Belum ada {activeKind === "receipt" ? receiptLabel.toLowerCase() : "bukti bayar"}
                </p>
                <p className="mt-0.5 text-xs text-[#525B65]">
                  Ambil foto sekarang agar arsip bukti tersimpan permanen pada {transaction.receipt_code}.
                </p>
              </div>
              {onReplaceProof && (
                <button
                  type="button"
                  disabled={attachingProof}
                  onClick={() => onReplaceProof(activeKind)}
                  className="press-feedback inline-flex min-h-[44px] items-center gap-1.5 rounded-[12px] bg-[#0F766E] px-4 text-xs font-bold text-[#FFFFFF] hover:bg-[#115E59] disabled:opacity-55"
                >
                  {attachingProof ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Camera className="h-4 w-4" />
                  )}
                  <span>
                    {attachingProof
                      ? "Menyimpan..."
                      : `Ambil / Unggah ${activeKind === "receipt" ? receiptLabel : "Bukti Bayar"}`}
                  </span>
                </button>
              )}
            </div>
          ) : loading || attachingProof ? (
            <div className="flex min-h-[240px] flex-col items-center justify-center gap-2 rounded-[12px] border border-[#E5E7E2] bg-[#F7F8F6] p-6 text-sm text-[#525B65]">
              <Loader2 className="h-6 w-6 animate-spin text-[#0F766E]" />
              <span>
                {attachingProof
                  ? "Menyimpan foto baru ke penyimpanan aman..."
                  : "Memuat arsip foto dari database..."}
              </span>
            </div>
          ) : error ? (
            <div className="space-y-3 rounded-[12px] border border-[#FEE2E2] bg-[#FEE2E2]/50 p-4 text-sm text-[#B91C1C]">
              <p>{error}</p>
              <button
                type="button"
                onClick={() => setReloadTick((n) => n + 1)}
                className="press-feedback inline-flex min-h-[40px] items-center gap-1.5 rounded-[10px] border border-[#B91C1C]/30 bg-[#FFFFFF] px-3 text-xs font-semibold text-[#B91C1C] hover:bg-[#FEE2E2]/40"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Muat Ulang Foto
              </button>
            </div>
          ) : signedUrl ? (
            <motion.div
              key={signedUrl}
              initial={{ opacity: 0, scale: 0.985 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={CONTENT_TRANSITION}
              className="space-y-3"
            >
              <div className="overflow-hidden rounded-[12px] border border-[#E5E7E2] bg-[#111827]/95">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={signedUrl}
                  alt={`${title} ${transaction.receipt_code}`}
                  className="max-h-[58dvh] w-full object-contain"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#525B65]">
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="h-4 w-4 shrink-0 text-[#0F766E]" />
                  <span>Tersimpan privat di database · tautan 5 menit</span>
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={signedUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="press-feedback inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-[12px] bg-[#0F766E] px-3.5 text-xs font-bold text-[#FFFFFF] hover:bg-[#115E59]"
                >
                  <ExternalLink className="h-4 w-4" />
                  <span>Buka Ukuran Penuh</span>
                </a>
                {onReplaceProof && (
                  <button
                    type="button"
                    disabled={attachingProof}
                    onClick={() => onReplaceProof(activeKind)}
                    className="press-feedback inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[12px] border border-[#E5E7E2] bg-[#FFFFFF] px-3.5 text-xs font-semibold text-[#111827] hover:border-[#0F766E]/40 hover:text-[#0F766E] disabled:opacity-50"
                  >
                    <Camera className="h-4 w-4 text-[#0F766E]" />
                    <span>Ganti Foto</span>
                  </button>
                )}
              </div>
            </motion.div>
          ) : null}
        </div>
      </motion.div>
    </motion.div>
  );
}
