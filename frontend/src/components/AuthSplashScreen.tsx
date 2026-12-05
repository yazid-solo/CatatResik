"use client";

import gsap from "gsap";
import { ArrowRight } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

const TAGLINE_WORDS = ["Buku", "Kas", "Digital", "UMKM", "Laundry"];

/** Batas pengaman mutlak (ms) agar Splash tidak pernah macet meski tab sempat di-throttle browser. */
const SPLASH_WATCHDOG_MS = 4_200;

interface AuthSplashScreenProps {
  /** Fungsi/ref untuk mengambil kontainer logo tujuan (`BrandMark`) yang sedang aktif (Desktop/Mobile). */
  getTargetLogoEl: () => HTMLDivElement | null;
  /** Ref pembungkus kartu Double-Slider agar diungkap mulus di GPU tanpa memicu React re-render saat terbang. */
  cardContainerRef: RefObject<HTMLDivElement | null>;
  /** Dipanggil saat logo mulai terbang masuk menuju slot logo di dalam kartu Masuk/Daftar. */
  onDockStart: () => void;
  /** Dipanggil tepat saat logo mendarat presisi di atas `BrandMark` (siap tampilkan logo asli). */
  onLogoLanded: () => void;
  /** Dipanggil setelah handoff selesai dan overlay splash siap di-unmount bersih. */
  onComplete: () => void;
  /**
   * Opsional: path file `.svg` kustom (mis. `/icons/splash-custom.svg`) di `frontend/public/`
   * bila ingin merender file SVG animasi terpisah sebagai ganti animasi vektor bawaan CatatResik.
   */
  customSvgSrc?: string;
}

/**
 * Splash Screen pembuka dengan transisi Shared-Element Logo Docking (`GSAP FLIP`):
 * 1. Berbagi SATU lapisan `<LaundryBubblesBackground />` dengan halaman Masuk/Daftar (bebas duplikasi layer GPU).
 * 2. Animasi vektor bebas filter SVG berat per-frame (zero CPU re-blur), lalu bertukar ke tekstur SVG statis
 *    tepat sebelum terbang menuju `BrandLockupPlaque` di jalur GPU compositor 60/120fps.
 * 3. Aman terhadap React 19 Strict Mode (reset ref pada setiap siklus mount) & dilengkapi watchdog pengaman
 *    agar tidak pernah macet pada perangkat lambat maupun perpindahan tab.
 */
export function AuthSplashScreen({
  getTargetLogoEl,
  cardContainerRef,
  onDockStart,
  onLogoLanded,
  onComplete,
  customSvgSrc,
}: AuthSplashScreenProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const logoFlightRef = useRef<HTMLDivElement | null>(null);
  const introTlRef = useRef<gsap.core.Timeline | null>(null);
  const dockTlRef = useRef<gsap.core.Timeline | null>(null);
  const watchdogRef = useRef<number | null>(null);
  const dockingStartedRef = useRef(false);
  const completedRef = useRef(false);

  const callbacksRef = useRef({
    getTargetLogoEl,
    onDockStart,
    onLogoLanded,
    onComplete,
  });
  callbacksRef.current = {
    getTargetLogoEl,
    onDockStart,
    onLogoLanded,
    onComplete,
  };

  const clearWatchdog = () => {
    if (watchdogRef.current !== null) {
      window.clearTimeout(watchdogRef.current);
      watchdogRef.current = null;
    }
  };

  const revealCardImmediately = () => {
    const cardEl = cardContainerRef.current;
    if (!cardEl) return;
    gsap.killTweensOf(cardEl);
    gsap.set(cardEl, { clearProps: "opacity,pointerEvents" });
  };

  const finalizeSplash = () => {
    if (completedRef.current) return;
    completedRef.current = true;
    clearWatchdog();
    revealCardImmediately();
    callbacksRef.current.onLogoLanded();
    callbacksRef.current.onComplete();
  };

  const launchDockTransition = (fast = false) => {
    if (dockingStartedRef.current || completedRef.current) return;
    dockingStartedRef.current = true;

    if (introTlRef.current) {
      introTlRef.current.kill();
      introTlRef.current = null;
    }

    const stageEl = stageRef.current;
    const sourceEl = logoFlightRef.current;
    const cardEl = cardContainerRef.current;
    const targetEl = callbacksRef.current.getTargetLogoEl();

    if (!stageEl || !sourceEl) {
      callbacksRef.current.onDockStart();
      finalizeSplash();
      return;
    }

    // Bebaskan klik ke kartu di bawah begitu transisi docking dimulai.
    stageEl.style.pointerEvents = "none";

    // Tukar inline SVG ke tekstur raster SVG identik agar fase terbang murni 60/120fps di GPU.
    const vectorEl = stageEl.querySelector("[data-splash-vector]") as HTMLElement | null;
    const flightImgEl = stageEl.querySelector("[data-splash-flight-img]") as HTMLImageElement | null;
    if (vectorEl && flightImgEl && flightImgEl.complete && flightImgEl.naturalWidth > 0) {
      gsap.set(flightImgEl, { opacity: 1 });
      gsap.set(vectorEl, { display: "none" });
    } else {
      gsap.set(
        stageEl.querySelectorAll(
          "[data-splash-body], [data-splash-head], [data-splash-tablet], [data-splash-hands], [data-splash-line-1], [data-splash-line-2], [data-splash-word-catat], [data-splash-word-resik], [data-splash-custom]",
        ),
        { opacity: 1, x: 0, y: 0, scale: 1, scaleX: 1, rotate: 0 },
      );
    }

    const fadeOutDur = fast ? 0.18 : 0.26;
    const flightDur = fast ? 0.42 : 0.6;
    const cardRevealDur = fast ? 0.34 : 0.5;

    const dockTl = gsap.timeline({
      onComplete: () => {
        finalizeSplash();
      },
    });
    dockTlRef.current = dockTl;

    // 1. Pudarkan elemen pendamping (halo, tagline, subteks, progres, tombol Lewati, grid tipis) di GPU
    dockTl.to(
      stageEl.querySelectorAll(
        "[data-splash-halo], [data-splash-text-block], [data-splash-progress-wrap], [data-splash-skip], [data-splash-backdrop]",
      ),
      {
        opacity: 0,
        force3D: true,
        duration: fadeOutDur,
        ease: "power2.out",
      },
      0,
    );

    // 2. Ungkap kartu Double-Slider secara halus di GPU tanpa memicu React re-render di tengah penerbangan
    if (cardEl) {
      cardEl.style.pointerEvents = "auto";
      dockTl.fromTo(
        cardEl,
        { opacity: 0 },
        {
          opacity: 1,
          duration: cardRevealDur,
          ease: "power2.out",
        },
        0.05,
      );
    }

    // 3. Hitung koordinat & skala presisi menuju jangkar logo di dalam kartu Masuk/Daftar
    const sourceRect = sourceEl.getBoundingClientRect();
    const targetRect = targetEl?.getBoundingClientRect();

    if (targetRect && targetRect.width > 0 && targetRect.height > 0 && sourceRect.height > 0) {
      const dx =
        targetRect.left + targetRect.width / 2 - (sourceRect.left + sourceRect.width / 2);
      const dy =
        targetRect.top + targetRect.height / 2 - (sourceRect.top + sourceRect.height / 2);
      const scale = targetRect.height / sourceRect.height;

      dockTl.to(
        sourceEl,
        {
          x: dx,
          y: dy,
          scale,
          force3D: true,
          transformOrigin: "50% 50%",
          duration: flightDur,
          ease: "power3.inOut",
        },
        0.03,
      );

      // Tepat saat mendarat: nyalakan BrandMark asli di bawahnya, lalu crossfade bersih 90ms
      dockTl.call(
        () => {
          callbacksRef.current.onLogoLanded();
        },
        undefined,
        0.03 + flightDur,
      );

      dockTl.to(
        sourceEl,
        {
          opacity: 0,
          duration: 0.09,
          ease: "none",
        },
        0.03 + flightDur,
      );
    } else {
      callbacksRef.current.onDockStart();
      dockTl.to(
        sourceEl,
        {
          opacity: 0,
          y: -16,
          scale: 0.88,
          force3D: true,
          duration: 0.32,
          ease: "power3.out",
        },
        0.03,
      );
    }
  };

  useIsomorphicLayoutEffect(() => {
    if (typeof window === "undefined") return;

    // Reset flag secara eksplisit di awal effect agar 100% kebal terhadap double-mount React Strict Mode.
    dockingStartedRef.current = false;
    completedRef.current = false;

    const prefersReducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    if (prefersReducedMotion) {
      callbacksRef.current.onDockStart();
      finalizeSplash();
      return;
    }

    // Watchdog pengaman mutlak agar splash tidak pernah macet meski tab sempat tidak aktif.
    watchdogRef.current = window.setTimeout(() => {
      if (!completedRef.current) {
        if (!dockingStartedRef.current) {
          launchDockTransition(true);
        } else {
          finalizeSplash();
        }
      }
    }, SPLASH_WATCHDOG_MS);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" || e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        launchDockTransition(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);

    const ctx = gsap.context(() => {
      const tl = gsap.timeline({
        defaults: { ease: "power3.out" },
        onComplete: () => {
          launchDockTransition(false);
        },
      });
      introTlRef.current = tl;

      if (customSvgSrc) {
        tl.to("[data-splash-halo]", { scale: 1, opacity: 1, duration: 0.52 }, 0)
          .to(
            "[data-splash-custom]",
            { y: 0, scale: 1, opacity: 1, duration: 0.62, ease: "back.out(1.35)" },
            0.05,
          )
          .to(
            "[data-splash-tag-word]",
            { yPercent: 0, opacity: 1, duration: 0.4, stagger: 0.04 },
            0.46,
          )
          .to("[data-splash-sub]", { y: 0, opacity: 1, duration: 0.32 }, 0.68)
          .to("[data-splash-skip]", { y: 0, opacity: 1, duration: 0.25 }, 0.3)
          .to("[data-splash-progress]", { scaleX: 1, duration: 1.18, ease: "power2.inOut" }, 0.04)
          .to({}, { duration: 0.08 });
        return;
      }

      // Fase 1: Koreografi vektor logo ringan bebas CPU filter (~1,24 dtk) -> langsung menyambung ke Docking
      tl.fromTo(
        "[data-splash-halo]",
        { scale: 0.8, opacity: 0 },
        { scale: 1, opacity: 1, duration: 0.52 },
        0,
      )
        .fromTo(
          "[data-splash-body]",
          { y: 24, opacity: 0, scale: 0.94, transformOrigin: "50% 100%" },
          { y: 0, opacity: 1, scale: 1, duration: 0.46 },
          0.04,
        )
        .fromTo(
          "[data-splash-head]",
          { y: 18, opacity: 0, scale: 0.88, transformOrigin: "50% 65%" },
          { y: 0, opacity: 1, scale: 1, duration: 0.48, ease: "back.out(1.4)" },
          0.1,
        )
        .fromTo(
          "[data-splash-tablet]",
          { y: 16, opacity: 0, scale: 0.92, transformOrigin: "50% 70%" },
          { y: 0, opacity: 1, scale: 1, duration: 0.38 },
          0.2,
        )
        .fromTo(
          "[data-splash-hands]",
          { y: 12, opacity: 0 },
          { y: 0, opacity: 1, duration: 0.3 },
          0.28,
        )
        .fromTo(
          "[data-splash-line-1]",
          { scaleX: 0, opacity: 0, transformOrigin: "0% 50%" },
          { scaleX: 1, opacity: 1, duration: 0.24, ease: "power2.out" },
          0.38,
        )
        .fromTo(
          "[data-splash-line-2]",
          { scaleX: 0, opacity: 0, transformOrigin: "0% 50%" },
          { scaleX: 1, opacity: 1, duration: 0.22, ease: "power2.out" },
          0.5,
        )
        .to(
          "[data-splash-stylus]",
          {
            x: -7,
            y: -3,
            rotate: -4,
            transformOrigin: "80% 80%",
            duration: 0.18,
            yoyo: true,
            repeat: 1,
            ease: "sine.inOut",
          },
          0.4,
        )
        .to(
          "[data-splash-eyes]",
          {
            scaleY: 0.16,
            transformOrigin: "50% 55%",
            duration: 0.08,
            yoyo: true,
            repeat: 1,
            ease: "power2.inOut",
          },
          0.62,
        )
        .fromTo(
          "[data-splash-word-catat]",
          { y: 16, opacity: 0 },
          { y: 0, opacity: 1, duration: 0.38 },
          0.5,
        )
        .fromTo(
          "[data-splash-word-resik]",
          { y: 16, opacity: 0 },
          { y: 0, opacity: 1, duration: 0.38 },
          0.58,
        )
        .fromTo(
          "[data-splash-tag-word]",
          { yPercent: 110, opacity: 0 },
          { yPercent: 0, opacity: 1, duration: 0.38, stagger: 0.04 },
          0.66,
        )
        .fromTo(
          "[data-splash-sub]",
          { y: 8, opacity: 0 },
          { y: 0, opacity: 1, duration: 0.3 },
          0.86,
        )
        .fromTo(
          "[data-splash-skip]",
          { y: -6, opacity: 0 },
          { y: 0, opacity: 1, duration: 0.24 },
          0.32,
        )
        .fromTo(
          "[data-splash-progress]",
          { scaleX: 0, transformOrigin: "0% 50%" },
          { scaleX: 1, duration: 1.18, ease: "power2.inOut" },
          0.04,
        )
        .to({}, { duration: 0.06 });
    }, stageRef);

    return () => {
      clearWatchdog();
      window.removeEventListener("keydown", onKeyDown);
      if (dockTlRef.current) {
        dockTlRef.current.kill();
        dockTlRef.current = null;
      }
      if (introTlRef.current) {
        introTlRef.current.kill();
        introTlRef.current = null;
      }
      ctx.revert();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customSvgSrc]);

  return (
    <div
      ref={stageRef}
      role="status"
      aria-live="polite"
      aria-label="Memuat CatatResik"
      data-lenis-prevent
      className="fixed inset-0 z-50 flex flex-col items-center justify-center overflow-hidden px-5 select-none"
    >
      {/* Aksen grid & halo lembut transparan (gelembung sabun tunggal tetap terlihat jernih di bawahnya) */}
      <div
        data-splash-backdrop
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 will-change-[opacity]"
      >
        <div
          className="absolute inset-0 opacity-70"
          style={{
            backgroundImage:
              "radial-gradient(circle at 50% 42%, rgba(240, 253, 250, 0.72) 0%, rgba(247, 248, 246, 0.35) 42%, rgba(247, 248, 246, 0) 74%)",
          }}
        />
        <div
          className="absolute inset-0 opacity-[0.34]"
          style={{
            backgroundImage:
              "linear-gradient(to right, #DDE5E2 1px, transparent 1px), linear-gradient(to bottom, #DDE5E2 1px, transparent 1px)",
            backgroundSize: "48px 48px",
            maskImage: "radial-gradient(ellipse 68% 58% at 50% 46%, #000 10%, transparent 78%)",
            WebkitMaskImage:
              "radial-gradient(ellipse 68% 58% at 50% 46%, #000 10%, transparent 78%)",
          }}
        />
      </div>

      {/* Tombol Lewati cepat & elegan di kanan atas */}
      <button
        type="button"
        data-splash-skip
        data-splash-initial
        style={{ opacity: 0 }}
        onClick={() => launchDockTransition(true)}
        className="press-feedback group absolute top-4 right-4 z-20 inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-full border border-[#E5E7E2] bg-[#FFFFFF]/95 px-3.5 text-xs font-semibold text-[#525B65] shadow-2xs hover:border-[#0F766E]/40 hover:text-[#0F766E] sm:top-6 sm:right-6"
      >
        <span>Lewati</span>
        <ArrowRight className="h-3.5 w-3.5 transition-transform duration-200 group-hover:translate-x-0.5" />
      </button>

      {/* Panggung Utama Splash */}
      <div className="relative z-10 flex w-full max-w-sm flex-col items-center text-center">
        <div className="relative flex items-center justify-center">
          {/* Lingkaran bingkai halus di belakang logo */}
          <div
            data-splash-halo
            data-splash-initial
            style={{ opacity: 0 }}
            aria-hidden="true"
            className="absolute h-48 w-48 rounded-full border border-[#0F766E]/14 bg-[#FFFFFF]/72 sm:h-56 sm:w-56"
          />

          {/* Kontainer logo terbang dengan rasio persis 687:761 sama seperti BrandMark */}
          <div
            ref={logoFlightRef}
            className="relative z-20 aspect-[687/761] h-44 will-change-transform backface-hidden sm:h-52"
          >
            {customSvgSrc ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                data-splash-custom
                data-splash-initial
                style={{ opacity: 0, transform: "translateY(22px) scale(0.9)" }}
                src={customSvgSrc}
                alt="Animasi CatatResik"
                className="h-full w-full object-contain"
              />
            ) : (
              <>
                {/* Tekstur logo ringan (identik 1:1 dengan BrandMark) khusus saat fase terbang 60/120fps */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  data-splash-flight-img
                  src="/icons/catatresik-logo.svg"
                  alt=""
                  aria-hidden="true"
                  decoding="sync"
                  fetchPriority="high"
                  style={{ opacity: 0 }}
                  className="pointer-events-none absolute inset-0 block h-full w-full object-contain"
                />
                {/* Vektor animasi ringan tanpa <filter> SVG per-frame (zero CPU Gaussian blur) */}
                <svg
                  data-splash-vector
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="168 89 687 761"
                  role="img"
                  aria-label="Animasi Logo CatatResik"
                  style={{ filter: "drop-shadow(0 8px 14px rgba(6, 78, 71, 0.16))" }}
                  className="block h-full w-full overflow-visible"
                >
                  <defs>
                    <linearGradient id="sp-teal" x1="0" y1="0" x2="1" y2="1">
                      <stop offset="0" stopColor="#2dd4bf" />
                      <stop offset=".45" stopColor="#0f9488" />
                      <stop offset="1" stopColor="#064e47" />
                    </linearGradient>
                    <linearGradient id="sp-mint" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0" stopColor="#f0fffc" />
                      <stop offset=".6" stopColor="#b8f7ec" />
                      <stop offset="1" stopColor="#7fe6d6" />
                    </linearGradient>
                    <linearGradient id="sp-glass" x1="0" y1="0" x2="1" y2="1">
                      <stop offset="0" stopColor="#fff" stopOpacity=".55" />
                      <stop offset=".5" stopColor="#fff" stopOpacity=".08" />
                      <stop offset="1" stopColor="#fff" stopOpacity="0" />
                    </linearGradient>
                    <linearGradient id="sp-rim" x1="0" y1="0" x2="1" y2="1">
                      <stop offset="0" stopColor="#b9fff3" />
                      <stop offset=".5" stopColor="#5eead4" stopOpacity=".2" />
                      <stop offset="1" stopColor="#5eead4" stopOpacity="0" />
                    </linearGradient>
                    <linearGradient id="sp-screen" x1="0" y1="0" x2="1" y2="1">
                      <stop offset="0" stopColor="#243247" />
                      <stop offset="1" stopColor="#070b14" />
                    </linearGradient>
                    <linearGradient id="sp-bezel" x1="0" y1="0" x2="1" y2="1">
                      <stop offset="0" stopColor="#fff" />
                      <stop offset=".5" stopColor="#cbd5e1" />
                      <stop offset="1" stopColor="#8e9aaa" />
                    </linearGradient>
                    <clipPath id="sp-headClip">
                      <circle cx="512" cy="272" r="143" />
                    </clipPath>
                    <clipPath id="sp-bodyClip">
                      <path d="M325 648 C325 520 410 430 512 430 C614 430 698 520 698 648 Z" />
                    </clipPath>
                    <linearGradient
                      id="sp-t1"
                      gradientUnits="userSpaceOnUse"
                      x1="0"
                      y1="757.36"
                      x2="0"
                      y2="838"
                    >
                      <stop offset="0" stopColor="#1a2332" />
                      <stop offset="1" stopColor="#0b1220" />
                    </linearGradient>
                    <linearGradient
                      id="sp-t2"
                      gradientUnits="userSpaceOnUse"
                      x1="0"
                      y1="757.36"
                      x2="0"
                      y2="838"
                    >
                      <stop offset="0" stopColor="#0c7d73" />
                      <stop offset=".5" stopColor="#0a6a62" />
                      <stop offset="1" stopColor="#08554f" />
                    </linearGradient>
                  </defs>

                  <g>
                    {/* Lapisan 1: Bahu & Badan */}
                    <g data-splash-body data-splash-initial style={{ opacity: 0 }}>
                      <path
                        d="M325 648 C325 520 410 430 512 430 C614 430 698 520 698 648 Z"
                        fill="url(#sp-teal)"
                      />
                      <g clipPath="url(#sp-bodyClip)">
                        <ellipse
                          cx="440"
                          cy="480"
                          rx="150"
                          ry="70"
                          fill="url(#sp-glass)"
                          transform="rotate(-18 440 480)"
                        />
                      </g>
                      <path
                        d="M325 648 C325 520 410 430 512 430 C614 430 698 520 698 648"
                        fill="none"
                        stroke="url(#sp-rim)"
                        strokeWidth="4"
                        strokeLinecap="round"
                      />
                    </g>

                    {/* Lapisan 2: Kepala & Ekspresi Wajah Ramah */}
                    <g data-splash-head data-splash-initial style={{ opacity: 0 }}>
                      <circle cx="512" cy="272" r="143" fill="url(#sp-teal)" />
                      <g clipPath="url(#sp-headClip)">
                        <ellipse
                          cx="450"
                          cy="170"
                          rx="120"
                          ry="52"
                          fill="url(#sp-glass)"
                          transform="rotate(-24 450 170)"
                        />
                      </g>
                      <circle
                        cx="512"
                        cy="272"
                        r="141"
                        fill="none"
                        stroke="url(#sp-rim)"
                        strokeWidth="4"
                      />
                      <path
                        d="M404 272 C460 268 530 250 565 207 C580 240 605 262 620 275 C620 340 575 385 512 385 C450 385 404 335 404 272 Z"
                        fill="url(#sp-mint)"
                      />
                      <path
                        d="M420 300 C430 350 470 372 512 372"
                        fill="none"
                        stroke="#fff"
                        strokeOpacity=".55"
                        strokeWidth="5"
                        strokeLinecap="round"
                      />
                      <g fill="none" stroke="#0b1220" strokeLinecap="round" strokeLinejoin="round">
                        <g data-splash-eyes>
                          <path d="M447 302 Q461 285 475 302" strokeWidth="7" />
                          <path d="M547 302 Q561 285 575 302" strokeWidth="7" />
                        </g>
                        <path d="M478 338 Q512 360 546 338" strokeWidth="9" />
                      </g>
                    </g>

                    {/* Lapisan 3: Tablet Buku Kas Digital + 2 Baris Nota Cerah (bebas feGaussianBlur) */}
                    <g data-splash-tablet data-splash-initial style={{ opacity: 0 }}>
                      <rect x="434" y="465" width="156" height="187" rx="30" fill="url(#sp-bezel)" />
                      <rect x="447" y="478" width="130" height="170" rx="20" fill="url(#sp-screen)" />
                      <path
                        d="M447 520 V498 a20 20 0 0 1 20 -20 H500 L447 560 Z"
                        fill="#fff"
                        opacity=".10"
                      />
                      <g fill="#7ff5e1">
                        <rect
                          data-splash-line-1
                          data-splash-initial
                          style={{ opacity: 0 }}
                          x="467"
                          y="511"
                          width="89"
                          height="14"
                          rx="7"
                        />
                        <rect
                          data-splash-line-2
                          data-splash-initial
                          style={{ opacity: 0 }}
                          x="467"
                          y="545"
                          width="68"
                          height="14"
                          rx="7"
                        />
                      </g>
                    </g>

                    {/* Lapisan 4: Tangan Kiri & Stylus Kanan */}
                    <g data-splash-hands data-splash-initial style={{ opacity: 0 }}>
                      <circle
                        cx="435"
                        cy="601"
                        r="34"
                        fill="url(#sp-mint)"
                        stroke="#0b1220"
                        strokeWidth="7"
                      />
                      <ellipse
                        cx="426"
                        cy="589"
                        rx="14"
                        ry="8"
                        fill="#fff"
                        opacity=".6"
                        transform="rotate(-30 426 589)"
                      />
                      <g data-splash-stylus>
                        <line
                          x1="545"
                          y1="578"
                          x2="595"
                          y2="615"
                          stroke="#0b1220"
                          strokeWidth="38"
                          strokeLinecap="round"
                        />
                        <line
                          x1="545"
                          y1="578"
                          x2="595"
                          y2="615"
                          stroke="url(#sp-mint)"
                          strokeWidth="24"
                          strokeLinecap="round"
                        />
                        <circle
                          cx="595"
                          cy="612"
                          r="32"
                          fill="url(#sp-mint)"
                          stroke="#0b1220"
                          strokeWidth="7"
                        />
                        <circle
                          cx="595"
                          cy="612"
                          r="17"
                          fill="url(#sp-mint)"
                          stroke="#0b1220"
                          strokeWidth="4"
                        />
                      </g>
                    </g>
                  </g>

                  {/* Lapisan 5: Wordmark "Catat" + "Resik" */}
                  <path
                    data-splash-word-catat
                    data-splash-initial
                    style={{ opacity: 0 }}
                    d="M263.44 839.34Q254.48 839.34 246.8 836.1Q239.13 832.85 233.42 827.02Q227.71 821.2 224.52 813.36Q221.32 805.52 221.32 796.22Q221.32 786.93 224.46 779.03Q227.6 771.14 233.31 765.37Q239.02 759.6 246.69 756.41Q254.36 753.22 263.44 753.22Q272.51 753.22 279.73 756.24Q286.96 759.26 292 764.3Q297.04 769.34 299.16 775.5L283.82 782.9Q281.69 776.85 276.37 772.87Q271.05 768.9 263.44 768.9Q256.04 768.9 250.44 772.37Q244.84 775.84 241.76 781.94Q238.68 788.05 238.68 796.22Q238.68 804.4 241.76 810.56Q244.84 816.72 250.44 820.19Q256.04 823.66 263.44 823.66Q271.05 823.66 276.37 819.69Q281.69 815.71 283.82 809.66L299.16 817.06Q297.04 823.22 292 828.26Q286.96 833.3 279.73 836.32Q272.51 839.34 263.44 839.34ZM325.83 839.34Q319.22 839.34 314.4 837.22Q309.59 835.09 307.01 831.11Q304.44 827.14 304.44 821.65Q304.44 816.5 306.79 812.52Q309.14 808.54 314.01 805.86Q318.88 803.17 326.16 802.05L344.87 799.02V811.34L329.19 814.14Q325.6 814.82 323.7 816.44Q321.8 818.06 321.8 821.09Q321.8 823.89 323.92 825.46Q326.05 827.02 329.19 827.02Q333.33 827.02 336.47 825.23Q339.6 823.44 341.34 820.36Q343.08 817.28 343.08 813.58V797.68Q343.08 794.21 340.33 791.86Q337.59 789.5 332.88 789.5Q328.4 789.5 324.99 791.97Q321.57 794.43 320 798.46L306.56 792.08Q308.36 786.93 312.28 783.23Q316.2 779.54 321.68 777.52Q327.17 775.5 333.67 775.5Q341.4 775.5 347.33 778.3Q353.27 781.1 356.57 786.09Q359.88 791.07 359.88 797.68V838H344.2V828.14L348 827.47Q345.32 831.5 342.07 834.14Q338.82 836.77 334.79 838.06Q330.76 839.34 325.83 839.34ZM399.53 838.67Q388.44 838.67 382.34 832.68Q376.24 826.69 376.24 815.94V791.41H365.93V776.85H366.49Q371.2 776.85 373.72 774.5Q376.24 772.14 376.24 767.44V762.96H393.04V776.85H407.37V791.41H393.04V814.82Q393.04 817.95 394.16 820.02Q395.28 822.1 397.63 823.1Q399.98 824.11 403.45 824.11Q404.24 824.11 405.24 824Q406.25 823.89 407.37 823.78V838Q405.69 838.22 403.56 838.45Q401.44 838.67 399.53 838.67ZM435.16 839.34Q428.55 839.34 423.73 837.22Q418.92 835.09 416.34 831.11Q413.76 827.14 413.76 821.65Q413.76 816.5 416.12 812.52Q418.47 808.54 423.34 805.86Q428.21 803.17 435.49 802.05L454.2 799.02V811.34L438.52 814.14Q434.93 814.82 433.03 816.44Q431.12 818.06 431.12 821.09Q431.12 823.89 433.25 825.46Q435.38 827.02 438.52 827.02Q442.66 827.02 445.8 825.23Q448.93 823.44 450.67 820.36Q452.4 817.28 452.4 813.58V797.68Q452.4 794.21 449.66 791.86Q446.92 789.5 442.21 789.5Q437.73 789.5 434.32 791.97Q430.9 794.43 429.33 798.46L415.89 792.08Q417.68 786.93 421.6 783.23Q425.52 779.54 431.01 777.52Q436.5 775.5 443 775.5Q450.72 775.5 456.66 778.3Q462.6 781.1 465.9 786.09Q469.2 791.07 469.2 797.68V838H453.52V828.14L457.33 827.47Q454.64 831.5 451.4 834.14Q448.15 836.77 444.12 838.06Q440.08 839.34 435.16 839.34ZM508.86 838.67Q497.77 838.67 491.67 832.68Q485.56 826.69 485.56 815.94V791.41H475.26V776.85H475.82Q480.52 776.85 483.04 774.5Q485.56 772.14 485.56 767.44V762.96H502.36V776.85H516.7V791.41H502.36V814.82Q502.36 817.95 503.48 820.02Q504.6 822.1 506.96 823.1Q509.31 824.11 512.78 824.11Q513.56 824.11 514.57 824Q515.58 823.89 516.7 823.78V838Q515.02 838.22 512.89 838.45Q510.76 838.67 508.86 838.67Z"
                    fill="url(#sp-t1)"
                  />
                  <path
                    data-splash-word-resik
                    data-splash-initial
                    style={{ opacity: 0 }}
                    d="M526.79 838V754.56H558.71Q567.33 754.56 574 757.58Q580.66 760.61 584.47 766.54Q588.28 772.48 588.28 781.22Q588.28 789.73 584.36 795.72Q580.44 801.71 573.83 804.74L592.87 838H573.38L552.77 801.15L563.97 807.76H544.15V838ZM544.15 792.64H558.82Q562.52 792.64 565.2 791.18Q567.89 789.73 569.4 787.15Q570.92 784.58 570.92 781.22Q570.92 777.74 569.4 775.17Q567.89 772.59 565.2 771.14Q562.52 769.68 558.82 769.68H544.15ZM625.36 839.34Q615.61 839.34 608.44 835.03Q601.28 830.72 597.36 823.44Q593.44 816.16 593.44 807.31Q593.44 798.13 597.52 790.96Q601.61 783.79 608.56 779.65Q615.5 775.5 624.24 775.5Q631.52 775.5 637.12 777.8Q642.72 780.1 646.58 784.24Q650.44 788.38 652.46 793.82Q654.48 799.25 654.48 805.63Q654.48 807.42 654.31 809.16Q654.14 810.9 653.69 812.13H607.88V799.81H644.17L636.22 805.63Q637.34 800.82 636.11 797.06Q634.88 793.31 631.8 791.13Q628.72 788.94 624.24 788.94Q619.87 788.94 616.73 791.07Q613.6 793.2 612.03 797.34Q610.46 801.49 610.8 807.42Q610.35 812.58 612.03 816.5Q613.71 820.42 617.18 822.6Q620.65 824.78 625.58 824.78Q630.06 824.78 633.25 822.99Q636.44 821.2 638.24 818.06L651.68 824.45Q649.88 828.93 646.02 832.29Q642.16 835.65 636.89 837.5Q631.63 839.34 625.36 839.34ZM687.3 839.34Q677.22 839.34 669.77 834.58Q662.32 829.82 659.64 821.76L671.96 815.94Q674.31 820.86 678.34 823.66Q682.37 826.46 687.3 826.46Q690.88 826.46 692.79 825.01Q694.69 823.55 694.69 820.98Q694.69 819.63 694.02 818.68Q693.35 817.73 692 816.94Q690.66 816.16 688.64 815.6L678.23 812.69Q670.72 810.56 666.69 805.8Q662.66 801.04 662.66 794.54Q662.66 788.83 665.57 784.58Q668.48 780.32 673.75 777.91Q679.01 775.5 685.84 775.5Q694.8 775.5 701.58 779.7Q708.36 783.9 711.16 791.52L698.72 797.34Q697.38 793.54 693.85 791.24Q690.32 788.94 685.84 788.94Q682.6 788.94 680.75 790.29Q678.9 791.63 678.9 793.98Q678.9 795.22 679.57 796.22Q680.24 797.23 681.76 798.02Q683.27 798.8 685.51 799.47L695.25 802.38Q702.87 804.62 706.9 809.16Q710.93 813.7 710.93 820.3Q710.93 826.02 707.96 830.27Q705 834.53 699.73 836.94Q694.47 839.34 687.3 839.34ZM720.01 838V776.85H736.81V838ZM720.01 771.36V754.56H736.81V771.36ZM748.13 838V753.22H764.93V807.54L758.66 805.52L785.65 776.85H806.37L784.2 801.49L806.26 838H787.22L768.74 806.98L778.48 804.51L759.78 824.9L764.93 815.15V838Z"
                    fill="url(#sp-t2)"
                  />
                </svg>
              </>
            )}
          </div>
        </div>

        {/* Blok teks tagline & subteks (pudar halus sebelum logo terbang) */}
        <div data-splash-text-block>
          <p
            aria-label="Buku Kas Digital UMKM Laundry"
            className="mt-5 text-sm font-semibold tracking-tight text-[#111827] sm:text-base"
          >
            {TAGLINE_WORDS.map((word, index) => (
              <span
                key={word}
                aria-hidden="true"
                className={`inline-block overflow-hidden py-[0.06em] -my-[0.06em] align-bottom ${index < TAGLINE_WORDS.length - 1 ? "mr-[0.28em]" : ""
                  }`}
              >
                <span
                  data-splash-tag-word
                  data-splash-initial
                  style={{ opacity: 0 }}
                  className="inline-block will-change-transform"
                >
                  {word}
                </span>
              </span>
            ))}
          </p>

          <p
            data-splash-sub
            data-splash-initial
            style={{ opacity: 0 }}
            className="mt-1.5 text-xs text-[#525B65]"
          >
            Catat suara &amp; foto nota, rapi sampai tutup kas.
          </p>
        </div>

        {/* Pita progres tipis dimulai dari scaleX(0) sejak SSR */}
        <div
          data-splash-progress-wrap
          aria-hidden="true"
          className="mt-5 h-[3px] w-40 overflow-hidden rounded-full bg-[#E5E7E2]"
        >
          <div
            data-splash-progress
            data-splash-initial
            style={{ transform: "scaleX(0)", transformOrigin: "0% 50%" }}
            className="h-full w-full rounded-full bg-[#0F766E]"
          />
        </div>
      </div>
    </div>
  );
}
