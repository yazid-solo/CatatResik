"use client";

import { ArrowRight, ArrowDownLeft, ArrowUpRight } from "lucide-react";
import Link from "next/link";

import { formatRupiah } from "@/lib/format";
import type { ReportSummary } from "@/lib/types";

interface TodaySummaryCardProps {
  summary: ReportSummary | null;
  loading?: boolean;
}

/**
 * 1 Kartu Ringkas Terpadu Hari Ini (sumber tunggal untuk Mobile Tab 1 & Desktop Left Panel):
 * Laba Bersih Kas, split Masuk / Keluar, dan bar pintas Belum Bayar ke Tab 2.
 */
export function TodaySummaryCard({ summary, loading = false }: TodaySummaryCardProps) {
  const laba = summary?.laba_bersih_kas ?? 0;
  const masuk = summary?.total_pemasukan_lunas ?? 0;
  const keluar = summary?.total_pengeluaran ?? 0;
  const unpaidCount = summary?.unpaid_count ?? 0;
  const unpaidTotal = summary?.total_piutang_aktif ?? 0;

  return (
    <section
      aria-label="Ringkasan kas hari ini"
      className="ledger-card overflow-hidden"
    >
      <div className="p-4 sm:p-5">
        <p className="text-[11px] font-bold uppercase tracking-wider text-[#525B65]">
          Laba Bersih Kas Hari Ini
        </p>

        {loading && !summary ? (
          <div className="mt-2 h-9 w-44 animate-pulse rounded-[8px] bg-[#E5E7E2]/70" />
        ) : (
          <p
            className={`num-tabular mt-1 text-3xl font-bold tracking-tight ${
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
              <span>Masuk Lunas</span>
            </div>
            <p className="num-tabular mt-0.5 truncate text-sm font-bold text-[#15803D]">
              {loading && !summary ? "—" : formatRupiah(masuk)}
            </p>
          </div>

          <div className="min-w-0 border-l border-[#E5E7E2] pl-2.5">
            <div className="flex items-center gap-1 text-[11px] font-semibold text-[#525B65]">
              <ArrowUpRight className="h-3.5 w-3.5 text-[#BE123C]" />
              <span>Pengeluaran</span>
            </div>
            <p className="num-tabular mt-0.5 truncate text-sm font-bold text-[#334155]">
              {loading && !summary ? "—" : formatRupiah(keluar)}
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
