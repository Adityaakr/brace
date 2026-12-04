"use client";

import { Children, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import s from "./home.module.css";

/**
 * The hero carousel: server-rendered slides in a scroll-snap track, with
 * arrows, dots naming the previous and next event, and a gentle autoplay
 * that stops for good the moment the trader touches it. Without JS the
 * track still scrolls and snaps.
 */
export function HeroCarousel({ labels, children }: { labels: string[]; children: ReactNode }) {
  const slides = Children.toArray(children);
  const track = useRef<HTMLDivElement>(null);
  const [i, setI] = useState(0);
  const [auto, setAuto] = useState(true);

  const go = useCallback((n: number) => {
    const el = track.current;
    if (!el) return;
    const k = (n + slides.length) % slides.length;
    el.scrollTo({ left: k * el.clientWidth, behavior: "smooth" });
  }, [slides.length]);

  useEffect(() => {
    const el = track.current;
    if (!el) return;
    const onScroll = () => setI(Math.round(el.scrollLeft / Math.max(1, el.clientWidth)));
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    if (!auto || slides.length < 2 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const t = window.setInterval(() => {
      if (document.visibilityState === "visible") go(i + 1);
    }, 9000);
    return () => window.clearInterval(t);
  }, [auto, i, go, slides.length]);

  const stop = () => setAuto(false);
  const prev = labels[(i - 1 + slides.length) % slides.length];
  const next = labels[(i + 1) % slides.length];
  return (
    <div className={s.carousel} onPointerDown={stop} onFocus={stop} onWheel={stop}>
      <div className={s.track} ref={track} aria-roledescription="carousel" aria-label="Next high-impact events">
        {slides.map((c, k) => (
          <div key={k} className={s.slide} aria-roledescription="slide" aria-label={`${k + 1} of ${slides.length}: ${labels[k]}`}>
            {c}
          </div>
        ))}
      </div>
      {slides.length > 1 ? (
        <div className={s.nav}>
          <button type="button" className={s.navBtn} onClick={() => go(i - 1)} aria-label={`Previous: ${prev}`}>
            <span aria-hidden="true">‹</span> <span className={s.navLabel}>{prev}</span>
          </button>
          <div className={s.dots} role="tablist" aria-label="Events">
            {slides.map((_, k) => (
              <button key={k} type="button" role="tab" aria-selected={k === i} aria-label={labels[k]} className={s.dot} onClick={() => go(k)} />
            ))}
          </div>
          <button type="button" className={s.navBtn} onClick={() => go(i + 1)} aria-label={`Next: ${next}`}>
            <span className={s.navLabel}>{next}</span> <span aria-hidden="true">›</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}
