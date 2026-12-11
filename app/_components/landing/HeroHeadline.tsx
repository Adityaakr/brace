"use client";

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { HEADLINE_SECOND, HERO_FLIPS, HERO_HEADLINE } from "../../_lib/headline";
import s from "./landing.module.css";

/* The landing headline: "Stay leveraged." over "~~Survive~~ Hedge all the news.",
 * then the verb and the rest of the line roll through HERO_FLIPS.
 *
 * Order on load (CSS, app/motion.css): "Survive" paints plainly with the rest
 * of the h1, a marker mark is drawn through it (from 260 ms), "Hedge" and "all
 * the news." rise in (from 820 ms) and the struck word recedes (900 ms). The
 * flips start after the first full hold.
 *
 * Each slot is a window clipped above and below its line: the old word lifts
 * out and fades, then the new one rises into place, so two words are never on
 * screen together, and nothing is rotated or scaled (.flip-slot in motion.css).
 *
 * The layout never changes after first paint, so a flip is never a layout
 * shift: each slot keeps a hidden sizer holding its first word, and the words
 * that show sit over it. When a flip changes the line's width, the struck word
 * and both slots glide to re-centre it with a transform (.flip-glide), on the
 * roll's curve. Every row is sized (landing.module.css) so its widest phrasing
 * fits the screen, so re-centred it stays inside the gutters at any width.
 *
 * It pauses while the tab is hidden or the hero is off screen. With reduced
 * motion it never flips: the struck word and "Hedge all the news." stay. The
 * whole visual line is aria-hidden; readers hear one stable sentence, the
 * HEADLINE every other place uses. */

const OPENING = 1700; // ms until the line has landed
const HOLD = 2600; // ms each phrasing stays
const REST_LAG = 70; // ms the rest of the line rolls after the verb

type Flip = (typeof HERO_FLIPS)[number];
const at = (n: number) => HERO_FLIPS[n % HERO_FLIPS.length];
const verbOf = (f: Flip) => f.verb;
const restOf = (f: Flip) => f.rest;

/** The flip at which a slot's word last changed, at or before flip n (0 is the first paint). */
function since(n: number, pick: (f: Flip) => string): number {
  let m = n;
  while (m > 0 && pick(at(m)) === pick(at(m - 1))) m--;
  return m;
}

export function HeroHeadline() {
  const [n, setN] = useState(0);
  const line = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const el = line.current;
    if (!el) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    let timer: ReturnType<typeof setTimeout> | undefined;
    let inView = true;
    let next = OPENING + HOLD;

    const flip = () => {
      timer = undefined;
      setN((k) => k + 1);
      next = HOLD;
      sync();
    };
    // Run only while someone can see it; a resume waits a full hold, so a returning reader sees the line first.
    const sync = () => {
      const run = inView && document.visibilityState === "visible" && !reduce.matches;
      if (run && !timer) timer = setTimeout(flip, next);
      if (!run && timer) {
        clearTimeout(timer);
        timer = undefined;
        next = HOLD;
      }
      if (reduce.matches) setN(0);
      // For tests and debugging: whether the line is flipping, waiting to be seen, or off for reduced motion.
      el.dataset.flips = reduce.matches ? "off" : run ? "run" : "paused";
    };
    const io = new IntersectionObserver(([e]) => {
      inView = e.isIntersecting;
      sync();
    });
    io.observe(el);
    document.addEventListener("visibilitychange", sync);
    reduce.addEventListener("change", sync);
    sync();
    return () => {
      if (timer) clearTimeout(timer);
      io.disconnect();
      document.removeEventListener("visibilitychange", sync);
      reduce.removeEventListener("change", sync);
    };
  }, []);

  // Re-centre for the words showing, from their widths against the first words' (the sizers that hold the layout).
  useLayoutEffect(() => {
    const el = line.current;
    if (!el) return;
    const place = () => centre(el);
    place();
    window.addEventListener("resize", place);
    void document.fonts?.ready.then(place);
    return () => window.removeEventListener("resize", place);
  }, [n]);

  return (
    <>
      <span className={`${s.h1Grad} ${s.h1Lead}`}>{HERO_HEADLINE.first}</span> <br />
      <span ref={line} className={s.h1Line} aria-hidden="true">
        <span className={`${s.h1Struck} strike flip-glide`} data-word={HERO_HEADLINE.struck} data-move="">
          <span className={s.h1StruckWord}>{HERO_HEADLINE.struck}</span>
          <StrikeMark />
        </span>{" "}
        <Slot n={n} pick={verbOf} className={s.h1Word} land={820} />
        <span className={s.h1Wrap} data-wrap="">
          {" "}
        </span>
        <Slot n={n} pick={restOf} className={s.h1Grad} land={920} lag={REST_LAG} />
      </span>
      <span className="sr-only">{HEADLINE_SECOND}</span>
    </>
  );
}

/** Translate the struck word and the two slots so the line, at the words now showing, sits centred. */
function centre(el: HTMLElement) {
  const [struck, verb, rest] = Array.from(el.querySelectorAll<HTMLElement>("[data-move]"));
  const wrap = el.querySelector<HTMLElement>("[data-wrap]");
  if (!struck || !verb || !rest || !wrap) return;
  // How much wider each slot's word is than the first word its sizer holds (offsetWidth ignores the roll's transform).
  const grow = (slot: HTMLElement) =>
    (slot.querySelector<HTMLElement>("[data-cur]")?.offsetWidth ?? 0) - (slot.querySelector<HTMLElement>(".flip-size")?.offsetWidth ?? 0);
  const dv = grow(verb);
  const dr = grow(rest);
  // Below 900 px the rest has its own row; from 900 px the three share one.
  const rows = getComputedStyle(wrap).display === "block";
  const shift = rows ? -dv / 2 : -(dv + dr) / 2;
  const x = (e: HTMLElement, dx: number) => (e.style.transform = Math.abs(dx) < 0.5 ? "" : `translateX(${dx.toFixed(1)}px)`);
  x(struck, shift);
  x(verb, shift);
  x(rest, rows ? -dr / 2 : shift + dv);
}

/** One word that rolls: a hidden sizer with the first word (it holds the layout), the word showing, and during a flip the old one rolling away. */
function Slot({ n, pick, className, land, lag = 0 }: { n: number; pick: (f: Flip) => string; className: string; land: number; lag?: number }) {
  const m = since(n, pick);
  const delay = { "--flip-delay": `${m ? lag : land}ms` } as CSSProperties;
  return (
    <span className="flip-slot flip-glide" data-move="" data-slot="">
      <span className={`${className} flip-size`}>{pick(at(0))}</span>
      {m > 0 && m === n ? (
        <span key={`out${m}`} className={`${className} flip-out`} style={delay}>
          {pick(at(m - 1))}
        </span>
      ) : null}
      <span key={`in${m}`} className={`${className} ${m ? "flip-in" : "flip-land"}`} style={delay} data-cur="">
        {pick(at(m))}
      </span>
    </span>
  );
}

/** A marker stroke: tapered at both ends, a touch steeper than the baseline, in Solana's purple-to-teal sweep. */
function StrikeMark() {
  return (
    <span className="strike-mark">
      <span>
        <svg className={s.h1Mark} viewBox="0 0 240 28" preserveAspectRatio="none" focusable="false">
          <defs>
            <linearGradient id="brace-strike" x1="0" x2="1" y1="0" y2="0">
              <stop offset="0" style={{ stopColor: "var(--sol-purple)" }} />
              <stop offset="0.55" style={{ stopColor: "var(--sol-blue)" }} />
              <stop offset="1" style={{ stopColor: "var(--sol-teal)" }} />
            </linearGradient>
          </defs>
          <path
            fill="url(#brace-strike)"
            d="M4 17.6C70 14.6 160 10.6 233 7.6c4-.2 5.4 3 2 3.8C160 16.4 80 21.4 9 22.6c-6.2.3-7.6-4.6-5-5z"
          />
          <path fill="#efe9ff" opacity="0.35" d="M42 16.6C100 13.8 168 10.8 214 9.2 170 12.2 100 15.6 42 16.6z" />
        </svg>
      </span>
    </span>
  );
}
