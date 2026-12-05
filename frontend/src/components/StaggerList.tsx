"use client";

import gsap from "gsap";
import { useEffect, useRef, type ReactNode } from "react";

interface StaggerListProps {
  /** Kunci pemicu saat daftar benar-benar berubah (misal ganti tab/filter). */
  animateKey: string;
  className?: string;
  children: ReactNode;
}

/**
 * Container animasi masuk kartu dengan stagger ringan (`y: 14 -> 0`, `opacity: 0 -> 1`).
 * Memakai `clearProps: "transform"` setelah selesai agar tidak merusak `position: fixed`,
 * dibungkus `gsap.context().revert()`, dan menghormati `prefers-reduced-motion`.
 */
export function StaggerList({ animateKey, className = "", children }: StaggerListProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (prefersReducedMotion) return;

    const ctx = gsap.context(() => {
      const items = Array.from(el.querySelectorAll<HTMLElement>(":scope > [data-stagger-card]")).slice(
        0,
        12,
      );
      if (!items.length) return;

      gsap.fromTo(
        items,
        { y: 14, opacity: 0 },
        {
          y: 0,
          opacity: 1,
          duration: 0.35,
          stagger: 0.04,
          ease: "power2.out",
          clearProps: "transform,opacity",
        },
      );
    }, containerRef);

    return () => ctx.revert();
  }, [animateKey]);

  return (
    <div ref={containerRef} className={className}>
      {children}
    </div>
  );
}
