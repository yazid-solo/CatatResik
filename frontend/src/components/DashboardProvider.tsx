"use client";

import { ArrowRight, CheckCircle2, MessageCircle, X } from "lucide-react";
import { useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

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

  const [dailySummary, setDailySummary] = useState<ReportSummary | null>(null);
  const [loadingSummary, setLoadingSummary] = useState(true);
  const [refreshVersion, setRefreshVersion] = useState(0);

  const [extracting, setExtracting] = useState<ExtractingStatus | null>(null);
  const [extractCooldownSeconds, setExtractCooldownSeconds] = useState(0);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [pendingExtraction, setPendingExtraction] = useState<PendingExtraction | null>(null);

  const [waModalTx, setWaModalTx] = useState<Transaction | null>(null);
  const [waModalTemplate, setWaModalTemplate] = useState<WaTemplateId | undefined>(undefined);
  const [smartToast, setSmartToast] = useState<SmartToastState | null>(null);

  const toastTimerRef = useRef<number | null>(null);
  const progressTimersRef = useRef<number[]>([]);
  const extractingBusyRef = useRef(false);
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
      const data = await getReportSummary("daily");
      setDailySummary(data);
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
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      if (pendingImageUrlRef.current) {
        URL.revokeObjectURL(pendingImageUrlRef.current);
        pendingImageUrlRef.current = null;
      }
    };
  }, [clearProgressTimers]);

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

      progressTimersRef.current = [t1, t2];
    },
    [clearProgressTimers, shop?.shop_name],
  );

  const handleAudioRecorded = useCallback(
    async (blob: Blob, filename: string) => {
      if (extractingBusyRef.current || extractCooldownSeconds > 0) return;
      extractingBusyRef.current = true;
      setCaptureError(null);
      startTransparentProgress("audio", "Mengunggah rekaman suara...");

      try {
        const result = await extractMedia(blob, filename);
        setPendingExtraction((prev) => {
          revokePendingImage(prev);
          return { extraction: result, imageFile: null };
        });
      } catch (err: unknown) {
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
      setCaptureError(null);
      startTransparentProgress("photo", `Mengunggah foto (${formatFileSize(photo.bytes)})...`);

      try {
        const result = await extractMedia(photo.blob, photo.filename);
        pendingImageUrlRef.current = photo.previewUrl;
        setPendingExtraction((prev) => {
          revokePendingImage(prev);
          return { extraction: result, imageFile: photo };
        });
      } catch (err: unknown) {
        URL.revokeObjectURL(photo.previewUrl);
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
        clearProgressTimers();
        setExtracting(null);
      }
    },
    [clearProgressTimers, extractCooldownSeconds, revokePendingImage, startTransparentProgress],
  );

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
      showSmartToast({
        message:
          mode === "audio"
            ? "Silakan tekan Rekam Suara untuk mengulang."
            : "Silakan pilih Foto Nota lagi.",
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

  const logout = useCallback(async () => {
    if (isSupabaseConfigured()) {
      await getSupabaseBrowserClient().auth.signOut();
    }
    router.replace("/login");
    router.refresh();
  }, [router]);

  const value: DashboardContextValue = {
    shop,
    userEmail,
    loadingShop,
    shopError,
    dailySummary,
    loadingSummary,
    refreshVersion,
    extracting,
    extractCooldownSeconds,
    captureError,
    clearCaptureError: () => setCaptureError(null),
    triggerRefresh,
    handleAudioRecorded,
    handlePhotoSelected,
    setCaptureErrorMessage: setCaptureError,
    openWhatsAppModal,
    showSmartToast,
    logout,
  };

  return (
    <DashboardContext.Provider value={value}>
      {children}

      {/* Bottom Sheet Konfirmasi 1-Tap (Global untuk Mobile & Desktop) */}
      <ConfirmationSheet
        pending={pendingExtraction}
        shopName={shop?.shop_name || "Laundry"}
        onClose={handleCloseSheet}
        onRetryInput={handleRetryInput}
        onSaved={handleTransactionSaved}
        onConflictRefresh={triggerRefresh}
      />

      {/* Modal WhatsApp 3 Template + Fallback */}
      <WhatsAppMenuModal
        open={Boolean(waModalTx)}
        transaction={waModalTx}
        shopName={shop?.shop_name || "Laundry"}
        initialTemplate={waModalTemplate}
        onClose={() => setWaModalTx(null)}
      />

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
