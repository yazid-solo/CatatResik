"use client";

import type { LucideIcon } from "lucide-react";
import { motion, useMotionValue, useSpring, useTransform } from "motion/react";
import Link from "next/link";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
} from "react";

const useIsoLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

export interface GlassyNavItem {
  href: string;
  label: string;
  shortLabel: string;
  icon: LucideIcon;
  badgeCount?: number;
}

interface GlassyNavTabsProps {
  items: GlassyNavItem[];
  activeIndex: number;
  variant: "desktop" | "mobile";
  ariaLabel: string;
  className?: string;
}

interface PillMetrics {
  width: number;
  height: number;
  centers: number[];
  widths: number[];
}

const WAVE_SPRING = {
  stiffness: 370,
  damping: 31,
  mass: 0.78,
};

/**
 * Membangun path lengkungan cair berpuncak datar (flat-top liquid arch):
 * - Bagian puncak datar (`flatLeft` .. `flatRight`) membentang sepenuhnya di ATAS ikon & label tab aktif
 *   sehingga garis cahaya TIDAK pernah memotong ikon maupun huruf ujung.
 * - Lereng S-curve kiri & kanan (`slope`) melandai mulus di ruang kosong antar-tab menuju garis bawah.
 */
function buildWaveStrokePath(
  width: number,
  height: number,
  cx: number,
  flatHalf: number,
  peakY: number,
  bottomY: number,
  slope: number,
): string {
  if (width <= 0 || height <= 0) return "";

  const maxFlat = Math.max(12, width * 0.42 - slope);
  const safeFlat = Math.max(12, Math.min(flatHalf, maxFlat));

  const flatLeft = cx - safeFlat;
  const flatRight = cx + safeFlat;
  const baseLeft = flatLeft - slope;
  const baseRight = flatRight + slope;

  const leftC1x = baseLeft + slope * 0.46;
  const leftC2x = flatLeft - slope * 0.46;
  const rightC1x = flatRight + slope * 0.46;
  const rightC2x = baseRight - slope * 0.46;

  return [
    `M 0 ${bottomY.toFixed(2)}`,
    `L ${baseLeft.toFixed(2)} ${bottomY.toFixed(2)}`,
    `C ${leftC1x.toFixed(2)} ${bottomY.toFixed(2)}, ${leftC2x.toFixed(2)} ${peakY.toFixed(2)}, ${flatLeft.toFixed(2)} ${peakY.toFixed(2)}`,
    `L ${flatRight.toFixed(2)} ${peakY.toFixed(2)}`,
    `C ${rightC1x.toFixed(2)} ${peakY.toFixed(2)}, ${rightC2x.toFixed(2)} ${bottomY.toFixed(2)}, ${baseRight.toFixed(2)} ${bottomY.toFixed(2)}`,
    `L ${width.toFixed(2)} ${bottomY.toFixed(2)}`,
  ].join(" ");
}

function buildWaveFillPath(
  width: number,
  height: number,
  cx: number,
  flatHalf: number,
  peakY: number,
  bottomY: number,
  slope: number,
): string {
  const stroke = buildWaveStrokePath(width, height, cx, flatHalf, peakY, bottomY, slope);
  if (!stroke) return "";
  return `${stroke} L ${width.toFixed(2)} ${height.toFixed(2)} L 0 ${height.toFixed(2)} Z`;
}

/**
 * Tab Navigasi Glassmorphism dengan gelombang cahaya teal berpendar (selaras palet terang CatatResik):
 * - Kapsul light frosted crystal glass (`#FFFFFF` / `#F0FDFA` / `#0F766E`) + tepi spekular kaca
 * - Lengkungan SVG flat-top cair (`useMotionValue` + `useSpring`) membingkai utuh ikon & teks tanpa tabrakan
 * - Kilau cahaya interaktif mengikuti kursor di desktop (`pointer: fine`)
 * - Titik indikator pendar + elevasi ikon halus pada tab aktif & badge tunggakan semantik
 * - Menghormati `prefers-reduced-motion: reduce` dan aksesibel penuh dengan keyboard
 */
export function GlassyNavTabs({
  items,
  activeIndex,
  variant,
  ariaLabel,
  className = "",
}: GlassyNavTabsProps) {
  const uid = useId().replace(/:/g, "");
  const navRef = useRef<HTMLElement | null>(null);
  const itemRefs = useRef<Array<HTMLAnchorElement | null>>([]);
  const hasInitializedRef = useRef(false);
  const sheenRafRef = useRef<number | null>(null);

  const [metrics, setMetrics] = useState<PillMetrics>({
    width: 0,
    height: 0,
    centers: [],
    widths: [],
  });
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);

  const isDesktop = variant === "desktop";
  const safeActiveIndex = activeIndex >= 0 && activeIndex < items.length ? activeIndex : 0;

  const targetCx = useMotionValue(0);
  const targetFlatHalf = useMotionValue(isDesktop ? 56 : 24);
  const pillWidthMv = useMotionValue(0);
  const pillHeightMv = useMotionValue(0);
  const springCx = useSpring(targetCx, WAVE_SPRING);
  const springFlatHalf = useSpring(targetFlatHalf, WAVE_SPRING);

  const peakY = isDesktop ? 3.5 : 4;
  const bottomOffset = isDesktop ? 2.2 : 2.5;
  const slope = isDesktop ? 18 : 22;

  const strokePath = useTransform(
    [springCx, springFlatHalf, pillWidthMv, pillHeightMv],
    (values: number[]) => {
      const [cx, flatHalf, width, height] = values;
      return buildWaveStrokePath(
        width,
        height,
        cx,
        flatHalf,
        peakY,
        Math.max(peakY + 4, height - bottomOffset),
        slope,
      );
    },
  );

  const fillPath = useTransform(
    [springCx, springFlatHalf, pillWidthMv, pillHeightMv],
    (values: number[]) => {
      const [cx, flatHalf, width, height] = values;
      return buildWaveFillPath(
        width,
        height,
        cx,
        flatHalf,
        peakY,
        Math.max(peakY + 4, height - bottomOffset),
        slope,
      );
    },
  );

  const measureTabs = useCallback(() => {
    const nav = navRef.current;
    if (!nav) return;
    const width = nav.clientWidth;
    const height = nav.clientHeight;
    if (width === 0 || height === 0) return;

    const centers: number[] = [];
    const widths: number[] = [];
    for (let i = 0; i < items.length; i += 1) {
      const el = itemRefs.current[i];
      if (el) {
        centers.push(el.offsetLeft + el.offsetWidth / 2);
        widths.push(el.offsetWidth);
      } else {
        const slot = width / Math.max(1, items.length);
        centers.push(slot * i + slot / 2);
        widths.push(slot);
      }
    }

    pillWidthMv.set(width);
    pillHeightMv.set(height);

    setMetrics((prev) => {
      const same =
        prev.width === width &&
        prev.height === height &&
        prev.centers.length === centers.length &&
        prev.centers.every((c, idx) => Math.abs(c - centers[idx]) < 0.5) &&
        prev.widths.every((w, idx) => Math.abs(w - widths[idx]) < 0.5);
      return same ? prev : { width, height, centers, widths };
    });
  }, [items.length, pillHeightMv, pillWidthMv]);

  useIsoLayoutEffect(() => {
    measureTabs();
    const nav = navRef.current;
    if (!nav || typeof ResizeObserver === "undefined") return;

    const ro = new ResizeObserver(() => {
      measureTabs();
    });
    ro.observe(nav);
    return () => ro.disconnect();
  }, [measureTabs]);

  // Sinkronkan kubah datar cahaya ke tab aktif (instan pada paint awal, meluncur spring saat berpindah tab).
  useIsoLayoutEffect(() => {
    if (metrics.width === 0 || metrics.centers.length === 0) return;
    const nextCx = metrics.centers[safeActiveIndex] ?? metrics.width / 2;
    const itemWidth = metrics.widths[safeActiveIndex] ?? metrics.width / Math.max(1, items.length);

    // Desktop: flat top lebih lebar 6px di luar konten (padding tombol px-5 = 20px tiap sisi) -> 0 tabrakan huruf/ikon.
    // Mobile: kubah elegan membungkus ikon + titik + label (<= lebar slot kolom) -> 0 tabrakan tab sebelah.
    const nextFlatHalf = isDesktop
      ? Math.max(24, itemWidth / 2 - 12)
      : Math.max(16, Math.min(itemWidth * 0.23, 24));

    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (!hasInitializedRef.current || reducedMotion) {
      targetCx.jump(nextCx);
      springCx.jump(nextCx);
      targetFlatHalf.jump(nextFlatHalf);
      springFlatHalf.jump(nextFlatHalf);
      hasInitializedRef.current = true;
    } else {
      targetCx.set(nextCx);
      targetFlatHalf.set(nextFlatHalf);
    }
  }, [
    metrics,
    safeActiveIndex,
    items.length,
    isDesktop,
    targetCx,
    springCx,
    targetFlatHalf,
    springFlatHalf,
  ]);

  useEffect(() => {
    return () => {
      if (sheenRafRef.current !== null) {
        window.cancelAnimationFrame(sheenRafRef.current);
      }
    };
  }, []);

  // Sorotan kilau kaca tipis mengikuti kursor di perangkat pointer (zero React state re-render).
  const handlePointerMove = (e: MouseEvent<HTMLElement>) => {
    if (!isDesktop) return;
    const nav = navRef.current;
    if (!nav) return;
    const rect = nav.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    if (sheenRafRef.current !== null) {
      window.cancelAnimationFrame(sheenRafRef.current);
    }
    sheenRafRef.current = window.requestAnimationFrame(() => {
      nav.style.setProperty("--glass-x", `${x.toFixed(1)}px`);
      nav.style.setProperty("--glass-y", `${y.toFixed(1)}px`);
      sheenRafRef.current = null;
    });
  };

  const handlePointerLeave = () => {
    setHoveredIndex(null);
  };

  const ready = metrics.width > 0 && metrics.height > 0;

  return (
    <nav
      ref={navRef}
      aria-label={ariaLabel}
      onMouseMove={handlePointerMove}
      onMouseLeave={handlePointerLeave}
      className={`glassy-nav-shell relative isolate overflow-hidden rounded-full select-none ${
        isDesktop
          ? "inline-flex h-[52px] items-center gap-2.5 px-7"
          : "grid h-[66px] w-full grid-cols-3 items-center px-5"
      } ${className}`}
    >
      {/* Lapisan kilau spekular tipis atas & sorotan kursor interaktif */}
      <span
        aria-hidden="true"
        className="glassy-nav-sheen pointer-events-none absolute inset-0 rounded-full"
      />

      {/* Kurva gelombang cahaya SVG cair + isi pendaran murni terkurung rapi di dalam kurva */}
      {ready && (
        <svg
          aria-hidden="true"
          width={metrics.width}
          height={metrics.height}
          viewBox={`0 0 ${metrics.width} ${metrics.height}`}
          fill="none"
          className="pointer-events-none absolute inset-0 h-full w-full"
        >
          <defs>
            <linearGradient id={`wave-fill-${uid}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#14B8A6" stopOpacity="0.22" />
              <stop offset="48%" stopColor="#0D9488" stopOpacity="0.11" />
              <stop offset="100%" stopColor="#CCFBF1" stopOpacity="0.26" />
            </linearGradient>
            <linearGradient id={`wave-stroke-${uid}`} x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#0F766E" stopOpacity="0.34" />
              <stop offset="20%" stopColor="#0D9488" stopOpacity="0.88" />
              <stop offset="50%" stopColor="#14B8A6" stopOpacity="1" />
              <stop offset="80%" stopColor="#0D9488" stopOpacity="0.88" />
              <stop offset="100%" stopColor="#0F766E" stopOpacity="0.34" />
            </linearGradient>
          </defs>

          {/* Isi kaca berpendar lembut murni di dalam batas lengkungan (tanpa tepi kotak tambahan) */}
          <motion.path d={fillPath} fill={`url(#wave-fill-${uid})`} />

          {/* Lapisan 1: Aura pendaran mint-teal lembut */}
          <motion.path
            d={strokePath}
            stroke="#2DD4BF"
            strokeWidth={isDesktop ? 7 : 8}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeOpacity={0.22}
          />
          {/* Lapisan 2: Halo pendaran teal sedang */}
          <motion.path
            d={strokePath}
            stroke="#14B8A6"
            strokeWidth={isDesktop ? 3.5 : 4}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeOpacity={0.42}
          />
          {/* Lapisan 3: Inti garis cahaya teal brand CatatResik */}
          <motion.path
            d={strokePath}
            stroke={`url(#wave-stroke-${uid})`}
            strokeWidth={isDesktop ? 1.85 : 2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )}

      {/* Daftar Item Tab Interaktif */}
      {items.map((item, idx) => {
        const active = idx === safeActiveIndex;
        const hovered = hoveredIndex === idx && !active;
        const Icon = item.icon;
        const badgeCount = item.badgeCount ?? 0;

        if (isDesktop) {
          return (
            <Link
              key={item.href}
              ref={(el) => {
                itemRefs.current[idx] = el;
              }}
              href={item.href}
              aria-current={active ? "page" : undefined}
              onMouseEnter={() => setHoveredIndex(idx)}
              className={`group press-feedback relative z-10 inline-flex h-[42px] items-center justify-center gap-2 rounded-full px-5 pb-0.5 text-[13px] font-semibold transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F766E]/60 focus-visible:ring-inset ${
                active ? "text-[#0F766E]" : "text-[#525B65] hover:text-[#111827]"
              }`}
            >
              {/* Sorotan hover kaca mint lembut untuk tab non-aktif */}
              <span
                aria-hidden="true"
                className={`pointer-events-none absolute inset-x-1.5 inset-y-1.5 rounded-full bg-[#0F766E]/[0.06] transition-opacity duration-200 ${
                  hovered ? "opacity-100" : "opacity-0"
                }`}
              />

              <span className="relative flex items-center justify-center">
                <Icon
                  className={`h-4 w-4 shrink-0 transition-transform duration-200 ${
                    active
                      ? "-translate-y-[0.5px] text-[#0F766E] drop-shadow-[0_0_6px_rgba(20,184,166,0.42)]"
                      : "text-[#525B65] group-hover:-translate-y-[1px] group-hover:text-[#0F766E]"
                  }`}
                  strokeWidth={active ? 2.3 : 1.9}
                />
              </span>

              <span className="relative whitespace-nowrap tracking-[-0.01em]">{item.label}</span>

              {badgeCount > 0 && (
                <span className="num-tabular relative inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full border border-[#F59E0B]/35 bg-[#FEF3C7] px-1.5 text-[10px] font-bold text-[#B45309] shadow-[0_0_8px_rgba(245,158,11,0.28)]">
                  {badgeCount > 99 ? "99+" : badgeCount}
                </span>
              )}

              {/* Titik pendar mikro teal di bawah teks tab aktif */}
              <span
                aria-hidden="true"
                className={`pointer-events-none absolute bottom-[3.5px] left-1/2 h-[4px] w-[4px] -translate-x-1/2 rounded-full bg-[#0D9488] shadow-[0_0_8px_rgba(20,184,166,0.9)] transition-all duration-200 ${
                  active ? "scale-100 opacity-100" : "scale-0 opacity-0"
                }`}
              />
            </Link>
          );
        }

        // Varian Mobile / Tablet — layout vertikal persis referensi (Ikon -> Titik Pendar -> Label)
        return (
          <Link
            key={item.href}
            ref={(el) => {
              itemRefs.current[idx] = el;
            }}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={`group press-feedback relative z-10 flex h-[56px] flex-col items-center justify-center rounded-full px-2 transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F766E]/60 focus-visible:ring-inset ${
              active ? "text-[#0F766E]" : "text-[#525B65] active:text-[#111827]"
            }`}
          >
            <span className="relative flex items-center justify-center">
              <Icon
                className={`h-[19px] w-[19px] transition-transform duration-200 ${
                  active
                    ? "-translate-y-[1px] text-[#0F766E] drop-shadow-[0_0_7px_rgba(20,184,166,0.45)]"
                    : "text-[#525B65]"
                }`}
                strokeWidth={active ? 2.3 : 1.9}
              />
              {badgeCount > 0 && (
                <span className="num-tabular absolute -top-1.5 -right-3 flex h-[17px] min-w-[17px] items-center justify-center rounded-full bg-[#B45309] px-1 text-[9.5px] font-bold text-[#FFFFFF] shadow-[0_0_8px_rgba(180,83,9,0.45)] ring-1 ring-[#FFFFFF]">
                  {badgeCount > 99 ? "99+" : badgeCount}
                </span>
              )}
            </span>

            {/* Titik pendar ciri khas Glassy Navigation Tabs V5 di antara ikon & label */}
            <span
              aria-hidden="true"
              className={`my-[2.5px] h-[4px] w-[4px] rounded-full bg-[#0D9488] shadow-[0_0_8px_rgba(20,184,166,0.9)] transition-all duration-200 ${
                active ? "scale-100 opacity-100" : "scale-0 opacity-0"
              }`}
            />

            <span
              className={`text-[11px] leading-none font-semibold tracking-[-0.01em] transition-colors duration-200 ${
                active ? "text-[#0F766E]" : "text-[#525B65]"
              }`}
            >
              {item.shortLabel}
            </span>
          </Link>
        );
      })}
    </nav>
  );
}
