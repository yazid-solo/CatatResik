"use client";

import { LayoutGroup, motion } from "motion/react";
import type { ReactNode } from "react";

import { EASE_OUT_EXPO } from "@/lib/motion-presets";

interface StaggerListProps {
  /** Kunci pemicu saat daftar berganti filter/tab agar animasi masuk mengalir ulang dengan halus. */
  animateKey: string;
  className?: string;
  children: ReactNode;
}

const LIST_VARIANTS = {
  hidden: { opacity: 0.99 },
  visible: {
    opacity: 1,
    transition: {
      staggerChildren: 0.045,
      delayChildren: 0.02,
    },
  },
};

export const STAGGER_CARD_VARIANTS = {
  hidden: { opacity: 0, y: 14 },
  visible: {
    opacity: 1,
    y: 0,
    transition: {
      duration: 0.34,
      ease: EASE_OUT_EXPO,
    },
  },
};

/**
 * Container daftar kartu bertenaga `motion/react` (`LayoutGroup` + `staggerChildren`).
 * - Memunculkan kartu masuk berurutan dengan akselerasi editorial (`EASE_OUT_EXPO`)
 * - Memungkinkan kartu anak (`layout="position"`) bergeser halus saat item ditambah,
 *   difilter, atau editor inline dibuka/ditutup
 */
export function StaggerList({ animateKey, className = "", children }: StaggerListProps) {
  return (
    <LayoutGroup id={`stagger-${animateKey}`}>
      <motion.div
        key={animateKey}
        variants={LIST_VARIANTS}
        initial="hidden"
        animate="visible"
        className={className}
      >
        {children}
      </motion.div>
    </LayoutGroup>
  );
}
