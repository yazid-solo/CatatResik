"use client";

import {
  Camera,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Image as ImageIcon,
  Loader2,
  MessageCircle,
  Pencil,
  Phone,
  Plus,
  ReceiptText,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useState, type FormEvent } from "react";

import { ProofViewerModal } from "@/components/ProofViewerModal";
import { STAGGER_CARD_VARIANTS } from "@/components/StaggerList";
import { ApiError } from "@/lib/api-client";
import {
  EXPAND_TRANSITION,
  HOVER_LIFT_TRANSITION,
  SPRING_LAYOUT,
  useFinePointer,
} from "@/lib/motion-presets";
import {
  daysSince,
  formatDaysAgo,
  formatRupiah,
  formatTimeWIB,
  LAUNDRY_STATUS_LABEL,
  PAYMENT_METHOD_LABEL,
  SOURCE_TYPE_LABEL,
  summarizeItems,
  transactionTitle,
} from "@/lib/format";
import type { LaundryStatus, PaymentMethod, ProofKind, Transaction } from "@/lib/types";
import {
  buildWaMessage,
  copyToClipboard,
  formatWaDisplay,
  normalizeWaNumber,
  suggestWaTemplate,
  validateWaInput,
  type WaTemplateId,
} from "@/lib/whatsapp";

interface TransactionCardProps {
  transaction: Transaction;
  shopName: string;
  /** Urutan kartu di dalam daftar untuk stagger masuk terukur (maks 8 kartu pertama). */
  index?: number;
  /** Tampilkan baris aksi operasional lengkap (Tab 2 Tunggakan & Status). */
  showActions?: boolean;
  attachingProof?: boolean;
  onPay?: (tx: Transaction, method: PaymentMethod) => Promise<void>;
  onUpdateStatus?: (tx: Transaction, nextStatus: LaundryStatus) => Promise<void>;
  onUpdateContact?: (tx: Transaction, customerWa: string | null) => Promise<Transaction>;
  onAttachProof?: (tx: Transaction, kind: ProofKind) => void;
  onOpenWhatsApp: (tx: Transaction, template?: WaTemplateId) => void;
}

const PAY_METHODS: PaymentMethod[] = ["TUNAI", "QRIS", "TRANSFER"];

/**
 * Kartu transaksi gaya buku kas bersih (`#CR-001` dirender langsung dari Backend
 * tanpa prefiks `#` ganda). Mendukung pratinjau foto nota `_receipt` & bukti bayar `_payment`.
 */
export function TransactionCard({
  transaction,
  shopName,
  index = 0,
  showActions = false,
  attachingProof = false,
  onPay,
  onUpdateStatus,
  onUpdateContact,
  onAttachProof,
  onOpenWhatsApp,
}: TransactionCardProps) {
  const [proofKind, setProofKind] = useState<ProofKind | null>(null);
  const [showPayPicker, setShowPayPicker] = useState(false);
  const [busyAction, setBusyAction] = useState<"pay" | "status" | "contact" | null>(null);
  const [copied, setCopied] = useState(false);
  const [editingWa, setEditingWa] = useState(false);
  const [waDraft, setWaDraft] = useState("");
  const [waError, setWaError] = useState<string | null>(null);
  const finePointer = useFinePointer();

  const isExpense = transaction.type === "PENGELUARAN";
  const isUnpaid = transaction.payment_status === "BELUM_BAYAR";
  const receiptProofLabel = isExpense ? "Foto Struk" : "Foto Nota";
  const title = transactionTitle(transaction);
  const itemsLine = summarizeItems(transaction.items_json, 2);
  const savedWaNormalized = normalizeWaNumber(transaction.customer_wa);
  const formattedWa = formatWaDisplay(savedWaNormalized);

  const ageDays =
    transaction.laundry_status === "SELESAI" && transaction.days_since_completed !== null
      ? transaction.days_since_completed
      : daysSince(transaction.created_at);

  const nextLaundryStatus: LaundryStatus | null =
    !isExpense && transaction.laundry_status === "DIPROSES"
      ? "SELESAI"
      : !isExpense && transaction.laundry_status === "SELESAI"
        ? "DIAMBIL"
        : null;

  const handlePaySelect = async (method: PaymentMethod) => {
    if (!onPay || busyAction) return;
    setBusyAction("pay");
    try {
      await onPay(transaction, method);
      setShowPayPicker(false);
    } finally {
      setBusyAction(null);
    }
  };

  const handleStatusStep = async () => {
    if (!onUpdateStatus || !nextLaundryStatus || busyAction) return;
    setBusyAction("status");
    try {
      await onUpdateStatus(transaction, nextLaundryStatus);
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopyWaMessage = async () => {
    const msg = buildWaMessage(suggestWaTemplate(transaction), transaction, shopName);
    const ok = await copyToClipboard(msg);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    }
  };

  const startEditingWa = () => {
    setWaDraft(savedWaNormalized ?? "");
    setWaError(null);
    setEditingWa(true);
  };

  const cancelEditingWa = () => {
    setEditingWa(false);
    setWaError(null);
  };

  const handleSaveWa = async (e: FormEvent) => {
    e.preventDefault();
    if (!onUpdateContact || busyAction) return;
    const check = validateWaInput(waDraft);
    if (!check.valid) {
      setWaError(check.error);
      return;
    }
    if (check.normalized === savedWaNormalized) {
      setEditingWa(false);
      setWaError(null);
      return;
    }

    setBusyAction("contact");
    setWaError(null);
    try {
      await onUpdateContact(transaction, check.normalized);
      setEditingWa(false);
    } catch (err: unknown) {
      setWaError(
        err instanceof ApiError ? err.message : "Gagal menyimpan nomor WA. Coba lagi.",
      );
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <>
      <motion.article
        layout="position"
        custom={index}
        variants={STAGGER_CARD_VARIANTS}
        whileHover={
          finePointer
            ? {
                y: -2,
                transition: HOVER_LIFT_TRANSITION,
              }
            : undefined
        }
        transition={{ layout: SPRING_LAYOUT }}
        data-stagger-card
        className={`ledger-card ledger-card-interactive p-3.5 sm:p-4 ${transaction.is_stale_unpicked ? "border-[#B91C1C]/35" : ""
          }`}
      >
        {/* Baris 1: Kode nota + Nama vs Nominal */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="num-tabular inline-flex items-center rounded-[6px] bg-[#F7F8F6] px-1.5 py-0.5 text-[11px] font-bold text-[#525B65]">
                {transaction.receipt_code}
              </span>
              <h3 className="truncate text-sm font-bold text-[#111827]">{title}</h3>
            </div>
            <p className="mt-1 truncate text-xs text-[#525B65]">{itemsLine}</p>
          </div>

          <div className="shrink-0 text-right">
            <p
              className={`num-tabular text-base font-bold tracking-tight ${isExpense
                  ? "text-[#BE123C]"
                  : isUnpaid
                    ? "text-[#B45309]"
                    : "text-[#111827]"
                }`}
            >
              {isExpense
                ? `-${formatRupiah(transaction.total_idr)}`
                : formatRupiah(transaction.total_idr)}
            </p>
            <p className="num-tabular mt-0.5 text-[11px] text-[#525B65]">
              {SOURCE_TYPE_LABEL[transaction.source_type]} · {formatTimeWIB(transaction.created_at)}
            </p>
          </div>
        </div>

        {/* Nomor WA pelanggan (khusus PEMASUKAN): tampil + Ubah atau Tambah No. WA inline */}
        {!isExpense && !editingWa && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
            {formattedWa ? (
              <>
                <span className="num-tabular inline-flex items-center gap-1 text-[#525B65]">
                  <Phone className="h-3 w-3 shrink-0 text-[#0F766E]" />
                  {formattedWa}
                </span>
                {onUpdateContact && (
                  <button
                    type="button"
                    onClick={startEditingWa}
                    aria-label={`Ubah nomor WA ${title}`}
                    className="inline-flex min-h-[34px] items-center gap-1 rounded-[8px] px-2 text-[11px] font-semibold text-[#0F766E] hover:bg-[#F0FDFA]"
                  >
                    <Pencil className="h-3 w-3" />
                    Ubah
                  </button>
                )}
              </>
            ) : (
              <>
                <span className="inline-flex items-center gap-1 text-[11px] text-[#525B65]">
                  <Phone className="h-3 w-3 shrink-0 text-[#525B65]/70" />
                  No. WA belum diisi
                </span>
                {onUpdateContact && (
                  <button
                    type="button"
                    onClick={startEditingWa}
                    aria-label={`Tambah nomor WA ${title}`}
                    className="press-feedback inline-flex min-h-[34px] items-center gap-1 rounded-[8px] border border-[#0F766E]/30 bg-[#F0FDFA] px-2.5 text-[11px] font-semibold text-[#0F766E] hover:border-[#0F766E] hover:bg-[#0F766E] hover:text-[#FFFFFF]"
                  >
                    <Plus className="h-3 w-3" />
                    Tambah No. WA
                  </button>
                )}
              </>
            )}
          </div>
        )}

        <AnimatePresence initial={false}>
          {!isExpense && editingWa && onUpdateContact && (
            <motion.form
              key="wa-inline-editor"
              initial={{ opacity: 0, height: 0, marginTop: 0 }}
              animate={{ opacity: 1, height: "auto", marginTop: 8 }}
              exit={{ opacity: 0, height: 0, marginTop: 0 }}
              transition={EXPAND_TRANSITION}
              onSubmit={handleSaveWa}
              className="overflow-hidden rounded-[10px] border border-[#0F766E]/30 bg-[#F7F8F6] p-2.5"
            >
              <label
                htmlFor={`tx-wa-${transaction.id}`}
                className="mb-1.5 block text-[11px] font-semibold text-[#111827]"
              >
                {formattedWa ? "Ubah Nomor WA Pelanggan" : "Tambah Nomor WA Pelanggan"}
              </label>
              <div className="flex flex-wrap items-center gap-1.5">
                <input
                  id={`tx-wa-${transaction.id}`}
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  maxLength={32}
                  value={waDraft}
                  disabled={busyAction !== null}
                  onChange={(e) => {
                    setWaDraft(e.target.value);
                    if (waError) setWaError(null);
                  }}
                  placeholder="Format 08... atau 628..."
                  className="num-tabular min-h-[40px] min-w-[160px] flex-1 rounded-[8px] border border-[#E5E7E2] bg-[#FFFFFF] px-2.5 text-xs text-[#111827] focus:border-[#0F766E] focus:outline-none disabled:opacity-60"
                />
                <button
                  type="submit"
                  disabled={busyAction !== null}
                  className="press-feedback inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1 rounded-[8px] bg-[#0F766E] px-3 text-xs font-bold text-[#FFFFFF] hover:bg-[#115E59] disabled:opacity-55"
                >
                  {busyAction === "contact" && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Simpan
                </button>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={cancelEditingWa}
                  className="press-feedback inline-flex min-h-[40px] shrink-0 items-center justify-center rounded-[8px] border border-[#E5E7E2] bg-[#FFFFFF] px-2.5 text-xs font-semibold text-[#525B65] hover:text-[#111827] disabled:opacity-55"
                >
                  Batal
                </button>
              </div>
              {waError ? (
                <p role="alert" className="mt-1.5 text-[11px] font-medium text-[#B91C1C]">
                  {waError}
                </p>
              ) : formattedWa ? (
                <p className="mt-1.5 text-[11px] text-[#525B65]">
                  Kosongkan lalu klik Simpan jika ingin menghapus nomor WA.
                </p>
              ) : null}
            </motion.form>
          )}
        </AnimatePresence>

        {/* Baris 2: Badge status finansial, status cucian & umur */}
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          {isExpense ? (
            <span className="inline-flex items-center rounded-full bg-[#334155]/10 px-2.5 py-0.5 text-[11px] font-semibold text-[#334155]">
              Pengeluaran ·{" "}
              {transaction.payment_method
                ? PAYMENT_METHOD_LABEL[transaction.payment_method]
                : "Tunai"}
            </span>
          ) : isUnpaid ? (
            <span className="inline-flex items-center rounded-full bg-[#FEF3C7] px-2.5 py-0.5 text-[11px] font-semibold text-[#B45309]">
              Belum Bayar
            </span>
          ) : (
            <span className="inline-flex items-center rounded-full bg-[#DCFCE7] px-2.5 py-0.5 text-[11px] font-semibold text-[#15803D]">
              Lunas
              {transaction.payment_method
                ? ` · ${PAYMENT_METHOD_LABEL[transaction.payment_method]}`
                : ""}
            </span>
          )}

          {!isExpense && transaction.laundry_status && (
            <span
              className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${transaction.is_stale_unpicked
                  ? "bg-[#FEE2E2] text-[#B91C1C]"
                  : transaction.laundry_status === "SELESAI"
                    ? "bg-[#F0FDFA] text-[#0F766E]"
                    : "bg-[#F7F8F6] text-[#525B65]"
                }`}
            >
              {transaction.is_stale_unpicked ? (
                <>
                  <Clock className="mr-1 h-3 w-3" />
                  Selesai {ageDays} hari belum diambil
                </>
              ) : (
                <>
                  {LAUNDRY_STATUS_LABEL[transaction.laundry_status]}
                  {showActions && ageDays > 0 ? ` · ${formatDaysAgo(ageDays)}` : ""}
                </>
              )}
            </span>
          )}

          {/* Pintasan WA cepat di Tab 1 (tanpa memenuhi layar) */}
          {!showActions && !isExpense && (
            <button
              type="button"
              onClick={() => onOpenWhatsApp(transaction)}
              className="ml-auto inline-flex min-h-[32px] items-center gap-1 rounded-full px-2.5 text-[11px] font-semibold text-[#16A34A] hover:bg-[#DCFCE7]/50"
            >
              <MessageCircle className="h-3.5 w-3.5" />
              WA
            </button>
          )}
        </div>

        {/* Baris Arsip Bukti Foto (terpisah antara Foto Nota/Struk & Bukti Bayar, bisa ditambah kapan saja) */}
        {(transaction.receipt_image_path ||
          transaction.payment_proof_path ||
          onAttachProof) && (
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            {transaction.receipt_image_path ? (
              <button
                type="button"
                onClick={() => setProofKind("receipt")}
                className="press-feedback inline-flex min-h-[34px] items-center gap-1.5 rounded-[8px] border border-[#0F766E]/35 bg-[#F0FDFA] px-2.5 text-[11px] font-semibold text-[#0F766E] hover:border-[#0F766E] hover:bg-[#0F766E] hover:text-[#FFFFFF]"
              >
                <ReceiptText className="h-3.5 w-3.5 shrink-0" />
                <span>{receiptProofLabel}</span>
              </button>
            ) : (
              onAttachProof && (
                <button
                  type="button"
                  disabled={attachingProof}
                  onClick={() => onAttachProof(transaction, "receipt")}
                  className="press-feedback inline-flex min-h-[34px] items-center gap-1 rounded-[8px] border border-dashed border-[#E5E7E2] bg-[#FFFFFF] px-2.5 text-[11px] font-semibold text-[#525B65] hover:border-[#0F766E]/50 hover:bg-[#F0FDFA]/60 hover:text-[#0F766E] disabled:opacity-55"
                >
                  {attachingProof ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Camera className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <span>+ {receiptProofLabel}</span>
                </button>
              )
            )}

            {transaction.payment_proof_path ? (
              <button
                type="button"
                onClick={() => setProofKind("payment")}
                className="press-feedback inline-flex min-h-[34px] items-center gap-1.5 rounded-[8px] border border-[#0F766E]/35 bg-[#F0FDFA] px-2.5 text-[11px] font-semibold text-[#0F766E] hover:border-[#0F766E] hover:bg-[#0F766E] hover:text-[#FFFFFF]"
              >
                <ImageIcon className="h-3.5 w-3.5 shrink-0" />
                <span>Bukti Bayar</span>
              </button>
            ) : (
              onAttachProof &&
              (!isUnpaid || showActions) && (
                <button
                  type="button"
                  disabled={attachingProof}
                  onClick={() => onAttachProof(transaction, "payment")}
                  className="press-feedback inline-flex min-h-[34px] items-center gap-1 rounded-[8px] border border-dashed border-[#E5E7E2] bg-[#FFFFFF] px-2.5 text-[11px] font-semibold text-[#525B65] hover:border-[#0F766E]/50 hover:bg-[#F0FDFA]/60 hover:text-[#0F766E] disabled:opacity-55"
                >
                  {attachingProof ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Camera className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <span>+ Bukti Bayar</span>
                </button>
              )
            )}
          </div>
        )}

        {/* Catatan opsional (dirender murni teks React) */}
        {transaction.notes && (
          <p className="mt-2 rounded-[8px] bg-[#F7F8F6] px-2.5 py-1.5 text-xs text-[#525B65]">
            Catatan: {transaction.notes}
          </p>
        )}

        {/* Baris Aksi Operasional Lengkap (Tab 2 Tunggakan & Status) */}
        {showActions && !isExpense && (
          <div className="mt-3 space-y-2 border-t border-[#E5E7E2] pt-3">
            <div className="flex flex-wrap items-center gap-2">
              {nextLaundryStatus && onUpdateStatus && (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={handleStatusStep}
                  className="press-feedback inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-[12px] border border-[#0F766E] bg-[#F0FDFA] px-3 text-xs font-bold text-[#0F766E] hover:bg-[#0F766E] hover:text-[#FFFFFF] disabled:opacity-60"
                >
                  {busyAction === "status" ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4" />
                  )}
                  <span>
                    {nextLaundryStatus === "SELESAI" ? "Tandai Selesai" : "Tandai Diambil"}
                  </span>
                </button>
              )}

              {isUnpaid && onPay && (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => setShowPayPicker((prev) => !prev)}
                  className="press-feedback inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-[12px] bg-[#0F766E] px-3 text-xs font-bold text-[#FFFFFF] hover:bg-[#115E59] disabled:opacity-60"
                >
                  {busyAction === "pay" ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Check className="h-4 w-4" />
                  )}
                  <span>Tandai Lunas</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => onOpenWhatsApp(transaction)}
                className="press-feedback inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[12px] bg-[#16A34A] px-3.5 text-xs font-bold text-[#FFFFFF] hover:bg-[#15803D]"
              >
                <MessageCircle className="h-4 w-4" />
                <span>Kirim WA</span>
              </button>

              <button
                type="button"
                onClick={handleCopyWaMessage}
                aria-label="Salin pesan WhatsApp"
                className="press-feedback inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[12px] border border-[#E5E7E2] bg-[#FFFFFF] px-3 text-xs font-semibold text-[#525B65] hover:bg-[#F7F8F6] hover:text-[#111827]"
              >
                {copied ? (
                  <>
                    <Check className="h-4 w-4 text-[#15803D]" />
                    <span>Tersalin</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-4 w-4" />
                    <span>Salin</span>
                  </>
                )}
              </button>
            </div>

            {/* Pemilih metode bayar 1-tap saat klik Tandai Lunas */}
            <AnimatePresence initial={false}>
              {showPayPicker && isUnpaid && onPay && (
                <motion.div
                  key="pay-picker"
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: "auto" }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={EXPAND_TRANSITION}
                  className="overflow-hidden rounded-[12px] border border-[#E5E7E2] bg-[#F7F8F6] p-2.5"
                >
                  <p className="mb-2 text-[11px] font-semibold text-[#525B65]">
                    Pelanggan membayar lewat:
                  </p>
                  <div className="grid grid-cols-3 gap-1.5">
                    {PAY_METHODS.map((method) => (
                      <button
                        key={method}
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => handlePaySelect(method)}
                        className="press-feedback min-h-[44px] rounded-[10px] border border-[#E5E7E2] bg-[#FFFFFF] text-xs font-bold text-[#111827] hover:border-[#0F766E] hover:text-[#0F766E] disabled:opacity-50"
                      >
                        {PAYMENT_METHOD_LABEL[method]}
                      </button>
                    ))}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}
      </motion.article>

      <AnimatePresence>
        {proofKind && (
          <ProofViewerModal
            key={`proof-${transaction.id}`}
            open
            transaction={transaction}
            initialKind={proofKind}
            attachingProof={attachingProof}
            onReplaceProof={
              onAttachProof ? (kind) => onAttachProof(transaction, kind) : undefined
            }
            onClose={() => setProofKind(null)}
          />
        )}
      </AnimatePresence>
    </>
  );
}
