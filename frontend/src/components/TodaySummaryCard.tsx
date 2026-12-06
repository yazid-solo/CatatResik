"use client";

import { ArrowDownLeft, ArrowRight, ArrowUpRight } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { useId, useState } from "react";

import { formatRupiah } from "@/lib/format";
import {
  CONTENT_TRANSITION,
  EASE_OUT_QUART,
  HOVER_LIFT_TRANSITION,
  SPRING_TAB,
  useFinePointer,
} from "@/lib/motion-presets";
import type { ReportSummary } from "@/lib/types";

interface TodaySummaryCardProps {
  /** Ringkasan akumulasi keseluruhan semua waktu (default agar tidak reset Rp0 saat ganti hari). */
  allSummary: ReportSummary | null;
  /** Ringkasan khusus hari ini WIB untuk switch cepat kasir. */
  dailySummary: ReportSummary | null;
  loading?: boolean;
  className?: string;
}

type CardScope = "all" | "daily";

/**
 * 1 Kartu Ringkas Terpadu (sumber tunggal untuk Mobile/Tablet Tab 1 & Desktop Left Panel):
 * Default menampilkan Total Laba Bersih Kas Keseluruhan (Semua) dengan tombol switch
 * cepat `Semua | Hari Ini` (`layoutId` geser halus) + transisi angka & pintasan Belum Bayar.
 */
export function TodaySummaryCard({
  allSummary,
  dailySummary,
  loading = false,
  className = "",
}: TodaySummaryCardProps) {
  const [scope, setScope] = useState<CardScope>("all");
  const pillId = useId();
  const finePointer = useFinePointer();

  const activeSummary = scope === "all" ? (allSummary ?? dailySummary) : dailySummary;
  const laba = activeSummary?.laba_bersih_kas ?? 0;
  const masuk = activeSummary?.total_pemasukan_lunas ?? 0;
  const keluar = activeSummary?.total_pengeluaran ?? 0;
  const unpaidCount = (allSummary ?? dailySummary)?.unpaid_count ?? 0;
  const unpaidTotal = (allSummary ?? dailySummary)?.total_piutang_aktif ?? 0;

  return (
    <motion.section
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.32, ease: EASE_OUT_QUART }}
      whileHover={
        finePointer
          ? {
              y: -2,
              transition: HOVER_LIFT_TRANSITION,
            }
          : undefined
      }
      aria-label={scope === "all" ? "Ringkasan total kas keseluruhan" : "Ringkasan kas hari ini"}
      className={`ledger-card ledger-card-interactive flex flex-col justify-between overflow-hidden ${className}`}
    >
      <div className="p-4 sm:p-5">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[11px] font-bold uppercase tracking-wider text-[#525B65]">
            {scope === "all" ? "Total Laba Bersih Kas" : "Laba Bersih Hari Ini"}
          </p>

          <div
            role="tablist"
            aria-label="Pilih cakupan ringkasan kas"
            className="glassy-tab-track inline-flex shrink-0 rounded-full p-1"
          >
            {(
              [
                { id: "all", label: "Semua" },
                { id: "daily", label: "Hari Ini" },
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
                  className={`press-feedback relative min-h-[30px] cursor-pointer rounded-full px-3 text-[11px] font-semibold transition-colors duration-200 ${
                    active ? "text-[#0F766E]" : "text-[#525B65] hover:text-[#111827]"
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId={`summary-pill-${pillId}`}
                      transition={SPRING_TAB}
                      aria-hidden="true"
                      className="glassy-tab-active-teal absolute inset-0 rounded-full"
                    />
                  )}
                  <span className="relative z-10">{opt.label}</span>
                  <span
                    aria-hidden="true"
                    className={`pointer-events-none absolute bottom-[2.5px] left-1/2 z-10 h-[2px] w-4 -translate-x-1/2 rounded-full bg-[#14B8A6] shadow-[0_0_6px_rgba(20,184,166,0.9)] transition-all duration-200 ${
                      active ? "scale-x-100 opacity-100" : "scale-x-0 opacity-0"
                    }`}
                  />
                </button>
              );
            })}
          </div>
        </div>

        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={scope}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={CONTENT_TRANSITION}
          >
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
          </motion.div>
        </AnimatePresence>
      </div>

      {/* Bar pintas Belum Bayar -> Tab 2 Tunggakan */}
      <Link
        href="/tunggakan"
        className={`group press-feedback flex min-h-[46px] items-center justify-between gap-2 border-t px-4 py-2.5 text-xs font-semibold transition-colors sm:px-5 ${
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
        <ArrowRight className="h-4 w-4 shrink-0 transition-transform duration-200 group-hover:translate-x-0.5" />
      </Link>
    </motion.section>
  );
}
