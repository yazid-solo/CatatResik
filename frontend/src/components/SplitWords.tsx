"use client";

import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useEffect, useLayoutEffect, useRef } from "react";

gsap.registerPlugin(ScrollTrigger);

const useIsoLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

type HeadingTag = "h1" | "h2" | "h3" | "p" | "span";

interface SplitWordsProps {
  text: string;
  as?: HeadingTag;
  className?: string;
  /** Jika true, animasikan segera saat mount tanpa menunggu scroll (untuk judul di atas fold). */
  immediate?: boolean;
  delay?: number;
  stagger?: number;
}

/**
 * Reveal teks per kata bergaya editorial memakai `GSAP + ScrollTrigger` (`once: true`).
 * - Memakai `useIsomorphicLayoutEffect` agar koordinat awal diterapkan SEBELUM paint pertama (0 kedipan)
 * - Tiap kata dibungkus `inline-block` di dalam mask `overflow-hidden` (aman bagi descender g/y/p)
 * - Elemen induk membawa `aria-label` berisi kalimat utuh agar tetap ramah screen reader
 * - Dibungkus `gsap.context().revert()` + `clearProps: "transform,opacity"` (kebal Strict Mode)
 * - Menghormati `prefers-reduced-motion: reduce`
 */
export function SplitWords({
  text,
  as: Tag = "h2",
  className = "",
  immediate = false,
  delay = 0,
  stagger = 0.036,
}: SplitWordsProps) {
  const containerRef = useRef<HTMLElement | null>(null);
  const words = text.trim().split(/\s+/).filter(Boolean);

  useIsoLayoutEffect(() => {
    const el = containerRef.current;
    if (!el || words.length === 0) return;

    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (prefersReducedMotion) return;

    const ctx = gsap.context(() => {
      const targets = el.querySelectorAll<HTMLElement>("[data-split-word]");
      if (!targets.length) return;

      const vars: gsap.TweenVars = {
        yPercent: 0,
        opacity: 1,
        duration: 0.44,
        stagger,
        delay,
        ease: "power3.out",
        clearProps: "transform,opacity",
      };

      if (!immediate) {
        vars.scrollTrigger = {
          trigger: el,
          start: "top 95%",
          once: true,
        };
      }

      gsap.fromTo(
        targets,
        {
          yPercent: 105,
          opacity: 0,
        },
        vars,
      );
    }, containerRef);

    return () => ctx.revert();
  }, [text, immediate, delay, stagger, words.length]);

  return (
    <Tag
      ref={containerRef as never}
      aria-label={text}
      className={className}
    >
      {words.map((word, index) => (
        <span
          key={`${word}-${index}`}
          aria-hidden="true"
          className={`inline-block overflow-hidden py-[0.06em] -my-[0.06em] align-bottom ${
            index < words.length - 1 ? "mr-[0.26em]" : ""
          }`}
        >
          <span data-split-word className="inline-block will-change-transform">
            {word}
          </span>
        </span>
      ))}
    </Tag>
  );
}
