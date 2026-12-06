"use client";

import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import {
  AlertCircle,
  Calendar,
  ChevronLeft,
  ChevronRight,
  FileSpreadsheet,
  Loader2,
  LogOut,
  RefreshCw,
  Store,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useState } from "react";

import { DailyCloseCard } from "@/components/DailyCloseCard";
import { useDashboard } from "@/components/DashboardProvider";
import { PriceCatalogManager } from "@/components/PriceCatalogManager";
import { SplitWords } from "@/components/SplitWords";
import { ApiError, downloadReportExcel, getReportSummary } from "@/lib/api-client";
import { currentMonthWIB, formatYearMonthLabel, shiftYearMonth } from "@/lib/format";
import { CONTENT_TRANSITION, EXPAND_TRANSITION, SPRING_TAB } from "@/lib/motion-presets";
import type { ReportPeriod, ReportSummary } from "@/lib/types";
import { getCachedView, setCachedView } from "@/lib/view-cache";

gsap.registerPlugin(ScrollTrigger);

type LaporanTab = "tutup_kas" | "daftar_harga";
type LaporanPeriod = Exclude<ReportPeriod, "all">;

const PERIOD_OPTIONS: Array<{ id: LaporanPeriod; label: string }> = [
  { id: "daily", label: "Hari Ini" },
  { id: "weekly", label: "7 Hari" },
  { id: "monthly", label: "Bulanan" },
];

export default function LaporanPage() {
  const {
    shop,
    userEmail,
    dailySummary,
    loadingSummary,
    refreshVersion,
    triggerRefresh,
    showSmartToast,
    logout,
  } = useDashboard();

  const currentMonth = currentMonthWIB();
  const previousMonth = shiftYearMonth(currentMonth, -1);

  const [tab, setTab] = useState<LaporanTab>("tutup_kas");
  const [period, setPeriod] = useState<LaporanPeriod>("daily");
  const [selectedMonth, setSelectedMonth] = useState<string>(currentMonth);
  const [remoteSummaries, setRemoteSummaries] = useState<Record<string, ReportSummary>>({});
  const [lastDisplayedSummary, setLastDisplayedSummary] = useState<ReportSummary | null>(
    () => dailySummary,
  );
  const [loadingRemote, setLoadingRemote] = useState(false);
  const [downloadingExcel, setDownloadingExcel] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const remoteCacheKey = period === "monthly" ? `monthly:${selectedMonth}` : "weekly";

  const loadRemoteSummary = useCallback(
    async (
      selectedPeriod: Exclude<LaporanPeriod, "daily">,
      targetMonth: string | undefined,
      cacheKey: string,
      shopId: string,
      signal?: AbortSignal,
    ) => {
      const cached = getCachedView<ReportSummary>(shopId, `report:${cacheKey}`);
      if (cached) {
        setRemoteSummaries((prev) => (prev[cacheKey] ? prev : { ...prev, [cacheKey]: cached }));
      }
      setLoadingRemote(true);
      setError(null);
      try {
        const data = await getReportSummary(selectedPeriod, signal, targetMonth);
        if (signal?.aborted) return;
        setCachedView(shopId, `report:${cacheKey}`, data);
        setRemoteSummaries((prev) => ({ ...prev, [cacheKey]: data }));
      } catch (err: unknown) {
        if (signal?.aborted || (err instanceof DOMException && err.name === "AbortError")) return;
        setError(err instanceof ApiError ? err.message : "Gagal memuat laporan Tutup Kas.");
      } finally {
        if (!signal?.aborted) {
          setLoadingRemote(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    if (!shop || tab !== "tutup_kas" || period === "daily") return;
    const controller = new AbortController();
    void loadRemoteSummary(
      period,
      period === "monthly" ? selectedMonth : undefined,
      remoteCacheKey,
      shop.id,
      controller.signal,
    );
    return () => controller.abort();
  }, [shop, tab, period, selectedMonth, remoteCacheKey, loadRemoteSummary, refreshVersion]);

  useEffect(() => {
    const timerId = window.setTimeout(() => {
      ScrollTrigger.refresh();
    }, 260);
    return () => window.clearTimeout(timerId);
  }, [tab, period, selectedMonth]);

  // Untuk periode harian, pakai langsung dailySummary dari DashboardProvider (tanpa double-fetch).
  const activeSummary =
    period === "daily"
      ? dailySummary
      : (remoteSummaries[remoteCacheKey] ??
        getCachedView<ReportSummary>(shop?.id, `report:${remoteCacheKey}`));

  useEffect(() => {
    if (activeSummary) {
      setLastDisplayedSummary(activeSummary);
    }
  }, [activeSummary]);

  const summary = activeSummary ?? lastDisplayedSummary;
  const loading = period === "daily" ? loadingSummary : loadingRemote;
  const isSwitchingPeriod = loading && !activeSummary && Boolean(lastDisplayedSummary);

  const isCurrentMonth = selectedMonth === currentMonth;
  const isPreviousMonth = selectedMonth === previousMonth;

  const handleRefreshSummary = () => {
    setError(null);
    triggerRefresh();
  };

  const handleDownloadExcel = async () => {
    if (downloadingExcel) return;
    setDownloadingExcel(true);
    setError(null);
    try {
      const targetMonth = period === "monthly" ? selectedMonth : undefined;
      const { blob, filename } = await downloadReportExcel(period, targetMonth);
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
      showSmartToast({ message: `Excel diunduh · ${filename}` });
    } catch (err: unknown) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Gagal mengunduh file Excel laporan. Silakan coba lagi.",
      );
    } finally {
      setDownloadingExcel(false);
    }
  };

  return (
    <section
      aria-label="Laporan tutup kas dan daftar harga"
      className="flex flex-1 flex-col rounded-2xl border border-[#E5E7E2] bg-[#FFFFFF] p-4 shadow-[0_1px_2px_rgba(17,24,39,0.03)] sm:p-5 lg:min-h-[calc(100dvh-7.5rem)] lg:p-6"
    >
      <div className="space-y-4 border-b border-[#E5E7E2]/80 pb-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <SplitWords
              as="h1"
              immediate
              text={tab === "tutup_kas" ? "Tutup Kas & Rekap" : "Daftar Harga Toko"}
              className="text-lg font-bold tracking-tight text-[#111827] sm:text-xl"
            />
            <p className="mt-0.5 text-xs text-[#525B65]">
              {tab === "tutup_kas"
                ? "Cocokkan uang fisik di laci tunai dengan mutasi QRIS & transfer."
                : `Kelola tarif tetap, rentang harga, dan singkatan lokal ${shop?.shop_name || "toko Anda"}.`}
            </p>
          </div>

          {tab === "tutup_kas" && (
            <button
              type="button"
              onClick={handleRefreshSummary}
              aria-label="Muat ulang laporan Tutup Kas"
              className="press-feedback flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-[12px] border border-[#E5E7E2] bg-[#FFFFFF] text-[#525B65] hover:border-[#0F766E]/35 hover:text-[#0F766E]"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            </button>
          )}
        </div>

        {/* Segmented Switch Besar: Tutup Kas | Daftar Harga (geser halus layoutId) */}
        <div
          role="tablist"
          aria-label="Pilih Tutup Kas atau Daftar Harga"
          className="grid grid-cols-2 rounded-[14px] border border-[#E5E7E2] bg-[#F7F8F6] p-1"
        >
          {(
            [
              { id: "tutup_kas", label: "Tutup Kas" },
              { id: "daftar_harga", label: "Daftar Harga" },
            ] as const
          ).map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(item.id)}
                className={`relative min-h-[46px] cursor-pointer rounded-[10px] text-sm font-bold transition-colors ${
                  active ? "text-[#FFFFFF]" : "text-[#525B65] hover:text-[#111827]"
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="laporan-main-tab"
                    transition={SPRING_TAB}
                    aria-hidden="true"
                    className="absolute inset-0 rounded-[10px] bg-[#0F766E]"
                  />
                )}
                <span className="relative z-10">{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="mt-4 flex flex-1 flex-col">
      <AnimatePresence mode="wait" initial={false}>
      {tab === "tutup_kas" ? (
        <motion.div
          key="tab-tutup-kas"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={CONTENT_TRANSITION}
          className="space-y-4"
        >
          {/* Pemilih Periode: Hari Ini | 7 Hari | Bulanan + Tombol Unduh Excel */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              role="tablist"
              aria-label="Pilih periode rekap Tutup Kas"
              className="flex flex-wrap items-center gap-2"
            >
              {PERIOD_OPTIONS.map((opt) => {
                const active = period === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      setError(null);
                      setPeriod(opt.id);
                    }}
                    className={`press-feedback relative min-h-[44px] rounded-full border px-4 text-xs font-bold transition-colors ${
                      active
                        ? "border-transparent text-[#0F766E]"
                        : "border-[#E5E7E2] bg-[#FFFFFF] text-[#525B65] hover:border-[#0F766E]/40 hover:text-[#111827]"
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="laporan-period-pill"
                        transition={SPRING_TAB}
                        aria-hidden="true"
                        className="absolute inset-0 rounded-full border border-[#0F766E] bg-[#F0FDFA]"
                      />
                    )}
                    <span className="relative z-10">{opt.label}</span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              disabled={downloadingExcel || (loading && !summary)}
              onClick={handleDownloadExcel}
              className="press-feedback inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-[12px] border border-[#0F766E] bg-[#FFFFFF] px-3.5 text-xs font-bold text-[#0F766E] transition-colors hover:bg-[#0F766E] hover:text-[#FFFFFF] disabled:cursor-not-allowed disabled:opacity-55"
            >
              {downloadingExcel ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <FileSpreadsheet className="h-4 w-4" />
              )}
              <span>{downloadingExcel ? "Menyiapkan..." : "Unduh Excel"}</span>
            </button>
          </div>

          {/* Navigasi Bulan (khusus mode Bulanan: Bulan Ini, Bulan Kemarin, & bulan-bulan sebelumnya) */}
          <AnimatePresence initial={false}>
          {period === "monthly" && (
            <motion.div
              key="month-nav"
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              transition={EXPAND_TRANSITION}
              className="space-y-2 overflow-hidden"
            >
              <div className="flex items-center justify-between gap-2 rounded-[14px] border border-[#E5E7E2] bg-[#FFFFFF] p-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setSelectedMonth((prev) => shiftYearMonth(prev, -1));
                  }}
                  aria-label="Bulan sebelumnya"
                  className="press-feedback flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] border border-[#E5E7E2] bg-[#FFFFFF] text-[#111827] hover:border-[#0F766E]/40 hover:bg-[#F0FDFA] hover:text-[#0F766E]"
                >
                  <ChevronLeft className="h-5 w-5" />
                </button>

                <div className="flex min-w-0 flex-wrap items-center justify-center gap-1.5 px-2 text-center">
                  <Calendar className="h-4 w-4 shrink-0 text-[#0F766E]" />
                  <span className="text-sm font-bold text-[#111827]">
                    {formatYearMonthLabel(selectedMonth)}
                  </span>
                  {isCurrentMonth && (
                    <span className="rounded-full bg-[#F0FDFA] px-2 py-0.5 text-[11px] font-semibold text-[#0F766E]">
                      Bulan Ini
                    </span>
                  )}
                  {isPreviousMonth && (
                    <span className="rounded-full bg-[#F7F8F6] px-2 py-0.5 text-[11px] font-semibold text-[#525B65]">
                      Bulan Kemarin
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  disabled={isCurrentMonth}
                  onClick={() => {
                    setError(null);
                    setSelectedMonth((prev) => {
                      const next = shiftYearMonth(prev, 1);
                      return next > currentMonth ? currentMonth : next;
                    });
                  }}
                  aria-label="Bulan berikutnya"
                  className="press-feedback flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] border border-[#E5E7E2] bg-[#FFFFFF] text-[#111827] hover:border-[#0F766E]/40 hover:bg-[#F0FDFA] hover:text-[#0F766E] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <ChevronRight className="h-5 w-5" />
                </button>
              </div>

              {/* Pintasan 1-ketuk antara Bulan Ini & Bulan Kemarin */}
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setSelectedMonth(currentMonth);
                  }}
                  className={`press-feedback min-h-[36px] rounded-[10px] border px-3 text-[11px] font-semibold transition-colors ${
                    isCurrentMonth
                      ? "border-[#0F766E]/40 bg-[#F0FDFA] text-[#0F766E]"
                      : "border-[#E5E7E2] bg-[#FFFFFF] text-[#525B65] hover:text-[#111827]"
                  }`}
                >
                  Bulan Ini ({formatYearMonthLabel(currentMonth)})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setSelectedMonth(previousMonth);
                  }}
                  className={`press-feedback min-h-[36px] rounded-[10px] border px-3 text-[11px] font-semibold transition-colors ${
                    isPreviousMonth
                      ? "border-[#0F766E]/40 bg-[#F0FDFA] text-[#0F766E]"
                      : "border-[#E5E7E2] bg-[#FFFFFF] text-[#525B65] hover:text-[#111827]"
                  }`}
                >
                  Bulan Kemarin ({formatYearMonthLabel(previousMonth)})
                </button>
              </div>
            </motion.div>
          )}
          </AnimatePresence>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-[12px] border border-[#FEE2E2] bg-[#FEE2E2]/70 p-3 text-xs text-[#B91C1C]"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {loading && summary && <div aria-hidden="true" className="ledger-refresh-bar" />}

          {loading && !summary ? (
            <div className="ledger-card h-[340px] animate-pulse bg-[#FFFFFF] p-5" />
          ) : summary ? (
            <div
              className={`transition-opacity duration-200 ${
                isSwitchingPeriod ? "opacity-65" : "opacity-100"
              }`}
            >
              <DailyCloseCard summary={summary} shopName={shop?.shop_name || "Laundry"} />
            </div>
          ) : null}

          {/* Kartu Profil Akun Toko & Tombol Keluar (mudah diakses di HP maupun Desktop) */}
          <section
            aria-label="Profil akun toko"
            className="ledger-card flex flex-wrap items-center justify-between gap-3 p-4"
          >
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] bg-[#F0FDFA] text-[#0F766E]">
                <Store className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <p className="truncate text-sm font-bold text-[#111827]">
                  {shop?.shop_name || "Toko Laundry"}
                </p>
                <p className="truncate text-xs text-[#525B65]">
                  {userEmail || "Akun terverifikasi"}
                  {shop?.wa_number ? ` · +${shop.wa_number}` : ""}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={logout}
              className="press-feedback inline-flex min-h-[44px] items-center gap-1.5 rounded-[12px] border border-[#E5E7E2] bg-[#FFFFFF] px-3.5 text-xs font-semibold text-[#B91C1C] hover:border-[#B91C1C]/40 hover:bg-[#FEE2E2]/40"
            >
              <LogOut className="h-4 w-4" />
              <span>Keluar Akun</span>
            </button>
          </section>
        </motion.div>
      ) : (
        <motion.div
          key="tab-daftar-harga"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={CONTENT_TRANSITION}
          className="flex flex-1 flex-col"
        >
          <PriceCatalogManager shopId={shop?.id} onCatalogChanged={triggerRefresh} />
        </motion.div>
      )}
      </AnimatePresence>
      </div>
    </section>
  );
}
