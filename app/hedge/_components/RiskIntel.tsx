"use client";

import { Suspense, use } from "react";
import { CorrelationMatrix, CorrelationScale } from "../../_components/charts/CorrelationMatrix";
import { Countdown } from "../../_components/Countdown";
import { BAND_LABEL, band, fmtDayEt, fmtEt, fmtMove, fmtMultiple, fmtPct, fmtProb, fmtUsd } from "../../_lib/format";
import type { RankedAction } from "../actions";
import type { IntelResult } from "../intel";
import { methodInfo } from "../methods";
import h from "../hedge.module.css";

const iso = (ms: number) => new Date(ms).toISOString();
/** Below this share of variance removed (ρ² < 0.25, |ρ| < 0.5) no hedge size is suggested. */
const WEAK_CUT = 0.25;

export interface IntelContext {
  symbol: string;
  side: "long" | "short";
  notional: number;
  event: { id: string; title: string; releaseAt: number };
  now: number;
  odds: { withEvent: number; quiet: number };
  /** The model's 1σ window move and the vol behind it. */
  sd: number;
  annualVol: number;
  week: { id: string; short: string; title: string; releaseAt: number }[];
}

/**
 * Risk intelligence for the position through the next week: a regime banner
 * (the band of the liq odds through the next release, how many releases move
 * the market this week, the modeled window move), the ranked action list,
 * and the cross-market read streamed from 30 days of Phoenix hourly marks:
 * correlation matrix, each market's beta to this one, and the hedge size
 * that would remove the most of its hourly variance. Every figure names its
 * source and window.
 */
export function RiskIntel({ ctx, actions, intel, onPick }: { ctx: IntelContext; actions: RankedAction[]; intel: Promise<IntelResult>; onPick: (a: RankedAction) => void }) {
  const b = band(ctx.odds.withEvent);
  const mult = fmtMultiple(ctx.odds.withEvent, ctx.odds.quiet);
  return (
    <section className={h.intel} aria-labelledby="intel-h" data-testid="risk-intel">
      <header className={h.studioHead}>
        <div>
          <span className="eyebrow">Risk intelligence</span>
          <h2 id="intel-h" className="h2">
            {ctx.symbol} {ctx.side} through the week ahead
          </h2>
        </div>
        <span className="tiny faint">Liq odds and σ: Brace&apos;s model · correlations: Phoenix marks, measured</span>
      </header>

      <dl className={h.regime} data-band={b}>
        <div>
          <dt>Risk through {ctx.event.title}</dt>
          <dd>
            <b data-band-text={b}>{BAND_LABEL[b]}</b>
            <small>
              liq odds {fmtProb(ctx.odds.withEvent)} vs {fmtProb(ctx.odds.quiet)} quiet{mult ? ` (${mult})` : ""}
            </small>
          </dd>
        </div>
        <div>
          <dt>Next release</dt>
          <dd>
            <b className="num">
              <Countdown to={iso(ctx.event.releaseAt)} serverNow={ctx.now} />
            </b>
            <small>
              {fmtDayEt(iso(ctx.event.releaseAt))} · {fmtEt(iso(ctx.event.releaseAt))}
            </small>
          </dd>
        </div>
        <div>
          <dt>Releases that move {ctx.symbol}, next 7 days</dt>
          <dd>
            <b className="num">{ctx.week.length}</b>
            <small>{ctx.week.length ? ctx.week.map((e) => `${e.short} ${fmtDayEt(iso(e.releaseAt)).replace(/^\w+, /, "")}`).join(" · ") : "none scheduled"}</small>
          </dd>
        </div>
        <div>
          <dt>Modeled window move</dt>
          <dd>
            <b className="num">±{fmtPct(ctx.sd, 2)}</b>
            <small>
              1σ; 3σ ±{fmtPct(3 * ctx.sd, 1)} · vol {fmtPct(ctx.annualVol, 0)} a year
            </small>
          </dd>
        </div>
      </dl>

      <div className={h.intelGrid}>
        <div className={`${h.panel} ${h.aPanel}`}>
          <div className={h.panelHead}>
            <h3 className={h.h3}>Ranked actions</h3>
            <span className="tiny faint">by 3σ loss avoided per $1, priced on this position now</span>
          </div>
          <ol className={h.actions}>
            {actions.map((a, i) => (
              <li key={`${a.method}${a.size}`} data-priced={a.priced ? "" : undefined}>
                <span className={h.aRank}>{i + 1}</span>
                <div className={h.aBody}>
                  <span className={h.aHead}>
                    <b>{methodInfo(a.method).name}</b>
                    <span className="num">{a.size}</span>
                  </span>
                  <span className={h.aWhy}>{a.why}</span>
                  {a.priced ? (
                    <span className={h.aNums}>
                      <span>
                        cost <b className="num">{fmtUsd(a.cost, { cents: true })}</b>
                      </span>
                      <span>
                        avoids <b className="num">{fmtUsd(a.avoided)}</b>
                      </span>
                      <span>
                        liq odds <b className="num">{fmtProb(a.oddsAfter)}</b>
                      </span>
                    </span>
                  ) : null}
                </div>
                <button type="button" className="btn btn-sm" onClick={() => onPick(a)}>
                  Open
                </button>
              </li>
            ))}
          </ol>
        </div>
        <Suspense fallback={<div className={h.crossSkel} aria-busy="true" />}>
          <Cross intel={intel} ctx={ctx} />
        </Suspense>
      </div>
    </section>
  );
}

function Cross({ intel, ctx }: { intel: Promise<IntelResult>; ctx: IntelContext }) {
  const r = use(intel);
  if (!r.ok)
    return (
      <div className={`${h.panel} ${h.mPanel}`} role="status">
        <h3 className={h.h3}>Cross-market read</h3>
        <p className="small muted">{r.error} The correlations, betas and hedge sizes appear when Phoenix answers; nothing here is estimated without it.</p>
      </div>
    );
  const x = r.intel;
  const days = Math.max(1, Math.round((x.to - x.from) / 86_400_000));
  const others = x.rows.filter((row) => row.symbol !== x.base);
  const base = x.rows.find((row) => row.symbol === x.base);
  const window = `${x.source}, last ${days} days (to ${new Date(x.to + 3_600_000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", timeZone: "America/New_York" })} ET)`;
  return (
    <div className={h.cross} data-testid="cross-market">
      <div className={`${h.panel} ${h.mPanel}`}>
        <div className={h.panelHead}>
          <h3 className={h.h3}>Correlation, hourly returns</h3>
          <CorrelationScale />
        </div>
        <CorrelationMatrix fill symbols={x.symbols} values={x.matrix} base={x.base} caption={`Correlation of hourly log returns, ${window}`} />
        <p className="tiny faint">
          {window}. {x.missing.length ? `Phoenix did not answer for ${x.missing.join(", ")}.` : ""}
        </p>
      </div>
      <div className={`${h.panel} ${h.bPanel}`}>
        <div className={h.panelHead}>
          <h3 className={h.h3}>Beta and hedge size against your {ctx.symbol}</h3>
          <span className="tiny faint">for {fmtUsd(ctx.notional)} notional</span>
        </div>
        <div className={h.tableWrap}>
          <table className={h.table} data-testid="beta-table">
            <caption className="sr-only">Each market against {x.base}: correlation, beta, minimum-variance hedge size, variance removed, realized vol, last 24 hours</caption>
            <thead>
              <tr>
                <th scope="col">Market</th>
                <th scope="col">ρ</th>
                <th scope="col">β to {x.base}</th>
                <th scope="col">Hedge</th>
                <th scope="col">Cuts</th>
                <th scope="col">Vol (30d)</th>
                <th scope="col">24h · z</th>
              </tr>
            </thead>
            <tbody>
              {base ? (
                <tr data-base="">
                  <th scope="row">{x.base} (yours)</th>
                  <td className="num">1.00</td>
                  <td className="num">1.00</td>
                  <td className="num faint">—</td>
                  <td className="num faint">—</td>
                  <td className="num">{base.vol === null ? "—" : fmtPct(base.vol, 0)}</td>
                  <td className="num">{z(base.ret24, base.z24)}</td>
                </tr>
              ) : null}
              {others.map((row) => {
                // A hedge that removes under a quarter of the variance is not worth a size: it would mostly add its own risk.
                const weak = row.varianceCut === null || row.varianceCut < WEAK_CUT;
                const size = row.hedgeRatio === null || weak ? null : ctx.notional * Math.abs(row.hedgeRatio);
                const sameSide = (row.hedgeRatio ?? 0) < 0;
                const verb = (ctx.side === "long") !== sameSide ? "Short" : "Long";
                return (
                  <tr key={row.symbol}>
                    <th scope="row">{row.symbol}</th>
                    <td className="num">{row.rho === null ? "—" : row.rho.toFixed(2).replace("-", "−")}</td>
                    <td className="num">{row.betaToBase === null ? "—" : row.betaToBase.toFixed(2).replace("-", "−")}</td>
                    <td className="num">{size === null ? <span className="faint">{row.varianceCut === null ? "—" : "too weak"}</span> : `${verb} ${fmtUsd(size)}`}</td>
                    <td className="num" data-weak={weak ? "" : undefined}>
                      {row.varianceCut === null ? "—" : fmtPct(row.varianceCut, 0)}
                    </td>
                    <td className="num">{row.vol === null ? "—" : fmtPct(row.vol, 0)}</td>
                    <td className="num">{z(row.ret24, row.z24)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="tiny faint">
          Hedge = the opposite position that removes the most of your {ctx.symbol}&apos;s hourly variance (notional × cov ÷ var); Cuts = the share it removes (ρ²); under 25% no size is suggested.
          Measured on ordinary hours: a release jump can move the two markets unevenly, so a cross-hedge is not a release hedge. z = the last 24 hours against every 24-hour block in the window. Not a Brace play: size it yourself on Phoenix.
        </p>
      </div>
    </div>
  );
}

function z(ret: number | null, zs: number | null): string {
  if (ret === null) return "—";
  const r = fmtMove(Math.expm1(ret), 1);
  return zs === null ? r : `${r} · ${zs >= 0 ? "+" : "−"}${Math.abs(zs).toFixed(1)}`;
}
