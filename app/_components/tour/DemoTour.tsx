"use client";

import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import s from "./tour.module.css";

/*
 * A guided first run over the demo book: six stops, each pointing at the real
 * element on the page (not a screenshot), so a judge or a new trader gets the
 * product in about 30 seconds. Starts on ?tour=1 (every "tour" link in the app
 * carries it) or from the "Take the tour" button; Esc or "Skip" ends it.
 * No dependency: a spotlight ring, one popover, and four listeners while open.
 */

interface Step {
  sel: string;
  title: string;
  body: string;
}

const STEPS: Step[] = [
  {
    sel: '[data-tour="next"]',
    title: "The next print, and what it does to you",
    body: "Brace leads with the next scheduled event and the position it is most likely to liquidate, with the countdown to the release.",
  },
  {
    sel: '[data-tour="slate"]',
    title: "Your book, print by print",
    body: "One row per position, one column per release: jobs, the Fed, CPI, earnings for stocks you hold. Each cell is the liq odds through that print, shaded by risk. Tap one to neutralize it.",
  },
  {
    sel: '[data-tour="odds"] > :first-child',
    title: "Liq odds, per position",
    body: "The modeled chance price touches the liquidation level in the 90 minutes around the release, next to the same window on a quiet day.",
  },
  {
    sel: '[data-tour="odds"] > :first-child details',
    title: "Every input, one tap away",
    body: "Volatility, the release jump, the window and the margin math behind the number. Modeled, labelled as modeled, and checked after every print.",
  },
  {
    sel: '[data-tour="odds"] > :first-child a[href*="/n/"]',
    title: "Neutralize: one button, three priced plays",
    body: "Timeout cuts leverage for the window and restores it after, for trading fees. Hedge and Floor buy cover. Each ticket shows the cost and your odds after.",
  },
  {
    sel: '[data-tour="scenarios"]',
    title: "What each outcome does to your margin",
    body: "Hot, in line or cold: the modeled move, your PnL and the margin left. After the print, the receipt shows what really happened.",
  },
];

const DONE_KEY = "brace.tour.done";
const OPEN_EVENT = "brace:tour";

interface Box {
  top: number;
  left: number;
  width: number;
  height: number;
}

/** Restarts the tour from anywhere on the demo page. */
export function TourButton() {
  return (
    <button type="button" className="btn btn-sm" onClick={() => window.dispatchEvent(new Event(OPEN_EVENT))}>
      Take the tour
    </button>
  );
}

export function DemoTour({ start }: { start: boolean }) {
  const [i, setI] = useState<number | null>(null);
  const [box, setBox] = useState<Box | null>(null);
  const card = useRef<HTMLDivElement>(null);

  // Open on ?tour=1, or when "Take the tour" is pressed.
  useEffect(() => {
    const t = start ? window.setTimeout(() => setI(0), 450) : undefined;
    const open = () => setI(0);
    window.addEventListener(OPEN_EVENT, open);
    return () => {
      if (t) window.clearTimeout(t);
      window.removeEventListener(OPEN_EVENT, open);
    };
  }, [start]);

  const close = useCallback(() => {
    setI(null);
    setBox(null);
    try {
      localStorage.setItem(DONE_KEY, "1");
    } catch {
      /* ignore */
    }
  }, []);

  const step = i === null ? null : STEPS[i];

  // Find the target, bring it into view, and track its box while the step is open.
  useLayoutEffect(() => {
    if (!step) return;
    const el = document.querySelector<HTMLElement>(step.sel);
    if (!el) {
      const t = window.setTimeout(() => setI((n) => (n === null ? null : n + 1 < STEPS.length ? n + 1 : null)), 0);
      return () => window.clearTimeout(t);
    }
    if (el instanceof HTMLDetailsElement) el.open = true;
    el.scrollIntoView({ block: "center", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    let raf = 0;
    const measure = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const r = el.getBoundingClientRect();
        setBox({ top: r.top, left: r.left, width: r.width, height: r.height });
      });
    };
    measure();
    window.addEventListener("scroll", measure, { passive: true });
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", measure);
      window.removeEventListener("resize", measure);
    };
  }, [step]);

  useEffect(() => {
    if (i === null) return;
    card.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
      else if (e.key === "ArrowRight") setI((n) => (n !== null && n + 1 < STEPS.length ? n + 1 : n));
      else if (e.key === "ArrowLeft") setI((n) => (n ? n - 1 : n));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [i, close]);

  if (i === null || !step) return null;
  const last = i === STEPS.length - 1;
  const pad = 8;
  // Popover below the target when it fits, else above; phones pin it to the bottom (CSS).
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const below = box ? box.top + box.height + 220 < vh : true;
  const style: React.CSSProperties = box
    ? below
      ? { top: Math.min(vh - 220, box.top + box.height + pad + 10), left: Math.max(12, Math.min(box.left, window.innerWidth - 392)) }
      : { top: Math.max(12, box.top - pad - 10 - 200), left: Math.max(12, Math.min(box.left, window.innerWidth - 392)) }
    : { top: 80, left: 12 };

  return (
    <div className={s.layer}>
      {box ? (
        <div
          className={s.ring}
          style={{ top: box.top - pad, left: box.left - pad, width: box.width + pad * 2, height: box.height + pad * 2 }}
          aria-hidden="true"
        />
      ) : null}
      <div ref={card} className={s.card} style={style} role="dialog" aria-modal="false" aria-labelledby="tour-t" tabIndex={-1}>
        <div className={s.top}>
          <span className="tiny faint num">
            {i + 1} / {STEPS.length}
          </span>
          <button type="button" className={s.skip} onClick={close}>
            Skip tour
          </button>
        </div>
        <h2 id="tour-t" className={s.title}>
          {step.title}
        </h2>
        <p className={s.body}>{step.body}</p>
        <div className={s.foot}>
          <span className={s.dots} aria-hidden="true">
            {STEPS.map((_, n) => (
              <span key={n} data-on={n === i ? "" : undefined} />
            ))}
          </span>
          <span className="row" style={{ "--gap": "6px" } as React.CSSProperties}>
            {i > 0 ? (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setI(i - 1)}>
                Back
              </button>
            ) : null}
            {last ? (
              <Link href="/risk" className="btn btn-primary btn-sm" onClick={close}>
                Check your own wallet
              </Link>
            ) : (
              <button type="button" className="btn btn-primary btn-sm" onClick={() => setI(i + 1)}>
                Next
              </button>
            )}
          </span>
        </div>
      </div>
    </div>
  );
}
