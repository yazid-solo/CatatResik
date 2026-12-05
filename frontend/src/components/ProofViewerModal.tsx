"use client";

import { ExternalLink, Loader2, ShieldCheck, X } from "lucide-react";
import { useEffect, useState } from "react";

import { ApiError, getProofSignedUrl, isSafeSignedUrl } from "@/lib/api-client";
import type { ProofKind } from "@/lib/types";

interface ProofViewerModalProps {
  open: boolean;
  transactionId: string;
  receiptCode: string;
  kind: ProofKind;
  onClose: () => void;
}

/**
 * Modal pratinjau foto nota (`_receipt`) atau bukti bayar (`_payment`) dari Private Storage.
 * Meminta Signed URL 5 menit dari Backend dan memvalidasi URL wajib `https://` sebelum dirender.
 */
export function ProofViewerModal({
  open,
  transactionId,
  receiptCode,
  kind,
  onClose,
}: ProofViewerModalProps) {
  const [signedUrl, setSignedUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;

    let cancelled = false;
    setLoading(true);
    setError(null);
    setSignedUrl(null);

    getProofSignedUrl(transactionId, kind)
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
  }, [open, transactionId, kind]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const title = kind === "receipt" ? "Foto Nota / Struk" : "Bukti Bayar QRIS / Transfer";

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-[#111827]/55 p-0 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`${title} ${receiptCode}`}
      onClick={onClose}
    >
      <div
        data-lenis-prevent
        className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-t-[20px] border border-[#E5E7E2] bg-[#FFFFFF] p-4 sm:rounded-[16px] sm:p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-[#E5E7E2] pb-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-[#525B65]">
              {receiptCode}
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

        <div className="mt-4">
          {loading ? (
            <div className="flex min-h-[240px] flex-col items-center justify-center gap-2 rounded-[12px] border border-[#E5E7E2] bg-[#F7F8F6] p-6 text-sm text-[#525B65]">
              <Loader2 className="h-6 w-6 animate-spin text-[#0F766E]" />
              <span>Membuat tautan aman 5 menit...</span>
            </div>
          ) : error ? (
            <div className="rounded-[12px] border border-[#FEE2E2] bg-[#FEE2E2]/50 p-4 text-sm text-[#B91C1C]">
              {error}
            </div>
          ) : signedUrl ? (
            <div className="space-y-3">
              <div className="overflow-hidden rounded-[12px] border border-[#E5E7E2] bg-[#F7F8F6]">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={signedUrl}
                  alt={`${title} ${receiptCode}`}
                  className="max-h-[60dvh] w-full object-contain"
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#525B65]">
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="h-4 w-4 text-[#0F766E]" />
                  Penyimpanan privat · tautan berlaku 5 menit
                </span>
                <a
                  href={signedUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] px-3 font-semibold text-[#0F766E] hover:bg-[#F0FDFA]"
                >
                  Buka ukuran penuh
                  <ExternalLink className="h-4 w-4" />
                </a>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
