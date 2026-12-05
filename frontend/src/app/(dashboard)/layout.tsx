"use client";

import {
  AlertCircle,
  BookOpen,
  ClipboardList,
  Clock3,
  Loader2,
  LogOut,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";

import { BrandMark } from "@/components/BrandMark";
import { DashboardProvider, useDashboard } from "@/components/DashboardProvider";
import { PhotoCaptureButton } from "@/components/PhotoCaptureButton";
import { TodaySummaryCard } from "@/components/TodaySummaryCard";
import { VoiceRecorderButton } from "@/components/VoiceRecorderButton";
import { formatDateWIB } from "@/lib/format";
import { CONTENT_TRANSITION, EASE_OUT_EXPO, SPRING_TAB } from "@/lib/motion-presets";

interface NavItem {
  href: string;
  label: string;
  shortLabel: string;
  icon: typeof BookOpen;
}

const NAV_ITEMS: NavItem[] = [
  { href: "/", label: "Catat", shortLabel: "Catat", icon: BookOpen },
  { href: "/tunggakan", label: "Tunggakan & Status", shortLabel: "Tunggakan", icon: Clock3 },
  { href: "/laporan", label: "Laporan & Harga", shortLabel: "Laporan", icon: ClipboardList },
];

function isNavActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

function DashboardShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [desktopRecording, setDesktopRecording] = useState(false);
  const {
    shop,
    loadingShop,
    shopError,
    allSummary,
    dailySummary,
    loadingSummary,
    extracting,
    extractCooldownSeconds,
    captureError,
    hasFailedPhoto,
    clearCaptureError,
    openManualSheetWithFailedPhoto,
    handleAudioRecorded,
    openCameraModal,
    cancelExtraction,
    setCaptureErrorMessage,
    logout,
  } = useDashboard();
  const captureDisabled = Boolean(extracting) || extractCooldownSeconds > 0;

  const todayLabel = formatDateWIB();
  const unpaidCount = dailySummary?.unpaid_count ?? 0;
  const isHomeTab = pathname === "/";

  if (loadingShop) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[#F7F8F6] px-4 text-sm text-[#525B65]">
        <Loader2 className="mr-2 h-5 w-5 animate-spin text-[#0F766E]" />
        Memuat buku kas...
      </div>
    );
  }

  if (shopError && !shop) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[#F7F8F6] px-4">
        <div className="ledger-card w-full max-w-md p-5 text-center">
          <AlertCircle className="mx-auto h-8 w-8 text-[#B91C1C]" />
          <h1 className="mt-3 text-base font-bold text-[#111827]">Gagal Memuat Akun Toko</h1>
          <p className="mt-1 text-xs leading-relaxed text-[#525B65]">{shopError}</p>
          <div className="mt-4 flex justify-center gap-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="min-h-[44px] rounded-[12px] bg-[#0F766E] px-4 text-xs font-semibold text-[#FFFFFF]"
            >
              Muat Ulang
            </button>
            <button
              type="button"
              onClick={logout}
              className="min-h-[44px] rounded-[12px] border border-[#E5E7E2] bg-[#FFFFFF] px-4 text-xs font-semibold text-[#525B65]"
            >
              Keluar
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-[#F7F8F6] text-[#111827]">
      {/* Header Atas — Adaptif Mobile/Tablet & Desktop */}
      <header className="ledger-header sticky top-0 z-30">
        <div className="mx-auto flex h-16 w-full max-w-2xl items-center justify-between gap-3 px-4 lg:max-w-5xl lg:px-6">
          <Link href="/" className="group flex min-w-0 items-center gap-2.5">
            <BrandMark size={50} className="shrink-0 transition-transform duration-200 group-hover:scale-[1.03]" />
            <span aria-hidden="true" className="hidden h-7 w-px shrink-0 bg-[#E5E7E2] sm:block" />
            <div className="min-w-0">
              <p className="truncate text-sm font-bold leading-tight text-[#111827] sm:text-[15px]">
                {shop?.shop_name || "CatatResik"}
              </p>
              <p className="truncate text-[11px] font-medium text-[#525B65]">{todayLabel}</p>
            </div>
          </Link>

          {/* Navigasi Desktop (>= 1024px) dengan indikator aktif geser halus (layoutId) */}
          <nav aria-label="Navigasi utama desktop" className="hidden items-center gap-1 lg:flex">
            {NAV_ITEMS.map((item) => {
              const active = isNavActive(pathname, item.href);
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  prefetch={false}
                  className={`relative inline-flex min-h-[44px] items-center gap-2 rounded-[12px] px-3.5 text-sm font-semibold transition-colors ${
                    active
                      ? "text-[#0F766E]"
                      : "text-[#525B65] hover:bg-[#F7F8F6] hover:text-[#111827]"
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="desktop-nav-pill"
                      transition={SPRING_TAB}
                      aria-hidden="true"
                      className="absolute inset-0 rounded-[12px] border border-[#0F766E]/15 bg-[#F0FDFA]"
                    />
                  )}
                  <Icon className="relative z-10 h-4 w-4" />
                  <span className="relative z-10">{item.label}</span>
                  {item.href === "/tunggakan" && unpaidCount > 0 && (
                    <span className="num-tabular relative z-10 rounded-full bg-[#FEF3C7] px-2 py-0.5 text-[11px] font-bold text-[#B45309]">
                      {unpaidCount}
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>

          {/* Pintasan kanan: Mobile -> Tutup Kas; Desktop -> Keluar */}
          <div className="flex shrink-0 items-center gap-2">
            <Link
              href="/laporan"
              prefetch={false}
              className="inline-flex min-h-[40px] items-center rounded-[10px] border border-[#E5E7E2] bg-[#FFFFFF] px-3 text-xs font-semibold text-[#0F766E] hover:bg-[#F0FDFA] lg:hidden"
            >
              Tutup Kas
            </Link>
            <button
              type="button"
              onClick={logout}
              className="hidden min-h-[44px] items-center gap-1.5 rounded-[12px] border border-[#E5E7E2] bg-[#FFFFFF] px-3 text-xs font-semibold text-[#525B65] hover:bg-[#F7F8F6] hover:text-[#111827] lg:inline-flex"
            >
              <LogOut className="h-4 w-4" />
              <span>Keluar</span>
            </button>
          </div>
        </div>
      </header>

      {/* Kontainer Utama: Split-View Terstruktur di Desktop (>=1024px), 1-Kolom Ergonomis di HP/Tablet */}
      <div
        className={`mx-auto w-full max-w-2xl px-4 pt-4 lg:grid lg:max-w-5xl lg:grid-cols-[380px_minmax(0,1fr)] lg:items-start lg:gap-6 lg:px-6 lg:py-6 ${
          isHomeTab ? "pb-44 lg:pb-10" : "pb-24 lg:pb-10"
        }`}
      >
        {/* Kolom Kiri Desktop (380px): Ringkasan Kas + Panel Input Cepat (Suara & Foto) */}
        <aside className="hidden space-y-4 lg:sticky lg:top-22 lg:block">
          <TodaySummaryCard
            allSummary={allSummary}
            dailySummary={dailySummary}
            loading={loadingSummary}
          />

          <section aria-label="Panel input cepat" className="ledger-card p-4">
            <p className="text-xs font-bold uppercase tracking-wider text-[#525B65]">
              Catat Cepat
            </p>
            <p className="mt-1 text-xs leading-relaxed text-[#525B65]">
              Rekam pesanan suara atau unggah foto nota, struk bahan, dan bukti bayar QRIS.
            </p>

            {/* Progres AI Transparan + Tombol Batal */}
            <AnimatePresence initial={false}>
              {extracting && (
                <motion.div
                  key="desktop-extracting"
                  initial={{ opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={CONTENT_TRANSITION}
                  role="status"
                  aria-live="polite"
                  className="mt-3 flex items-center justify-between gap-2 rounded-[12px] border border-[#0F766E]/25 bg-[#F0FDFA] px-3 py-2 text-xs font-semibold text-[#0F766E]"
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

            {/* Error Capture / Validasi / Rate Limit */}
            <AnimatePresence initial={false}>
              {captureError && (
                <motion.div
                  key="desktop-capture-error"
                  initial={{ opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={CONTENT_TRANSITION}
                  role="alert"
                  className="mt-3 space-y-2 rounded-[12px] border border-[#FEE2E2] bg-[#FEE2E2]/70 p-2.5 text-xs text-[#B91C1C]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="leading-relaxed">
                      {captureError}
                      {extractCooldownSeconds > 0 ? ` (${extractCooldownSeconds} dtk)` : ""}
                    </span>
                    <button
                      type="button"
                      onClick={clearCaptureError}
                      aria-label="Tutup pemberitahuan"
                      className="shrink-0 rounded p-0.5 hover:bg-[#B91C1C]/10"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  {hasFailedPhoto && (
                    <button
                      type="button"
                      onClick={openManualSheetWithFailedPhoto}
                      className="press-feedback inline-flex min-h-[38px] w-full items-center justify-center rounded-[10px] bg-[#0F766E] px-3 text-xs font-bold text-[#FFFFFF] hover:bg-[#115E59]"
                    >
                      Catat Manual + Simpan Foto Ini
                    </button>
                  )}
                </motion.div>
              )}
            </AnimatePresence>

            <div className="mt-3.5 space-y-2.5">
              <VoiceRecorderButton
                disabled={captureDisabled}
                onRecordingChange={setDesktopRecording}
                onAudioReady={handleAudioRecorded}
                onError={setCaptureErrorMessage}
              />
              {!desktopRecording && (
                <PhotoCaptureButton
                  disabled={captureDisabled}
                  label="Foto Nota / Struk / QRIS"
                  onOpenCamera={openCameraModal}
                />
              )}
            </div>
          </section>
        </aside>

        {/* Kolom Kanan Desktop / Konten Utama Mobile dengan transisi masuk halaman halus */}
        <motion.main
          key={pathname}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.24, ease: EASE_OUT_EXPO }}
          className="min-w-0"
        >
          {children}
        </motion.main>
      </div>

      {/* Bottom Navigation Bar Mobile & Tablet (64px + env(safe-area-inset-bottom)) */}
      <nav
        aria-label="Navigasi bawah"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-[#E5E7E2] bg-[#FFFFFF] pb-safe lg:hidden"
      >
        <div className="mx-auto grid h-16 max-w-2xl grid-cols-3 px-2">
          {NAV_ITEMS.map((item) => {
            const active = isNavActive(pathname, item.href);
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                prefetch={false}
                className={`press-feedback relative flex min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-[12px] text-[11px] font-semibold transition-colors ${
                  active ? "text-[#0F766E]" : "text-[#525B65]"
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="mobile-nav-indicator"
                    transition={SPRING_TAB}
                    aria-hidden="true"
                    className="absolute top-0 h-[3px] w-10 rounded-b-full bg-[#0F766E]"
                  />
                )}
                <span className="relative flex items-center justify-center">
                  <Icon className="h-5 w-5" strokeWidth={active ? 2.3 : 1.9} />
                  {item.href === "/tunggakan" && unpaidCount > 0 && (
                    <span className="num-tabular absolute -top-1.5 -right-3.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#B45309] px-1 text-[10px] font-bold text-[#FFFFFF]">
                      {unpaidCount > 99 ? "99+" : unpaidCount}
                    </span>
                  )}
                </span>
                <span>{item.shortLabel}</span>
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}

export default function DashboardLayout({ children }: { children: ReactNode }) {
  return (
    <DashboardProvider>
      <DashboardShell>{children}</DashboardShell>
    </DashboardProvider>
  );
}
