"use client";

import { ArrowRight, CheckCircle2, MessageCircle, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { CameraCaptureModal } from "@/components/CameraCaptureModal";
import { ConfirmationSheet, type PendingExtraction } from "@/components/ConfirmationSheet";
import { WhatsAppMenuModal } from "@/components/WhatsAppMenuModal";
import {
  ApiError,
  extractMedia,
  getAuthMe,
  getReportSummary,
  updateTransactionContact,
  uploadTransactionProof,
} from "@/lib/api-client";
import { isSupabaseConfigured } from "@/lib/env";
import { formatFileSize, formatRupiah, transactionTitle } from "@/lib/format";
import type { CompressedImageResult } from "@/lib/media";
import { SPRING_TOAST } from "@/lib/motion-presets";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import type { ProofKind, ReportSummary, Shop, Transaction } from "@/lib/types";
import { clearShopViewCache, patchTransactionInViewCache } from "@/lib/view-cache";
import type { WaTemplateId } from "@/lib/whatsapp";

export interface ExtractingStatus {
  mode: "audio" | "photo";
  stepLabel: string;
}

export interface SmartToastState {
  id: number;
  message: string;
  transaction?: Transaction;
  waTemplate?: WaTemplateId;
  waLabel?: string;
}

type CameraTarget =
  | { mode: "extract" }
  | {
      mode: "attach_tx";
      transaction: Transaction;
      kind: ProofKind;
      onAttached?: (updated: Transaction) => void;
    }
  | {
      mode: "attach_draft";
      title?: string;
      onPicked: (photo: CompressedImageResult) => void;
    };

interface DashboardContextValue {
  shop: Shop | null;
  userEmail: string | null;
  loadingShop: boolean;
  shopError: string | null;
  allSummary: ReportSummary | null;
  dailySummary: ReportSummary | null;
  loadingSummary: boolean;
  refreshVersion: number;
  lastPatchedTransaction: Transaction | null;
  extracting: ExtractingStatus | null;
  extractCooldownSeconds: number;
  captureError: string | null;
  hasFailedPhoto: boolean;
  attachingProofTxId: string | null;
  clearCaptureError: () => void;
  openManualSheetWithFailedPhoto: () => void;
  triggerRefresh: () => void;
  handleAudioRecorded: (blob: Blob, filename: string) => Promise<void>;
  handlePhotoSelected: (photo: CompressedImageResult) => Promise<void>;
  openCameraModal: () => void;
  openAttachProofCamera: (
    tx: Transaction,
    kind: ProofKind,
    onAttached?: (updated: Transaction) => void,
  ) => void;
  openDraftProofCamera: (onPicked: (photo: CompressedImageResult) => void, title?: string) => void;
  cancelExtraction: () => void;
  setCaptureErrorMessage: (message: string) => void;
  openWhatsAppModal: (tx: Transaction, initialTemplate?: WaTemplateId) => void;
  updateCustomerWa: (txId: string, customerWa: string | null) => Promise<Transaction>;
  showSmartToast: (toast: Omit<SmartToastState, "id">) => void;
  logout: () => Promise<void>;
}

const DashboardContext = createContext<DashboardContextValue | null>(null);

export function useDashboard(): DashboardContextValue {
  const ctx = useContext(DashboardContext);
  if (!ctx) {
    throw new Error("useDashboard harus dipanggil di dalam DashboardProvider.");
  }
  return ctx;
}

export function DashboardProvider({ children }: { children: ReactNode }) {
  const router = useRouter();

  const [shop, setShop] = useState<Shop | null>(null);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [loadingShop, setLoadingShop] = useState(true);
  const [shopError, setShopError] = useState<string | null>(null);

  const [allSummary, setAllSummary] = useState<ReportSummary | null>(null);
  const [dailySummary, setDailySummary] = useState<ReportSummary | null>(null);
  const [loadingSummary, setLoadingSummary] = useState(true);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [lastPatchedTransaction, setLastPatchedTransaction] = useState<Transaction | null>(null);

  const [extracting, setExtracting] = useState<ExtractingStatus | null>(null);
  const [extractCooldownSeconds, setExtractCooldownSeconds] = useState(0);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [failedPhoto, setFailedPhoto] = useState<CompressedImageResult | null>(null);
  const [attachingProofTxId, setAttachingProofTxId] = useState<string | null>(null);
  const [pendingExtraction, setPendingExtraction] = useState<PendingExtraction | null>(null);
  const [cameraTarget, setCameraTarget] = useState<CameraTarget | null>(null);

  const [waModalTx, setWaModalTx] = useState<Transaction | null>(null);
  const [waModalTemplate, setWaModalTemplate] = useState<WaTemplateId | undefined>(undefined);
  const [smartToast, setSmartToast] = useState<SmartToastState | null>(null);

  const toastTimerRef = useRef<number | null>(null);
  const progressTimersRef = useRef<number[]>([]);
  const extractingBusyRef = useRef(false);
  const extractAbortRef = useRef<AbortController | null>(null);
  const extractTimedOutRef = useRef(false);
  const pendingImageUrlRef = useRef<string | null>(null);
  const failedPhotoUrlRef = useRef<string | null>(null);

  const clearProgressTimers = useCallback(() => {
    progressTimersRef.current.forEach((id) => window.clearTimeout(id));
    progressTimersRef.current = [];
  }, []);

  const revokePendingImage = useCallback((current: PendingExtraction | null) => {
    if (current?.imageFile?.previewUrl) {
      URL.revokeObjectURL(current.imageFile.previewUrl);
      if (pendingImageUrlRef.current === current.imageFile.previewUrl) {
        pendingImageUrlRef.current = null;
      }
    }
  }, []);

  const clearFailedPhoto = useCallback((revoke = true) => {
    setFailedPhoto((prev) => {
      if (revoke && prev?.previewUrl) {
        URL.revokeObjectURL(prev.previewUrl);
      }
      if (failedPhotoUrlRef.current === prev?.previewUrl) {
        failedPhotoUrlRef.current = null;
      }
      return null;
    });
  }, []);

  const applyPatchedTransaction = useCallback(
    (updated: Transaction) => {
      patchTransactionInViewCache(shop?.id, updated);
      setLastPatchedTransaction(updated);
      setWaModalTx((curr) => (curr?.id === updated.id ? updated : curr));
      setSmartToast((curr) =>
        curr?.transaction?.id === updated.id ? { ...curr, transaction: updated } : curr,
      );
    },
    [shop?.id],
  );

  const fetchSummary = useCallback(async () => {
    setLoadingSummary(true);
    try {
      const [allData, dailyData] = await Promise.all([
        getReportSummary("all"),
        getReportSummary("daily"),
      ]);
      setAllSummary(allData);
      setDailySummary(dailyData);
    } catch {
      // Error ditangani per halaman atau refresh ulang.
    } finally {
      setLoadingSummary(false);
    }
  }, []);

  const triggerRefresh = useCallback(() => {
    setRefreshVersion((v) => v + 1);
    void fetchSummary();
  }, [fetchSummary]);

  const showSmartToast = useCallback((toast: Omit<SmartToastState, "id">) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    const id = Date.now();
    setSmartToast({ ...toast, id });
    toastTimerRef.current = window.setTimeout(() => {
      setSmartToast((curr) => (curr?.id === id ? null : curr));
    }, 5000);
  }, []);

  // Muat profil user & toko dari GET /api/v1/auth/me (tanpa flash saat redirect)
  useEffect(() => {
    let active = true;

    getAuthMe()
      .then((me) => {
        if (!active) return;
        if (me.needs_onboarding || !me.shop) {
          router.replace("/onboarding");
          return;
        }
        setShop(me.shop);
        setUserEmail(me.email);
        setShopError(null);
        setLoadingShop(false);
        void fetchSummary();
      })
      .catch((err: unknown) => {
        if (!active) return;
        if (err instanceof ApiError && err.status === 401) {
          clearShopViewCache();
          router.replace("/login?reason=session_expired");
          return;
        }
        setShopError(
          err instanceof ApiError
            ? err.message
            : "Gagal memuat profil toko. Periksa koneksi internet Anda lalu muat ulang.",
        );
        setLoadingShop(false);
      });

    return () => {
      active = false;
    };
  }, [router, fetchSummary]);

  useEffect(() => {
    if (extractCooldownSeconds <= 0) return;
    const id = window.setInterval(() => {
      setExtractCooldownSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [extractCooldownSeconds]);

  useEffect(() => {
    return () => {
      clearProgressTimers();
      extractAbortRef.current?.abort();
      extractAbortRef.current = null;
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      if (pendingImageUrlRef.current) {
        URL.revokeObjectURL(pendingImageUrlRef.current);
        pendingImageUrlRef.current = null;
      }
      if (failedPhotoUrlRef.current) {
        URL.revokeObjectURL(failedPhotoUrlRef.current);
        failedPhotoUrlRef.current = null;
      }
    };
  }, [clearProgressTimers]);

  const cancelExtraction = useCallback(() => {
    extractTimedOutRef.current = false;
    extractAbortRef.current?.abort();
    extractAbortRef.current = null;
  }, []);

  const startTransparentProgress = useCallback(
    (mode: "audio" | "photo", initialLabel: string) => {
      clearProgressTimers();
      const targetShop = shop?.shop_name || "toko Anda";
      setExtracting({ mode, stepLabel: initialLabel });

      const t1 = window.setTimeout(() => {
        setExtracting({
          mode,
          stepLabel:
            mode === "audio"
              ? `Mencocokkan tarif ${targetShop}...`
              : `Membaca nota & mengecek tagihan ${targetShop}...`,
        });
      }, 800);

      const t2 = window.setTimeout(() => {
        setExtracting({
          mode,
          stepLabel: "Menghitung rincian otomatis...",
        });
      }, 2400);

      const t3 = window.setTimeout(() => {
        setExtracting({
          mode,
          stepLabel: "Sedang memproses lebih cepat...",
        });
      }, 9500);

      const tTimeout = window.setTimeout(() => {
        extractTimedOutRef.current = true;
        extractAbortRef.current?.abort();
      }, 19_500);

      progressTimersRef.current = [t1, t2, t3, tTimeout];
    },
    [clearProgressTimers, shop?.shop_name],
  );

  const handleAudioRecorded = useCallback(
    async (blob: Blob, filename: string) => {
      if (extractingBusyRef.current || extractCooldownSeconds > 0) return;
      extractingBusyRef.current = true;
      extractTimedOutRef.current = false;
      const controller = new AbortController();
      extractAbortRef.current = controller;
      setCaptureError(null);
      clearFailedPhoto(true);
      startTransparentProgress("audio", "Mengunggah rekaman suara...");

      try {
        const result = await extractMedia(blob, filename, undefined, controller.signal);
        setPendingExtraction((prev) => {
          revokePendingImage(prev);
          return { extraction: result, imageFile: null };
        });
      } catch (err: unknown) {
        if (err instanceof DOMException && err.name === "AbortError") {
          if (extractTimedOutRef.current) {
            setCaptureError(
              "Pembacaan suara membutuhkan waktu terlalu lama. Silakan rekam ulang lebih singkat dan jelas.",
            );
          }
          return;
        }
        if (err instanceof ApiError) {
          setCaptureError(err.message);
          if (err.status === 429 && err.retryAfterSeconds) {
            setExtractCooldownSeconds(err.retryAfterSeconds);
          }
        } else {
          setCaptureError(
            "Gagal membaca rekaman suara. Coba ucapkan sedikit lebih dekat ke mikrofon.",
          );
        }
      } finally {
        extractingBusyRef.current = false;
        extractAbortRef.current = null;
        clearProgressTimers();
        setExtracting(null);
      }
    },
    [
      clearFailedPhoto,
      clearProgressTimers,
      extractCooldownSeconds,
      revokePendingImage,
      startTransparentProgress,
    ],
  );

  const handlePhotoSelected = useCallback(
    async (photo: CompressedImageResult) => {
      if (extractingBusyRef.current || extractCooldownSeconds > 0) {
        URL.revokeObjectURL(photo.previewUrl);
        return;
      }
      extractingBusyRef.current = true;
      extractTimedOutRef.current = false;
      const controller = new AbortController();
      extractAbortRef.current = controller;
      setCaptureError(null);
      clearFailedPhoto(true);
      startTransparentProgress("photo", `Mengunggah foto (${formatFileSize(photo.bytes)})...`);

      try {
        const result = await extractMedia(photo.blob, photo.filename, undefined, controller.signal);
        pendingImageUrlRef.current = photo.previewUrl;
        setPendingExtraction((prev) => {
          revokePendingImage(prev);
          return { extraction: result, imageFile: photo };
        });
      } catch (err: unknown) {
        if (err instanceof DOMException && err.name === "AbortError") {
          if (extractTimedOutRef.current) {
            failedPhotoUrlRef.current = photo.previewUrl;
            setFailedPhoto(photo);
            setCaptureError(
              "Pembacaan otomatis membutuhkan waktu terlalu lama. Anda tetap bisa mencatat manual agar foto struk tetap tersimpan.",
            );
          } else {
            URL.revokeObjectURL(photo.previewUrl);
          }
          return;
        }
        // Pertahankan foto bila AI gagal membaca agar foto struk tidak hilang dan tetap bisa disimpan manual.
        failedPhotoUrlRef.current = photo.previewUrl;
        setFailedPhoto(photo);
        if (err instanceof ApiError) {
          setCaptureError(err.message);
          if (err.status === 429 && err.retryAfterSeconds) {
            setExtractCooldownSeconds(err.retryAfterSeconds);
          }
        } else {
          setCaptureError(
            "Gagal membaca foto secara otomatis. Anda tetap bisa mencatat manual dengan foto ini.",
          );
        }
      } finally {
        extractingBusyRef.current = false;
        extractAbortRef.current = null;
        clearProgressTimers();
        setExtracting(null);
      }
    },
    [
      clearFailedPhoto,
      clearProgressTimers,
      extractCooldownSeconds,
      revokePendingImage,
      startTransparentProgress,
    ],
  );

  const openManualSheetWithFailedPhoto = useCallback(() => {
    if (!failedPhoto) return;
    const photo = failedPhoto;
    clearFailedPhoto(false);
    setCaptureError(null);
    pendingImageUrlRef.current = photo.previewUrl;
    setPendingExtraction((prev) => {
      revokePendingImage(prev);
      return {
        imageFile: photo,
        extraction: {
          doc_type: "ORDER_LAUNDRY",
          source_type: "FOTO_NOTA",
          transcript_or_summary: "Catat manual dengan foto nota/struk terlampir",
          customer_name: null,
          customer_wa: null,
          customer_wa_source: "none",
          pricing: {
            transaction_type: "PEMASUKAN",
            items: [
              {
                matched_service_id: null,
                service_name: "Order Laundry",
                raw_label: "Order Laundry",
                category: null,
                qty: 1,
                unit: "pcs",
                pricing_type: "custom",
                unit_price_idr: null,
                subtotal_idr: null,
                needs_price_pick: true,
                min_price_idr: null,
                max_price_idr: null,
                quick_prices: [],
                is_custom: true,
                price_warning: "Isi rincian & nominal secara manual; foto tetap ikut tersimpan.",
              },
            ],
            expense_items: [],
            calculated_total_idr: 0,
            has_unpriced_items: true,
            written_total_idr: null,
            discrepancy: null,
            payment_status: "BELUM_BAYAR",
            payment_method: null,
            warnings: [
              "Isi rincian secara manual — foto bukti Anda tetap tersimpan rapi di arsip transaksi.",
            ],
          },
          qris_match: null,
          warnings: [
            "Isi rincian secara manual — foto bukti Anda tetap tersimpan rapi di arsip transaksi.",
          ],
          model_used: "manual-fallback",
          latency_ms: 0,
          raw_ai_json: { manual_fallback: true, reason: "extract_failed_photo_preserved" },
        },
      };
    });
  }, [clearFailedPhoto, failedPhoto, revokePendingImage]);

  const openCameraModal = useCallback(() => {
    if (extractingBusyRef.current || extractCooldownSeconds > 0) return;
    setCaptureError(null);
    setCameraTarget({ mode: "extract" });
  }, [extractCooldownSeconds]);

  const openAttachProofCamera = useCallback(
    (tx: Transaction, kind: ProofKind, onAttached?: (updated: Transaction) => void) => {
      setCameraTarget({ mode: "attach_tx", transaction: tx, kind, onAttached });
    },
    [],
  );

  const openDraftProofCamera = useCallback(
    (onPicked: (photo: CompressedImageResult) => void, title?: string) => {
      setCameraTarget({ mode: "attach_draft", title, onPicked });
    },
    [],
  );

  const handleCameraPhotoReady = useCallback(
    async (photo: CompressedImageResult) => {
      const target = cameraTarget;
      if (!target || target.mode === "extract") {
        await handlePhotoSelected(photo);
        return;
      }

      if (target.mode === "attach_draft") {
        target.onPicked(photo);
        return;
      }

      // Mode attach_tx: unggah langsung ke Private Storage & tautkan ke transaksi di database.
      const { transaction, kind, onAttached } = target;
      setAttachingProofTxId(transaction.id);
      try {
        const uploaded = await uploadTransactionProof(
          transaction.id,
          photo.blob,
          photo.filename,
          kind,
        );
        const updated: Transaction =
          kind === "receipt"
            ? { ...transaction, receipt_image_path: uploaded.path }
            : { ...transaction, payment_proof_path: uploaded.path };
        applyPatchedTransaction(updated);
        onAttached?.(updated);

        const kindLabel =
          kind === "payment"
            ? "Bukti bayar"
            : transaction.type === "PENGELUARAN"
              ? "Foto struk"
              : "Foto nota";
        showSmartToast({
          message: `${kindLabel} tersimpan · ${transaction.receipt_code}`,
        });
      } catch (err: unknown) {
        setCaptureError(
          err instanceof ApiError
            ? err.message
            : "Gagal menyimpan bukti foto. Silakan coba lagi.",
        );
      } finally {
        URL.revokeObjectURL(photo.previewUrl);
        setAttachingProofTxId(null);
      }
    },
    [applyPatchedTransaction, cameraTarget, handlePhotoSelected, showSmartToast],
  );

  const openWhatsAppModal = useCallback((tx: Transaction, initialTemplate?: WaTemplateId) => {
    setWaModalTx(tx);
    setWaModalTemplate(initialTemplate);
  }, []);

  const updateCustomerWa = useCallback(
    async (txId: string, customerWa: string | null): Promise<Transaction> => {
      const updated = await updateTransactionContact(txId, { customer_wa: customerWa });
      applyPatchedTransaction(updated);
      return updated;
    },
    [applyPatchedTransaction],
  );

  const handleCloseSheet = useCallback(() => {
    setPendingExtraction((prev) => {
      revokePendingImage(prev);
      return null;
    });
  }, [revokePendingImage]);

  const handleRetryInput = useCallback(
    (mode: "audio" | "photo") => {
      handleCloseSheet();
      if (mode === "photo") {
        setCameraTarget({ mode: "extract" });
        return;
      }
      showSmartToast({
        message: "Silakan tekan Rekam Suara untuk mengulang.",
      });
    },
    [handleCloseSheet, showSmartToast],
  );

  const handleTransactionSaved = useCallback(
    (transaction: Transaction, mode: "created" | "settled") => {
      handleCloseSheet();
      triggerRefresh();

      const label = transactionTitle(transaction);
      const hasPhoto = Boolean(transaction.receipt_image_path || transaction.payment_proof_path);
      const photoSuffix = hasPhoto ? " · foto tersimpan" : "";
      if (mode === "settled") {
        showSmartToast({
          message: `Lunas · ${transaction.receipt_code} ${label} ${formatRupiah(transaction.total_idr)}${photoSuffix}`,
          transaction,
          waTemplate: "nota",
          waLabel: "Kirim Nota WA",
        });
      } else if (transaction.type === "PENGELUARAN") {
        showSmartToast({
          message: `Tersimpan · ${label} -${formatRupiah(transaction.total_idr)}${photoSuffix}`,
        });
      } else {
        showSmartToast({
          message: `Tersimpan · ${label} ${formatRupiah(transaction.total_idr)}${photoSuffix}`,
          transaction,
          waTemplate: "nota",
          waLabel: "Kirim Nota WA",
        });
      }
    },
    [handleCloseSheet, showSmartToast, triggerRefresh],
  );

  const clearCaptureError = useCallback(() => {
    setCaptureError(null);
    clearFailedPhoto(true);
  }, [clearFailedPhoto]);

  const closeCameraModal = useCallback(() => {
    setCameraTarget(null);
  }, []);

  const closeWaModal = useCallback(() => {
    setWaModalTx(null);
  }, []);

  const logout = useCallback(async () => {
    clearShopViewCache();
    if (isSupabaseConfigured()) {
      await getSupabaseBrowserClient().auth.signOut();
    }
    router.replace("/login");
    router.refresh();
  }, [router]);

  const value = useMemo<DashboardContextValue>(
    () => ({
      shop,
      userEmail,
      loadingShop,
      shopError,
      allSummary,
      dailySummary,
      loadingSummary,
      refreshVersion,
      lastPatchedTransaction,
      extracting,
      extractCooldownSeconds,
      captureError,
      hasFailedPhoto: Boolean(failedPhoto),
      attachingProofTxId,
      clearCaptureError,
      openManualSheetWithFailedPhoto,
      triggerRefresh,
      handleAudioRecorded,
      handlePhotoSelected,
      openCameraModal,
      openAttachProofCamera,
      openDraftProofCamera,
      cancelExtraction,
      setCaptureErrorMessage: setCaptureError,
      openWhatsAppModal,
      updateCustomerWa,
      showSmartToast,
      logout,
    }),
    [
      shop,
      userEmail,
      loadingShop,
      shopError,
      allSummary,
      dailySummary,
      loadingSummary,
      refreshVersion,
      lastPatchedTransaction,
      extracting,
      extractCooldownSeconds,
      captureError,
      failedPhoto,
      attachingProofTxId,
      clearCaptureError,
      openManualSheetWithFailedPhoto,
      triggerRefresh,
      handleAudioRecorded,
      handlePhotoSelected,
      openCameraModal,
      openAttachProofCamera,
      openDraftProofCamera,
      cancelExtraction,
      openWhatsAppModal,
      updateCustomerWa,
      showSmartToast,
      logout,
    ],
  );

  const cameraModalProps = useMemo(() => {
    if (!cameraTarget || cameraTarget.mode === "extract") {
      return {
        title: "Kamera CatatResik",
        subtitle: "Arahkan kamera ke nota kertas, struk belanja, atau bukti QRIS",
        confirmLabel: "Gunakan Foto",
        capturedHint: "siap dibaca & disimpan ke arsip",
      };
    }
    if (cameraTarget.mode === "attach_draft") {
      return {
        title: cameraTarget.title || "Lampirkan Foto Nota / Struk",
        subtitle: "Foto akan tersimpan rapi bersama catatan transaksi ini",
        confirmLabel: "Lampirkan Foto",
        capturedHint: "siap dilampirkan ke transaksi",
      };
    }
    const { transaction, kind } = cameraTarget;
    const isPayment = kind === "payment";
    const docLabel = isPayment
      ? "Bukti Bayar"
      : transaction.type === "PENGELUARAN"
        ? "Foto Struk"
        : "Foto Nota";
    return {
      title: `${docLabel} ${transaction.receipt_code}`,
      subtitle: isPayment
        ? "Foto bukti QRIS atau transfer — tersimpan terpisah tanpa menimpa foto nota"
        : "Foto nota atau struk — tersimpan permanen di arsip transaksi ini",
      confirmLabel: "Simpan Foto",
      capturedHint: `siap disimpan ke ${transaction.receipt_code}`,
    };
  }, [cameraTarget]);

  return (
    <DashboardContext.Provider value={value}>
      {children}

      {/* Bottom Sheet Konfirmasi 1-Tap (animasi masuk/keluar halus via AnimatePresence) */}
      <AnimatePresence>
        {pendingExtraction && (
          <ConfirmationSheet
            key="confirmation-sheet"
            pending={pendingExtraction}
            shopName={shop?.shop_name || "Laundry"}
            onClose={handleCloseSheet}
            onRetryInput={handleRetryInput}
            onSaved={handleTransactionSaved}
            onConflictRefresh={triggerRefresh}
            onRequestAttachPhoto={openDraftProofCamera}
          />
        )}
      </AnimatePresence>

      {/* Modal WhatsApp 3 Template + Fallback */}
      <AnimatePresence>
        {waModalTx && (
          <WhatsAppMenuModal
            key="wa-menu-modal"
            open
            transaction={waModalTx}
            shopName={shop?.shop_name || "Laundry"}
            initialTemplate={waModalTemplate}
            onSaveContact={updateCustomerWa}
            onClose={closeWaModal}
          />
        )}
      </AnimatePresence>

      {/* Modal Kamera Langsung di lapisan paling atas agar bisa dibuka dari atas modal lain */}
      <AnimatePresence>
        {cameraTarget && (
          <CameraCaptureModal
            key="camera-capture-modal"
            open
            title={cameraModalProps.title}
            subtitle={cameraModalProps.subtitle}
            confirmLabel={cameraModalProps.confirmLabel}
            capturedHint={cameraModalProps.capturedHint}
            onClose={closeCameraModal}
            onPhotoReady={handleCameraPhotoReady}
          />
        )}
      </AnimatePresence>

      {/* Post-Save Smart Toast (5 detik dengan spring drop-in & pintasan 1-tap Kirim WA) */}
      <AnimatePresence>
        {smartToast && (
          <motion.div
            key={smartToast.id}
            initial={{ opacity: 0, y: -18, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -14, scale: 0.96 }}
            transition={SPRING_TOAST}
            role="status"
            aria-live="polite"
            className="fixed inset-x-3 top-3 z-50 mx-auto max-w-md sm:inset-x-auto sm:top-5 sm:right-5 sm:w-full"
          >
            <div className="flex items-center justify-between gap-2.5 rounded-[14px] border border-[#111827]/15 bg-[#111827] px-3.5 py-3 text-xs text-[#FFFFFF] shadow-lg">
              <div className="flex min-w-0 items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-[#4ADE80]" />
                <span className="num-tabular truncate font-semibold">{smartToast.message}</span>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                {smartToast.transaction && (
                  <button
                    type="button"
                    onClick={() => {
                      const tx = smartToast.transaction!;
                      const tpl = smartToast.waTemplate;
                      setSmartToast(null);
                      openWhatsAppModal(tx, tpl);
                    }}
                    className="press-feedback inline-flex min-h-[36px] items-center gap-1 rounded-[10px] bg-[#16A34A] px-2.5 text-[11px] font-bold text-[#FFFFFF] hover:bg-[#15803D]"
                  >
                    <MessageCircle className="h-3.5 w-3.5" />
                    <span>{smartToast.waLabel || "Kirim WA"}</span>
                    <ArrowRight className="h-3 w-3" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSmartToast(null)}
                  aria-label="Tutup notifikasi"
                  className="flex h-8 w-8 items-center justify-center rounded-[8px] text-[#FFFFFF]/70 hover:bg-[#FFFFFF]/10 hover:text-[#FFFFFF]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </DashboardContext.Provider>
  );
}
