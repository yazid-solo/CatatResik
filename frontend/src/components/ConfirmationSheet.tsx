"use client";

import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Loader2,
  Plus,
  RotateCcw,
  ShieldAlert,
  Trash2,
  X,
} from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";

import {
  ApiError,
  createTransaction,
  payTransaction,
  uploadStandaloneProof,
} from "@/lib/api-client";
import {
  formatDateTimeWIB,
  formatRupiah,
  formatRupiahShort,
  parseQtyInput,
  parseRupiahInput,
  PAYMENT_METHOD_LABEL,
  SOURCE_TYPE_LABEL,
} from "@/lib/format";
import type { CompressedImageResult } from "@/lib/media";
import { OVERLAY_TRANSITION, SPRING_SHEET } from "@/lib/motion-presets";
import {
  detectPromptInjectionSignal,
  hasInjectionWarning,
  MAX_IDR_AMOUNT,
  MAX_ITEM_QTY,
  MAX_ITEMS_PER_TRANSACTION,
} from "@/lib/security";
import type {
  AIExtractResponse,
  PaymentMethod,
  PaymentStatus,
  ProofKind,
  QrisMatchCandidate,
  Transaction,
  TransactionLineItem,
  TransactionType,
} from "@/lib/types";

interface EditableOrderRow {
  localId: string;
  serviceId: string | null;
  name: string;
  qtyText: string;
  unit: string;
  pricingType: "fixed" | "range" | "custom";
  unitPriceIdr: number | null;
  unitPriceText: string;
  needsPricePick: boolean;
  minPriceIdr: number | null;
  maxPriceIdr: number | null;
  quickPrices: number[];
  isCustom: boolean;
  priceWarning: string | null;
}

interface EditableExpenseRow {
  localId: string;
  name: string;
  qtyText: string;
  unit: string;
  lineTotalIdr: number;
  lineTotalText: string;
}

export interface PendingExtraction {
  extraction: AIExtractResponse;
  imageFile: CompressedImageResult | null;
}

interface ConfirmationSheetProps {
  pending: PendingExtraction | null;
  shopName: string;
  onClose: () => void;
  onRetryInput: (mode: "audio" | "photo") => void;
  onSaved: (transaction: Transaction, mode: "created" | "settled") => void;
  onConflictRefresh?: () => void;
  onRequestAttachPhoto?: (onPicked: (photo: CompressedImageResult) => void, title?: string) => void;
}

const PAYMENT_METHODS: PaymentMethod[] = ["TUNAI", "QRIS", "TRANSFER"];

function makeLocalId(prefix: string, idx: number): string {
  return `${prefix}-${idx}-${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Kartu Konfirmasi 1-Tap (Human-in-the-Loop) dengan `data-lenis-prevent`.
 * Mendukung:
 * - Order Laundry (tarif tetap, Range Price 1-Tap Picker `[25rb][30rb]`, item non-katalog)
 * - Pengeluaran Bahan (`line_total_idr` per baris, sumber dana Tunai / QRIS / Transfer)
 * - Smart QRIS Auto-Matcher (1-tap `Lunasi Tagihan Ini` tanpa omzet ganda & tanpa menimpa foto nota)
 * - Peringatan selisih nota kertas & deteksi anti prompt-injection (dirender murni teks React)
 */
export function ConfirmationSheet({
  pending,
  shopName,
  onClose,
  onRetryInput,
  onSaved,
  onConflictRefresh,
  onRequestAttachPhoto,
}: ConfirmationSheetProps) {
  const [txType, setTxType] = useState<TransactionType>("PEMASUKAN");
  const [customerName, setCustomerName] = useState("");
  const [customerWa, setCustomerWa] = useState("");
  const [paymentStatus, setPaymentStatus] = useState<PaymentStatus>("BELUM_BAYAR");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("TUNAI");
  const [notes, setNotes] = useState("");
  const [orderRows, setOrderRows] = useState<EditableOrderRow[]>([]);
  const [expenseRows, setExpenseRows] = useState<EditableExpenseRow[]>([]);
  const [wasEdited, setWasEdited] = useState(false);

  // Foto bukti yang akan ikut disimpan permanen ke database (awal dari pending.imageFile atau dilampirkan manual)
  const [attachedPhoto, setAttachedPhoto] = useState<CompressedImageResult | null>(null);
  const [zoomPhoto, setZoomPhoto] = useState(false);
  const ownedPhotoUrlRef = useRef<string | null>(null);
  const uploadedProofCacheRef = useRef<{ blob: Blob; kind: ProofKind; path: string } | null>(null);

  // Smart QRIS Auto-Matcher state
  const [qrisMode, setQrisMode] = useState<"settle" | "new">("new");
  const [selectedMatchId, setSelectedMatchId] = useState<string | null>(null);
  const [settleMethod, setSettleMethod] = useState<PaymentMethod>("QRIS");

  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [savingLabel, setSavingLabel] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [injectionReviewed, setInjectionReviewed] = useState(false);

  useEffect(() => {
    if (!pending) return;

    const { extraction } = pending;
    const { pricing, qris_match: qrisMatch } = extraction;

    setTxType(pricing.transaction_type);
    setCustomerName(extraction.customer_name ?? qrisMatch?.sender_name ?? "");
    setCustomerWa(extraction.customer_wa ?? "");
    setPaymentStatus(pricing.payment_status);
    setPaymentMethod(
      pricing.payment_method ??
        (pricing.transaction_type === "PENGELUARAN" ? "TUNAI" : "TUNAI"),
    );
    setNotes("");
    setWasEdited(false);
    setSubmitError(null);
    savingRef.current = false;
    setSaving(false);
    setSavingLabel(null);
    setInjectionReviewed(false);
    if (ownedPhotoUrlRef.current) {
      URL.revokeObjectURL(ownedPhotoUrlRef.current);
      ownedPhotoUrlRef.current = null;
    }
    uploadedProofCacheRef.current = null;
    setAttachedPhoto(pending.imageFile);
    setZoomPhoto(false);

    const mappedOrders: EditableOrderRow[] = pricing.items.map((item, idx) => ({
      localId: makeLocalId("ord", idx),
      serviceId: item.matched_service_id,
      name: item.service_name,
      qtyText: String(item.qty).replace(".", ","),
      unit: item.unit,
      pricingType: item.pricing_type,
      unitPriceIdr: item.unit_price_idr,
      unitPriceText: item.unit_price_idr !== null ? String(item.unit_price_idr) : "",
      needsPricePick: item.needs_price_pick,
      minPriceIdr: item.min_price_idr,
      maxPriceIdr: item.max_price_idr,
      quickPrices: item.quick_prices,
      isCustom: item.is_custom,
      priceWarning: item.price_warning,
    }));

    // Untuk BUKTI_BAYAR yang dipaksa jadi transaksi baru, siapkan 1 baris nominal awal.
    if (
      extraction.doc_type === "BUKTI_BAYAR" &&
      mappedOrders.length === 0 &&
      pricing.calculated_total_idr > 0
    ) {
      mappedOrders.push({
        localId: makeLocalId("ord", 0),
        serviceId: null,
        name: "Pembayaran Laundry",
        qtyText: "1",
        unit: "pcs",
        pricingType: "custom",
        unitPriceIdr: pricing.calculated_total_idr,
        unitPriceText: String(pricing.calculated_total_idr),
        needsPricePick: false,
        minPriceIdr: null,
        maxPriceIdr: null,
        quickPrices: [],
        isCustom: true,
        priceWarning: null,
      });
    }
    setOrderRows(mappedOrders);

    const mappedExpenses: EditableExpenseRow[] = pricing.expense_items.map((exp, idx) => ({
      localId: makeLocalId("exp", idx),
      name: exp.name,
      qtyText: String(exp.qty).replace(".", ","),
      unit: exp.unit,
      lineTotalIdr: exp.line_total_idr,
      lineTotalText: String(exp.line_total_idr),
    }));
    setExpenseRows(mappedExpenses);

    if (extraction.doc_type === "BUKTI_BAYAR" && qrisMatch?.best_match) {
      setQrisMode("settle");
      setSelectedMatchId(qrisMatch.best_match.transaction_id);
      setSettleMethod(qrisMatch.payment_method ?? "QRIS");
    } else if (
      extraction.doc_type === "BUKTI_BAYAR" &&
      qrisMatch &&
      qrisMatch.candidates.length > 0
    ) {
      setQrisMode("settle");
      setSelectedMatchId(qrisMatch.candidates[0].transaction_id);
      setSettleMethod(qrisMatch.payment_method ?? "QRIS");
    } else {
      setQrisMode("new");
      setSelectedMatchId(null);
      setSettleMethod("QRIS");
    }
  }, [pending]);

  useEffect(() => {
    return () => {
      if (ownedPhotoUrlRef.current) {
        URL.revokeObjectURL(ownedPhotoUrlRef.current);
        ownedPhotoUrlRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!pending) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !saving) {
        if (zoomPhoto) {
          setZoomPhoto(false);
          return;
        }
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [pending, saving, zoomPhoto, onClose]);

  const candidates: QrisMatchCandidate[] = useMemo(() => {
    const qm = pending?.extraction.qris_match;
    if (!qm) return [];
    if (qm.candidates.length > 0) return qm.candidates;
    return qm.best_match ? [qm.best_match] : [];
  }, [pending]);

  const activeCandidate = useMemo(
    () => candidates.find((c) => c.transaction_id === selectedMatchId) ?? candidates[0] ?? null,
    [candidates, selectedMatchId],
  );

  const computedTotalIdr = useMemo(() => {
    if (txType === "PENGELUARAN") {
      return expenseRows.reduce((sum, row) => sum + Math.max(0, row.lineTotalIdr), 0);
    }
    return orderRows.reduce((sum, row) => {
      const qty = parseQtyInput(row.qtyText) ?? 0;
      const unitPrice = row.unitPriceIdr ?? 0;
      return sum + Math.round(qty * unitPrice);
    }, 0);
  }, [txType, orderRows, expenseRows]);

  const unpricedCount = useMemo(() => {
    if (txType === "PENGELUARAN") return 0;
    return orderRows.filter((row) => row.unitPriceIdr === null).length;
  }, [txType, orderRows]);

  const promptInjectionFlagged = useMemo(() => {
    if (!pending) return false;
    const { extraction } = pending;
    if (hasInjectionWarning(extraction.warnings)) return true;
    return detectPromptInjectionSignal(
      extraction.transcript_or_summary,
      extraction.customer_name,
      ...extraction.pricing.items.map((item) => item.service_name),
      ...extraction.pricing.items.map((item) => item.raw_label),
      ...extraction.pricing.expense_items.map((item) => item.name),
    );
  }, [pending]);

  const nonInjectionWarnings = useMemo(() => {
    if (!pending) return [];
    return pending.extraction.warnings.filter(
      (w) => !/teks\s+yang\s+tidak\s+biasa|instruksi\s+mencurigakan|prompt\s+injection/i.test(w),
    );
  }, [pending]);

  if (!pending) return null;

  const { extraction } = pending;
  const isAudioSource = extraction.source_type === "SUARA";
  const hasQrisCandidates = extraction.doc_type === "BUKTI_BAYAR" && candidates.length > 0;
  const needsInjectionAck = promptInjectionFlagged && !injectionReviewed;
  const resolvedNewProofKind: ProofKind =
    txType === "PEMASUKAN" && extraction.doc_type === "BUKTI_BAYAR" ? "payment" : "receipt";
  const resolvedProofLabel =
    hasQrisCandidates && qrisMode === "settle"
      ? "Bukti Bayar"
      : resolvedNewProofKind === "payment"
        ? "Bukti Bayar"
        : txType === "PENGELUARAN"
          ? "Foto Struk Belanja"
          : "Foto Nota";

  const handleAttachOrReplacePhoto = () => {
    if (!onRequestAttachPhoto || saving) return;
    onRequestAttachPhoto((picked) => {
      if (ownedPhotoUrlRef.current) {
        URL.revokeObjectURL(ownedPhotoUrlRef.current);
      }
      ownedPhotoUrlRef.current = picked.previewUrl;
      uploadedProofCacheRef.current = null;
      setAttachedPhoto(picked);
      setWasEdited(true);
    }, `Lampirkan ${resolvedProofLabel}`);
  };

  const ensureProofUploaded = async (photo: CompressedImageResult, kind: ProofKind): Promise<string> => {
    const cached = uploadedProofCacheRef.current;
    if (cached && cached.blob === photo.blob && cached.kind === kind) {
      return cached.path;
    }
    const uploaded = await uploadStandaloneProof(photo.blob, photo.filename, kind);
    uploadedProofCacheRef.current = { blob: photo.blob, kind, path: uploaded.path };
    return uploaded.path;
  };

  /* ------------------------------ Mutasi Item ------------------------------ */

  const updateOrderRow = (localId: string, updater: (row: EditableOrderRow) => EditableOrderRow) => {
    setWasEdited(true);
    setOrderRows((prev) => prev.map((row) => (row.localId === localId ? updater(row) : row)));
  };

  const removeOrderRow = (localId: string) => {
    setWasEdited(true);
    setOrderRows((prev) => prev.filter((row) => row.localId !== localId));
  };

  const addCustomOrderRow = () => {
    if (orderRows.length >= MAX_ITEMS_PER_TRANSACTION) {
      setSubmitError(`Maksimal ${MAX_ITEMS_PER_TRANSACTION} item dalam satu transaksi.`);
      return;
    }
    setWasEdited(true);
    setOrderRows((prev) => [
      ...prev,
      {
        localId: makeLocalId("ord", prev.length),
        serviceId: null,
        name: "",
        qtyText: "1",
        unit: "pcs",
        pricingType: "custom",
        unitPriceIdr: null,
        unitPriceText: "",
        needsPricePick: true,
        minPriceIdr: null,
        maxPriceIdr: null,
        quickPrices: [],
        isCustom: true,
        priceWarning: null,
      },
    ]);
  };

  const updateExpenseRow = (
    localId: string,
    updater: (row: EditableExpenseRow) => EditableExpenseRow,
  ) => {
    setWasEdited(true);
    setExpenseRows((prev) => prev.map((row) => (row.localId === localId ? updater(row) : row)));
  };

  const removeExpenseRow = (localId: string) => {
    setWasEdited(true);
    setExpenseRows((prev) => prev.filter((row) => row.localId !== localId));
  };

  const addExpenseRow = () => {
    if (expenseRows.length >= MAX_ITEMS_PER_TRANSACTION) {
      setSubmitError(`Maksimal ${MAX_ITEMS_PER_TRANSACTION} item dalam satu transaksi.`);
      return;
    }
    setWasEdited(true);
    setExpenseRows((prev) => [
      ...prev,
      {
        localId: makeLocalId("exp", prev.length),
        name: "",
        qtyText: "1",
        unit: "pcs",
        lineTotalIdr: 0,
        lineTotalText: "",
      },
    ]);
  };

  const handleSwitchTxType = (nextType: TransactionType) => {
    if (nextType === txType) return;
    setTxType(nextType);
    setWasEdited(true);
    setSubmitError(null);
    if (nextType === "PENGELUARAN") {
      setPaymentStatus("LUNAS");
      if (expenseRows.length === 0 && orderRows.length > 0) {
        setExpenseRows(
          orderRows.map((row, idx) => {
            const qty = parseQtyInput(row.qtyText) ?? 1;
            const total = row.unitPriceIdr !== null ? Math.round(qty * row.unitPriceIdr) : 0;
            return {
              localId: makeLocalId("exp", idx),
              name: row.name,
              qtyText: row.qtyText,
              unit: row.unit,
              lineTotalIdr: total,
              lineTotalText: total > 0 ? String(total) : "",
            };
          }),
        );
      }
    } else if (orderRows.length === 0 && expenseRows.length > 0) {
      setOrderRows(
        expenseRows.map((row, idx) => ({
          localId: makeLocalId("ord", idx),
          serviceId: null,
          name: row.name,
          qtyText: "1",
          unit: "pcs",
          pricingType: "custom",
          unitPriceIdr: row.lineTotalIdr,
          unitPriceText: String(row.lineTotalIdr),
          needsPricePick: false,
          minPriceIdr: null,
          maxPriceIdr: null,
          quickPrices: [],
          isCustom: true,
          priceWarning: null,
        })),
      );
    }
  };

  /* ------------------------------ Aksi Simpan / Lunasi ------------------------------ */

  const handleSettleMatchedBill = async () => {
    if (!activeCandidate || saving || savingRef.current || needsInjectionAck) return;

    savingRef.current = true;
    setSubmitError(null);
    setSaving(true);
    try {
      let paymentProofPath: string | null = null;
      if (attachedPhoto) {
        setSavingLabel("Menyimpan bukti bayar...");
        paymentProofPath = await ensureProofUploaded(attachedPhoto, "payment");
      }

      setSavingLabel("Melunasi tagihan...");
      const settled = await payTransaction(activeCandidate.transaction_id, {
        payment_method: settleMethod,
        payment_proof_path: paymentProofPath,
      });
      onSaved(settled, "settled");
    } catch (err: unknown) {
      if (err instanceof ApiError && err.status === 409) {
        onConflictRefresh?.();
      }
      setSubmitError(
        err instanceof ApiError
          ? err.message
          : "Gagal melunasi tagihan. Periksa koneksi lalu coba lagi.",
      );
    } finally {
      savingRef.current = false;
      setSaving(false);
      setSavingLabel(null);
    }
  };

  const handleSaveNewTransaction = async () => {
    if (saving || savingRef.current || needsInjectionAck) return;
    setSubmitError(null);

    const payloadItems: TransactionLineItem[] = [];

    if (txType === "PEMASUKAN") {
      if (orderRows.length === 0) {
        setSubmitError("Tambahkan minimal satu layanan sebelum menyimpan.");
        return;
      }
      if (orderRows.length > MAX_ITEMS_PER_TRANSACTION) {
        setSubmitError(`Maksimal ${MAX_ITEMS_PER_TRANSACTION} item dalam satu transaksi.`);
        return;
      }
      for (const row of orderRows) {
        const cleanName = row.name.trim();
        const qty = parseQtyInput(row.qtyText);
        if (!cleanName) {
          setSubmitError("Nama layanan tidak boleh kosong.");
          return;
        }
        if (!qty || qty <= 0 || qty > MAX_ITEM_QTY) {
          setSubmitError(`Jumlah '${cleanName}' harus antara 0,01 hingga ${MAX_ITEM_QTY}.`);
          return;
        }
        if (row.unitPriceIdr === null || row.unitPriceIdr < 0 || row.unitPriceIdr > MAX_IDR_AMOUNT) {
          setSubmitError(`Tarif '${cleanName}' harus antara Rp0 hingga ${formatRupiah(MAX_IDR_AMOUNT)}.`);
          return;
        }
        const subtotal = Math.round(qty * row.unitPriceIdr);
        if (subtotal > MAX_IDR_AMOUNT) {
          setSubmitError(`Subtotal '${cleanName}' melebihi batas wajar ${formatRupiah(MAX_IDR_AMOUNT)}.`);
          return;
        }
        payloadItems.push({
          service_id: row.serviceId,
          name: cleanName,
          qty,
          unit: row.unit.trim() || "pcs",
          unit_price_idr: row.unitPriceIdr,
          line_total_idr: null,
          subtotal_idr: subtotal,
          is_custom: row.isCustom || row.serviceId === null,
        });
      }
    } else {
      if (expenseRows.length === 0) {
        setSubmitError("Tambahkan minimal satu barang pengeluaran sebelum menyimpan.");
        return;
      }
      if (expenseRows.length > MAX_ITEMS_PER_TRANSACTION) {
        setSubmitError(`Maksimal ${MAX_ITEMS_PER_TRANSACTION} item dalam satu transaksi.`);
        return;
      }
      for (const row of expenseRows) {
        const cleanName = row.name.trim();
        const qty = parseQtyInput(row.qtyText) ?? 1;
        if (!cleanName) {
          setSubmitError("Nama barang pengeluaran tidak boleh kosong.");
          return;
        }
        if (qty <= 0 || qty > MAX_ITEM_QTY) {
          setSubmitError(`Jumlah '${cleanName}' harus antara 0,01 hingga ${MAX_ITEM_QTY}.`);
          return;
        }
        if (row.lineTotalIdr < 0 || row.lineTotalIdr > MAX_IDR_AMOUNT) {
          setSubmitError(`Nominal '${cleanName}' harus antara Rp0 hingga ${formatRupiah(MAX_IDR_AMOUNT)}.`);
          return;
        }
        payloadItems.push({
          service_id: null,
          name: cleanName,
          qty,
          unit: row.unit.trim() || "pcs",
          unit_price_idr: null,
          line_total_idr: row.lineTotalIdr,
          subtotal_idr: row.lineTotalIdr,
          is_custom: true,
        });
      }
    }

    if (computedTotalIdr > MAX_IDR_AMOUNT) {
      setSubmitError(`Total transaksi melebihi batas wajar ${formatRupiah(MAX_IDR_AMOUNT)}.`);
      return;
    }

    savingRef.current = true;
    setSaving(true);
    try {
      let receiptImagePath: string | null = null;
      let paymentProofPath: string | null = null;

      if (attachedPhoto) {
        const proofKind = resolvedNewProofKind;
        setSavingLabel(
          proofKind === "payment"
            ? "Menyimpan bukti bayar..."
            : "Menyimpan foto nota...",
        );
        const uploadedPath = await ensureProofUploaded(attachedPhoto, proofKind);
        if (proofKind === "payment") {
          paymentProofPath = uploadedPath;
        } else {
          receiptImagePath = uploadedPath;
        }
      }

      setSavingLabel("Menyimpan ke buku kas...");
      const created = await createTransaction({
        type: txType,
        customer_name: customerName.trim() || null,
        customer_wa: txType === "PEMASUKAN" ? customerWa.trim() || null : null,
        items: payloadItems,
        payment_status: txType === "PENGELUARAN" ? "LUNAS" : paymentStatus,
        payment_method:
          txType === "PENGELUARAN"
            ? paymentMethod
            : paymentStatus === "LUNAS"
              ? paymentMethod
              : null,
        laundry_status: txType === "PEMASUKAN" ? "DIPROSES" : null,
        source_type: extraction.source_type,
        ai_transcript: extraction.transcript_or_summary,
        notes: notes.trim() || null,
        receipt_image_path: receiptImagePath,
        payment_proof_path: paymentProofPath,
        audit: {
          source_type: extraction.source_type,
          raw_ai_json: extraction.raw_ai_json,
          was_edited: wasEdited,
          latency_ms: extraction.latency_ms,
        },
      });

      onSaved(created, "created");
    } catch (err: unknown) {
      setSubmitError(
        err instanceof ApiError
          ? err.message
          : "Gagal menyimpan transaksi. Silakan periksa data lalu coba lagi.",
      );
    } finally {
      savingRef.current = false;
      setSaving(false);
      setSavingLabel(null);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={OVERLAY_TRANSITION}
      className="fixed inset-0 z-50 flex items-end justify-center bg-[#111827]/55 p-0 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Konfirmasi catatan sebelum disimpan"
      onClick={() => {
        if (!saving) onClose();
      }}
    >
      <motion.div
        initial={{ opacity: 0, y: 26, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 20, scale: 0.98 }}
        transition={SPRING_SHEET}
        className="flex max-h-[92dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-[20px] border border-[#E5E7E2] bg-[#FFFFFF] shadow-2xl sm:rounded-[16px]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header tetap di atas */}
        <div className="shrink-0 border-b border-[#E5E7E2] px-4 pt-3 pb-3 sm:px-5">
          <div className="mx-auto mb-2.5 h-1 w-10 rounded-full bg-[#E5E7E2] sm:hidden" />

          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center rounded-full bg-[#F0FDFA] px-2.5 py-0.5 text-[11px] font-semibold text-[#0F766E]">
                {SOURCE_TYPE_LABEL[extraction.source_type]}
              </span>
              <span className="truncate text-[11px] font-medium text-[#525B65]">
                Katalog {shopName}
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                disabled={saving}
                onClick={() => onRetryInput(isAudioSource ? "audio" : "photo")}
                className="press-feedback inline-flex min-h-[44px] items-center gap-1 rounded-[10px] border border-[#E5E7E2] bg-[#FFFFFF] px-2.5 text-xs font-semibold text-[#525B65] hover:bg-[#F7F8F6] hover:text-[#111827]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>{isAudioSource ? "Rekam Ulang" : "Foto Ulang"}</span>
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={onClose}
                aria-label="Tutup konfirmasi"
                className="flex h-11 w-11 items-center justify-center rounded-[10px] border border-[#E5E7E2] text-[#525B65] hover:bg-[#F7F8F6]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          </div>

          <p className="mt-2 break-words text-sm font-semibold leading-snug text-[#111827]">
            &ldquo;{extraction.transcript_or_summary}&rdquo;
          </p>
        </div>

        {/* Konten scrollable internal — WAJIB data-lenis-prevent agar scroll mulus di HP */}
        <div
          data-lenis-prevent
          className="flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5"
        >
          {/* Pratinjau mini foto yang akan disimpan ke database, atau tombol lampirkan foto untuk input suara */}
          {attachedPhoto ? (
            <div className="space-y-2 rounded-[12px] border border-[#0F766E]/25 bg-[#F0FDFA]/70 p-2.5">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setZoomPhoto((prev) => !prev)}
                  aria-label="Perbesar pratinjau foto"
                  className="shrink-0 overflow-hidden rounded-[8px] border border-[#E5E7E2] bg-[#FFFFFF]"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={attachedPhoto.previewUrl}
                    alt="Pratinjau foto terunggah"
                    className="h-14 w-14 object-cover"
                  />
                </button>
                <div className="min-w-0 flex-1 text-xs">
                  <p className="inline-flex items-center gap-1 font-semibold text-[#0F766E]">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">Akan tersimpan sebagai {resolvedProofLabel}</span>
                  </p>
                  <p className="num-tabular mt-0.5 truncate text-[11px] text-[#525B65]">
                    {attachedPhoto.filename} · {Math.max(1, Math.round(attachedPhoto.bytes / 1024))} KB
                  </p>
                </div>
                {onRequestAttachPhoto && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleAttachOrReplacePhoto}
                    className="press-feedback inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-[8px] border border-[#E5E7E2] bg-[#FFFFFF] px-2.5 text-[11px] font-semibold text-[#111827] hover:border-[#0F766E]/40 hover:text-[#0F766E] disabled:opacity-50"
                  >
                    <Camera className="h-3.5 w-3.5 text-[#0F766E]" />
                    Ganti
                  </button>
                )}
              </div>
              {zoomPhoto && (
                <div className="overflow-hidden rounded-[10px] border border-[#E5E7E2] bg-[#111827]">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={attachedPhoto.previewUrl}
                    alt="Pratinjau penuh foto nota"
                    className="max-h-[45dvh] w-full object-contain"
                  />
                </div>
              )}
            </div>
          ) : (
            onRequestAttachPhoto && (
              <button
                type="button"
                disabled={saving}
                onClick={handleAttachOrReplacePhoto}
                className="press-feedback flex min-h-[46px] w-full items-center justify-between gap-2 rounded-[12px] border border-dashed border-[#0F766E]/40 bg-[#F7F8F6] px-3 py-2 text-left text-xs hover:border-[#0F766E] hover:bg-[#F0FDFA]/60 disabled:opacity-50"
              >
                <span className="inline-flex items-center gap-2 font-semibold text-[#111827]">
                  <Camera className="h-4 w-4 shrink-0 text-[#0F766E]" />
                  <span>Lampirkan {resolvedProofLabel} (opsional)</span>
                </span>
                <span className="shrink-0 text-[11px] font-semibold text-[#0F766E]">
                  Tambah Foto
                </span>
              </button>
            )
          )}

          {/* Banner Keamanan Anti Prompt Injection (wajib verifikasi manual Human-in-the-Loop) */}
          {promptInjectionFlagged && (
            <div
              role="alert"
              className="space-y-2.5 rounded-[12px] border border-[#B91C1C]/45 bg-[#FEE2E2]/80 p-3 text-xs text-[#B91C1C]"
            >
              <div className="flex items-start gap-2">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <p className="font-bold">Perlu Pemeriksaan Manual</p>
                  <p className="mt-0.5 leading-relaxed">
                    Catatan ini memuat teks yang tidak biasa. Tarif tetap katalog tetap terjaga,
                    mohon periksa ulang seluruh nama, jumlah, dan nominal sebelum menyimpan.
                  </p>
                </div>
              </div>
              <label className="flex min-h-[40px] cursor-pointer items-center gap-2 rounded-[10px] border border-[#B91C1C]/25 bg-[#FFFFFF]/90 px-3 py-2 text-xs font-semibold text-[#111827]">
                <input
                  type="checkbox"
                  checked={injectionReviewed}
                  onChange={(e) => setInjectionReviewed(e.target.checked)}
                  className="h-4 w-4 accent-[#B91C1C]"
                />
                <span>Saya sudah memeriksa ulang rincian &amp; nominal secara manual</span>
              </label>
            </div>
          )}

          {/* Banner Selisih Hitungan Nota Kertas vs Katalog */}
          {extraction.pricing.discrepancy && (
            <div className="rounded-[12px] border border-[#B45309]/35 bg-[#FEF3C7]/45 p-3 text-xs text-[#B45309]">
              <p className="font-bold">Selisih Hitungan Nota Kertas</p>
              <div className="num-tabular mt-1.5 grid grid-cols-2 gap-2 text-[11px]">
                <div className="rounded-[8px] bg-[#FFFFFF]/80 px-2.5 py-1.5">
                  <span className="block text-[#525B65]">Tertulis di nota</span>
                  <strong className="text-[#111827]">
                    {formatRupiah(extraction.pricing.discrepancy.written_total_idr)}
                  </strong>
                </div>
                <div className="rounded-[8px] bg-[#FFFFFF]/80 px-2.5 py-1.5">
                  <span className="block text-[#525B65]">Hitungan katalog</span>
                  <strong className="text-[#0F766E]">
                    {formatRupiah(extraction.pricing.discrepancy.calculated_total_idr)}
                  </strong>
                </div>
              </div>
            </div>
          )}

          {/* Banner Peringatan Operasional (Selisih nota, tarif tetap, harga rentang) */}
          {nonInjectionWarnings.length > 0 && (
            <div className="space-y-1.5 rounded-[12px] border border-[#FEF3C7] bg-[#FEF3C7]/60 p-3 text-xs text-[#B45309]">
              <div className="flex items-center gap-1.5 font-semibold">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>Periksa sebelum simpan</span>
              </div>
              <ul className="list-disc space-y-1 pl-5 leading-relaxed">
                {nonInjectionWarnings.map((warn, idx) => (
                  <li key={idx}>{warn}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Banner Smart QRIS Auto-Matcher (Anti Omzet Ganda) */}
          {hasQrisCandidates && (
            <div className="rounded-[14px] border border-[#0F766E]/35 bg-[#F0FDFA] p-3.5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="inline-flex items-center gap-1 text-xs font-bold text-[#0F766E]">
                    <CheckCircle2 className="h-4 w-4" />
                    Cocok dengan tagihan belum bayar
                  </span>
                  <p className="mt-0.5 text-xs text-[#525B65]">
                    Melunasi tagihan lama agar omzet tidak tercatat ganda &amp; foto nota awal tetap aman.
                  </p>
                </div>
              </div>

              <div className="mt-3 space-y-2">
                {candidates.slice(0, 3).map((candidate) => {
                  const selected =
                    qrisMode === "settle" &&
                    activeCandidate?.transaction_id === candidate.transaction_id;
                  return (
                    <button
                      key={candidate.transaction_id}
                      type="button"
                      onClick={() => {
                        setQrisMode("settle");
                        setSelectedMatchId(candidate.transaction_id);
                      }}
                      className={`press-feedback flex w-full items-center justify-between gap-3 rounded-[12px] border p-3 text-left ${
                        selected
                          ? "border-[#0F766E] bg-[#FFFFFF]"
                          : "border-[#E5E7E2] bg-[#FFFFFF]/70 hover:bg-[#FFFFFF]"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="num-tabular rounded bg-[#F7F8F6] px-1.5 py-0.5 text-[11px] font-bold text-[#111827]">
                            {candidate.receipt_code}
                          </span>
                          <span className="truncate text-sm font-bold text-[#111827]">
                            {candidate.customer_name || "Pelanggan"}
                          </span>
                        </div>
                        <p className="mt-0.5 text-[11px] text-[#525B65]">
                          {candidate.reason}
                          {candidate.created_at
                            ? ` · ${formatDateTimeWIB(candidate.created_at)}`
                            : ""}
                        </p>
                      </div>
                      <span className="num-tabular shrink-0 text-sm font-bold text-[#0F766E]">
                        {formatRupiah(candidate.total_idr)}
                      </span>
                    </button>
                  );
                })}
              </div>

              {qrisMode === "settle" && activeCandidate && (
                <div className="mt-3 space-y-3 border-t border-[#0F766E]/15 pt-3">
                  <div>
                    <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#525B65]">
                      Metode Pelunasan
                    </p>
                    <div className="grid grid-cols-3 gap-1.5">
                      {PAYMENT_METHODS.map((method) => (
                        <button
                          key={method}
                          type="button"
                          onClick={() => setSettleMethod(method)}
                          className={`min-h-[44px] rounded-[10px] border text-xs font-semibold ${
                            settleMethod === method
                              ? "border-[#0F766E] bg-[#0F766E] text-[#FFFFFF]"
                              : "border-[#E5E7E2] bg-[#FFFFFF] text-[#111827]"
                          }`}
                        >
                          {PAYMENT_METHOD_LABEL[method]}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-col gap-2 sm:flex-row">
                    <button
                      type="button"
                      disabled={saving || needsInjectionAck}
                      onClick={handleSettleMatchedBill}
                      className="press-feedback inline-flex min-h-[52px] flex-1 items-center justify-center gap-2 rounded-[12px] bg-[#0F766E] px-4 text-sm font-bold text-[#FFFFFF] hover:bg-[#115E59] disabled:cursor-not-allowed disabled:opacity-55"
                    >
                      {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                      <span>
                        {saving
                          ? savingLabel || "Melunasi..."
                          : `Lunasi Tagihan ${activeCandidate.receipt_code}`}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => setQrisMode("new")}
                      className="press-feedback inline-flex min-h-[52px] items-center justify-center rounded-[12px] border border-[#E5E7E2] bg-[#FFFFFF] px-3.5 text-xs font-semibold text-[#525B65] hover:text-[#111827]"
                    >
                      Simpan Transaksi Baru
                    </button>
                  </div>
                </div>
              )}

              {qrisMode === "new" && (
                <button
                  type="button"
                  onClick={() => setQrisMode("settle")}
                  className="mt-2.5 text-xs font-semibold text-[#0F766E] underline underline-offset-2"
                >
                  Kembali lunasi tagihan yang cocok
                </button>
              )}
            </div>
          )}

          {/* Info bila BUKTI_BAYAR tidak menemukan tagihan BELUM_BAYAR */}
          {extraction.doc_type === "BUKTI_BAYAR" && !hasQrisCandidates && (
            <div className="rounded-[12px] border border-[#E5E7E2] bg-[#F7F8F6] p-3 text-xs text-[#525B65]">
              Bukti bayar terbaca{" "}
              <strong className="num-tabular text-[#111827]">
                {formatRupiah(extraction.pricing.calculated_total_idr)}
              </strong>
              , tetapi belum ada tagihan <strong className="text-[#111827]">Belum Bayar</strong>{" "}
              yang cocok. Anda dapat menyimpannya sebagai transaksi baru di bawah ini.
            </div>
          )}

          {/* Form Transaksi Baru (Order Laundry atau Pengeluaran) */}
          {(!hasQrisCandidates || qrisMode === "new") && (
            <div className="space-y-4">
              {/* Switch jenis transaksi (Pemasukan vs Pengeluaran) */}
              <div className="grid grid-cols-2 gap-1.5 rounded-[12px] border border-[#E5E7E2] bg-[#F7F8F6] p-1">
                <button
                  type="button"
                  onClick={() => handleSwitchTxType("PEMASUKAN")}
                  className={`min-h-[44px] rounded-[9px] text-xs font-semibold ${
                    txType === "PEMASUKAN"
                      ? "bg-[#FFFFFF] text-[#0F766E] shadow-xs"
                      : "text-[#525B65]"
                  }`}
                >
                  Order Laundry (Masuk)
                </button>
                <button
                  type="button"
                  onClick={() => handleSwitchTxType("PENGELUARAN")}
                  className={`min-h-[44px] rounded-[9px] text-xs font-semibold ${
                    txType === "PENGELUARAN"
                      ? "bg-[#FFFFFF] text-[#BE123C] shadow-xs"
                      : "text-[#525B65]"
                  }`}
                >
                  Pengeluaran Bahan
                </button>
              </div>

              {/* Pelanggan / Keterangan */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="confirm-customer"
                    className="mb-1 block text-xs font-semibold text-[#111827]"
                  >
                    {txType === "PEMASUKAN" ? "Nama Pelanggan" : "Toko / Keterangan"}
                  </label>
                  <input
                    id="confirm-customer"
                    type="text"
                    maxLength={120}
                    value={customerName}
                    onChange={(e) => {
                      setCustomerName(e.target.value);
                      setWasEdited(true);
                    }}
                    placeholder={
                      txType === "PEMASUKAN" ? "Nama pelanggan" : "Nama toko atau keperluan"
                    }
                    className="min-h-[46px] w-full rounded-[12px] border border-[#E5E7E2] bg-[#FFFFFF] px-3 text-sm text-[#111827] focus:border-[#0F766E]"
                  />
                </div>

                {txType === "PEMASUKAN" && (
                  <div>
                    <div className="mb-1 flex items-center justify-between gap-1">
                      <label
                        htmlFor="confirm-wa"
                        className="text-xs font-semibold text-[#111827]"
                      >
                        Nomor WA <span className="font-normal text-[#525B65]">(opsional)</span>
                      </label>
                      {extraction.customer_wa_source === "history_lookup" && (
                        <span className="text-[10px] font-semibold text-[#0F766E]">
                          Dari riwayat
                        </span>
                      )}
                    </div>
                    <input
                      id="confirm-wa"
                      type="tel"
                      inputMode="tel"
                      maxLength={32}
                      value={customerWa}
                      onChange={(e) => {
                        setCustomerWa(e.target.value);
                        setWasEdited(true);
                      }}
                      placeholder="Format 08... atau 628..."
                      className="num-tabular min-h-[46px] w-full rounded-[12px] border border-[#E5E7E2] bg-[#FFFFFF] px-3 text-sm text-[#111827] focus:border-[#0F766E]"
                    />
                  </div>
                )}
              </div>

              {/* Status & Metode Pembayaran */}
              {txType === "PEMASUKAN" ? (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setPaymentStatus("BELUM_BAYAR");
                        setWasEdited(true);
                      }}
                      className={`min-h-[44px] rounded-[12px] border text-xs font-semibold ${
                        paymentStatus === "BELUM_BAYAR"
                          ? "border-[#B45309] bg-[#FEF3C7] text-[#B45309]"
                          : "border-[#E5E7E2] bg-[#FFFFFF] text-[#525B65]"
                      }`}
                    >
                      Belum Bayar
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPaymentStatus("LUNAS");
                        setWasEdited(true);
                      }}
                      className={`min-h-[44px] rounded-[12px] border text-xs font-semibold ${
                        paymentStatus === "LUNAS"
                          ? "border-[#15803D] bg-[#DCFCE7] text-[#15803D]"
                          : "border-[#E5E7E2] bg-[#FFFFFF] text-[#525B65]"
                      }`}
                    >
                      Sudah Lunas
                    </button>
                  </div>

                  {paymentStatus === "LUNAS" && (
                    <div className="grid grid-cols-3 gap-1.5">
                      {PAYMENT_METHODS.map((method) => (
                        <button
                          key={method}
                          type="button"
                          onClick={() => {
                            setPaymentMethod(method);
                            setWasEdited(true);
                          }}
                          className={`min-h-[44px] rounded-[10px] border text-xs font-semibold ${
                            paymentMethod === method
                              ? "border-[#0F766E] bg-[#F0FDFA] text-[#0F766E]"
                              : "border-[#E5E7E2] bg-[#FFFFFF] text-[#525B65]"
                          }`}
                        >
                          {PAYMENT_METHOD_LABEL[method]}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <div>
                  <p className="mb-1.5 text-xs font-semibold text-[#111827]">
                    Sumber Dana Pengeluaran
                  </p>
                  <div className="grid grid-cols-3 gap-1.5">
                    {PAYMENT_METHODS.map((method) => (
                      <button
                        key={method}
                        type="button"
                        onClick={() => {
                          setPaymentMethod(method);
                          setWasEdited(true);
                        }}
                        className={`min-h-[44px] rounded-[10px] border text-xs font-semibold ${
                          paymentMethod === method
                            ? "border-[#334155] bg-[#334155] text-[#FFFFFF]"
                            : "border-[#E5E7E2] bg-[#FFFFFF] text-[#525B65]"
                        }`}
                      >
                        {method === "TUNAI" ? "Tunai (Laci)" : PAYMENT_METHOD_LABEL[method]}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Rincian Item */}
              {txType === "PEMASUKAN" ? (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-bold uppercase tracking-wide text-[#525B65]">
                      Rincian Layanan
                    </p>
                    <button
                      type="button"
                      onClick={addCustomOrderRow}
                      className="inline-flex min-h-[36px] items-center gap-1 rounded-[10px] px-2.5 text-xs font-semibold text-[#0F766E] hover:bg-[#F0FDFA]"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Tambah Item
                    </button>
                  </div>

                  {orderRows.length === 0 ? (
                    <div className="rounded-[12px] border border-dashed border-[#E5E7E2] p-4 text-center text-xs text-[#525B65]">
                      Belum ada layanan terbaca. Ketuk &ldquo;Tambah Item&rdquo; untuk memasukkan
                      rincian secara manual.
                    </div>
                  ) : (
                    orderRows.map((row) => {
                      const qtyNum = parseQtyInput(row.qtyText) ?? 0;
                      const rowSubtotal =
                        row.unitPriceIdr !== null ? Math.round(qtyNum * row.unitPriceIdr) : null;
                      const showQuickPrices =
                        row.quickPrices.length > 0 &&
                        (row.pricingType === "range" || row.needsPricePick);

                      return (
                        <div
                          key={row.localId}
                          className={`rounded-[12px] border p-3 ${
                            row.unitPriceIdr === null
                              ? "border-[#B45309]/50 bg-[#FEF3C7]/25"
                              : "border-[#E5E7E2] bg-[#FFFFFF]"
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <input
                                type="text"
                                value={row.name}
                                onChange={(e) =>
                                  updateOrderRow(row.localId, (curr) => ({
                                    ...curr,
                                    name: e.target.value,
                                  }))
                                }
                                placeholder="Nama layanan"
                                className="w-full bg-transparent text-sm font-bold text-[#111827] focus:outline-none"
                              />
                              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                                {row.isCustom && (
                                  <span className="rounded-full bg-[#F7F8F6] px-2 py-0.5 text-[10px] font-semibold text-[#525B65]">
                                    Di luar katalog
                                  </span>
                                )}
                                {row.pricingType === "range" &&
                                  row.minPriceIdr !== null &&
                                  row.maxPriceIdr !== null && (
                                    <span className="num-tabular text-[11px] text-[#525B65]">
                                      Rentang {formatRupiah(row.minPriceIdr)} –{" "}
                                      {formatRupiah(row.maxPriceIdr)}
                                    </span>
                                  )}
                              </div>
                              {row.priceWarning && (
                                <p className="mt-1 text-[11px] leading-snug text-[#B45309]">
                                  {row.priceWarning}
                                </p>
                              )}
                            </div>

                            <div className="flex items-center gap-1">
                              <span className="num-tabular text-sm font-bold text-[#111827]">
                                {rowSubtotal !== null ? formatRupiah(rowSubtotal) : "Pilih tarif"}
                              </span>
                              <button
                                type="button"
                                onClick={() => removeOrderRow(row.localId)}
                                aria-label={`Hapus ${row.name || "item"}`}
                                className="flex h-9 w-9 items-center justify-center rounded-[8px] text-[#525B65] hover:bg-[#FEE2E2]/60 hover:text-[#B91C1C]"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </div>
                          </div>

                          {/* Range Price 1-Tap Picker */}
                          {showQuickPrices && (
                            <div className="mt-2.5">
                              <p className="mb-1.5 text-[11px] font-semibold text-[#B45309]">
                                Pilih tarif 1-tap:
                              </p>
                              <div className="flex flex-wrap gap-1.5">
                                {row.quickPrices.map((price) => {
                                  const active = row.unitPriceIdr === price;
                                  return (
                                    <button
                                      key={price}
                                      type="button"
                                      onClick={() =>
                                        updateOrderRow(row.localId, (curr) => ({
                                          ...curr,
                                          unitPriceIdr: price,
                                          unitPriceText: String(price),
                                          needsPricePick: false,
                                        }))
                                      }
                                      className={`press-feedback num-tabular min-h-[44px] min-w-[62px] rounded-[10px] border px-3 text-xs font-bold ${
                                        active
                                          ? "border-[#0F766E] bg-[#0F766E] text-[#FFFFFF]"
                                          : "border-[#E5E7E2] bg-[#FFFFFF] text-[#111827] hover:border-[#0F766E]"
                                      }`}
                                    >
                                      {formatRupiahShort(price)}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          )}

                          {/* Input qty, satuan, dan tarif satuan */}
                          <div className="mt-2.5 grid grid-cols-12 gap-2">
                            <div className="col-span-4">
                              <label className="mb-0.5 block text-[10px] font-semibold text-[#525B65]">
                                Jumlah
                              </label>
                              <input
                                type="text"
                                inputMode="decimal"
                                value={row.qtyText}
                                onChange={(e) =>
                                  updateOrderRow(row.localId, (curr) => ({
                                    ...curr,
                                    qtyText: e.target.value,
                                  }))
                                }
                                className="num-tabular min-h-[40px] w-full rounded-[10px] border border-[#E5E7E2] bg-[#F7F8F6] px-2.5 text-xs font-semibold text-[#111827]"
                              />
                            </div>
                            <div className="col-span-3">
                              <label className="mb-0.5 block text-[10px] font-semibold text-[#525B65]">
                                Satuan
                              </label>
                              <input
                                type="text"
                                value={row.unit}
                                onChange={(e) =>
                                  updateOrderRow(row.localId, (curr) => ({
                                    ...curr,
                                    unit: e.target.value,
                                  }))
                                }
                                className="min-h-[40px] w-full rounded-[10px] border border-[#E5E7E2] bg-[#F7F8F6] px-2 text-xs font-semibold text-[#111827]"
                              />
                            </div>
                            <div className="col-span-5">
                              <label className="mb-0.5 block text-[10px] font-semibold text-[#525B65]">
                                Tarif / {row.unit || "unit"} (Rp)
                              </label>
                              <input
                                type="text"
                                inputMode="numeric"
                                value={row.unitPriceText}
                                placeholder="Isi Rp..."
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  const parsed = parseRupiahInput(raw);
                                  updateOrderRow(row.localId, (curr) => ({
                                    ...curr,
                                    unitPriceText: raw,
                                    unitPriceIdr: parsed,
                                    needsPricePick: parsed === null,
                                  }));
                                }}
                                className="num-tabular min-h-[40px] w-full rounded-[10px] border border-[#E5E7E2] bg-[#F7F8F6] px-2.5 text-xs font-semibold text-[#111827]"
                              />
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-bold uppercase tracking-wide text-[#525B65]">
                      Rincian Pengeluaran (Total per Baris)
                    </p>
                    <button
                      type="button"
                      onClick={addExpenseRow}
                      className="inline-flex min-h-[36px] items-center gap-1 rounded-[10px] px-2.5 text-xs font-semibold text-[#0F766E] hover:bg-[#F0FDFA]"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Tambah Barang
                    </button>
                  </div>

                  {expenseRows.length === 0 ? (
                    <div className="rounded-[12px] border border-dashed border-[#E5E7E2] p-4 text-center text-xs text-[#525B65]">
                      Belum ada rincian barang. Ketuk &ldquo;Tambah Barang&rdquo; untuk memasukkan
                      pengeluaran.
                    </div>
                  ) : (
                    expenseRows.map((row) => (
                      <div
                        key={row.localId}
                        className="rounded-[12px] border border-[#E5E7E2] bg-[#FFFFFF] p-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <input
                            type="text"
                            value={row.name}
                            onChange={(e) =>
                              updateExpenseRow(row.localId, (curr) => ({
                                ...curr,
                                name: e.target.value,
                              }))
                            }
                            placeholder="Nama barang atau bahan"
                            className="min-w-0 flex-1 bg-transparent text-sm font-bold text-[#111827] focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => removeExpenseRow(row.localId)}
                            aria-label={`Hapus ${row.name || "barang"}`}
                            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] text-[#525B65] hover:bg-[#FEE2E2]/60 hover:text-[#B91C1C]"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>

                        <div className="mt-2 grid grid-cols-12 gap-2">
                          <div className="col-span-3">
                            <label className="mb-0.5 block text-[10px] font-semibold text-[#525B65]">
                              Qty
                            </label>
                            <input
                              type="text"
                              inputMode="decimal"
                              value={row.qtyText}
                              onChange={(e) =>
                                updateExpenseRow(row.localId, (curr) => ({
                                  ...curr,
                                  qtyText: e.target.value,
                                }))
                              }
                              className="num-tabular min-h-[40px] w-full rounded-[10px] border border-[#E5E7E2] bg-[#F7F8F6] px-2.5 text-xs font-semibold text-[#111827]"
                            />
                          </div>
                          <div className="col-span-3">
                            <label className="mb-0.5 block text-[10px] font-semibold text-[#525B65]">
                              Satuan
                            </label>
                            <input
                              type="text"
                              value={row.unit}
                              onChange={(e) =>
                                updateExpenseRow(row.localId, (curr) => ({
                                  ...curr,
                                  unit: e.target.value,
                                }))
                              }
                              className="min-h-[40px] w-full rounded-[10px] border border-[#E5E7E2] bg-[#F7F8F6] px-2 text-xs font-semibold text-[#111827]"
                            />
                          </div>
                          <div className="col-span-6">
                            <label className="mb-0.5 block text-[10px] font-semibold text-[#525B65]">
                              Total Baris (Rp)
                            </label>
                            <input
                              type="text"
                              inputMode="numeric"
                              value={row.lineTotalText}
                              placeholder="Nominal (Rp)"
                              onChange={(e) => {
                                const raw = e.target.value;
                                const parsed = parseRupiahInput(raw) ?? 0;
                                updateExpenseRow(row.localId, (curr) => ({
                                  ...curr,
                                  lineTotalText: raw,
                                  lineTotalIdr: parsed,
                                }));
                              }}
                              className="num-tabular min-h-[40px] w-full rounded-[10px] border border-[#E5E7E2] bg-[#F7F8F6] px-2.5 text-xs font-bold text-[#BE123C]"
                            />
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}

              {/* Catatan tambahan opsional */}
              <div>
                <label
                  htmlFor="confirm-notes"
                  className="mb-1 block text-xs font-semibold text-[#111827]"
                >
                  Catatan Tambahan <span className="font-normal text-[#525B65]">(opsional)</span>
                </label>
                <input
                  id="confirm-notes"
                  type="text"
                  maxLength={500}
                  value={notes}
                  onChange={(e) => {
                    setNotes(e.target.value);
                    setWasEdited(true);
                  }}
                  placeholder="Catatan operasional tambahan"
                  className="min-h-[44px] w-full rounded-[12px] border border-[#E5E7E2] bg-[#FFFFFF] px-3 text-xs text-[#111827] focus:border-[#0F766E]"
                />
              </div>
            </div>
          )}

          {submitError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-[12px] border border-[#FEE2E2] bg-[#FEE2E2]/70 p-3 text-xs text-[#B91C1C]"
            >
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{submitError}</span>
            </div>
          )}
        </div>

        {/* Footer aksi simpan — selalu langsung interaktif */}
        {(!hasQrisCandidates || qrisMode === "new") && (
          <div className="shrink-0 border-t border-[#E5E7E2] bg-[#FFFFFF] px-4 py-3 pb-safe sm:px-5">
            <div className="mb-2.5 flex items-baseline justify-between">
              <span className="text-xs font-semibold text-[#525B65]">
                {txType === "PENGELUARAN" ? "Total Pengeluaran" : "Total Tagihan"}
              </span>
              <span
                className={`num-tabular text-xl font-bold ${
                  txType === "PENGELUARAN" ? "text-[#BE123C]" : "text-[#111827]"
                }`}
              >
                {txType === "PENGELUARAN" ? `-${formatRupiah(computedTotalIdr)}` : formatRupiah(computedTotalIdr)}
              </span>
            </div>

            <button
              type="button"
              disabled={saving || unpricedCount > 0 || needsInjectionAck}
              onClick={handleSaveNewTransaction}
              className="press-feedback flex min-h-[56px] w-full items-center justify-center gap-2 rounded-[12px] bg-[#0F766E] px-4 text-sm font-bold text-[#FFFFFF] hover:bg-[#115E59] disabled:cursor-not-allowed disabled:opacity-55"
            >
              {saving && <Loader2 className="h-5 w-5 animate-spin" />}
              <span>
                {saving
                  ? savingLabel || "Menyimpan..."
                  : needsInjectionAck
                    ? "Centang konfirmasi pemeriksaan di atas dulu"
                    : unpricedCount > 0
                      ? `Pilih tarif untuk ${unpricedCount} item terlebih dahulu`
                      : "Simpan Catatan"}
              </span>
            </button>
          </div>
        )}
      </motion.div>
    </motion.div>
  );
}
