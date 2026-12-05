"use client";

/**
 * Pusat konfigurasi fisika & transisi `motion/react` (DRY) untuk CatatResik.
 * Seluruh animasi menghormati `prefers-reduced-motion` lewat `<MotionConfig reducedMotion="user">`,
 * dan efek hover lift dikhususkan bagi perangkat pointer (mouse/trackpad) agar layar sentuh HP tetap bersih.
 */

import { useEffect, useState } from "react";

export const EASE_OUT_EXPO = [0.22, 1, 0.36, 1] as const;

/** Spring responsif untuk perpindahan pil tab aktif (`layoutId`). */
export const SPRING_TAB = {
  type: "spring" as const,
  stiffness: 480,
  damping: 36,
  mass: 0.8,
};

/** Spring halus untuk pergeseran layout kartu saat filter berubah atau form inline dibuka. */
export const SPRING_LAYOUT = {
  type: "spring" as const,
  stiffness: 360,
  damping: 32,
  mass: 0.9,
};

/** Spring taktis untuk kemunculan Bottom Sheet & Modal profesional. */
export const SPRING_SHEET = {
  type: "spring" as const,
  stiffness: 400,
  damping: 36,
  mass: 0.85,
};

/** Spring ringan untuk Smart Toast notifikasi di bagian atas layar. */
export const SPRING_TOAST = {
  type: "spring" as const,
  stiffness: 420,
  damping: 30,
  mass: 0.75,
};

export const OVERLAY_TRANSITION = {
  duration: 0.2,
  ease: EASE_OUT_EXPO,
};

export const CONTENT_TRANSITION = {
  duration: 0.26,
  ease: EASE_OUT_EXPO,
};

export const EXPAND_TRANSITION = {
  duration: 0.22,
  ease: EASE_OUT_EXPO,
};

/**
 * Deteksi perangkat dengan pointer presisi (`hover: hover` + `pointer: fine`)
 * agar efek hover lift Motion tidak menempel setelah ketukan jari di HP.
 */
export function useFinePointer(): boolean {
  const [fine, setFine] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(hover: hover) and (pointer: fine)");
    const update = () => setFine(mq.matches);
    update();
    mq.addEventListener?.("change", update);
    return () => mq.removeEventListener?.("change", update);
  }, []);

  return fine;
}

