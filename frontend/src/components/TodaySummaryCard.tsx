"use client";

import { ArrowDownLeft, ArrowRight, ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { formatRupiah } from "@/lib/format";
import type { ReportSummary } from "@/lib/types";

interface TodaySummaryCardProps {
  /** Ringkasan akumulasi keseluruhan semua waktu (default agar tidak reset Rp0 saat ganti hari). */
  allSummary: ReportSummary | null;
  /** Ringkasan khusus hari ini WIB untuk switch cepat kasir. */
  dailySummary: ReportSummary | null;
  loading?: boolean;
}

type CardScope = "all" | "daily";

/**
 * 1 Kartu Ringkas Terpadu (sumber tunggal untuk Mobile Tab 1 & Desktop Left Panel):
 * Default menampilkan Total Laba Bersih Kas Keseluruhan (Semua) dengan tombol switch
 * cepat `Semua | Hari Ini` di pojok kanan atas, split Masuk/Keluar, & pintasan Belum Bayar.
 */
export function TodaySummaryCard({
  allSummary,
  dailySummary,
  loading = false,
}: TodaySummaryCardProps) {
  const [scope, setScope] = useState<CardScope>("all");

  const activeSummary = scope === "all" ? (allSummary ?? dailySummary) : dailySummary;
  const laba = activeSummary?.laba_bersih_kas ?? 0;
  const masuk = activeSummary?.total_pemasukan_lunas ?? 0;
  const keluar = activeSummary?.total_pengeluaran ?? 0;
  const unpaidCount = (allSummary ?? dailySummary)?.unpaid_count ?? 0;
  const unpaidTotal = (allSummary ?? dailySummary)?.total_piutang_aktif ?? 0;

  return (
    <section
      aria-label={scope === "all" ? "Ringkasan total kas keseluruhan" : "Ringkasan kas hari ini"}
      className="ledger-card overflow-hidden"
    >
      <div className="p-4 sm:p-5">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[11px] font-bold uppercase tracking-wider text-[#525B65]">
            {scope === "all" ? "Total Laba Bersih Kas" : "Laba Bersih Hari Ini"}
          </p>

          <div
            role="tablist"
            aria-label="Pilih cakupan ringkasan kas"
            className="inline-flex shrink-0 rounded-[8px] border border-[#E5E7E2] bg-[#F7F8F6] p-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={scope === "all"}
              onClick={() => setScope("all")}
              className={`min-h-[28px] rounded-[6px] px-2.5 text-[11px] font-semibold transition-colors ${
                scope === "all"
                  ? "bg-[#FFFFFF] text-[#0F766E] shadow-2xs"
                  : "text-[#525B65] hover:text-[#111827]"
              }`}
            >
              Semua
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={scope === "daily"}
              onClick={() => setScope("daily")}
              className={`min-h-[28px] rounded-[6px] px-2.5 text-[11px] font-semibold transition-colors ${
                scope === "daily"
                  ? "bg-[#FFFFFF] text-[#0F766E] shadow-2xs"
                  : "text-[#525B65] hover:text-[#111827]"
              }`}
            >
              Hari Ini
            </button>
          </div>
        </div>

        {loading && !activeSummary ? (
          <div className="mt-2 h-9 w-44 animate-pulse rounded-[8px] bg-[#E5E7E2]/70" />
        ) : (
          <p
            className={`num-tabular mt-1.5 text-3xl font-bold tracking-tight ${
              laba < 0 ? "text-[#BE123C]" : "text-[#111827]"
            }`}
          >
            {formatRupiah(laba)}
          </p>
        )}

        <div className="mt-3.5 grid grid-cols-2 gap-2.5 border-t border-[#E5E7E2] pt-3">
          <div className="min-w-0">
            <div className="flex items-center gap-1 text-[11px] font-semibold text-[#525B65]">
              <ArrowDownLeft className="h-3.5 w-3.5 text-[#15803D]" />
              <span>{scope === "all" ? "Total Masuk Lunas" : "Masuk Lunas"}</span>
            </div>
            <p className="num-tabular mt-0.5 truncate text-sm font-bold text-[#15803D]">
              {loading && !activeSummary ? "—" : formatRupiah(masuk)}
            </p>
          </div>

          <div className="min-w-0 border-l border-[#E5E7E2] pl-2.5">
            <div className="flex items-center gap-1 text-[11px] font-semibold text-[#525B65]">
              <ArrowUpRight className="h-3.5 w-3.5 text-[#BE123C]" />
              <span>{scope === "all" ? "Total Pengeluaran" : "Pengeluaran"}</span>
            </div>
            <p className="num-tabular mt-0.5 truncate text-sm font-bold text-[#334155]">
              {loading && !activeSummary ? "—" : formatRupiah(keluar)}
            </p>
          </div>
        </div>
      </div>

      {/* Bar pintas Belum Bayar -> Tab 2 Tunggakan */}
      <Link
        href="/tunggakan"
        className={`press-feedback flex min-h-[46px] items-center justify-between gap-2 border-t px-4 py-2.5 text-xs font-semibold transition-colors sm:px-5 ${
          unpaidCount > 0
            ? "border-[#FEF3C7] bg-[#FEF3C7]/65 text-[#B45309] hover:bg-[#FEF3C7]"
            : "border-[#E5E7E2] bg-[#F7F8F6] text-[#525B65] hover:text-[#111827]"
        }`}
      >
        <span className="num-tabular truncate">
          {unpaidCount > 0
            ? `${unpaidCount} Belum Bayar · ${formatRupiah(unpaidTotal)}`
            : "Semua tagihan sudah lunas"}
        </span>
        <ArrowRight className="h-4 w-4 shrink-0" />
      </Link>
    </section>
  );
}
