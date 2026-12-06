"use client";

import { useEffect, useRef, type CSSProperties } from "react";

type BubbleDepth = "front" | "mid" | "back";
type BubbleTint = "teal" | "mint" | "aqua" | "pearl";

interface BubbleSpec {
  id: number;
  /** Posisi horizontal (%) — terkonsentrasi kaya di kiri & kanan kartu serta merata di tengah untuk Splash Screen. */
  left: string;
  /** Diameter gelembung dalam piksel. */
  size: number;
  /** Durasi melayang dari bawah ke atas (detik). */
  riseDuration: number;
  /** Delay negatif agar gelembung sudah mengisi layar secara alami sejak frame pertama. */
  riseDelay: number;
  /** Durasi ayunan horizontal & gerak elastis alami (detik). */
  swayDuration: number;
  /** Amplitudo ayunan kiri-kanan (px). */
  swayPx: number;
  /** Opasitas puncak agar jelas terlihat, jernih, namun tetap elegan. */
  opacity: number;
  /** Varian bias warna gelembung sabun (teal, mint, aqua, pearl). */
  tint: BubbleTint;
  /** Lapisan kedalaman untuk rasa ruang 3D halus + parallax 3 lapis. */
  depth: BubbleDepth;
  /** Jika true, hanya ditampilkan di Tablet/Desktop (>=768px) agar GPU HP tetap super ringan. */
  desktopOnly?: boolean;
}

// 20 gelembung deterministik (12 aktif di HP, 20 di Desktop) lintas 3 lapisan kedalaman.
// Bebas Math.random -> zero hydration mismatch & dipasang SATU kali untuk seluruh siklus Splash -> Registrasi.
const BUBBLES: readonly BubbleSpec[] = [
  // ===== Sisi Kiri (2% - 21%) — bingkai gelembung hidup & jernih di kiri kartu Double-Slider =====
  { id: 1, left: "2%", size: 80, riseDuration: 19.5, riseDelay: -4.8, swayDuration: 6.4, swayPx: 16, opacity: 0.92, tint: "teal", depth: "front" },
  { id: 2, left: "5.8%", size: 24, riseDuration: 11.2, riseDelay: -1.9, swayDuration: 4.0, swayPx: 10, opacity: 0.9, tint: "aqua", depth: "front" },
  { id: 3, left: "9.5%", size: 50, riseDuration: 15.6, riseDelay: -9.8, swayDuration: 5.4, swayPx: 14, opacity: 0.86, tint: "mint", depth: "mid" },
  { id: 4, left: "14%", size: 64, riseDuration: 18.4, riseDelay: -13.6, swayDuration: 6.1, swayPx: 15, opacity: 0.88, tint: "aqua", depth: "front", desktopOnly: true },
  { id: 5, left: "17.5%", size: 30, riseDuration: 13.0, riseDelay: -7.6, swayDuration: 4.7, swayPx: 11, opacity: 0.84, tint: "pearl", depth: "mid", desktopOnly: true },
  { id: 6, left: "6.5%", size: 88, riseDuration: 23.0, riseDelay: -17.2, swayDuration: 7.2, swayPx: 17, opacity: 0.72, tint: "mint", depth: "back", desktopOnly: true },
  { id: 7, left: "20.5%", size: 18, riseDuration: 10.4, riseDelay: -3.4, swayDuration: 3.8, swayPx: 9, opacity: 0.84, tint: "teal", depth: "mid" },

  // ===== Sebaran Tengah (27% - 73%) — menghidupkan penuh Splash Screen & tepi atas/bawah kartu =====
  { id: 8, left: "27%", size: 54, riseDuration: 17.5, riseDelay: -4.2, swayDuration: 5.9, swayPx: 14, opacity: 0.84, tint: "mint", depth: "mid" },
  { id: 9, left: "34.5%", size: 22, riseDuration: 11.6, riseDelay: -8.6, swayDuration: 4.2, swayPx: 10, opacity: 0.88, tint: "aqua", depth: "front" },
  { id: 10, left: "42.5%", size: 70, riseDuration: 21.5, riseDelay: -15.4, swayDuration: 6.9, swayPx: 16, opacity: 0.72, tint: "teal", depth: "back" },
  { id: 11, left: "51.5%", size: 42, riseDuration: 15.8, riseDelay: -10.8, swayDuration: 5.5, swayPx: 13, opacity: 0.84, tint: "pearl", depth: "mid" },
  { id: 12, left: "60%", size: 18, riseDuration: 10.0, riseDelay: -6.2, swayDuration: 3.7, swayPx: 8, opacity: 0.86, tint: "mint", depth: "front", desktopOnly: true },
  { id: 13, left: "68.5%", size: 58, riseDuration: 19.6, riseDelay: -12.6, swayDuration: 6.4, swayPx: 15, opacity: 0.76, tint: "aqua", depth: "back" },

  // ===== Sisi Kanan (79% - 96.5%) — bingkai gelembung hidup & jernih di kanan kartu Double-Slider =====
  { id: 14, left: "79.5%", size: 22, riseDuration: 10.8, riseDelay: -4.6, swayDuration: 3.9, swayPx: 9, opacity: 0.86, tint: "mint", depth: "mid" },
  { id: 15, left: "82%", size: 72, riseDuration: 20.0, riseDelay: -11.4, swayDuration: 6.7, swayPx: 16, opacity: 0.9, tint: "aqua", depth: "front", desktopOnly: true },
  { id: 16, left: "86.5%", size: 30, riseDuration: 12.8, riseDelay: -1.8, swayDuration: 4.5, swayPx: 11, opacity: 0.9, tint: "teal", depth: "front" },
  { id: 17, left: "89.5%", size: 52, riseDuration: 16.4, riseDelay: -9.2, swayDuration: 5.7, swayPx: 14, opacity: 0.86, tint: "pearl", depth: "mid", desktopOnly: true },
  { id: 18, left: "92.5%", size: 16, riseDuration: 9.6, riseDelay: -5.2, swayDuration: 3.5, swayPx: 8, opacity: 0.88, tint: "aqua", depth: "front" },
  { id: 19, left: "95.2%", size: 82, riseDuration: 22.0, riseDelay: -16.8, swayDuration: 7.0, swayPx: 17, opacity: 0.9, tint: "teal", depth: "front" },
  { id: 20, left: "84.5%", size: 86, riseDuration: 23.8, riseDelay: -18.8, swayDuration: 7.4, swayPx: 17, opacity: 0.7, tint: "mint", depth: "back", desktopOnly: true },
];

const DEPTH_GROUPS: readonly {
  depth: BubbleDepth;
  zClass: string;
  bubbles: readonly BubbleSpec[];
}[] = [
  { depth: "back", zClass: "z-[1]", bubbles: BUBBLES.filter((b) => b.depth === "back") },
  { depth: "mid", zClass: "z-[2]", bubbles: BUBBLES.filter((b) => b.depth === "mid") },
  { depth: "front", zClass: "z-[3]", bubbles: BUBBLES.filter((b) => b.depth === "front") },
];

const DEPTH_PARALLAX_SCALE: Record<BubbleDepth, { x: number; y: number }> = {
  back: { x: 8, y: 5 },
  mid: { x: 16, y: 10 },
  front: { x: 26, y: 16 },
};

interface LaundryBubblesBackgroundProps {
  className?: string;
  /** Aktifkan parallax 3D halus mengikuti kursor (aktif otomatis setelah Splash selesai). */
  interactiveParallax?: boolean;
  /** Sertakan gradien atmosfer terang studio laundry persis seperti Splash Screen & Registrasi. */
  withStudioBackdrop?: boolean;
}

/**
 * Latar animasi gelembung sabun laundry iridisens tunggal yang melayang naik terus-menerus
 * sejak Splash Screen hingga halaman Masuk/Daftar (tanpa duplikasi layer & tanpa jeda).
 * - 12 gelembung aktif di HP & 20 gelembung di Desktop lintas 3 lapisan kedalaman.
 * - Murni CSS `@keyframes` (`translate3d` + `scale3d` + `opacity`) tanpa `backdrop-filter` / `filter: blur`.
 * - Parallax 3D memakai damped lerp pada 1 loop `requestAnimationFrame` (0 React re-render, 0% CPU saat idle).
 * - Otomatis nonaktif bila perangkat mengaktifkan `prefers-reduced-motion: reduce`.
 */
export function LaundryBubblesBackground({
  className = "",
  interactiveParallax = false,
  withStudioBackdrop = false,
}: LaundryBubblesBackgroundProps) {
  const layerRefs = useRef<Record<BubbleDepth, HTMLDivElement | null>>({
    back: null,
    mid: null,
    front: null,
  });

  useEffect(() => {
    if (!interactiveParallax || typeof window === "undefined") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;

    let rafId = 0;
    let targetNx = 0;
    let targetNy = 0;
    let currentNx = 0;
    let currentNy = 0;

    const applyLayers = (nx: number, ny: number) => {
      (["back", "mid", "front"] as const).forEach((depth) => {
        const el = layerRefs.current[depth];
        if (!el) return;
        const { x, y } = DEPTH_PARALLAX_SCALE[depth];
        el.style.transform = `translate3d(${(-nx * x).toFixed(2)}px, ${(-ny * y).toFixed(2)}px, 0)`;
      });
    };

    const tick = () => {
      const dx = targetNx - currentNx;
      const dy = targetNy - currentNy;
      currentNx += dx * 0.085;
      currentNy += dy * 0.085;

      if (Math.abs(dx) < 0.0012 && Math.abs(dy) < 0.0012) {
        currentNx = targetNx;
        currentNy = targetNy;
        applyLayers(currentNx, currentNy);
        rafId = 0;
        return;
      }

      applyLayers(currentNx, currentNy);
      rafId = window.requestAnimationFrame(tick);
    };

    const scheduleTick = () => {
      if (!rafId) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      targetNx = e.clientX / Math.max(window.innerWidth, 1) - 0.5;
      targetNy = e.clientY / Math.max(window.innerHeight, 1) - 0.5;
      scheduleTick();
    };

    const onPointerLeave = () => {
      targetNx = 0;
      targetNy = 0;
      scheduleTick();
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    document.addEventListener("pointerleave", onPointerLeave, { passive: true });

    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("pointerleave", onPointerLeave);
      if (rafId) window.cancelAnimationFrame(rafId);
      applyLayers(0, 0);
    };
  }, [interactiveParallax]);

  return (
    <div
      aria-hidden="true"
      className={`laundry-bubbles-layer pointer-events-none absolute inset-0 overflow-hidden ${className}`}
    >
      {withStudioBackdrop && (
        <div
          className="absolute inset-0"
          style={{
            backgroundImage:
              "radial-gradient(ellipse 68% 60% at 14% 16%, rgba(15, 118, 110, 0.14) 0%, transparent 65%), radial-gradient(ellipse 64% 58% at 86% 84%, rgba(20, 184, 166, 0.13) 0%, transparent 66%), linear-gradient(135deg, #F6F9F8 0%, #EAF3F0 52%, #E1ECE8 100%)",
          }}
        />
      )}
      {DEPTH_GROUPS.map((group) => (
        <div
          key={group.depth}
          ref={(node) => {
            layerRefs.current[group.depth] = node;
          }}
          className={`laundry-bubbles-plane absolute -inset-8 ${group.zClass}`}
        >
          {group.bubbles.map((b) => {
            const riseStyle = {
              left: b.left,
              width: `${b.size}px`,
              height: `${b.size}px`,
              animationDuration: `${b.riseDuration}s`,
              animationDelay: `${b.riseDelay}s`,
              "--bubble-opacity": b.opacity,
            } as CSSProperties;

            const swayStyle = {
              animationDuration: `${b.swayDuration}s`,
              animationDelay: `${b.riseDelay * 0.45}s`,
              "--bubble-sway": `${b.swayPx}px`,
            } as CSSProperties;

            return (
              <span
                key={b.id}
                className={`laundry-bubble-rise laundry-bubble-depth-${b.depth} ${b.desktopOnly ? "hidden md:block" : ""}`}
                style={riseStyle}
              >
                <span
                  className={`laundry-bubble-sphere laundry-bubble-${b.tint}`}
                  style={swayStyle}
                />
              </span>
            );
          })}
        </div>
      ))}
    </div>
  );
}
