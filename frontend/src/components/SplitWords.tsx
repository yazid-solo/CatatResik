"use client";

import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useEffect, useRef } from "react";

gsap.registerPlugin(ScrollTrigger);

type HeadingTag = "h1" | "h2" | "h3" | "p" | "span";

interface SplitWordsProps {
  text: string;
  as?: HeadingTag;
  className?: string;
  /** Jika true, animasikan segera saat mount tanpa menunggu scroll (untuk judul di atas fold). */
  immediate?: boolean;
  delay?: number;
}

/**
 * Reveal teks per kata memakai `GSAP + ScrollTrigger` (`once: true`).
 * - Tiap kata dibungkus `inline-block` di dalam mask `overflow-hidden`
 * - Elemen induk membawa `aria-label` berisi kalimat utuh agar tetap ramah screen reader
 * - Dibungkus `gsap.context().revert()` agar kebal React Strict Mode & tidak macet di opacity 0
 * - Menghormati `prefers-reduced-motion: reduce`
 */
export function SplitWords({
  text,
  as: Tag = "h2",
  className = "",
  immediate = false,
  delay = 0,
}: SplitWordsProps) {
  const containerRef = useRef<HTMLElement | null>(null);
  const words = text.trim().split(/\s+/).filter(Boolean);

  useEffect(() => {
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
        y: "0%",
        opacity: 1,
        duration: 0.48,
        stagger: 0.04,
        delay,
        ease: "power3.out",
        clearProps: "transform,opacity",
      };

      if (!immediate) {
        vars.scrollTrigger = {
          trigger: el,
          start: "top 98%",
          once: true,
        };
      }

      gsap.fromTo(
        targets,
        {
          y: "100%",
          opacity: 0,
        },
        vars,
      );
    }, containerRef);

    return () => ctx.revert();
  }, [text, immediate, delay, words.length]);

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
          className="inline-block overflow-hidden align-bottom"
        >
          <span data-split-word className="inline-block will-change-transform">
            {word}
          </span>
          {index < words.length - 1 ? "\u00A0" : ""}
        </span>
      ))}
    </Tag>
  );
}
