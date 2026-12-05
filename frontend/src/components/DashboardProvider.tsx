"use client";

import { ArrowRight, CheckCircle2, MessageCircle, X } from "lucide-react";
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
import { ApiError, extractMedia, getAuthMe, getReportSummary } from "@/lib/api-client";
import { isSupabaseConfigured } from "@/lib/env";
import { formatFileSize, formatRupiah, transactionTitle } from "@/lib/format";
import type { CompressedImageResult } from "@/lib/media";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import type { ReportSummary, Shop, Transaction } from "@/lib/types";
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

interface DashboardContextValue {
  shop: Shop | null;
  userEmail: string | null;
  loadingShop: boolean;
  shopError: string | null;
  allSummary: ReportSummary | null;
  dailySummary: ReportSummary | null;
  loadingSummary: boolean;
  refreshVersion: number;
  extracting: ExtractingStatus | null;
  extractCooldownSeconds: number;
  captureError: string | null;
  clearCaptureError: () => void;
  triggerRefresh: () => void;
  handleAudioRecorded: (blob: Blob, filename: string) => Promise<void>;
  handlePhotoSelected: (photo: CompressedImageResult) => Promise<void>;
  openCameraModal: () => void;
  cancelExtraction: () => void;
  setCaptureErrorMessage: (message: string) => void;
  openWhatsAppModal: (tx: Transaction, initialTemplate?: WaTemplateId) => void;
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

  const [extracting, setExtracting] = useState<ExtractingStatus | null>(null);
  const [extractCooldownSeconds, setExtractCooldownSeconds] = useState(0);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [pendingExtraction, setPendingExtraction] = useState<PendingExtraction | null>(null);
  const [cameraModalOpen, setCameraModalOpen] = useState(false);

  const [waModalTx, setWaModalTx] = useState<Transaction | null>(null);
  const [waModalTemplate, setWaModalTemplate] = useState<WaTemplateId | undefined>(undefined);
  const [smartToast, setSmartToast] = useState<SmartToastState | null>(null);

  const toastTimerRef = useRef<number | null>(null);
  const progressTimersRef = useRef<number[]>([]);
  const extractingBusyRef = useRef(false);
  const extractAbortRef = useRef<AbortController | null>(null);
  const extractTimedOutRef = useRef(false);
  const pendingImageUrlRef = useRef<string | null>(null);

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
          router.replace("/login?reason=session_expired");
          return;
        }
        setShopError(
          err instanceof ApiError
            ? err.message
            : "Gagal memuat profil toko. Periksa koneksi server lalu muat ulang.",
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
      }, 900);

      const t2 = window.setTimeout(() => {
        setExtracting({
          mode,
          stepLabel: "Menghitung rincian otomatis...",
        });
      }, 2400);

      const t3 = window.setTimeout(() => {
        setExtracting({
          mode,
          stepLabel: "Server AI sedang antre, menunggu respons...",
        });
      }, 8000);

      const tTimeout = window.setTimeout(() => {
        extractTimedOutRef.current = true;
        extractAbortRef.current?.abort();
      }, 45_000);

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
              "Proses pembacaan AI terlalu lama (>45 detik). Server AI mungkin sedang sibuk, silakan coba lagi.",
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
    [clearProgressTimers, extractCooldownSeconds, revokePendingImage, startTransparentProgress],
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
      startTransparentProgress("photo", `Mengunggah foto (${formatFileSize(photo.bytes)})...`);

      try {
        const result = await extractMedia(photo.blob, photo.filename, undefined, controller.signal);
        pendingImageUrlRef.current = photo.previewUrl;
        setPendingExtraction((prev) => {
          revokePendingImage(prev);
          return { extraction: result, imageFile: photo };
        });
      } catch (err: unknown) {
        URL.revokeObjectURL(photo.previewUrl);
        if (err instanceof DOMException && err.name === "AbortError") {
          if (extractTimedOutRef.current) {
            setCaptureError(
              "Proses pembacaan foto terlalu lama (>45 detik). Server AI mungkin sedang sibuk, silakan coba lagi.",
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
            "Gagal membaca foto nota. Pastikan tulisan terlihat jelas lalu coba lagi.",
          );
        }
      } finally {
        extractingBusyRef.current = false;
        extractAbortRef.current = null;
        clearProgressTimers();
        setExtracting(null);
      }
    },
    [clearProgressTimers, extractCooldownSeconds, revokePendingImage, startTransparentProgress],
  );

  const openCameraModal = useCallback(() => {
    if (extractingBusyRef.current || extractCooldownSeconds > 0) return;
    setCaptureError(null);
    setCameraModalOpen(true);
  }, [extractCooldownSeconds]);

  const openWhatsAppModal = useCallback((tx: Transaction, initialTemplate?: WaTemplateId) => {
    setWaModalTx(tx);
    setWaModalTemplate(initialTemplate);
  }, []);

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
        setCameraModalOpen(true);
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
      if (mode === "settled") {
        showSmartToast({
          message: `Lunas · ${transaction.receipt_code} ${label} ${formatRupiah(transaction.total_idr)}`,
          transaction,
          waTemplate: "nota",
          waLabel: "Kirim Nota WA",
        });
      } else if (transaction.type === "PENGELUARAN") {
        showSmartToast({
          message: `Tersimpan · ${label} -${formatRupiah(transaction.total_idr)}`,
        });
      } else {
        showSmartToast({
          message: `Tersimpan · ${label} ${formatRupiah(transaction.total_idr)}`,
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
  }, []);

  const closeCameraModal = useCallback(() => {
    setCameraModalOpen(false);
  }, []);

  const closeWaModal = useCallback(() => {
    setWaModalTx(null);
  }, []);

  const logout = useCallback(async () => {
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
      extracting,
      extractCooldownSeconds,
      captureError,
      clearCaptureError,
      triggerRefresh,
      handleAudioRecorded,
      handlePhotoSelected,
      openCameraModal,
      cancelExtraction,
      setCaptureErrorMessage: setCaptureError,
      openWhatsAppModal,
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
      extracting,
      extractCooldownSeconds,
      captureError,
      clearCaptureError,
      triggerRefresh,
      handleAudioRecorded,
      handlePhotoSelected,
      openCameraModal,
      cancelExtraction,
      openWhatsAppModal,
      showSmartToast,
      logout,
    ],
  );

  return (
    <DashboardContext.Provider value={value}>
      {children}

      {/* Modal Kamera Langsung (hanya di-mount saat dibuka agar tidak membebani render) */}
      {cameraModalOpen && (
        <CameraCaptureModal
          open
          onClose={closeCameraModal}
          onPhotoReady={handlePhotoSelected}
        />
      )}

      {/* Bottom Sheet Konfirmasi 1-Tap (hanya di-mount saat ada hasil ekstraksi) */}
      {pendingExtraction && (
        <ConfirmationSheet
          pending={pendingExtraction}
          shopName={shop?.shop_name || "Laundry"}
          onClose={handleCloseSheet}
          onRetryInput={handleRetryInput}
          onSaved={handleTransactionSaved}
          onConflictRefresh={triggerRefresh}
        />
      )}

      {/* Modal WhatsApp 3 Template + Fallback (hanya di-mount saat dibuka) */}
      {waModalTx && (
        <WhatsAppMenuModal
          open
          transaction={waModalTx}
          shopName={shop?.shop_name || "Laundry"}
          initialTemplate={waModalTemplate}
          onClose={closeWaModal}
        />
      )}

      {/* Post-Save Smart Toast (5 detik dengan pintasan 1-tap Kirim WA) */}
      {smartToast && (
        <div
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
                  className="inline-flex min-h-[36px] items-center gap-1 rounded-[10px] bg-[#16A34A] px-2.5 text-[11px] font-bold text-[#FFFFFF] hover:bg-[#15803D]"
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
        </div>
      )}
    </DashboardContext.Provider>
  );
}
