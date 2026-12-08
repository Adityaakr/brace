/**
 * The page's lead question, as deep as the data goes: every outcome with its
 * bar, the week's odds as a chart, the venue's depth (traded, 24 h, liquidity),
 * every venue that prices it side by side, the Phoenix perps its event moves
 * as a table at a leverage you pick, and how it resolves (event, source,
 * rules). Server-rendered; the leverage toggle is radio inputs and CSS
 * (`:has`), so the only script is the shared countdown clock.
 */
import Link from "next/link";
import { SOURCE_LABEL, TOPIC_LABEL } from "@/lib/crowd/types";
import { pickOdds, type Lev, type PerpLine } from "../../_lib/eventinsight";
import { band, fmtDayEt, fmtEt, fmtLev, fmtPct, fmtProb, fmtUsdCompact, plural } from "../../_lib/format";
import { tradeHref } from "../../_lib/links";
import type { PredCard } from "../../_lib/predictions";
import { braceEventFor } from "../../_lib/worldboard";
import type { BoardCard } from "@/lib/world/board";
import { cardTrend, leadSeries } from "../../_lib/predtrends";
import { OddsChart, SERIES_COLORS } from "../charts/OddsChart";
import { Countdown } from "../Countdown";
import { Ticker } from "../motion/Ticker";
import { Delta } from "../events/parts";
import { MarketLogo } from "../markets/MarketLogo";
import { SourceBadge } from "../SourceBadge";
import { AskQuestion, ImpactBars } from "./bits";
import x from "./explorer.module.css";

const iso = (t: number) => new Date(t).toISOString();
const LEVS: Lev[] = [5, 10, 20, "max"];
const pct = (v: number) => fmtPct(v, v < 0.01 ? 2 : 1);
const host = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, "");
  } catch {
    return u;
  }
};

export function Featured({
  c,
  now,
  perps,
  chart,
  delta,
  world = null,
}: {
  c: PredCard;
  /** World's market on the same question (the Fed's next meeting): when present it leads the card, and the venue's figures read as "also priced on". */
  world?: BoardCard | null;
  now: number;
  perps: { lines: PerpLine[]; moved: number; oiUsd: number } | null;
  /** The week's odds chart and the 24 h change: streamed slots (LeadChart, LeadDelta), so a cold history read never holds the card. */
  chart: React.ReactNode;
  delta: React.ReactNode;
}) {
  // World's own prices lead when it lists the question; the odds data venue's bars otherwise.
  const outcomes = world ? world.outcomes.map((o) => ({ label: o.label, prob: o.prob, ask: o.ask as number | null })) : c.outcomes.map((o) => ({ ...o, ask: null as number | null }));
  const max = Math.max(...outcomes.map((o) => o.prob), 0.0001);
  const top = Math.max(...outcomes.map((o) => o.prob), 0);
  const worldHref = world ? braceEventFor(world.ticker) : null;
  // The chart's outcomes and colours are known before its history arrives (see chartOutcomes).
  const charted = chartOutcomes(c);
  const colorOf = new Map(charted.map((o, i) => [o.label, SERIES_COLORS[i % SERIES_COLORS.length]]));
  const venues = [c.lead, ...c.others];
  const lines = perps?.lines ?? [];
  const name = `flev-${c.id}`;
  const tightest = lines.reduce<PerpLine | null>((a, l) => (l.safe !== null && (!a || (a.safe ?? 0) > l.safe) ? l : a), null);
  return (
    <article className={`box ${x.feat}`} aria-labelledby="feat-h">
      <header className={x.featHead}>
        <span className={x.kick}>
          {c.event ? <ImpactBars level={c.event.impact} /> : null}
          <span>Next to resolve</span>
          <span className={x.sep} aria-hidden="true" />
          <span>{TOPIC_LABEL[c.topic]}</span>
        </span>
        {c.closesAt && c.closesAt > now ? (
          <span className={x.clock}>
            <span className={x.clockLbl}>Resolves in</span>
            <Countdown to={iso(c.closesAt)} serverNow={now} className="num" />
          </span>
        ) : c.closesAt ? (
          <span className={x.clock}>Resolving</span>
        ) : null}
      </header>

      <div className={x.featTitle}>
        <h2 id="feat-h">{c.title}</h2>
        <p>
          {world ? (
            <span className={x.featWorld}>
              <SourceBadge source="world" label="World" />
            </span>
          ) : null}
          <span className={x.featHeadline}>{world ? world.headline : c.lead.headline}</span>
          {c.historyRef && !world ? (
            <span className={x.featDelta}>
              {delta}
            </span>
          ) : null}
        </p>
      </div>

      <div className={x.featMain} data-chart={charted.length ? "" : undefined}>
        {outcomes.length ? (
          <ul className={x.outs} aria-label={world ? "World's prices" : "Priced outcomes"}>
            {outcomes.map((o) => (
              <li key={o.label} data-top={o.prob === top ? "" : undefined}>
                <span className={x.outLabel}>
                  {colorOf.has(o.label) ? <i className={x.key} style={{ background: colorOf.get(o.label) }} aria-hidden="true" /> : null}
                  {o.label}
                  {o.ask !== null ? <span className={x.featAsk}>buy {Math.round(o.ask * 1000) / 10}¢</span> : null}
                </span>
                <b className="num">{fmtProb(o.prob)}</b>
                <span className={x.outTrack} aria-hidden="true">
                  <span className="fill" style={{ width: `${Math.max(1.5, (o.prob / max) * 100)}%` }} />
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        {charted.length ? (
          <figure className={x.chart}>
            <figcaption>
              Odds, last 7 days <span className={x.dim}>· {SOURCE_LABEL[c.lead.source]}{world ? " (odds data)" : ""}</span>
            </figcaption>
            <div className={x.chartDraw}>{chart}</div>
          </figure>
        ) : null}
      </div>

      {world ? (
        <p className={x.featAlso}>
          Also priced on <SourceBadge source={c.lead.source} label={SOURCE_LABEL[c.lead.source]} /> <span className="num">{c.lead.headline}</span>
          <span className={x.dim}> · odds data, read only</span>
        </p>
      ) : null}

      <dl className={x.depth}>
        {world ? (
          <>
            <div>
              <dt>Open interest, World</dt>
              <dd className="num">{world.openInterestUsd > 0 ? <Ticker value={fmtUsdCompact(world.openInterestUsd)} /> : "—"}</dd>
            </div>
            <div>
              <dt>Volume, World</dt>
              <dd className="num">{world.volumeUsd > 0 ? <Ticker value={fmtUsdCompact(world.volumeUsd)} /> : "—"}</dd>
            </div>
          </>
        ) : null}
        <div>
          <dt>{world ? `Traded, ${SOURCE_LABEL[c.lead.source]}` : "Traded"}</dt>
          <dd className="num">{c.lead.volumeUsd ? <Ticker value={fmtUsdCompact(c.lead.volumeUsd)} /> : "—"}</dd>
        </div>
        {world ? null : (
          <>
            <div>
              <dt>Last 24 h</dt>
              <dd className="num">{c.lead.volume24hUsd !== null ? <Ticker value={fmtUsdCompact(c.lead.volume24hUsd)} /> : "—"}</dd>
            </div>
            <div>
              <dt>On the book</dt>
              <dd className="num">{c.lead.liquidityUsd !== null ? <Ticker value={fmtUsdCompact(c.lead.liquidityUsd)} /> : "—"}</dd>
            </div>
          </>
        )}
        <div>
          <dt>Venues</dt>
          <dd className="num">{venues.length + (world ? 1 : 0)}</dd>
        </div>
      </dl>

      <section className={x.block} aria-labelledby="feat-venues">
        <h3 id="feat-venues" className={x.blockH}>
          {world ? "Where it trades, and who else prices it" : "Every odds source pricing it"}
        </h3>
        <ul className={x.venues}>
          {world ? (
            <li>
              <a href={world.url} target="_blank" rel="noreferrer" className={`lift ${x.venue}`} data-lead="">
                <span className={x.venueName}>
                  <SourceBadge source="world" label="World" />
                  <span className={x.ext} aria-hidden="true">
                    ↗
                  </span>
                </span>
                <span className={x.venueHead}>{world.headline}</span>
                <span className={x.venueVol}>{world.openInterestUsd > 0 ? `${fmtUsdCompact(world.openInterestUsd)} open interest · where you trade` : "Where you trade"}</span>
              </a>
            </li>
          ) : null}
          {venues.map((v, i) => (
            <li key={v.source + i}>
              <a href={v.url} target="_blank" rel="noreferrer" className={`lift ${x.venue}`} data-lead={i === 0 && !world ? "" : undefined}>
                <span className={x.venueName}>
                  <SourceBadge source={v.source} label={SOURCE_LABEL[v.source]} />
                  {v.stale ? <span className={x.stale}>last price</span> : null}
                  <span className={x.ext} aria-hidden="true">
                    ↗
                  </span>
                </span>
                <span className={x.venueHead}>{v.headline}</span>
                <span className={x.venueVol}>{v.volumeUsd ? `${fmtUsdCompact(v.volumeUsd)} traded` : "Volume not reported"}</span>
              </a>
            </li>
          ))}
        </ul>
      </section>

      {lines.length ? (
        <section className={x.block} aria-labelledby={`${name}-h`}>
          <div className={x.blockTop}>
            <h3 id={`${name}-h`} className={x.blockH}>
              Perps it moves
              <span className={x.dim}>
                {" "}
                · {plural(perps!.moved, "market")}
                {perps!.oiUsd > 0 ? ` · ${fmtUsdCompact(perps!.oiUsd)} open interest` : ""}
              </span>
            </h3>
            <fieldset className={x.seg}>
              <legend>Liq odds at</legend>
              {LEVS.map((l) => (
                <span key={l}>
                  <input type="radio" name={name} id={`${name}-${l}`} value={l} defaultChecked={l === 10} />
                  <label htmlFor={`${name}-${l}`}>{l === "max" ? "Max" : `${l}x`}</label>
                </span>
              ))}
            </fieldset>
          </div>
          <div className={x.perps} role="table" aria-label="Phoenix perps the event moves, with isolated liq odds through it">
            <div className={x.perpRow} role="row" data-head="">
              <span role="columnheader">Market</span>
              <span role="columnheader">Typical move</span>
              <span role="columnheader">Long</span>
              <span role="columnheader">Short</span>
              <span role="columnheader">Under 1% to</span>
            </div>
            {lines.map((p) => (
              <Link key={p.symbol} href={tradeHref(p.symbol)} prefetch={false} className={x.perpRow} role="row" title={`Trade ${p.symbol}`}>
                <span role="cell" className={x.perpName}>
                  <MarketLogo symbol={p.symbol} uri={p.logoUri} color={p.color} size={22} />
                  <b>{p.symbol}</b>
                  <span className={x.dim}>{p.name !== p.symbol ? p.name : ""}</span>
                </span>
                <span role="cell" className="num">
                  ±{pct(p.move)}
                </span>
                {(["long", "short"] as const).map((side) => (
                  <span role="cell" key={side} className={x.levCell}>
                    {LEVS.map((l) => {
                      const o = pickOdds(p.ladder, l);
                      if (!o) {
                        return (
                          <span key={l} data-lev={l} className="num">
                            —
                          </span>
                        );
                      }
                      const v = o[side];
                      return (
                        <span key={l} data-lev={l} data-band={band(v)} className={`num swap ${x.oddsFig}`}>
                          {fmtProb(v)}
                          {(l === "max" || o.leverage < l) && <span className={x.dim}> {fmtLev(o.leverage)}</span>}
                        </span>
                      );
                    })}
                  </span>
                ))}
                <span role="cell" className="num">
                  {p.safe !== null ? fmtLev(p.safe) : "—"}
                </span>
              </Link>
            ))}
          </div>
          <p className={x.note}>
            Isolated positions through the release window, modeled.
            {tightest?.safe ? ` The tightest is ${tightest.symbol}: under 1% only up to ${fmtLev(tightest.safe)}.` : ""}
          </p>
        </section>
      ) : c.underlying ? (
        <section className={x.block}>
          <Link href={tradeHref(c.underlying.symbol)} className={x.underlying}>
            <MarketLogo symbol={c.underlying.symbol} size={22} />
            <b>{c.underlying.symbol}</b>
            <span className={x.dim}>Your liq price against these levels →</span>
          </Link>
        </section>
      ) : null}

      <section className={x.block} aria-label="How it resolves">
        <div className={x.resolve}>
          {c.event ? (
            <Link href={c.event.href} className={x.resolveEvent}>
              <span className={x.dim}>Resolves on</span> <strong>{c.event.title}</strong>
              <span className={x.dim}>
                {" "}
                · {fmtDayEt(iso(c.event.at))} {fmtEt(iso(c.event.at))}
              </span>
            </Link>
          ) : null}
          {c.resolutionSource ? (
            <a href={c.resolutionSource} target="_blank" rel="noreferrer" className={x.resolveSrc}>
              <span className={x.dim}>Answer from</span> {host(c.resolutionSource)} ↗
            </a>
          ) : null}
        </div>
        {c.rules ? (
          <details className={x.rules}>
            <summary>Rules on {SOURCE_LABEL[c.lead.source]}</summary>
            <p>{c.rules}</p>
          </details>
        ) : null}
      </section>

      <footer className={x.featFoot}>
        {world ? (
          worldHref ? (
            <Link href={`${worldHref}#world`} className="btn btn-sm btn-primary">
              Trade on World →
            </Link>
          ) : (
            <a href={world.url} target="_blank" rel="noreferrer" className="btn btn-sm btn-primary">
              Trade on World ↗
            </a>
          )
        ) : null}
        <a href={c.lead.url} target="_blank" rel="noreferrer" className="btn btn-sm">
          Odds data from <SourceBadge source={c.lead.source} label={SOURCE_LABEL[c.lead.source]} /> ↗
        </a>
        {c.event ? (
          <Link href={c.event.href} className="btn btn-sm">
            Event page →
          </Link>
        ) : null}
        <AskQuestion c={c} />
      </footer>
    </article>
  );
}

/** The outcomes the lead chart draws: the three most likely with a history token (Polymarket's), in colour order. */
export function chartOutcomes(c: PredCard) {
  return [...c.outcomes]
    .filter((o) => o.ref)
    .sort((a, b) => b.prob - a.prob)
    .slice(0, 3);
}

/** The week's odds for the chart's outcomes; a quiet note when the venue's history does not answer. */
export async function LeadChart({ c }: { c: PredCard }) {
  const series = await leadSeries(c);
  if (!series.some((s) => s.points.length > 1)) return <p className={x.note}>Price history is not answering right now.</p>;
  // Every series, even an empty one, so each keeps its colour (OddsChart colours by position).
  return (
    <div className="swap">
      <OddsChart series={series} />
    </div>
  );
}

/** The favourite's change over the last day. */
export async function LeadDelta({ c }: { c: PredCard }) {
  const t = await cardTrend(c);
  return <Delta d={t?.change24h ?? null} />;
}

/** Same footprint as the chart, while it streams. */
export function ChartWait() {
  return <div className={x.chartWait} aria-busy="true" />;
}
