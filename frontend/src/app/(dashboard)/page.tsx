"use client";

import { AlertCircle, Loader2, RefreshCw, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { useDashboard } from "@/components/DashboardProvider";
import { PhotoCaptureButton } from "@/components/PhotoCaptureButton";
import { SplitWords } from "@/components/SplitWords";
import { StaggerList } from "@/components/StaggerList";
import { TodaySummaryCard } from "@/components/TodaySummaryCard";
import { TransactionCard } from "@/components/TransactionCard";
import { VoiceRecorderButton } from "@/components/VoiceRecorderButton";
import { ApiError, listTransactions } from "@/lib/api-client";
import { todayWIBISO } from "@/lib/format";
import type { Transaction } from "@/lib/types";

export default function CatatPage() {
  const {
    shop,
    allSummary,
    dailySummary,
    loadingSummary,
    refreshVersion,
    triggerRefresh,
    extracting,
    extractCooldownSeconds,
    captureError,
    clearCaptureError,
    handleAudioRecorded,
    openCameraModal,
    cancelExtraction,
    setCaptureErrorMessage,
    openWhatsAppModal,
  } = useDashboard();

  const [mobileRecording, setMobileRecording] = useState(false);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [scope, setScope] = useState<"today" | "recent">("today");
  const captureDisabled = Boolean(extracting) || extractCooldownSeconds > 0;

  const loadFeed = useCallback(async (currentScope: "today" | "recent", signal?: AbortSignal) => {
    setLoadingList(true);
    setListError(null);
    try {
      const res = await listTransactions(
        currentScope === "today" ? { date_wib: todayWIBISO(), limit: 50 } : { limit: 30 },
        signal,
      );
      if (signal?.aborted) return;
      setTransactions(res.items);
    } catch (err: unknown) {
      if (signal?.aborted || (err instanceof DOMException && err.name === "AbortError")) return;
      setListError(
        err instanceof ApiError ? err.message : "Gagal memuat daftar catatan transaksi.",
      );
    } finally {
      if (!signal?.aborted) {
        setLoadingList(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!shop) return;
    const controller = new AbortController();
    void loadFeed(scope, controller.signal);
    return () => controller.abort();
  }, [shop, loadFeed, scope, refreshVersion]);

  // triggerRefresh() sudah memperbarui dailySummary dan refreshVersion -> memicu loadFeed sekali.
  const handleManualRefresh = () => {
    triggerRefresh();
  };

  return (
    <div className="space-y-4">
      {/* Kartu Ringkas Terpadu — tampil di Mobile & Tablet (di Desktop pindah ke Panel Kiri 380px) */}
      <div className="lg:hidden">
        <TodaySummaryCard
          allSummary={allSummary}
          dailySummary={dailySummary}
          loading={loadingSummary}
        />
      </div>

      {/* Header Daftar Transaksi */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <div>
          <SplitWords
            as="h1"
            immediate
            text={scope === "today" ? "Catatan Hari Ini" : "Catatan Terbaru"}
            className="text-base font-bold tracking-tight text-[#111827] sm:text-lg"
          />
          <p className="num-tabular text-xs text-[#525B65]">
            {loadingList ? "Memuat catatan..." : `${transactions.length} transaksi tercatat`}
          </p>
        </div>

        <div className="flex items-center gap-1.5">
          <div className="inline-flex rounded-[10px] border border-[#E5E7E2] bg-[#FFFFFF] p-0.5">
            <button
              type="button"
              onClick={() => setScope("today")}
              className={`min-h-[36px] rounded-[8px] px-2.5 text-xs font-semibold ${
                scope === "today" ? "bg-[#F0FDFA] text-[#0F766E]" : "text-[#525B65]"
              }`}
            >
              Hari Ini
            </button>
            <button
              type="button"
              onClick={() => setScope("recent")}
              className={`min-h-[36px] rounded-[8px] px-2.5 text-xs font-semibold ${
                scope === "recent" ? "bg-[#F0FDFA] text-[#0F766E]" : "text-[#525B65]"
              }`}
            >
              Semua Terbaru
            </button>
          </div>

          <button
            type="button"
            onClick={handleManualRefresh}
            aria-label="Muat ulang daftar transaksi"
            className="press-feedback flex h-10 w-10 items-center justify-center rounded-[10px] border border-[#E5E7E2] bg-[#FFFFFF] text-[#525B65] hover:text-[#0F766E]"
          >
            <RefreshCw className={`h-4 w-4 ${loadingList ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* Error daftar */}
      {listError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-[12px] border border-[#FEE2E2] bg-[#FEE2E2]/70 p-3 text-xs text-[#B91C1C]"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{listError}</span>
        </div>
      )}

      {/* Feed Buku Kas */}
      {loadingList && transactions.length === 0 ? (
        <div className="space-y-2.5">
          {[0, 1, 2].map((idx) => (
            <div
              key={idx}
              className="ledger-card h-[92px] animate-pulse bg-[#FFFFFF] p-4"
            />
          ))}
        </div>
      ) : transactions.length === 0 ? (
        <div className="ledger-card p-5 text-center">
          <p className="text-sm font-semibold text-[#111827]">
            {scope === "today"
              ? "Belum ada catatan transaksi hari ini."
              : "Belum ada transaksi tercatat."}
          </p>
          <p className="mt-1 text-xs leading-relaxed text-[#525B65]">
            Tekan <strong className="text-[#0F766E]">Rekam Suara</strong> atau{" "}
            <strong className="text-[#111827]">Foto Nota</strong> untuk mulai mencatat pesanan,
            bukti QRIS, atau belanja bahan.
          </p>
        </div>
      ) : (
        <StaggerList animateKey={scope} className="space-y-2.5">
          {transactions.map((tx) => (
            <TransactionCard
              key={tx.id}
              transaction={tx}
              shopName={shop?.shop_name || "Laundry"}
              onOpenWhatsApp={openWhatsAppModal}
            />
          ))}
        </StaggerList>
      )}

      {/* Sticky Action Dock Mobile & Tablet — tepat di atas Bottom Navigation Bar */}
      <div
        className="fixed inset-x-0 z-20 border-t border-[#E5E7E2] bg-[#FFFFFF] px-3 py-2.5 shadow-[0_-4px_16px_-8px_rgba(17,24,39,0.08)] lg:hidden"
        style={{ bottom: "calc(64px + env(safe-area-inset-bottom, 0px))" }}
      >
        <div className="mx-auto max-w-2xl space-y-2">
          {/* Progres AI Transparan Mobile + Tombol Batal */}
          {extracting && (
            <div
              role="status"
              aria-live="polite"
              className="flex items-center justify-between gap-2 rounded-[10px] border border-[#0F766E]/25 bg-[#F0FDFA] px-3 py-2 text-xs font-semibold text-[#0F766E]"
            >
              <div className="flex min-w-0 items-center gap-2">
                <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                <span className="truncate">{extracting.stepLabel}</span>
              </div>
              <button
                type="button"
                onClick={cancelExtraction}
                className="shrink-0 rounded-[8px] px-2 py-1 text-[11px] font-bold text-[#525B65] hover:bg-[#0F766E]/10 hover:text-[#111827]"
              >
                Batal
              </button>
            </div>
          )}

          {/* Error Capture Mobile */}
          {captureError && (
            <div
              role="alert"
              className="flex items-start justify-between gap-2 rounded-[10px] border border-[#FEE2E2] bg-[#FEE2E2]/80 px-3 py-2 text-xs text-[#B91C1C]"
            >
              <span className="leading-snug">
                {captureError}
                {extractCooldownSeconds > 0 ? ` (${extractCooldownSeconds} dtk)` : ""}
              </span>
              <button
                type="button"
                onClick={clearCaptureError}
                aria-label="Tutup pesan error"
                className="shrink-0 rounded p-0.5"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Bar tombol 56px: posisi DOM VoiceRecorderButton tetap stabil agar tidak unmount saat mulai merekam */}
          <div className="grid grid-cols-12 gap-2">
            <div className={mobileRecording ? "col-span-12" : "col-span-7"}>
              <VoiceRecorderButton
                disabled={captureDisabled}
                onRecordingChange={setMobileRecording}
                onAudioReady={handleAudioRecorded}
                onError={setCaptureErrorMessage}
              />
            </div>
            {!mobileRecording && (
              <div className="col-span-5">
                <PhotoCaptureButton
                  disabled={captureDisabled}
                  label="Foto Nota"
                  onOpenCamera={openCameraModal}
                />
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
