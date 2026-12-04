"use client";

import { useState } from "react";
import type { Ladder } from "../../_lib/landing";
import s from "./landing.module.css";

const pct = (p: number) => (p <= 0 ? "0%" : p < 0.0001 ? "<0.01%" : p < 0.01 ? `${(p * 100).toFixed(2)}%` : p < 0.1 ? `${(p * 100).toFixed(1)}%` : `${Math.round(p * 100)}%`);
const band = (p: number) => (p >= 0.25 ? "critical" : p >= 0.05 ? "danger" : p >= 0.01 ? "watch" : "calm");
/** Log bar width so 0.01% and 40% are both visible: 0.001% .. 100%. */
const bar = (p: number) => Math.max(1.5, ((Math.log10(Math.max(p, 1e-5)) + 5) / 5) * 100);

/**
 * "How liq odds work", as a toy you can move: pick a leverage and a side on
 * a real market, and see how far price has to move to liquidate you and the
 * modeled odds it gets there on a quiet day and through the next release.
 * The numbers are precomputed on the server by the same engine as the rest
 * of Brace (app/_lib/landing.ts), so the slider costs no math in the browser.
 */
export function LeverageExplainer({ ladder }: { ladder: Ladder }) {
  const start = Math.max(0, ladder.rungs.findIndex((r) => r.leverage >= 20));
  const [i, setI] = useState(start === -1 ? ladder.rungs.length - 1 : start);
  const [side, setSide] = useState<"long" | "short">("long");
  const r = ladder.rungs[i]!;
  const o = r[side];
  const d = r.distance[side];
  const mult = o.quiet > 0 ? o.event / o.quiet : null;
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
        {mult !== null && mult >= 1.5 ? (
          <>
            The release makes this {ladder.symbol} {side} about <strong className="num">{mult >= 100 ? Math.round(mult).toLocaleString("en-US") : mult.toFixed(1)}×</strong> as likely to be
            liquidated as the same 90 minutes on a quiet day.
          </>
        ) : o.event < 0.001 ? (
          <>At {r.leverage}x the release barely registers: the liquidation level sits well outside its typical move.</>
        ) : (
          <>At {r.leverage}x the release adds little: the risk here is mostly ordinary volatility.</>
        )}{" "}
        Modeled from {ladder.symbol}&apos;s volatility and how this kind of release has moved it before; isolated margin at Phoenix&apos;s maintenance rate.
      </p>
    </div>
  );
}
