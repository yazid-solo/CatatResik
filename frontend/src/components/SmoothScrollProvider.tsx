"use client";

import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import Lenis from "lenis";
import { MotionConfig } from "motion/react";
import { usePathname } from "next/navigation";
import { useEffect, useRef, type ReactNode } from "react";

import { EASE_OUT_EXPO } from "@/lib/motion-presets";

gsap.registerPlugin(ScrollTrigger);

/**
 * Provider smooth scroll global (`Lenis`) tersinkron penuh ke `GSAP ScrollTrigger`
 * sekaligus membungkus `<MotionConfig reducedMotion="user">` untuk seluruh `motion/react`.
 *
 * Fitur pro-webapp:
 * - Inersia halus (`lerp: 0.09`, `smoothWheel: true`) + sinkron `lenis.on("scroll", ScrollTrigger.update)`
 * - Dijalankan satu detak frame lewat `gsap.ticker` dengan `lagSmoothing(0)` (anti jitter)
 * - Auto-pause (`lenis.stop()`) saat modal/sheet `[role="dialog"][aria-modal="true"]` terbuka
 *   agar scroll background terkunci rapi, sementara scroll internal `[data-lenis-prevent]` tetap mulus
 * - Auto-resize via `ResizeObserver` saat tinggi halaman berubah dinamis (filter/accordion/paginasi)
 * - Menghormati `prefers-reduced-motion: reduce` dan membersihkan seluruh listener saat unmount
 */
export function SmoothScrollProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const lenisRef = useRef<Lenis | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const finePointer = window.matchMedia("(pointer: fine)").matches;
    if (reducedMotion || !finePointer) {
      return;
    }

    const lenis = new Lenis({
      lerp: 0.09,
      wheelMultiplier: 0.95,
      smoothWheel: true,
      syncTouch: false,
      autoRaf: false,
    });
    lenisRef.current = lenis;

    const handleScroll = () => {
      ScrollTrigger.update();
    };
    lenis.on("scroll", handleScroll);

    const tickerCallback = (time: number) => {
      lenis.raf(time * 1000);
    };
    gsap.ticker.add(tickerCallback);
    gsap.ticker.lagSmoothing(0);

    // Kunci scroll halaman utama secara otomatis saat dialog/modal aktif terbuka (dikoalesensi per frame agar ringan).
    let modalLocked = false;
    let modalCheckRaf: number | null = null;
    const syncModalLock = () => {
      modalCheckRaf = null;
      const hasOpenModal = Boolean(
        document.querySelector('[role="dialog"][aria-modal="true"]'),
      );
      if (hasOpenModal && !modalLocked) {
        modalLocked = true;
        lenis.stop();
      } else if (!hasOpenModal && modalLocked) {
        modalLocked = false;
        lenis.start();
      }
    };
    const scheduleModalLockSync = () => {
      if (modalCheckRaf === null) {
        modalCheckRaf = window.requestAnimationFrame(syncModalLock);
      }
    };

    const mutationObserver = new MutationObserver(scheduleModalLockSync);
    mutationObserver.observe(document.body, { childList: true, subtree: true });
    syncModalLock();

    // Perbarui batas scroll Lenis segera via rAF & debounce ScrollTrigger.refresh agar transisi tetap 120fps.
    let resizeRaf: number | null = null;
    let refreshTimer: number | null = null;
    const resizeObserver = new ResizeObserver(() => {
      if (resizeRaf === null) {
        resizeRaf = window.requestAnimationFrame(() => {
          resizeRaf = null;
          lenis.resize();
        });
      }
      if (refreshTimer !== null) {
        window.clearTimeout(refreshTimer);
      }
      refreshTimer = window.setTimeout(() => {
        refreshTimer = null;
        ScrollTrigger.refresh();
      }, 180);
    });
    resizeObserver.observe(document.body);

    return () => {
      if (modalCheckRaf !== null) {
        window.cancelAnimationFrame(modalCheckRaf);
      }
      if (resizeRaf !== null) {
        window.cancelAnimationFrame(resizeRaf);
      }
      if (refreshTimer !== null) {
        window.clearTimeout(refreshTimer);
      }
      mutationObserver.disconnect();
      resizeObserver.disconnect();
      lenis.off("scroll", handleScroll);
      gsap.ticker.remove(tickerCallback);
      lenis.destroy();
      lenisRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (lenisRef.current) {
      lenisRef.current.start();
      lenisRef.current.scrollTo(0, { immediate: true });
    }
    const rafId = window.requestAnimationFrame(() => {
      lenisRef.current?.resize();
      ScrollTrigger.refresh();
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [pathname]);

  return (
    <MotionConfig
      reducedMotion="user"
      transition={{ duration: 0.28, ease: EASE_OUT_EXPO }}
    >
      {children}
    </MotionConfig>
  );
}
