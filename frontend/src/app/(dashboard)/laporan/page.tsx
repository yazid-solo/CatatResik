"use client";

import { AlertCircle, LogOut, RefreshCw, Store } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { DailyCloseCard } from "@/components/DailyCloseCard";
import { useDashboard } from "@/components/DashboardProvider";
import { PriceCatalogManager } from "@/components/PriceCatalogManager";
import { SplitWords } from "@/components/SplitWords";
import { ApiError, getReportSummary } from "@/lib/api-client";
import type { ReportPeriod, ReportSummary } from "@/lib/types";

type LaporanTab = "tutup_kas" | "daftar_harga";

export default function LaporanPage() {
  const {
    shop,
    userEmail,
    dailySummary,
    loadingSummary,
    refreshVersion,
    triggerRefresh,
    logout,
  } = useDashboard();

  const [tab, setTab] = useState<LaporanTab>("tutup_kas");
  const [period, setPeriod] = useState<ReportPeriod>("daily");
  const [weeklySummary, setWeeklySummary] = useState<ReportSummary | null>(null);
  const [loadingWeekly, setLoadingWeekly] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadWeeklySummary = useCallback(async (signal?: AbortSignal) => {
    setLoadingWeekly(true);
    setError(null);
    try {
      const data = await getReportSummary("weekly", signal);
      if (signal?.aborted) return;
      setWeeklySummary(data);
    } catch (err: unknown) {
      if (signal?.aborted || (err instanceof DOMException && err.name === "AbortError")) return;
      setError(err instanceof ApiError ? err.message : "Gagal memuat laporan Tutup Kas.");
    } finally {
      if (!signal?.aborted) {
        setLoadingWeekly(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!shop || tab !== "tutup_kas" || period !== "weekly") return;
    const controller = new AbortController();
    void loadWeeklySummary(controller.signal);
    return () => controller.abort();
  }, [shop, tab, period, loadWeeklySummary, refreshVersion]);

  // Untuk periode harian, pakai langsung dailySummary dari DashboardProvider (tanpa double-fetch).
  const summary = period === "daily" ? dailySummary : weeklySummary;
  const loading = period === "daily" ? loadingSummary : loadingWeekly;

  const handleRefreshSummary = () => {
    setError(null);
    triggerRefresh();
  };

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-2">
        <div>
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
            className="press-feedback flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] border border-[#E5E7E2] bg-[#FFFFFF] text-[#525B65] hover:text-[#0F766E]"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          </button>
        )}
      </div>

      {/* Segmented Switch Besar: Tutup Kas | Daftar Harga */}
      <div
        role="tablist"
        aria-label="Pilih Tutup Kas atau Daftar Harga"
        className="grid grid-cols-2 rounded-[14px] border border-[#E5E7E2] bg-[#FFFFFF] p-1"
      >
        <button
          type="button"
          role="tab"
          aria-selected={tab === "tutup_kas"}
          onClick={() => setTab("tutup_kas")}
          className={`min-h-[46px] rounded-[10px] text-sm font-bold transition-colors ${tab === "tutup_kas"
              ? "bg-[#0F766E] text-[#FFFFFF]"
              : "text-[#525B65] hover:text-[#111827]"
            }`}
        >
          Tutup Kas
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "daftar_harga"}
          onClick={() => setTab("daftar_harga")}
          className={`min-h-[46px] rounded-[10px] text-sm font-bold transition-colors ${tab === "daftar_harga"
              ? "bg-[#0F766E] text-[#FFFFFF]"
              : "text-[#525B65] hover:text-[#111827]"
            }`}
        >
          Daftar Harga
        </button>
      </div>

      {tab === "tutup_kas" ? (
        <div className="space-y-4">
          {/* Pemilih Periode: Hari Ini vs 7 Hari */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPeriod("daily")}
              className={`press-feedback min-h-[44px] rounded-full border px-4 text-xs font-bold ${period === "daily"
                  ? "border-[#0F766E] bg-[#F0FDFA] text-[#0F766E]"
                  : "border-[#E5E7E2] bg-[#FFFFFF] text-[#525B65]"
                }`}
            >
              Hari Ini
            </button>
            <button
              type="button"
              onClick={() => setPeriod("weekly")}
              className={`press-feedback min-h-[44px] rounded-full border px-4 text-xs font-bold ${period === "weekly"
                  ? "border-[#0F766E] bg-[#F0FDFA] text-[#0F766E]"
                  : "border-[#E5E7E2] bg-[#FFFFFF] text-[#525B65]"
                }`}
            >
              7 Hari (Mingguan)
            </button>
          </div>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-[12px] border border-[#FEE2E2] bg-[#FEE2E2]/70 p-3 text-xs text-[#B91C1C]"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {loading && !summary ? (
            <div className="ledger-card h-[340px] animate-pulse bg-[#FFFFFF] p-5" />
          ) : summary ? (
            <DailyCloseCard summary={summary} shopName={shop?.shop_name || "Laundry"} />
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
        </div>
      ) : (
        <PriceCatalogManager onCatalogChanged={triggerRefresh} />
      )}
    </div>
  );
}
