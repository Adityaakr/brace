"use client";

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { formatElapsed, scrambleFrame } from "./reasoning";
import t from "./thinking.module.css";

/**
 * Brace AI's progress text: the shimmering label with a live clock the
 * panel's agent activity shows while an answer is pending (Activity.tsx), and
 * a line of reasoning that changes phrase with a transition.
 * No dependencies; every transition is CSS or one requestAnimationFrame loop,
 * and all of them stand still under prefers-reduced-motion.
 */

const REDUCE = "(prefers-reduced-motion: reduce)";
const subscribeReduce = (cb: () => void) => {
  const mq = window.matchMedia(REDUCE);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
};
function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribeReduce, () => window.matchMedia(REDUCE).matches, () => true);
}

/**
 * A label with a live elapsed clock ("Thinking 4.2s") under a soft shimmer.
 * The clock writes its own text node ten times a second, so ticking never
 * re-renders React.
 */
export function AgentProgress({ label, since, className }: { label: string; since: number; className?: string }) {
  const clock = useRef<HTMLSpanElement>(null);
  // A layout effect, so the first reading is in place before the first paint.
  useLayoutEffect(() => {
    const tick = () => {
      if (clock.current) clock.current.textContent = formatElapsed(Date.now() - since);
    };
    tick();
    const id = window.setInterval(tick, 100);
    return () => window.clearInterval(id);
  }, [since]);
  return (
    <span className={`${t.progress}${className ? ` ${className}` : ""}`}>
      <span className={t.shimmer}>{label}</span>
      <span ref={clock} className={t.clock} aria-hidden="true" />
    </span>
  );
}

export type ReasoningVariant = "cascade" | "swap" | "scramble";

/** Scramble: the phrase resolves left to right out of noise over ~450 ms. */
function Scramble({ text }: { text: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const start = performance.now();
    let raf = 0;
    let last = -1;
    const step = (now: number) => {
      const p = (now - start) / 450;
      // ~30 frames a second is enough for noise, and half the DOM writes.
      const frame = Math.floor(p * 30);
      if (frame !== last) {
        last = frame;
        el.textContent = scrambleFrame(text, p);
      }
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [text]);
  return (
    <span ref={ref} className={t.scramble}>
      {text}
    </span>
  );
}

/**
 * A line of reasoning that changes phrase with a transition: cascade (letters
 * rise in one after another), swap (the old line slides out as the new one
 * slides in) or scramble (resolves out of noise). Cycles `phrases` every
 * `interval` ms, or with `hold` stays on the newest one, so live steps replace
 * the line as they happen. Screen readers hear each phrase once, as a status.
 */
export function ReasoningText({
  phrases,
  variant = "cascade",
  interval = 2200,
  hold = false,
  className,
}: {
  phrases: readonly string[];
  variant?: ReasoningVariant;
  interval?: number;
  hold?: boolean;
  className?: string;
}) {
  const reduce = useReducedMotion();
  const [tick, setTick] = useState(0);
  const n = phrases.length;
  useEffect(() => {
    if (hold || n < 2) return;
    const id = window.setInterval(() => setTick((v) => v + 1), interval);
    return () => window.clearInterval(id);
  }, [hold, n, interval]);
  const i = n ? (hold ? n - 1 : tick % n) : 0;
  const text = phrases[i] ?? "";
  // The previous phrase, kept for one transition so swap can slide it out.
  const [prev, setPrev] = useState({ text, out: "" });
  if (prev.text !== text) setPrev({ text, out: prev.text });

  let body: React.ReactNode;
  if (reduce || !text) body = <span>{text}</span>;
  else if (variant === "scramble") body = <Scramble key={text} text={text} />;
  else if (variant === "swap")
    body = (
      <span className={t.swap}>
        {prev.out ? (
          <span key={`o${prev.out}`} className={t.swapOut}>
            {prev.out}
          </span>
        ) : null}
        <span key={`i${text}`} className={t.swapIn}>
          {text}
        </span>
      </span>
    );
  else
    body = (
      <span key={text} className={t.cascade}>
        {Array.from(text).map((c, j) => (
          <span key={j} style={{ animationDelay: `${Math.min(j * 18, 600)}ms` }}>
            {c === " " ? " " : c}
          </span>
        ))}
      </span>
    );

  return (
    <span className={`${t.reasoning}${className ? ` ${className}` : ""}`}>
      <span aria-hidden="true">{body}</span>
      <span className="sr-only" role="status">
        {text}
      </span>
    </span>
  );
}
