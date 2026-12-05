"use client";

import { AlertCircle, Camera, Loader2, RefreshCw, Search, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useState } from "react";

import { useDashboard } from "@/components/DashboardProvider";
import { PhotoCaptureButton } from "@/components/PhotoCaptureButton";
import { SplitWords } from "@/components/SplitWords";
import { StaggerList } from "@/components/StaggerList";
import { TodaySummaryCard } from "@/components/TodaySummaryCard";
import { TransactionCard } from "@/components/TransactionCard";
import { VoiceRecorderButton } from "@/components/VoiceRecorderButton";
import { ApiError, listTransactions, type ListTransactionsParams } from "@/lib/api-client";
import { todayWIBISO } from "@/lib/format";
import { CONTENT_TRANSITION, SPRING_TAB } from "@/lib/motion-presets";
import type { Transaction } from "@/lib/types";

type FeedScope = "today" | "recent" | "with_proof";
const PAGE_SIZE = 50;

export default function CatatPage() {
  const {
    shop,
    allSummary,
    dailySummary,
    loadingSummary,
    refreshVersion,
    lastPatchedTransaction,
    triggerRefresh,
    extracting,
    extractCooldownSeconds,
    captureError,
    hasFailedPhoto,
    attachingProofTxId,
    clearCaptureError,
    openManualSheetWithFailedPhoto,
    handleAudioRecorded,
    openCameraModal,
    openAttachProofCamera,
    cancelExtraction,
    setCaptureErrorMessage,
    openWhatsAppModal,
    updateCustomerWa,
  } = useDashboard();

  const [mobileRecording, setMobileRecording] = useState(false);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [scope, setScope] = useState<FeedScope>("today");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const captureDisabled = Boolean(extracting) || extractCooldownSeconds > 0;

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 280);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const buildQueryParams = useCallback(
    (currentScope: FeedScope, currentSearch: string, offset: number): ListTransactionsParams => {
      const params: ListTransactionsParams = {
        limit: PAGE_SIZE,
        offset,
      };
      if (currentSearch) {
        // Saat admin mencari nama/kode nota, telusuri seluruh riwayat agar bukti lama selalu ditemukan.
        params.search = currentSearch;
        if (currentScope === "with_proof") {
          params.has_proof = true;
        }
        return params;
      }
      if (currentScope === "today") {
        params.date_wib = todayWIBISO();
      } else if (currentScope === "with_proof") {
        params.has_proof = true;
      }
      return params;
    },
    [],
  );

  const loadFeed = useCallback(
    async (currentScope: FeedScope, currentSearch: string, signal?: AbortSignal) => {
      setLoadingList(true);
      setListError(null);
      try {
        const res = await listTransactions(buildQueryParams(currentScope, currentSearch, 0), signal);
        if (signal?.aborted) return;
        setTransactions(res.items);
        setHasMore(res.items.length >= PAGE_SIZE);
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
    },
    [buildQueryParams],
  );

  useEffect(() => {
    if (!shop) return;
    const controller = new AbortController();
    void loadFeed(scope, debouncedSearch, controller.signal);
    return () => controller.abort();
  }, [shop, loadFeed, scope, debouncedSearch, refreshVersion]);

  useEffect(() => {
    if (!lastPatchedTransaction) return;
    setTransactions((prev) =>
      prev.map((tx) => (tx.id === lastPatchedTransaction.id ? lastPatchedTransaction : tx)),
    );
  }, [lastPatchedTransaction]);

  const handleLoadMore = async () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    setListError(null);
    try {
      const res = await listTransactions(
        buildQueryParams(scope, debouncedSearch, transactions.length),
      );
      setTransactions((prev) => {
        const seen = new Set(prev.map((item) => item.id));
        const nextItems = res.items.filter((item) => !seen.has(item.id));
        return [...prev, ...nextItems];
      });
      setHasMore(res.items.length >= PAGE_SIZE);
    } catch (err: unknown) {
      setListError(
        err instanceof ApiError ? err.message : "Gagal memuat transaksi lebih lama.",
      );
    } finally {
      setLoadingMore(false);
    }
  };

  // triggerRefresh() sudah memperbarui dailySummary dan refreshVersion -> memicu loadFeed sekali.
  const handleManualRefresh = () => {
    triggerRefresh();
  };

  const headingText = debouncedSearch
    ? "Hasil Pencarian"
    : scope === "today"
      ? "Catatan Hari Ini"
      : scope === "with_proof"
        ? "Arsip Bukti Foto"
        : "Semua Riwayat";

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
      <div className="space-y-2.5 pt-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <SplitWords
              as="h1"
              immediate
              text={headingText}
              className="text-base font-bold tracking-tight text-[#111827] sm:text-lg"
            />
            <p className="num-tabular text-xs text-[#525B65]">
              {loadingList
                ? "Memuat catatan..."
                : debouncedSearch
                  ? `${transactions.length} transaksi cocok untuk "${debouncedSearch}"`
                  : scope === "with_proof"
                    ? `${transactions.length} transaksi memiliki bukti foto tersimpan`
                    : `${transactions.length} transaksi tercatat`}
            </p>
          </div>

          <div className="flex items-center gap-1.5">
            <div
              role="tablist"
              aria-label="Filter riwayat catatan"
              className="inline-flex rounded-[11px] border border-[#E5E7E2] bg-[#FFFFFF] p-0.5"
            >
              {(
                [
                  { id: "today", label: "Hari Ini", icon: false },
                  { id: "recent", label: "Semua", icon: false },
                  { id: "with_proof", label: "Bukti Foto", icon: true },
                ] as const
              ).map((opt) => {
                const active = scope === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setScope(opt.id)}
                    className={`relative inline-flex min-h-[36px] items-center gap-1 rounded-[8px] px-2.5 text-xs font-semibold transition-colors ${
                      active ? "text-[#0F766E]" : "text-[#525B65] hover:text-[#111827]"
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="catat-scope-pill"
                        transition={SPRING_TAB}
                        aria-hidden="true"
                        className="absolute inset-0 rounded-[8px] bg-[#F0FDFA] ring-1 ring-[#0F766E]/15"
                      />
                    )}
                    {opt.icon && <Camera className="relative z-10 h-3.5 w-3.5" />}
                    <span className="relative z-10">{opt.label}</span>
                  </button>
                );
              })}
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

        {/* Kolom Pencarian Admin: cari pelanggan, #CR-001, no. WA, atau catatan untuk menemukan bukti foto */}
        <div className="relative">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#525B65]"
          />
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            maxLength={100}
            placeholder="Cari nama pelanggan, #CR-001, no. WA, atau struk..."
            aria-label="Cari transaksi dan arsip bukti foto"
            className="min-h-[44px] w-full rounded-[12px] border border-[#E5E7E2] bg-[#FFFFFF] pr-10 pl-9 text-xs text-[#111827] placeholder:text-[#525B65]/80 focus:border-[#0F766E] focus:outline-none sm:text-sm"
          />
          {searchInput && (
            <button
              type="button"
              onClick={() => setSearchInput("")}
              aria-label="Hapus kata pencarian"
              className="absolute top-1/2 right-2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-[8px] text-[#525B65] hover:bg-[#F7F8F6] hover:text-[#111827]"
            >
              <X className="h-4 w-4" />
            </button>
          )}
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
            {debouncedSearch
              ? `Tidak ditemukan transaksi untuk "${debouncedSearch}".`
              : scope === "today"
                ? "Belum ada catatan transaksi hari ini."
                : scope === "with_proof"
                  ? "Belum ada transaksi dengan bukti foto tersimpan."
                  : "Belum ada transaksi tercatat."}
          </p>
          <p className="mt-1 text-xs leading-relaxed text-[#525B65]">
            {debouncedSearch ? (
              "Coba gunakan nama pelanggan, kode nota seperti #CR-001, atau 4 digit terakhir nomor WA."
            ) : scope === "with_proof" ? (
              "Setiap foto nota, struk belanja, atau bukti QRIS yang diambil akan otomatis tersimpan dan tampil di sini."
            ) : (
              <>
                Tekan <strong className="text-[#0F766E]">Rekam Suara</strong> atau{" "}
                <strong className="text-[#111827]">Foto Nota</strong> untuk mulai mencatat pesanan,
                bukti QRIS, atau belanja bahan.
              </>
            )}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          <StaggerList animateKey={`${scope}:${debouncedSearch}`} className="space-y-2.5">
            {transactions.map((tx) => (
              <TransactionCard
                key={tx.id}
                transaction={tx}
                shopName={shop?.shop_name || "Laundry"}
                attachingProof={attachingProofTxId === tx.id}
                onUpdateContact={(target, nextWa) => updateCustomerWa(target.id, nextWa)}
                onAttachProof={openAttachProofCamera}
                onOpenWhatsApp={openWhatsAppModal}
              />
            ))}
          </StaggerList>

          {hasMore && (
            <button
              type="button"
              disabled={loadingMore}
              onClick={handleLoadMore}
              className="press-feedback inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[12px] border border-[#E5E7E2] bg-[#FFFFFF] px-4 text-xs font-semibold text-[#0F766E] hover:border-[#0F766E]/40 hover:bg-[#F0FDFA] disabled:opacity-55"
            >
              {loadingMore && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>{loadingMore ? "Memuat transaksi lama..." : "Muat Transaksi Lebih Lama"}</span>
            </button>
          )}
        </div>
      )}

      {/* Sticky Action Dock Mobile & Tablet — tepat di atas Bottom Navigation Bar */}
      <div
        className="fixed inset-x-0 z-20 border-t border-[#E5E7E2] bg-[#FFFFFF] px-3 py-2.5 shadow-[0_-4px_16px_-8px_rgba(17,24,39,0.08)] lg:hidden"
        style={{ bottom: "calc(64px + env(safe-area-inset-bottom, 0px))" }}
      >
        <div className="mx-auto max-w-2xl space-y-2">
          {/* Progres AI Transparan Mobile + Tombol Batal */}
          <AnimatePresence initial={false}>
            {extracting && (
              <motion.div
                key="mobile-extracting"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 8 }}
                transition={CONTENT_TRANSITION}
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
              </motion.div>
            )}
          </AnimatePresence>

          {/* Error Capture Mobile + Fallback Catat Manual agar Foto Tidak Hilang */}
          <AnimatePresence initial={false}>
            {captureError && (
              <motion.div
                key="mobile-capture-error"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 8 }}
                transition={CONTENT_TRANSITION}
                role="alert"
                className="space-y-2 rounded-[10px] border border-[#FEE2E2] bg-[#FEE2E2]/80 px-3 py-2 text-xs text-[#B91C1C]"
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="leading-snug">
                    {captureError}
                    {extractCooldownSeconds > 0 ? ` (${extractCooldownSeconds} dtk)` : ""}
                  </span>
                  <button
                    type="button"
                    onClick={clearCaptureError}
                    aria-label="Tutup pemberitahuan"
                    className="shrink-0 rounded p-0.5"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                {hasFailedPhoto && (
                  <button
                    type="button"
                    onClick={openManualSheetWithFailedPhoto}
                    className="press-feedback inline-flex min-h-[38px] w-full items-center justify-center rounded-[9px] bg-[#0F766E] px-3 text-xs font-bold text-[#FFFFFF] hover:bg-[#115E59]"
                  >
                    Catat Manual + Simpan Foto Ini
                  </button>
                )}
              </motion.div>
            )}
          </AnimatePresence>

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
