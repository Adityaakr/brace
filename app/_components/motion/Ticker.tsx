"use client";

import { type CSSProperties, useEffect, useRef } from "react";

/*
 * Odometer digits for a figure: "$164.7M", "32", "97%", "1,204".
 *
 * Pass the figure already formatted, so the server's formatting is the only
 * formatting and the first HTML holds the true value. Each digit renders as a
 * strip of 0-9 (CSS in app/motion.css) that rolls to its value; everything
 * else in the string (currency, separators, units) stays still.
 *
 * on="load"  rolls from zero on first paint, before hydration, in CSS only.
 *            For figures above the fold.
 * on="view"  (default) rolls when the figure scrolls into view. A figure
 *            already on screen at hydration is left as it is (no flash back to
 *            zero); one below the fold is set to zero off-screen and rolls on
 *            entry.
 * A later value (a live re-read) rolls from the old digits to the new ones.
 * One IntersectionObserver serves every Ticker on the page.
 */

type Props = { value: string; on?: "load" | "view"; className?: string };

let io: IntersectionObserver | null = null;
const pending = new WeakMap<Element, () => void>();

function observe(el: Element, run: () => void) {
  if (typeof IntersectionObserver === "undefined") return run();
  io ??= new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        io?.unobserve(e.target);
        pending.get(e.target)?.();
        pending.delete(e.target);
      }
    },
    { rootMargin: "0px 0px -12% 0px" },
  );
  pending.set(el, run);
  io.observe(el);
}

export function Ticker({ value, on = "view", className }: Props) {
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || on !== "view") return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const r = el.getBoundingClientRect();
    if (r.top < innerHeight && r.bottom > 0) return;
    el.setAttribute("data-armed", "");
    observe(el, () => {
      // Two frames: the zeroed strip paints once, then the transition runs.
      requestAnimationFrame(() => requestAnimationFrame(() => el.removeAttribute("data-armed")));
    });
    return () => {
      io?.unobserve(el);
      pending.delete(el);
    };
  }, [on]);

  const chars = [...value];
  const digits = chars.filter((c) => c >= "0" && c <= "9").length;
  let seen = 0;
  return (
    <span ref={ref} className={className ? `tk ${className}` : "tk"} data-on={on}>
      {chars.map((c) => {
        if (c < "0" || c > "9") return c;
        // Key by place from the right, so "99" -> "100" keeps units on units.
        const place = digits - ++seen;
        return (
          <span key={`d${place}`} className="tk-d" style={{ "--d": c, "--p": seen - 1 } as CSSProperties}>
            <span>{c}</span>
          </span>
        );
      })}
    </span>
  );
}
