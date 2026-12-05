"use client";

import Link from "next/link";
import { useState } from "react";
import type { Ladder } from "../../_lib/landing";
import s from "./landing.module.css";

const pct = (p: number) => (p <= 0 ? "<0.01%" : p < 0.0001 ? "<0.01%" : p < 0.01 ? `${(p * 100).toFixed(2)}%` : p < 0.1 ? `${(p * 100).toFixed(1)}%` : `${Math.round(p * 100)}%`);
const band = (p: number) => (p >= 0.25 ? "critical" : p >= 0.05 ? "danger" : p >= 0.01 ? "watch" : "calm");
/** Log bar width so 0.01% and 40% are both visible: 0.001% .. 100%. */
const bar = (p: number) => Math.max(1.5, ((Math.log10(Math.max(p, 1e-5)) + 5) / 5) * 100);

/**
 * "How liq odds work", as a toy you can move: pick a leverage and a side on
 * a real market, and see how far price has to move to liquidate you and the
 * modeled odds it gets there on a quiet day and through the next event.
 * The numbers are precomputed on the server by the same engine as the rest
 * of Brace (app/_lib/landing.ts), so the slider costs no math in the browser.
 */
/** Observed touches of the 20x liquidation level (3.06% away) in 2026's release and quiet windows, long and short pooled. */
export interface TouchProof {
  event: { hit: number; n: number };
  quiet: { hit: number; n: number };
  releases: number;
}

export function LeverageExplainer({ ladder, proof }: { ladder: Ladder; proof?: TouchProof | null }) {
  const start = Math.max(0, ladder.rungs.findIndex((r) => r.leverage >= 20));
  const [i, setI] = useState(start === -1 ? ladder.rungs.length - 1 : start);
  const [side, setSide] = useState<"long" | "short">("long");
  const r = ladder.rungs[i]!;
  const o = r[side];
  const d = r.distance[side];
  return (
    <div className={s.lx}>
      <div className={s.lxControls}>
        <div className={s.lxSeg} role="group" aria-label="Side">
          {(["long", "short"] as const).map((k) => (
            <button key={k} type="button" aria-pressed={side === k} onClick={() => setSide(k)}>
              {k === "long" ? "Long" : "Short"}
            </button>
          ))}
        </div>
        <label className={s.lxSlider}>
          <span className={s.lxLabel}>
            Leverage <strong className="num">{r.leverage}x</strong>
          </span>
          <input
            type="range"
            min={0}
            max={ladder.rungs.length - 1}
            step={1}
            value={i}
            onChange={(e) => setI(Number(e.target.value))}
            aria-valuetext={`${r.leverage}x`}
            aria-label="Leverage"
          />
          <span className={s.lxTicks} aria-hidden="true">
            {ladder.rungs.map((q) => (
              <span key={q.leverage}>{q.leverage}x</span>
            ))}
          </span>
        </label>
      </div>

      <dl className={s.lxStats}>
        <div>
          <dt>Price move that liquidates you</dt>
          <dd className="num">
            {side === "long" ? "−" : "+"}
            {(d * 100).toFixed(d < 0.1 ? 2 : 1)}%
          </dd>
        </div>
        <div>
          <dt>Odds on a quiet day</dt>
          <dd className="num" data-band-text={band(o.quiet)}>
            {pct(o.quiet)}
          </dd>
        </div>
        <div>
          <dt>Odds through {ladder.event.short}</dt>
          <dd className="num" data-band-text={band(o.event)}>
            {pct(o.event)}
          </dd>
        </div>
      </dl>

      <div className={s.lxBars} aria-hidden="true">
        <div className={s.cmpRow}>
          <span className={s.cmpLabel}>Quiet 90 minutes</span>
          <span className={s.cmpTrack}>
            <span style={{ width: `${bar(o.quiet)}%` }} />
          </span>
          <span className={`num ${s.cmpVal}`}>{pct(o.quiet)}</span>
        </div>
        <div className={s.cmpRow}>
          <span className={s.cmpLabel}>Through {ladder.event.short}</span>
          <span className={s.cmpTrack}>
            <span data-strong="" style={{ width: `${bar(o.event)}%` }} />
          </span>
          <span className={`num ${s.cmpVal}`} data-band-text={band(o.event)}>
            {pct(o.event)}
          </span>
        </div>
      </div>

      <p className={s.lxNote}>
        {proof && proof.event.n && proof.quiet.n && proof.quiet.hit ? (
          <>
            Observed, not modeled: across {proof.releases} jobs, CPI and Fed releases in 2026, the level a 20x long or short liquidates at (3.06% away) was
            touched in{" "}
            <strong className="num">
              {proof.event.hit} of {proof.event.n}
            </strong>{" "}
            release windows and{" "}
            <span className="num">
              {proof.quiet.hit} of {proof.quiet.n}
            </span>{" "}
            quiet ones, about{" "}
            <strong className="num">{Math.round(proof.event.hit / proof.event.n / (proof.quiet.hit / proof.quiet.n))}×</strong> as often.{" "}
            <Link href="/calibration" className="link">
              See the backtest
            </Link>
            .
          </>
        ) : o.event < 0.001 ? (
          <>At {r.leverage}x, {ladder.event.title} barely registers: the liquidation level sits well outside its typical move.</>
        ) : (
          <>
            At {r.leverage}x {side}, {ladder.event.title} adds {pct(Math.max(0, o.event - o.quiet))} to the quiet window&apos;s {pct(o.quiet)}.
          </>
        )}
      </p>
    </div>
  );
}
