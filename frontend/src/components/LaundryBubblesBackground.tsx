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
}

// 30 gelembung deterministik dengan hierarki ukuran alami (kecil, sedang, besar) & 3 lapisan kedalaman.
// Bebas Math.random -> zero hydration mismatch & posisi sinkron 1:1 saat transisi Splash -> Registrasi.
const BUBBLES: readonly BubbleSpec[] = [
  // ===== Sisi Kiri (1% - 22%) — bingkai gelembung hidup & jernih di kiri kartu Double-Slider =====
  { id: 1, left: "1.5%", size: 84, riseDuration: 19.5, riseDelay: -4.8, swayDuration: 6.4, swayPx: 17, opacity: 0.94, tint: "teal", depth: "front" },
  { id: 2, left: "4.5%", size: 22, riseDuration: 10.8, riseDelay: -1.9, swayDuration: 3.9, swayPx: 10, opacity: 0.9, tint: "aqua", depth: "front" },
  { id: 3, left: "7.2%", size: 48, riseDuration: 15.2, riseDelay: -9.8, swayDuration: 5.4, swayPx: 14, opacity: 0.88, tint: "mint", depth: "mid" },
  { id: 4, left: "10.5%", size: 14, riseDuration: 9.2, riseDelay: -5.6, swayDuration: 3.5, swayPx: 8, opacity: 0.86, tint: "pearl", depth: "front" },
  { id: 5, left: "13.2%", size: 66, riseDuration: 18.2, riseDelay: -13.6, swayDuration: 6.1, swayPx: 15, opacity: 0.9, tint: "aqua", depth: "front" },
  { id: 6, left: "16.8%", size: 32, riseDuration: 13.0, riseDelay: -7.8, swayDuration: 4.8, swayPx: 12, opacity: 0.86, tint: "teal", depth: "mid" },
  { id: 7, left: "20.2%", size: 18, riseDuration: 10.2, riseDelay: -1.2, swayDuration: 3.8, swayPx: 9, opacity: 0.82, tint: "mint", depth: "mid" },
  { id: 8, left: "3.2%", size: 38, riseDuration: 14.4, riseDelay: -11.9, swayDuration: 5.1, swayPx: 13, opacity: 0.88, tint: "pearl", depth: "mid" },
  { id: 9, left: "9.5%", size: 92, riseDuration: 23.5, riseDelay: -17.8, swayDuration: 7.5, swayPx: 18, opacity: 0.72, tint: "mint", depth: "back" },
  { id: 10, left: "18.8%", size: 54, riseDuration: 19.0, riseDelay: -3.2, swayDuration: 6.2, swayPx: 14, opacity: 0.7, tint: "teal", depth: "back" },

  // ===== Sebaran Tengah (25% - 75%) — menghidupkan penuh Splash Screen & tepi atas/bawah kartu =====
  { id: 11, left: "25.5%", size: 56, riseDuration: 17.4, riseDelay: -4.0, swayDuration: 5.9, swayPx: 14, opacity: 0.84, tint: "mint", depth: "mid" },
  { id: 12, left: "31%", size: 22, riseDuration: 11.4, riseDelay: -8.6, swayDuration: 4.2, swayPx: 10, opacity: 0.88, tint: "aqua", depth: "front" },
  { id: 13, left: "36.5%", size: 74, riseDuration: 21.8, riseDelay: -15.4, swayDuration: 7.0, swayPx: 16, opacity: 0.72, tint: "teal", depth: "back" },
  { id: 14, left: "42.5%", size: 28, riseDuration: 12.8, riseDelay: -3.1, swayDuration: 4.6, swayPx: 11, opacity: 0.84, tint: "pearl", depth: "mid" },
  { id: 15, left: "48.5%", size: 46, riseDuration: 15.8, riseDelay: -11.0, swayDuration: 5.5, swayPx: 13, opacity: 0.82, tint: "aqua", depth: "mid" },
  { id: 16, left: "54%", size: 16, riseDuration: 9.6, riseDelay: -6.4, swayDuration: 3.7, swayPx: 8, opacity: 0.88, tint: "mint", depth: "front" },
  { id: 17, left: "59.5%", size: 62, riseDuration: 20.0, riseDelay: -12.8, swayDuration: 6.6, swayPx: 15, opacity: 0.72, tint: "teal", depth: "back" },
  { id: 18, left: "65.5%", size: 30, riseDuration: 12.4, riseDelay: -2.0, swayDuration: 4.4, swayPx: 10, opacity: 0.86, tint: "pearl", depth: "mid" },
  { id: 19, left: "71%", size: 40, riseDuration: 14.5, riseDelay: -8.7, swayDuration: 5.0, swayPx: 12, opacity: 0.84, tint: "aqua", depth: "mid" },
  { id: 20, left: "75.2%", size: 15, riseDuration: 9.8, riseDelay: -1.5, swayDuration: 3.6, swayPx: 8, opacity: 0.86, tint: "teal", depth: "front" },

  // ===== Sisi Kanan (78% - 98%) — bingkai gelembung hidup & jernih di kanan kartu Double-Slider =====
  { id: 21, left: "78.8%", size: 22, riseDuration: 10.6, riseDelay: -4.5, swayDuration: 3.9, swayPx: 9, opacity: 0.88, tint: "mint", depth: "mid" },
  { id: 22, left: "81.2%", size: 74, riseDuration: 20.0, riseDelay: -11.2, swayDuration: 6.7, swayPx: 16, opacity: 0.92, tint: "aqua", depth: "front" },
  { id: 23, left: "85.2%", size: 30, riseDuration: 12.6, riseDelay: -1.6, swayDuration: 4.5, swayPx: 11, opacity: 0.9, tint: "teal", depth: "front" },
  { id: 24, left: "88.5%", size: 52, riseDuration: 16.4, riseDelay: -9.1, swayDuration: 5.7, swayPx: 14, opacity: 0.88, tint: "pearl", depth: "mid" },
  { id: 25, left: "91.8%", size: 16, riseDuration: 9.3, riseDelay: -5.2, swayDuration: 3.5, swayPx: 8, opacity: 0.88, tint: "aqua", depth: "front" },
  { id: 26, left: "94.2%", size: 44, riseDuration: 14.9, riseDelay: -13.1, swayDuration: 5.2, swayPx: 13, opacity: 0.92, tint: "mint", depth: "front" },
  { id: 27, left: "96.2%", size: 86, riseDuration: 22.2, riseDelay: -16.9, swayDuration: 7.1, swayPx: 17, opacity: 0.9, tint: "teal", depth: "front" },
  { id: 28, left: "83.5%", size: 13, riseDuration: 9.7, riseDelay: -7.2, swayDuration: 3.6, swayPx: 8, opacity: 0.84, tint: "pearl", depth: "mid" },
  { id: 29, left: "87.0%", size: 88, riseDuration: 24.0, riseDelay: -19.2, swayDuration: 7.4, swayPx: 18, opacity: 0.7, tint: "aqua", depth: "back" },
  { id: 30, left: "79.8%", size: 46, riseDuration: 17.8, riseDelay: -14.8, swayDuration: 5.8, swayPx: 13, opacity: 0.72, tint: "mint", depth: "back" },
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
  mid: { x: 17, y: 11 },
  front: { x: 28, y: 18 },
};

interface LaundryBubblesBackgroundProps {
  className?: string;
  /** Aktifkan parallax 3D halus mengikuti kursor (nonaktifkan di Splash agar handoff 1:1 presisi). */
  interactiveParallax?: boolean;
}

/**
 * Latar animasi gelembung sabun laundry iridisens yang melayang naik terus-menerus di jalur GPU compositor.
 * - 30 gelembung deterministik lintas 3 lapisan kedalaman (`back`, `mid`, `front`).
 * - Murni CSS `@keyframes` (`translate3d` + `scale3d` + `opacity`) tanpa `backdrop-filter` / `filter: blur`,
 *   sehingga tetap sangat jernih dan mulus 60/120fps di semua ukuran layar.
 * - Parallax 3D opsional memakai damped lerp pada satu loop `requestAnimationFrame` (0 React re-render,
 *   otomatis berhenti saat diam sehingga 0% beban CPU saat idle).
 * - Otomatis nonaktif bila perangkat mengaktifkan `prefers-reduced-motion: reduce`.
 */
export function LaundryBubblesBackground({
  className = "",
  interactiveParallax = false,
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
                className={`laundry-bubble-rise laundry-bubble-depth-${b.depth}`}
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
