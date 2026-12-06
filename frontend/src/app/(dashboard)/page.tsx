"use client";

import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { AlertCircle, Camera, Loader2, RefreshCw, Search, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";

import { useDashboard } from "@/components/DashboardProvider";
import { PhotoCaptureButton } from "@/components/PhotoCaptureButton";
import { QuickCaptureCard } from "@/components/QuickCaptureCard";
import { SplitWords } from "@/components/SplitWords";
import { StaggerList } from "@/components/StaggerList";
import { TodaySummaryCard } from "@/components/TodaySummaryCard";
import { TransactionCard } from "@/components/TransactionCard";
import { VoiceRecorderButton } from "@/components/VoiceRecorderButton";
import { ApiError, listTransactions, type ListTransactionsParams } from "@/lib/api-client";
import { todayWIBISO } from "@/lib/format";
import { CONTENT_TRANSITION, SPRING_TAB } from "@/lib/motion-presets";
import type { Transaction } from "@/lib/types";
import { getCachedView, setCachedView } from "@/lib/view-cache";

gsap.registerPlugin(ScrollTrigger);

type FeedScope = "today" | "recent" | "with_proof";
const PAGE_SIZE = 50;

interface CachedFeed {
  items: Transaction[];
  hasMore: boolean;
}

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

  const [scope, setScope] = useState<FeedScope>("today");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");

  const activeFeedKey = `${scope}:${debouncedSearch}`;
  const initialCachedFeed = getCachedView<CachedFeed>(shop?.id, `feed:${activeFeedKey}`);

  const [mobileRecording, setMobileRecording] = useState(false);
  const [transactions, setTransactions] = useState<Transaction[]>(
    () => initialCachedFeed?.items ?? [],
  );
  const [hasMore, setHasMore] = useState<boolean>(() => initialCachedFeed?.hasMore ?? false);
  const [resolvedFeedKey, setResolvedFeedKey] = useState<string>(() =>
    initialCachedFeed ? activeFeedKey : "",
  );
  const resolvedFeedKeyRef = useRef<string>(initialCachedFeed ? activeFeedKey : "");
  const [skipNextListAnim, setSkipNextListAnim] = useState<boolean>(() =>
    Boolean(initialCachedFeed),
  );
  const [loadingList, setLoadingList] = useState<boolean>(() => initialCachedFeed === null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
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
    async (
      currentScope: FeedScope,
      currentSearch: string,
      shopId: string,
      signal?: AbortSignal,
    ) => {
      const targetKey = `${currentScope}:${currentSearch}`;
      const cached = getCachedView<CachedFeed>(shopId, `feed:${targetKey}`);
      if (cached) {
        const shouldSkip =
          resolvedFeedKeyRef.current === targetKey || resolvedFeedKeyRef.current === "";
        resolvedFeedKeyRef.current = targetKey;
        setTransactions(cached.items);
        setHasMore(cached.hasMore);
        setSkipNextListAnim(shouldSkip);
        setResolvedFeedKey(targetKey);
      }

      setLoadingList(true);
      setListError(null);
      try {
        const res = await listTransactions(buildQueryParams(currentScope, currentSearch, 0), signal);
        if (signal?.aborted) return;
        const nextHasMore = res.items.length >= PAGE_SIZE;
        const shouldSkip = resolvedFeedKeyRef.current === targetKey;
        resolvedFeedKeyRef.current = targetKey;
        setTransactions(res.items);
        setHasMore(nextHasMore);
        setCachedView<CachedFeed>(shopId, `feed:${targetKey}`, {
          items: res.items,
          hasMore: nextHasMore,
        });
        setSkipNextListAnim(shouldSkip);
        setResolvedFeedKey(targetKey);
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
    void loadFeed(scope, debouncedSearch, shop.id, controller.signal);
    return () => controller.abort();
  }, [shop, loadFeed, scope, debouncedSearch, refreshVersion]);

  useEffect(() => {
    if (!lastPatchedTransaction) return;
    setTransactions((prev) =>
      prev.map((tx) => (tx.id === lastPatchedTransaction.id ? lastPatchedTransaction : tx)),
    );
  }, [lastPatchedTransaction]);

  // Sinkronkan ScrollTrigger setelah animasi kartu selesai (debounced agar tidak memicu reflow mid-frame).
  useEffect(() => {
    const timerId = window.setTimeout(() => {
      ScrollTrigger.refresh();
    }, 260);
    return () => window.clearTimeout(timerId);
  }, [resolvedFeedKey, transactions.length, loadingList]);

  const handleLoadMore = async () => {
    if (loadingMore || !hasMore || !shop) return;
    setLoadingMore(true);
    setListError(null);
    try {
      const res = await listTransactions(
        buildQueryParams(scope, debouncedSearch, transactions.length),
      );
      const nextHasMore = res.items.length >= PAGE_SIZE;
      setTransactions((prev) => {
        const seen = new Set(prev.map((item) => item.id));
        const nextItems = res.items.filter((item) => !seen.has(item.id));
        const merged = [...prev, ...nextItems];
        setCachedView<CachedFeed>(shop.id, `feed:${activeFeedKey}`, {
          items: merged,
          hasMore: nextHasMore,
        });
        return merged;
      });
      setHasMore(nextHasMore);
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
    <div className="flex flex-1 flex-col gap-4 lg:gap-5">
      {/* Mobile (<768px): 1 kolom Ringkasan Kas | Tablet (768px–1023px): Grid 2 kolom Ringkasan + Catat Cepat */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 md:items-stretch lg:hidden">
        <TodaySummaryCard
          allSummary={allSummary}
          dailySummary={dailySummary}
          loading={loadingSummary}
          className="h-full"
        />
        <QuickCaptureCard className="hidden h-full md:flex" />
      </div>

      {/* Panel Permukaan Utama Kolom Kanan: tinggi seimbang penuh dengan kolom kiri di Desktop (tanpa backdrop-filter agar modal fixed di dalamnya tidak terjebak) */}
      <section
        aria-label="Daftar catatan transaksi"
        className="flex flex-1 flex-col rounded-2xl border border-[#FFFFFF]/90 bg-[#FFFFFF]/88 p-4 shadow-[0_8px_28px_-14px_rgba(15,118,110,0.14),0_1px_3px_rgba(17,24,39,0.04)] ring-1 ring-[#E5E7E2]/85 sm:p-5 lg:min-h-[calc(100dvh-7.5rem)] lg:p-6"
      >
        {/* Header & Toolbar Anti-Overflow */}
        <div className="space-y-3 border-b border-[#E5E7E2]/80 pb-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <SplitWords
                as="h1"
                immediate
                text={headingText}
                className="text-base font-bold tracking-tight text-[#111827] sm:text-lg"
              />
              <p className="num-tabular mt-0.5 text-xs text-[#525B65]">
                {loadingList
                  ? "Memuat catatan..."
                  : debouncedSearch
                    ? `${transactions.length} transaksi cocok untuk "${debouncedSearch}"`
                    : scope === "with_proof"
                      ? `${transactions.length} transaksi memiliki bukti foto tersimpan`
                      : `${transactions.length} transaksi tercatat`}
              </p>
            </div>

            <div className="flex max-w-full flex-wrap items-center gap-2">
              <div
                role="tablist"
                aria-label="Filter riwayat catatan"
                className="glassy-tab-track inline-flex max-w-full rounded-full p-1"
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
                      className={`press-feedback relative inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold transition-colors duration-200 sm:px-3.5 ${
                        active ? "text-[#0F766E]" : "text-[#525B65] hover:text-[#111827]"
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId="catat-scope-pill"
                          transition={SPRING_TAB}
                          aria-hidden="true"
                          className="glassy-tab-active-teal absolute inset-0 rounded-full"
                        />
                      )}
                      {opt.icon && (
                        <Camera
                          className={`relative z-10 h-3.5 w-3.5 transition-colors duration-200 ${
                            active ? "text-[#0F766E]" : "text-[#525B65]"
                          }`}
                        />
                      )}
                      <span className="relative z-10 whitespace-nowrap">{opt.label}</span>
                      <span
                        aria-hidden="true"
                        className={`pointer-events-none absolute bottom-[3px] left-1/2 z-10 h-[2.5px] w-5 -translate-x-1/2 rounded-full bg-[#14B8A6] shadow-[0_0_7px_rgba(20,184,166,0.9)] transition-all duration-200 ${
                          active ? "scale-x-100 opacity-100" : "scale-x-0 opacity-0"
                        }`}
                      />
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={handleManualRefresh}
                aria-label="Muat ulang daftar transaksi"
                className="glassy-pill group press-feedback flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full text-[#525B65] hover:text-[#0F766E]"
              >
                <RefreshCw
                  className={`h-4 w-4 transition-transform duration-300 ${
                    loadingList ? "animate-spin text-[#0F766E]" : "group-hover:rotate-45"
                  }`}
                />
              </button>
            </div>
          </div>

          {/* Kolom Pencarian Admin: cari pelanggan, #CR-001, no. WA, atau catatan untuk menemukan bukti foto */}
          <div className="relative">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-4 h-4 w-4 -translate-y-1/2 text-[#525B65]"
            />
            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              maxLength={100}
              placeholder="Cari nama pelanggan, #CR-001, no. WA, atau struk..."
              aria-label="Cari transaksi dan arsip bukti foto"
              className="glassy-search-input min-h-[44px] w-full rounded-full pr-10 pl-10.5 text-xs text-[#111827] placeholder:text-[#525B65]/80 sm:text-sm"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => setSearchInput("")}
                aria-label="Hapus kata pencarian"
                className="absolute top-1/2 right-2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-[#525B65] hover:bg-[#0F766E]/10 hover:text-[#111827]"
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
            className="mt-4 flex items-start gap-2 rounded-[12px] border border-[#FEE2E2] bg-[#FEE2E2]/70 p-3 text-xs text-[#B91C1C]"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{listError}</span>
          </div>
        )}

        {/* Area Feed Buku Kas — mengisi penuh ruang panel kanan dengan transisi halus anti-flicker */}
        <div className="relative mt-4 flex flex-1 flex-col">
          {loadingList && resolvedFeedKey !== "" && (
            <div aria-hidden="true" className="ledger-refresh-bar mb-3" />
          )}

          {loadingList && resolvedFeedKey === "" ? (
            <div className="space-y-3">
              {[0, 1, 2].map((idx) => (
                <div
                  key={idx}
                  className="h-[96px] animate-pulse rounded-[14px] border border-[#E5E7E2] bg-[#F7F8F6]/80 p-4"
                />
              ))}
            </div>
          ) : transactions.length === 0 ? (
            <div
              className={`flex flex-1 flex-col items-center justify-center rounded-[14px] border border-dashed border-[#E5E7E2] bg-[#F7F8F6]/60 px-6 py-12 text-center transition-opacity duration-200 ${
                loadingList && resolvedFeedKey !== activeFeedKey ? "opacity-60" : "opacity-100"
              }`}
            >
              <p className="text-sm font-semibold text-[#111827] sm:text-[15px]">
                {debouncedSearch
                  ? `Tidak ditemukan transaksi untuk "${debouncedSearch}".`
                  : scope === "today"
                    ? "Belum ada catatan transaksi hari ini."
                    : scope === "with_proof"
                      ? "Belum ada transaksi dengan bukti foto tersimpan."
                      : "Belum ada transaksi tercatat."}
              </p>
              <p className="mt-1.5 max-w-md text-xs leading-relaxed text-[#525B65] sm:text-[13px]">
                {debouncedSearch ? (
                  "Coba gunakan nama pelanggan, kode nota seperti #CR-001, atau 4 digit terakhir nomor WA."
                ) : scope === "with_proof" ? (
                  "Setiap foto nota, struk belanja, atau bukti QRIS yang diambil akan otomatis tersimpan dan tampil di sini."
                ) : (
                  <>
                    Tekan <strong className="text-[#0F766E]">Rekam Suara</strong> atau{" "}
                    <strong className="text-[#111827]">Foto Nota</strong> untuk mulai mencatat
                    pesanan, bukti QRIS, atau belanja bahan.
                  </>
                )}
              </p>
            </div>
          ) : (
            <div
              className={`space-y-3 transition-opacity duration-200 ${
                loadingList && resolvedFeedKey !== activeFeedKey ? "opacity-60" : "opacity-100"
              }`}
            >
              <StaggerList
                animateKey={resolvedFeedKey || activeFeedKey}
                skipInitialAnimation={skipNextListAnim}
                className="space-y-3"
              >
                {transactions.map((tx, idx) => (
                  <TransactionCard
                    key={tx.id}
                    index={idx}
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
                  className="press-feedback inline-flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 rounded-[12px] border border-[#E5E7E2] bg-[#FFFFFF] px-4 text-xs font-semibold text-[#0F766E] hover:border-[#0F766E]/40 hover:bg-[#F0FDFA] disabled:opacity-55"
                >
                  {loadingMore && <Loader2 className="h-4 w-4 animate-spin" />}
                  <span>
                    {loadingMore ? "Memuat transaksi lama..." : "Muat Transaksi Lebih Lama"}
                  </span>
                </button>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Sticky Action Dock Mobile (<768px) — mengapung selaras di atas Glassy Bottom Nav untuk jangkauan 1 tangan */}
      <div
        className="pointer-events-none fixed inset-x-0 z-20 px-3 md:hidden"
        style={{ bottom: "calc(84px + env(safe-area-inset-bottom, 0px))" }}
      >
        <div className="pointer-events-auto mx-auto max-w-lg space-y-2 rounded-[18px] border border-[#E5E7E2]/90 bg-[#FFFFFF]/92 p-2 shadow-[0_12px_28px_-14px_rgba(17,24,39,0.22)] backdrop-blur-md">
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
