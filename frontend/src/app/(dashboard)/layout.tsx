"use client";

import {
  AlertCircle,
  BookOpen,
  ClipboardList,
  Clock3,
  Loader2,
  LogOut,
} from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useMemo, type ReactNode } from "react";

import { BrandMark } from "@/components/BrandMark";
import { DashboardProvider, useDashboard } from "@/components/DashboardProvider";
import { GlassyNavTabs, type GlassyNavItem } from "@/components/GlassyNavTabs";
import { LaundryBubblesBackground } from "@/components/LaundryBubblesBackground";
import { QuickCaptureCard } from "@/components/QuickCaptureCard";
import { TodaySummaryCard } from "@/components/TodaySummaryCard";
import { formatDateWIB } from "@/lib/format";
import { PAGE_TRANSITION } from "@/lib/motion-presets";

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

/** Kontainer fluid tunggal agar garis tepi Header & Konten Utama lurus presisi di semua ukuran layar. */
const SHELL_CONTAINER_CLASS =
  "mx-auto w-full max-w-[1440px] px-4 sm:px-6 lg:px-8 xl:px-10 2xl:max-w-[1600px]";

function isNavActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

function DashboardShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const {
    shop,
    loadingShop,
    shopError,
    allSummary,
    dailySummary,
    loadingSummary,
    logout,
  } = useDashboard();

  const todayLabel = formatDateWIB();
  const unpaidCount = dailySummary?.unpaid_count ?? 0;
  const isHomeTab = pathname === "/";

  const navItems = useMemo<GlassyNavItem[]>(
    () =>
      NAV_ITEMS.map((item) => ({
        ...item,
        badgeCount: item.href === "/tunggakan" ? unpaidCount : 0,
      })),
    [unpaidCount],
  );

  const activeNavIndex = useMemo(() => {
    const idx = NAV_ITEMS.findIndex((item) => isNavActive(pathname, item.href));
    return idx >= 0 ? idx : 0;
  }, [pathname]);

  const backdropLayer = (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
      <LaundryBubblesBackground interactiveParallax withStudioBackdrop />
    </div>
  );

  if (loadingShop) {
    return (
      <div className="relative flex min-h-dvh items-center justify-center bg-[#EFF4F2] px-4 text-sm text-[#525B65]">
        {backdropLayer}
        <div className="glassy-pill relative z-10 inline-flex items-center rounded-full px-5 py-3 text-sm font-medium text-[#525B65]">
          <Loader2 className="mr-2 h-5 w-5 animate-spin text-[#0F766E]" />
          Memuat buku kas...
        </div>
      </div>
    );
  }

  if (shopError && !shop) {
    return (
      <div className="relative flex min-h-dvh items-center justify-center bg-[#EFF4F2] px-4">
        {backdropLayer}
        <div className="ledger-card relative z-10 w-full max-w-md p-5 text-center">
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
    <div className="relative flex min-h-dvh flex-col bg-[#EFF4F2] text-[#111827]">
      {/* Latar atmosfer studio laundry & gelembung sabun iridisens persis seperti Splash Screen & Registrasi */}
      {backdropLayer}
      {/* Header Atas Frosted — 3 kapsul kaca kristal serasi dari kiri hingga kanan */}
      <header className="ledger-header sticky top-0 z-30">
        <div
          className={`${SHELL_CONTAINER_CLASS} flex h-[70px] items-center justify-between gap-2.5 lg:h-[76px] lg:gap-4`}
        >
          <Link
            href="/"
            className="glassy-pill press-feedback group flex min-w-0 items-center gap-2 rounded-full py-1 pr-3.5 pl-1.5 sm:gap-2.5 sm:pr-4 sm:pl-2"
          >
            <BrandMark
              size={44}
              className="shrink-0 transition-transform duration-200 group-hover:scale-[1.04]"
            />
            <span
              aria-hidden="true"
              className="hidden h-7 w-px shrink-0 bg-gradient-to-b from-transparent via-[#0F766E]/25 to-transparent sm:block"
            />
            <div className="min-w-0">
              <p className="truncate text-[13px] font-bold leading-tight text-[#111827] transition-colors duration-200 group-hover:text-[#0F766E] sm:text-[14.5px]">
                {shop?.shop_name || "CatatResik"}
              </p>
              <p className="mt-0.5 flex items-center gap-1.5 truncate text-[11px] font-medium text-[#525B65]">
                <span
                  aria-hidden="true"
                  className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-[#14B8A6] shadow-[0_0_6px_rgba(20,184,166,0.9)]"
                />
                <span className="truncate">{todayLabel}</span>
              </p>
            </div>
          </Link>

          {/* Navigasi Glassmorphism Desktop (>= 1024px) dengan gelombang cahaya berpendar */}
          <div className="hidden lg:flex lg:items-center">
            <GlassyNavTabs
              items={navItems}
              activeIndex={activeNavIndex}
              variant="desktop"
              ariaLabel="Navigasi utama desktop"
            />
          </div>

          {/* Pintasan kanan kaca kristal: Mobile/Tablet -> Tutup Kas; Desktop -> Keluar */}
          <div className="flex shrink-0 items-center gap-2">
            <Link
              href="/laporan"
              className="glassy-pill press-feedback inline-flex min-h-[42px] items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold text-[#0F766E] lg:hidden"
            >
              <span
                aria-hidden="true"
                className="h-1.5 w-1.5 rounded-full bg-[#14B8A6] shadow-[0_0_6px_rgba(20,184,166,0.9)]"
              />
              <span>Tutup Kas</span>
            </Link>
            <button
              type="button"
              onClick={logout}
              className="glassy-pill-danger group press-feedback hidden h-[46px] cursor-pointer items-center gap-2 rounded-full px-4 text-[13px] font-semibold text-[#525B65] hover:text-[#BE123C] lg:inline-flex"
            >
              <LogOut className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-0.5" />
              <span>Keluar</span>
            </button>
          </div>
        </div>
      </header>

      {/* Kontainer Utama Fluid: 12-Kolom Terstruktur di Desktop (4 : 8), Adaptif di Tablet & HP */}
      <div
        className={`${SHELL_CONTAINER_CLASS} relative z-10 grid flex-1 grid-cols-1 gap-5 pt-4 lg:grid-cols-12 lg:items-stretch lg:gap-6 lg:py-6 xl:gap-8 ${
          isHomeTab ? "pb-48 md:pb-28 lg:pb-8" : "pb-28 lg:pb-8"
        }`}
      >
        {/* Kolom Kiri Desktop (4/12): Ringkasan Kas + Catat Cepat tetap menempel rapi saat scroll */}
        <aside className="hidden lg:col-span-4 lg:block xl:col-span-4">
          <div className="space-y-4 lg:sticky lg:top-24 xl:space-y-5">
            <TodaySummaryCard
              allSummary={allSummary}
              dailySummary={dailySummary}
              loading={loadingSummary}
            />
            <QuickCaptureCard />
          </div>
        </aside>

        {/* Kolom Kanan Desktop (8/12) / Konten Utama Mobile & Tablet (opacity-only agar tidak mengganggu position:fixed Sticky Dock) */}
        <motion.main
          key={pathname}
          initial={{ opacity: 0.01 }}
          animate={{ opacity: 1 }}
          transition={PAGE_TRANSITION}
          className="flex min-w-0 flex-col lg:col-span-8 xl:col-span-8"
        >
          {children}
        </motion.main>
      </div>

      {/* Floating Glassy Bottom Navigation Bar Mobile & Tablet (64px + safe-area) */}
      <div
        className="pointer-events-none fixed inset-x-0 bottom-0 z-30 px-3 pt-1 lg:hidden"
        style={{ paddingBottom: "calc(10px + env(safe-area-inset-bottom, 0px))" }}
      >
        <div className="pointer-events-auto mx-auto w-full max-w-lg">
          <GlassyNavTabs
            items={navItems}
            activeIndex={activeNavIndex}
            variant="mobile"
            ariaLabel="Navigasi bawah"
          />
        </div>
      </div>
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
