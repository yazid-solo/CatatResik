"use client";

import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";

gsap.registerPlugin(ScrollTrigger);

const useIsoLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

interface RevealSequenceProps {
  children: ReactNode;
  className?: string;
  /** Jika true, jalankan segera saat mount tanpa menunggu scroll (untuk elemen di atas fold). */
  immediate?: boolean;
  /** Jika false, elemen tetap menjaga ruang layout (opacity 0) hingga siap diungkapkan. */
  active?: boolean;
  /** Jarak geser masuk vertikal awal (px). */
  yOffset?: number;
  /** Jeda antar elemen masuk (detik). */
  stagger?: number;
  /** Jeda awal sebelum elemen pertama muncul (detik). */
  delay?: number;
  /** Selector anak yang akan dianimasikan satu per satu. */
  itemSelector?: string;
}

/**
 * Container `GSAP + ScrollTrigger` untuk memunculkan elemen anak satu per satu secara berurutan.
 * - Memakai `useIsomorphicLayoutEffect` agar posisi awal diset SEBELUM paint pertama (anti-flicker)
 * - Dibungkus `gsap.context().revert()` agar 100% aman terhadap React Strict Mode
 * - Memasang `clearProps: "transform,opacity"` setelah selesai agar tidak merusak `position: fixed`
 * - Menghormati `prefers-reduced-motion: reduce`
 */
export function RevealSequence({
  children,
  className = "",
  immediate = false,
  active = true,
  yOffset = 14,
  stagger = 0.05,
  delay = 0.02,
  itemSelector = "[data-reveal-item]",
}: RevealSequenceProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useIsoLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (prefersReducedMotion) return;

    const ctx = gsap.context(() => {
      const targets = el.querySelectorAll<HTMLElement>(itemSelector);
      if (!targets.length) return;

      if (!active) {
        gsap.set(targets, { opacity: 0, y: yOffset });
        return;
      }

      const toVars: gsap.TweenVars = {
        y: 0,
        opacity: 1,
        duration: 0.42,
        stagger,
        delay,
        ease: "power3.out",
        clearProps: "transform,opacity",
      };

      if (!immediate) {
        toVars.scrollTrigger = {
          trigger: el,
          start: "top 93%",
          once: true,
        };
      }

      gsap.fromTo(
        targets,
        {
          y: yOffset,
          opacity: 0,
        },
        toVars,
      );
    }, containerRef);

    return () => ctx.revert();
  }, [immediate, active, yOffset, stagger, delay, itemSelector]);

  return (
    <div ref={containerRef} className={className}>
      {children}
    </div>
  );
}
