"use client";

import { Check, Copy, MessageCircle, X } from "lucide-react";
import { useEffect, useState } from "react";

import type { Transaction } from "@/lib/types";
import {
  buildWaLink,
  buildWaMessage,
  copyToClipboard,
  normalizeWaNumber,
  openWhatsApp,
  suggestWaTemplate,
  WA_TEMPLATES,
  type WaTemplateId,
} from "@/lib/whatsapp";

interface WhatsAppMenuModalProps {
  open: boolean;
  transaction: Transaction | null;
  shopName: string;
  initialTemplate?: WaTemplateId;
  onClose: () => void;
}

/**
 * Sheet kirim pesan WhatsApp 1-klik dengan 3 template sopan:
 * - Nota Digital
 * - Kabar Ambil (Lunas)
 * - Kabar Selesai + Pengingat Bayar
 * Mendukung fallback `https://wa.me/?text=...` bila nomor pelanggan belum tercatat.
 */
export function WhatsAppMenuModal({
  open,
  transaction,
  shopName,
  initialTemplate,
  onClose,
}: WhatsAppMenuModalProps) {
  const [selectedTemplate, setSelectedTemplate] = useState<WaTemplateId>("nota");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (open && transaction) {
      setSelectedTemplate(initialTemplate ?? suggestWaTemplate(transaction));
      setCopied(false);
    }
  }, [open, transaction, initialTemplate]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open || !transaction) return null;

  const normalizedPhone = normalizeWaNumber(transaction.customer_wa);
  const message = buildWaMessage(selectedTemplate, transaction, shopName);
  const waUrl = buildWaLink(normalizedPhone, message);

  const handleOpenWa = () => {
    openWhatsApp(waUrl);
  };

  const handleCopy = async () => {
    const ok = await copyToClipboard(message);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-[#111827]/50 p-0 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Kirim WhatsApp ${transaction.receipt_code}`}
      onClick={onClose}
    >
      <div
        data-lenis-prevent
        className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-t-[20px] border border-[#E5E7E2] bg-[#FFFFFF] p-4 pb-safe sm:rounded-[16px] sm:p-5"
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

        {/* Status nomor tujuan */}
        <div className="mt-3 rounded-[12px] border border-[#E5E7E2] bg-[#F7F8F6] px-3 py-2.5 text-xs text-[#525B65]">
          {normalizedPhone ? (
            <span>
              Tujuan langsung:{" "}
              <strong className="num-tabular font-semibold text-[#111827]">+{normalizedPhone}</strong>
            </span>
          ) : (
            <span>
              Nomor WA pelanggan belum tercatat — WhatsApp akan terbuka dengan pesan siap kirim agar
              Anda bisa langsung pilih kontaknya.
            </span>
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
                className={`press-feedback flex min-h-[48px] w-full flex-col items-start justify-center rounded-[12px] border px-3.5 py-2 text-left ${
                  active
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
            Buka WhatsApp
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
      </div>
    </div>
  );
}
