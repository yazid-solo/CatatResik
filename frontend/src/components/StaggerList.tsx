"use client";

import { LayoutGroup, motion } from "motion/react";
import type { ReactNode } from "react";

import { EASE_OUT_QUART } from "@/lib/motion-presets";

interface StaggerListProps {
  /** Kunci pemicu saat daftar berganti ke data baru yang sudah siap ditampilkan (anti double-flicker). */
  animateKey: string;
  /** Lewati animasi masuk dari opacity 0 saat data sudah langsung hadir dari cache tab hangat. */
  skipInitialAnimation?: boolean;
  className?: string;
  children: ReactNode;
}

const LIST_VARIANTS = {
  hidden: {},
  visible: {},
};

/**
 * Varian masuk kartu dengan stagger terukur (`index` dibatasi maks 8 kartu pertama -> ~224ms)
 * agar daftar panjang (hingga 50 kartu) tetap instan & mulus saat discroll cepat tanpa kartu macet di opacity 0.
 */
export const STAGGER_CARD_VARIANTS = {
  hidden: { opacity: 0, y: 10 },
  visible: (index = 0) => ({
    opacity: 1,
    y: 0,
    transition: {
      duration: 0.3,
      delay: Math.min(typeof index === "number" ? index : 0, 8) * 0.028,
      ease: EASE_OUT_QUART,
    },
  }),
};

/**
 * Container daftar kartu bertenaga `motion/react` (`LayoutGroup` + capped stagger).
 * - Kartu anak (`layout="position"`) bergeser halus saat item ditambah, difilter, atau editor inline dibuka
 * - Tanpa konflik CSS `transition: transform` sehingga 60/120fps mulus tanpa patah-patah
 */
export function StaggerList({
  animateKey,
  skipInitialAnimation = false,
  className = "",
  children,
}: StaggerListProps) {
  return (
    <LayoutGroup id={`stagger-${animateKey}`}>
      <motion.div
        key={animateKey}
        variants={LIST_VARIANTS}
        initial={skipInitialAnimation ? false : "hidden"}
        animate="visible"
        className={className}
      >
        {children}
      </motion.div>
    </LayoutGroup>
  );
}
