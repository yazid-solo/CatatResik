"use client";

import { ArrowRight, Banknote, CreditCard, Wallet } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";

import { RevealSequence } from "@/components/RevealSequence";
import { SplitWords } from "@/components/SplitWords";
import {
  formatIsoDateLabel,
  formatIsoDayLabel,
  formatIsoMonthYearLabel,
  formatRupiah,
} from "@/lib/format";
import { EASE_OUT_EXPO } from "@/lib/motion-presets";
import type { ReportSummary } from "@/lib/types";

interface DailyCloseCardProps {
  summary: ReportSummary;
  shopName: string;
}

/**
 * Kartu Rekonsiliasi Tutup Kas bergaya struk rapi (`border-dashed`).
 * Memisahkan tegas:
 * - Saldo Laci Tunai (`Masuk Tunai - Keluar Tunai`)
 * - Masuk / Keluar QRIS & Transfer
 * - Total Pengeluaran Bahan
 * - Laba Bersih Kas & Snapshot Total Piutang Aktif
 */
export function DailyCloseCard({ summary, shopName }: DailyCloseCardProps) {
  const monthYearLabel = formatIsoMonthYearLabel(summary.end_date);
  const periodTitle =
    summary.period === "daily"
      ? `Tutup Kas · ${formatIsoDateLabel(summary.end_date)}`
      : summary.period === "weekly"
        ? `Tutup Kas 7 Hari · ${formatIsoDateLabel(summary.start_date)} – ${formatIsoDateLabel(summary.end_date)}`
        : `Rekap ${monthYearLabel} · ${formatIsoDateLabel(summary.start_date)} – ${formatIsoDateLabel(summary.end_date)}`;

  const showBreakdown =
    (summary.period === "weekly" || summary.period === "monthly") &&
    summary.daily_breakdown.length > 0;
  const breakdownItems =
    summary.period === "monthly"
      ? [...summary.daily_breakdown].reverse()
      : summary.daily_breakdown;

  return (
    <motion.section
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.34, ease: EASE_OUT_EXPO }}
      aria-label="Rekonsiliasi Tutup Kas"
      className="ledger-card overflow-hidden"
    >
      <RevealSequence immediate stagger={0.055} yOffset={12}>
        {/* Kepala struk */}
        <div data-reveal-item className="border-b border-dashed border-[#E5E7E2] bg-[#FFFFFF] px-4 py-4 sm:px-5">
          <p className="text-[11px] font-bold uppercase tracking-wider text-[#0F766E]">
            {shopName}
          </p>
          <SplitWords
            as="h2"
            immediate
            text={periodTitle}
            className="mt-0.5 text-base font-bold text-[#111827]"
          />
          <p className="mt-0.5 text-[11px] text-[#525B65]">
            Berbasis kas lunas (Waktu Indonesia Barat / WIB)
          </p>
        </div>

        {/* Blok Utama 1 & 2: Saldo Laci Tunai berdampingan dengan Mutasi QRIS & Transfer pada layar lebar */}
        <div className="grid grid-cols-1 border-b border-dashed border-[#E5E7E2] md:grid-cols-2">
          {/* Blok Utama 1: Saldo Laci Tunai (uang fisik di meja kasir) */}
          <div
            data-reveal-item
            className="border-b border-dashed border-[#E5E7E2] bg-[#F0FDFA]/70 px-4 py-4 sm:px-5 md:border-r md:border-b-0"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <Banknote className="h-4 w-4 shrink-0 text-[#0F766E]" />
                <span className="text-xs font-bold uppercase tracking-wide text-[#0F766E]">
                  Saldo Laci Tunai
                </span>
              </div>
              <span
                className={`num-tabular shrink-0 text-xl font-bold ${
                  summary.saldo_laci_tunai < 0 ? "text-[#BE123C]" : "text-[#0F766E]"
                }`}
              >
                {formatRupiah(summary.saldo_laci_tunai)}
              </span>
            </div>

            <div className="mt-2.5 space-y-1.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#525B65]">Masuk Tunai (lunas)</span>
                <span className="num-tabular font-semibold text-[#15803D]">
                  +{formatRupiah(summary.masuk_tunai)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#525B65]">Keluar Tunai (ambil dari laci)</span>
                <span className="num-tabular font-semibold text-[#BE123C]">
                  -{formatRupiah(summary.keluar_tunai)}
                </span>
              </div>
            </div>
          </div>

          {/* Blok 2: Mutasi QRIS & Transfer (Non-Tunai) */}
          <div data-reveal-item className="px-4 py-4 sm:px-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <CreditCard className="h-4 w-4 shrink-0 text-[#525B65]" />
                <span className="text-xs font-bold uppercase tracking-wide text-[#525B65]">
                  QRIS &amp; Transfer (Rekening)
                </span>
              </div>
              <span
                className={`num-tabular shrink-0 text-lg font-bold ${
                  summary.masuk_non_tunai - summary.keluar_non_tunai < 0
                    ? "text-[#BE123C]"
                    : "text-[#111827]"
                }`}
              >
                {formatRupiah(summary.masuk_non_tunai - summary.keluar_non_tunai)}
              </span>
            </div>

            <div className="mt-2.5 space-y-1.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#525B65]">Masuk QRIS / Transfer</span>
                <span className="num-tabular font-semibold text-[#15803D]">
                  +{formatRupiah(summary.masuk_non_tunai)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#525B65]">Keluar QRIS / Transfer</span>
                <span className="num-tabular font-semibold text-[#BE123C]">
                  -{formatRupiah(summary.keluar_non_tunai)}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Blok 3: Ringkasan Total & Laba Bersih Kas */}
        <div data-reveal-item className="border-b border-dashed border-[#E5E7E2] px-4 py-4 sm:px-5">
          <div className="space-y-1.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#525B65]">Total Pemasukan Lunas</span>
              <span className="num-tabular font-semibold text-[#111827]">
                {formatRupiah(summary.total_pemasukan_lunas)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#525B65]">Total Pengeluaran Bahan</span>
              <span className="num-tabular font-semibold text-[#BE123C]">
                -{formatRupiah(summary.total_pengeluaran)}
              </span>
            </div>
          </div>

          <div className="mt-3 flex items-baseline justify-between border-t border-[#E5E7E2] pt-3">
            <div className="flex items-center gap-2">
              <Wallet className="h-4 w-4 text-[#111827]" />
              <span className="text-sm font-bold text-[#111827]">Laba Bersih Kas</span>
            </div>
            <span
              className={`num-tabular text-xl font-bold ${summary.laba_bersih_kas < 0 ? "text-[#BE123C]" : "text-[#111827]"
                }`}
            >
              {formatRupiah(summary.laba_bersih_kas)}
            </span>
          </div>
        </div>

        {/* Blok 4: Total Piutang Aktif (lintas hari) */}
        <Link
          href="/tunggakan"
          data-reveal-item
          className="group press-feedback flex min-h-[54px] items-center justify-between gap-3 bg-[#FEF3C7]/45 px-4 py-3 text-xs transition-colors hover:bg-[#FEF3C7]/75 sm:px-5"
        >
          <div>
            <p className="font-bold text-[#B45309]">
              Piutang Aktif ({summary.unpaid_count} tagihan belum bayar)
            </p>
            <p className="text-[11px] text-[#525B65]">
              Belum masuk kas sampai pelanggan melunasi
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <span className="num-tabular text-sm font-bold text-[#B45309]">
              {formatRupiah(summary.total_piutang_aktif)}
            </span>
            <ArrowRight className="h-4 w-4 text-[#B45309] transition-transform duration-200 group-hover:translate-x-0.5" />
          </div>
        </Link>

        {/* Rincian harian untuk periode 7 Hari & Bulanan (vertikal, bebas scroll tabel horizontal) */}
        {showBreakdown ? (
          <div data-reveal-item className="border-t border-[#E5E7E2] bg-[#F7F8F6]/60 px-4 py-3.5 sm:px-5">
            <p className="mb-2.5 text-[11px] font-bold uppercase tracking-wider text-[#525B65]">
              {summary.period === "weekly"
                ? "Rincian per Hari (7 Hari Terakhir)"
                : `Rincian per Hari (${monthYearLabel} · ${summary.daily_breakdown.length} hari aktif)`}
            </p>
            <div
              data-lenis-prevent={breakdownItems.length > 7 ? "" : undefined}
              className={`grid grid-cols-1 gap-2 sm:grid-cols-2 ${
                breakdownItems.length > 7
                  ? "max-h-[360px] overflow-y-auto overscroll-contain pr-1"
                  : ""
              }`}
            >
              {breakdownItems.map((day) => {
                const totalIn = day.masuk_tunai + day.masuk_non_tunai;
                return (
                  <div
                    key={day.cash_date}
                    className="ledger-card-interactive flex items-center justify-between gap-2 rounded-[10px] border border-[#E5E7E2] bg-[#FFFFFF] px-3 py-2 text-xs transition-[transform,border-color,box-shadow] duration-200"
                  >
                    <div>
                      <p className="font-semibold text-[#111827]">
                        {formatIsoDayLabel(day.cash_date)}
                      </p>
                      <p className="num-tabular text-[11px] text-[#525B65]">
                        Masuk {formatRupiah(totalIn)} · Keluar {formatRupiah(day.total_pengeluaran)}
                      </p>
                    </div>
                    <div className="text-right">
                      <p
                        className={`num-tabular font-bold ${day.laba_bersih_kas < 0 ? "text-[#BE123C]" : "text-[#111827]"
                          }`}
                      >
                        {formatRupiah(day.laba_bersih_kas)}
                      </p>
                      <p className="num-tabular text-[10px] text-[#525B65]">
                        Laci {formatRupiah(day.saldo_laci_tunai)}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : summary.period === "monthly" ? (
          <div data-reveal-item className="border-t border-[#E5E7E2] bg-[#F7F8F6]/60 px-4 py-3.5 text-center text-xs text-[#525B65] sm:px-5">
            Belum ada transaksi lunas tercatat pada {monthYearLabel}.
          </div>
        ) : null}
      </RevealSequence>
    </motion.section>
  );
}
