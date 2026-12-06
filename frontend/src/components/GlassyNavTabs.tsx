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
 * Membangun path kurva lonceng cair (liquid bell-curve) sepanjang tepi bawah kapsul kaca,
 * melengkung naik secara presisi mengelilingi tab aktif seperti referensi Glassy Navigation Tabs V5.
 */
function buildWaveStrokePath(
  width: number,
  height: number,
  cx: number,
  halfSpan: number,
  peakY: number,
  bottomY: number,
  isDesktop: boolean,
): string {
  if (width <= 0 || height <= 0) return "";

  const clampedSpan = Math.max(28, Math.min(halfSpan, width * 0.45));
  const leftStart = cx - clampedSpan;
  const rightEnd = cx + clampedSpan;
  const shoulderOut = clampedSpan * (isDesktop ? 0.38 : 0.46);
  const crestIn = clampedSpan * (isDesktop ? 0.54 : 0.36);

  return [
    `M 0 ${bottomY.toFixed(2)}`,
    `L ${leftStart.toFixed(2)} ${bottomY.toFixed(2)}`,
    `C ${(leftStart + shoulderOut).toFixed(2)} ${bottomY.toFixed(2)}, ${(cx - crestIn).toFixed(2)} ${peakY.toFixed(2)}, ${cx.toFixed(2)} ${peakY.toFixed(2)}`,
    `C ${(cx + crestIn).toFixed(2)} ${peakY.toFixed(2)}, ${(rightEnd - shoulderOut).toFixed(2)} ${bottomY.toFixed(2)}, ${rightEnd.toFixed(2)} ${bottomY.toFixed(2)}`,
    `L ${width.toFixed(2)} ${bottomY.toFixed(2)}`,
  ].join(" ");
}

function buildWaveFillPath(
  width: number,
  height: number,
  cx: number,
  halfSpan: number,
  peakY: number,
  bottomY: number,
  isDesktop: boolean,
): string {
  const stroke = buildWaveStrokePath(width, height, cx, halfSpan, peakY, bottomY, isDesktop);
  if (!stroke) return "";
  return `${stroke} L ${width.toFixed(2)} ${height.toFixed(2)} L 0 ${height.toFixed(2)} Z`;
}

/**
 * Tab Navigasi Glassmorphism dengan gelombang cahaya teal-mint berpendar (Glassy Navigation Tabs V5):
 * - Kapsul frosted smoked emerald-slate glass (`backdrop-filter: blur(18px)`) + tepi spekular kaca
 * - Kurva cahaya SVG cair (`useMotionValue` + `useSpring`) meluncur mulus 60/120fps tanpa re-render React
 * - Kilau cahaya interaktif mengikuti kursor di perangkat desktop (`pointer: fine`)
 * - Titik indikator pendar + elevasi ikon halus pada tab aktif & badge coral-amber untuk tunggakan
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
  const targetHalfSpan = useMotionValue(isDesktop ? 62 : 52);
  const pillWidthMv = useMotionValue(0);
  const pillHeightMv = useMotionValue(0);
  const springCx = useSpring(targetCx, WAVE_SPRING);
  const springHalfSpan = useSpring(targetHalfSpan, WAVE_SPRING);

  const peakY = isDesktop ? 5.5 : 5;
  const bottomOffset = isDesktop ? 2.2 : 2.5;

  const strokePath = useTransform(
    [springCx, springHalfSpan, pillWidthMv, pillHeightMv],
    (values: number[]) => {
      const [cx, span, width, height] = values;
      return buildWaveStrokePath(
        width,
        height,
        cx,
        span,
        peakY,
        Math.max(peakY + 4, height - bottomOffset),
        isDesktop,
      );
    },
  );

  const fillPath = useTransform(
    [springCx, springHalfSpan, pillWidthMv, pillHeightMv],
    (values: number[]) => {
      const [cx, span, width, height] = values;
      return buildWaveFillPath(
        width,
        height,
        cx,
        span,
        peakY,
        Math.max(peakY + 4, height - bottomOffset),
        isDesktop,
      );
    },
  );

  const spotlightX = useTransform(springCx, (cx) => cx - (isDesktop ? 76 : 64));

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
        prev.centers.every((c, idx) => Math.abs(c - centers[idx]) < 0.5);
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

  // Sinkronkan posisi kurva lonceng cahaya ke tab aktif (instan pada paint awal, meluncur spring saat berpindah tab).
  useIsoLayoutEffect(() => {
    if (metrics.width === 0 || metrics.centers.length === 0) return;
    const nextCx = metrics.centers[safeActiveIndex] ?? metrics.width / 2;
    const itemWidth = metrics.widths[safeActiveIndex] ?? metrics.width / Math.max(1, items.length);
    const nextSpan = isDesktop
      ? Math.min(itemWidth * 0.58, 98)
      : Math.min(itemWidth * 0.54, 58);

    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (!hasInitializedRef.current || reducedMotion) {
      targetCx.jump(nextCx);
      springCx.jump(nextCx);
      targetHalfSpan.jump(nextSpan);
      springHalfSpan.jump(nextSpan);
      hasInitializedRef.current = true;
    } else {
      targetCx.set(nextCx);
      targetHalfSpan.set(nextSpan);
    }
  }, [
    metrics,
    safeActiveIndex,
    items.length,
    isDesktop,
    targetCx,
    springCx,
    targetHalfSpan,
    springHalfSpan,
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
          ? "inline-flex h-[50px] items-center gap-1 px-3"
          : "grid h-[64px] w-full grid-cols-3 items-center px-3.5 sm:px-5"
      } ${className}`}
    >
      {/* Lapisan kilau spekular tipis atas & sorotan kursor interaktif */}
      <span
        aria-hidden="true"
        className="glassy-nav-sheen pointer-events-none absolute inset-0 rounded-full"
      />

      {/* Pendaran cahaya radial lembut yang mengikuti kubah tab aktif */}
      {ready && (
        <motion.span
          aria-hidden="true"
          style={{ x: spotlightX }}
          className={`pointer-events-none absolute bottom-0 left-0 rounded-full ${
            isDesktop ? "h-[46px] w-[152px]" : "h-[58px] w-[128px]"
          }`}
        >
          <span className="block h-full w-full rounded-full bg-[radial-gradient(ellipse_at_50%_92%,rgba(94,234,212,0.42)_0%,rgba(20,184,166,0.18)_44%,rgba(15,118,110,0)_76%)]" />
        </motion.span>
      )}

      {/* Kurva gelombang cahaya SVG cair (multi-layer pendaran tajam tanpa blur GPU berat) */}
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
              <stop offset="0%" stopColor="#5EEAD4" stopOpacity="0.26" />
              <stop offset="52%" stopColor="#14B8A6" stopOpacity="0.11" />
              <stop offset="100%" stopColor="#0F766E" stopOpacity="0.03" />
            </linearGradient>
            <linearGradient id={`wave-stroke-${uid}`} x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#2DD4BF" stopOpacity="0.45" />
              <stop offset="20%" stopColor="#5EEAD4" stopOpacity="0.92" />
              <stop offset="50%" stopColor="#CCFBF1" stopOpacity="1" />
              <stop offset="80%" stopColor="#5EEAD4" stopOpacity="0.92" />
              <stop offset="100%" stopColor="#2DD4BF" stopOpacity="0.45" />
            </linearGradient>
          </defs>

          {/* Isi kaca berpendar lembut di bawah kurva lonceng */}
          <motion.path d={fillPath} fill={`url(#wave-fill-${uid})`} />

          {/* Lapisan 1: Aura pendaran lebar lembut */}
          <motion.path
            d={strokePath}
            stroke="#2DD4BF"
            strokeWidth={isDesktop ? 8 : 9}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeOpacity={0.16}
          />
          {/* Lapisan 2: Halo pendaran sedang */}
          <motion.path
            d={strokePath}
            stroke="#5EEAD4"
            strokeWidth={isDesktop ? 4 : 4.5}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeOpacity={0.42}
          />
          {/* Lapisan 3: Inti garis cahaya kristal */}
          <motion.path
            d={strokePath}
            stroke={`url(#wave-stroke-${uid})`}
            strokeWidth={isDesktop ? 1.7 : 1.85}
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
              className={`group press-feedback relative z-10 inline-flex h-[42px] items-center justify-center gap-2 rounded-full px-4 text-[13px] font-semibold transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5EEAD4]/80 focus-visible:ring-inset ${
                active
                  ? "text-[#F0FDFA]"
                  : "text-[#E2E8F0]/75 hover:text-[#FFFFFF]"
              }`}
            >
              {/* Sorotan hover kaca lembut untuk tab non-aktif */}
              <span
                aria-hidden="true"
                className={`pointer-events-none absolute inset-x-1 inset-y-1 rounded-full bg-[#FFFFFF]/[0.07] transition-opacity duration-200 ${
                  hovered ? "opacity-100" : "opacity-0"
                }`}
              />

              <span className="relative flex items-center justify-center">
                <Icon
                  className={`h-4 w-4 shrink-0 transition-transform duration-200 ${
                    active
                      ? "text-[#7DF9E8] -translate-y-[0.5px] drop-shadow-[0_0_8px_rgba(94,234,212,0.72)]"
                      : "text-[#CBD5E1]/85 group-hover:-translate-y-[1px] group-hover:text-[#99F6E4]"
                  }`}
                  strokeWidth={active ? 2.3 : 1.9}
                />
              </span>

              <span className="relative whitespace-nowrap tracking-[-0.01em]">{item.label}</span>

              {badgeCount > 0 && (
                <span className="num-tabular relative inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-gradient-to-br from-[#FB923C] to-[#EA580C] px-1.5 text-[10px] font-bold text-[#FFFFFF] shadow-[0_0_10px_rgba(251,146,60,0.55)] ring-1 ring-[#FFFFFF]/35">
                  {badgeCount > 99 ? "99+" : badgeCount}
                </span>
              )}

              {/* Titik pendar mikro pada tab aktif */}
              <span
                aria-hidden="true"
                className={`pointer-events-none absolute bottom-[3px] left-1/2 h-[3.5px] w-[3.5px] -translate-x-1/2 rounded-full bg-[#7DF9E8] shadow-[0_0_8px_#2DD4BF] transition-all duration-200 ${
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
            className={`group press-feedback relative z-10 flex h-[56px] flex-col items-center justify-center rounded-full px-2 transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5EEAD4]/80 focus-visible:ring-inset ${
              active ? "text-[#FFFFFF]" : "text-[#E2E8F0]/72 active:text-[#FFFFFF]"
            }`}
          >
            <span className="relative flex items-center justify-center">
              <Icon
                className={`h-[20px] w-[20px] transition-transform duration-200 ${
                  active
                    ? "-translate-y-[1px] text-[#99F6E4] drop-shadow-[0_0_9px_rgba(94,234,212,0.75)]"
                    : "text-[#E2E8F0]/80"
                }`}
                strokeWidth={active ? 2.25 : 1.85}
              />
              {badgeCount > 0 && (
                <span className="num-tabular absolute -top-1.5 -right-3 flex h-[17px] min-w-[17px] items-center justify-center rounded-full bg-gradient-to-br from-[#FB923C] to-[#EA580C] px-1 text-[9.5px] font-bold text-[#FFFFFF] shadow-[0_0_10px_rgba(251,146,60,0.6)] ring-1 ring-[#0F2321]">
                  {badgeCount > 99 ? "99+" : badgeCount}
                </span>
              )}
            </span>

            {/* Titik pendar ciri khas Glassy Navigation Tabs V5 di antara ikon & label */}
            <span
              aria-hidden="true"
              className={`my-[2.5px] h-[3.5px] w-[3.5px] rounded-full bg-[#7DF9E8] shadow-[0_0_8px_#2DD4BF] transition-all duration-200 ${
                active ? "scale-100 opacity-100" : "scale-0 opacity-0"
              }`}
            />

            <span
              className={`text-[11px] leading-none font-semibold tracking-[-0.01em] transition-colors duration-200 ${
                active ? "text-[#F0FDFA]" : "text-[#CBD5E1]/78"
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
