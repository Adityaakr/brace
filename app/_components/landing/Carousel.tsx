"use client";

import { Children, useState } from "react";
import s from "./landing.module.css";

/**
 * The template's testimonial carousel: an arrow card either side of one wide
 * slide. Slides are server-rendered children; this island only flips which
 * one shows (all stay in the DOM, so they are indexable and need no refetch).
 */
export function Carousel({ children, label }: { children: React.ReactNode; label: string }) {
  const slides = Children.toArray(children);
  const [i, setI] = useState(0);
  const n = slides.length;
  const go = (d: number) => setI((x) => (x + d + n) % n);
  return (
    <div className={s.carousel} role="region" aria-roledescription="carousel" aria-label={label}>
      <button type="button" className={s.arrowCard} onClick={() => go(-1)} aria-label="Previous">
        <span className={s.arrowTop}>
          <svg width="44" height="44" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
            <path d="M19 12H5M11 6l-6 6 6 6" />
          </svg>
        </span>
      </button>
      <div className={s.slides}>
        {slides.map((c, k) => (
          <div key={k} className={s.slide} data-on={k === i ? "" : undefined} inert={k !== i} role="group" aria-roledescription="slide" aria-label={`${k + 1} of ${n}`}>
            {c}
          </div>
        ))}
        <div className={s.dots} aria-hidden="true">
          {slides.map((_, k) => (
            <span key={k} data-on={k === i ? "" : undefined} />
          ))}
        </div>
      </div>
      <button type="button" className={`${s.arrowCard} ${s.arrowRight}`} onClick={() => go(1)} aria-label="Next">
        <span className={s.arrowTop}>
          <svg width="44" height="44" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
            <path d="M5 12h14M13 6l6 6-6 6" />
          </svg>
        </span>
      </button>
    </div>
  );
}
