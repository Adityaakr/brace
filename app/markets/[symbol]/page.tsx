import type { Metadata } from "next";
import Link from "next/link";
import { SignInButton } from "../../_components/auth/SignInButton";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Countdown } from "../../_components/Countdown";
import { EventChart } from "../../_components/markets/EventChart";
import { MarketLogo } from "../../_components/markets/MarketLogo";
import { Icon } from "../../_components/Icon";
import { SourceBadge } from "../../_components/SourceBadge";
import { CLASS_LABEL, getMarketDetail, type ChartEvent, type MarketRow } from "../../_lib/catalog";
import { getSavedBook } from "../../_lib/book";
import { RiskMatrix } from "../../_components/book/RiskMatrix";
import { fmtDayEt, fmtEt, fmtLev, fmtMove, fmtPct, fmtPrice, fmtProb, fmtUsdCompact, shortAddr, band, BAND_LABEL } from "../../_lib/format";
import { requestNow } from "../../_lib/time";
import s from "./market.module.css";
import { aiEnabled } from "@/lib/ai/config";
import { AskAbout } from "../../_components/ai/AskBrace";
import { pageQuestions } from "../../_components/ai/pages";
import { movesTabs, ReleaseMoves } from "../../_components/charts/ReleaseMoves";
import { backtestKindOf } from "@/lib/backtest/moves";
import { ALL_KINDS } from "@/lib/backtest/releases";

export async function generateMetadata({ params }: PageProps<"/markets/[symbol]">): Promise<Metadata> {
  const { symbol } = await params;
  const sym = decodeURIComponent(symbol).toUpperCase();
  return {
    title: `${sym} on Phoenix: price, open interest and event risk`,
    description: `${sym} perp on Phoenix: live mark, open interest, funding, every release that moves it, and the liq odds at each leverage through the next one.`,
  };
}

export default function MarketPage({ params }: PageProps<"/markets/[symbol]">) {
  return (
    <div className="screen">
      <Link href="/markets" className={`small ${s.back}`}>
        ← Markets
      </Link>
      <Suspense fallback={<div className={s.skeleton} aria-busy="true" />}>
        <Body params={params} />
      </Suspense>
    </div>
  );
}

async function Body({ params }: Pick<PageProps<"/markets/[symbol]">, "params">) {
  const [{ symbol }, now] = await Promise.all([params, requestNow()]);
  const sym = decodeURIComponent(symbol).toUpperCase();
  const d = await getMarketDetail(sym, now);
  if (!d) notFound();
  const { row: r, bars, events } = d;
  const next = events.find((e) => e.at > now) ?? null;
  const past = events.filter((e) => e.at <= now).reverse();
  const upcoming = events.filter((e) => e.at > now);
  const lev = Math.min(20, r.maxLeverage);

  return (
    <div className="stack" style={{ "--gap": "18px" } as React.CSSProperties}>
      <header className={`${s.head} rise`}>
        <div className={s.ident}>
          <MarketLogo symbol={r.symbol} uri={r.logoUri} color={r.color} size={44} />
          <div>
            <h1 className={s.title}>{r.symbol}</h1>
            <p className="small muted">
              {r.name} · {CLASS_LABEL[r.assetClass]} perp on Phoenix · up to {r.maxLeverage}x{r.isolatedOnly ? " · isolated only" : ""}
            </p>
          </div>
        </div>
        <div className={s.price}>
          <span className="num">{r.mark !== null ? fmtPrice(r.mark) : "—"}</span>
          {r.change24h !== null ? <span className={`num ${r.change24h >= 0 ? "up" : "down"}`}>{fmtMove(r.change24h, 2)} 24h</span> : null}
          {aiEnabled() ? <AskAbout context={{ kind: "market", symbol: r.symbol }} label={r.symbol} prompt={pageQuestions(`/markets/${r.symbol}`).prompt}>Ask about {r.symbol}</AskAbout> : null}
        </div>
      </header>

      {/* The exchange ticker strip (Binance, Hyperliquid): every market stat in one row, so the chart starts above the fold. */}
      <dl className={s.ticker}>
        <div>
          <dt>Open interest</dt>
          <dd className="num">{r.oiUsd ? fmtUsdCompact(r.oiUsd) : "—"}</dd>
        </div>
        <div>
          <dt>24h volume</dt>
          <dd className="num">{r.volume24hUsd ? fmtUsdCompact(r.volume24hUsd) : "—"}</dd>
        </div>
        <div>
          <dt>Funding APR</dt>
          <dd className={`num ${r.fundingApr !== null && r.fundingApr < 0 ? "down" : ""}`} title={r.fundingApr === null ? undefined : r.fundingApr >= 0 ? "Longs pay shorts" : "Shorts pay longs"}>
            {r.fundingApr === null ? "—" : fmtPct(r.fundingApr, 1)}
          </dd>
        </div>
        <div>
          <dt>Taker fee</dt>
          <dd className="num">{fmtPct(r.takerFee, 3)}</dd>
        </div>
        <div className={s.tickNext}>
          <dt>Next release</dt>
          <dd>
            {next ? (
              <Link href={`/e/${next.id}`} className={s.tickLink}>
                {next.label} <span className="num faint">in</span> <Countdown to={new Date(next.at).toISOString()} serverNow={now} className="num" />
              </Link>
            ) : (
              <span className="faint">none in 30 days</span>
            )}
          </dd>
        </div>
      </dl>

      <div className={s.trade}>
        <section className={`panel ${s.chartPanel}`} aria-labelledby="chart-h">
          <div className="panel-head">
            <h2 id="chart-h" className="h3">
              What moved {r.symbol}, and what is next
            </h2>
            <span className="tiny faint">
              <SourceBadge source="phoenix" label="Phoenix" /> mark candles
            </span>
          </div>
          <div className={s.chartPad}>
            {bars && bars.length > 24 ? (
              <EventChart bars={bars} events={events} now={now} mark={r.mark} lev={lev} maintenanceRate={r.maintenanceRate} fill />
            ) : (
              <p className="small muted">Phoenix&apos;s candle history is unavailable right now; the table below still prices the next release.</p>
            )}
          </div>
        </section>
        <aside className={s.rail} aria-label={`Your ${r.symbol} exposure`}>
          <Suspense fallback={<div className="panel" style={{ minHeight: 220 }} aria-busy="true" />}>
            <YourPosition symbol={r.symbol} now={now} />
          </Suspense>
          {r.eventRisk && next ? <RiskTable r={r} next={next} now={now} /> : <NoEvent r={r} />}
        </aside>
      </div>

      <PastMoves r={r} next={next} />

      <Calendar upcoming={upcoming} past={past} symbol={r.symbol} />
    </div>
  );
}

/**
 * Every past release window the backtest scored for this market: how far it
 * moved, against each leverage's liquidation level, and the quotes against
 * what happened. Opens on the next release's type when it has one.
 */
function PastMoves({ r, next }: { r: MarketRow; next: ChartEvent | null }) {
  const tabs = movesTabs([r.symbol], [...ALL_KINDS]);
  if (!tabs.length) return null;
  const nk = next ? backtestKindOf(next.kind) : null;
  return (
    <section className="panel" aria-labelledby="moves-h">
      <div className="panel-head">
        <h2 id="moves-h" className="h3">
          How {r.symbol} moved through past releases
        </h2>
        <Link href="/proof#backtest" className="tiny faint">
          Backtest, not live results
        </Link>
      </div>
      <div className={s.chartPad} style={{ paddingTop: 16 }}>
        <ReleaseMoves tabs={tabs} name="moves" label="Release type" defaultIndex={Math.max(0, tabs.findIndex((t) => t.kind === nk))} maxLeverage={r.maxLeverage} />
      </div>
    </section>
  );
}

/**
 * The trader's own position here, through each upcoming release, from the
 * book saved on this device. A market page that knows what you hold, the way
 * an exchange shows your position under the chart.
 */
async function YourPosition({ symbol, now }: { symbol: string; now: number }) {
  const saved = await getSavedBook(now);
  const view = saved?.res.ok ? saved.res.data : null;
  const held = view ? view.wallet.positions.filter((p) => p.market === symbol) : [];
  if (!saved || !view || !held.length) {
    return (
      <section className="panel" aria-labelledby="yours-h">
        <div className="panel-head">
          <h2 id="yours-h" className="h3">
            Your {symbol} position
          </h2>
        </div>
        <div className={s.body}>
          <p className="small muted">
            {!saved
              ? `Sign in and Brace shows your ${symbol} position here, with its liq odds through every release below.`
              : !view
                ? `${shortAddr(saved.address)} could not be read from Phoenix just now.`
                : `${shortAddr(saved.address)} holds no ${symbol}. The table below is what a new position would face.`}
          </p>
          <div className={s.actions}>
            {!saved ? (
              <SignInButton label="Sign in" size="sm" />
            ) : (
              <Link href="/portfolio" className="btn btn-sm">
                Portfolio
              </Link>
            )}
          </div>
        </div>
      </section>
    );
  }
  return (
    <section className="panel" aria-labelledby="yours-h">
      <div className="panel-head">
        <h2 id="yours-h" className="h3">
          Your {symbol} position
        </h2>
        <Link href={`/w/${encodeURIComponent(saved.address)}`} className="tiny link" prefetch={false}>
          Full book
        </Link>
      </div>
      <div className={s.body}>
        <RiskMatrix address={saved.address} positions={held} exposures={view.exposures} now={now} maxEvents={3} caption={`Your ${symbol} position through the next releases`} />
      </div>
    </section>
  );
}

function RiskTable({ r, next, now }: { r: MarketRow; next: ChartEvent; now: number }) {
  const risk = r.eventRisk!;
  const iso = new Date(next.at).toISOString();
  return (
    <section className="panel" aria-labelledby="risk-h">
      <div className="panel-head">
        <div className="stack" style={{ "--gap": "2px" } as React.CSSProperties}>
          <h2 id="risk-h" className="h3">
            Liq odds through {next.title}
          </h2>
          <span className="tiny faint">
            {fmtDayEt(iso)}, {fmtEt(iso)} · in <Countdown to={iso} serverNow={now} className="num" />
          </span>
        </div>
      </div>
      <div className="table-scroll">
        <table className="table">
          <thead>
            <tr>
              <th scope="col">New position, isolated</th>
              <th scope="col" className="r">
                Long
              </th>
              <th scope="col" className="r">
                Short
              </th>
            </tr>
          </thead>
          <tbody>
            {risk.odds.map((o) => (
              <tr key={o.leverage}>
                <th scope="row" className="num">
                  {fmtLev(o.leverage)}
                  {o.leverage === r.maxLeverage ? <span className="faint small"> max</span> : null}
                </th>
                <td className="r">
                  <span className="num" data-band-text={band(o.long)} title={`${BAND_LABEL[band(o.long)]} risk`}>
                    {fmtProb(o.long)}
                  </span>
                </td>
                <td className="r">
                  <span className="num" data-band-text={band(o.short)} title={`${BAND_LABEL[band(o.short)]} risk`}>
                    {fmtProb(o.short)}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className={s.body}>
        <p className={s.safe}>
          To keep liq odds under 1% through the release, stay at or below <strong className="num">{fmtLev(risk.safeLeverage.long)}</strong> long or{" "}
          <strong className="num">{fmtLev(risk.safeLeverage.short)}</strong> short.
        </p>
        <div className={s.actions}>
          <Link href={`/e/${next.id}`} className="btn btn-sm">
            The event <Icon name="arrow" size={14} className="arrow" />
          </Link>
        </div>
        <p className="tiny faint">
          Modeled: the chance mark touches the liquidation price in the 90 minutes around the release, from this market&apos;s volatility and the
          release&apos;s calibrated jump.{" "}
          <Link href="/calibration" className="link">
            How accurate
          </Link>
        </p>
      </div>
    </section>
  );
}

function NoEvent({ r }: { r: MarketRow }) {
  return (
    <section className="panel" aria-label="Event risk">
      <p className={`small muted ${s.body}`}>
        Nothing on the calendar moves {r.symbol} in the next 30 days. Brace prices a position here only through scheduled releases.
      </p>
    </section>
  );
}

function Calendar({ upcoming, past, symbol }: { upcoming: ChartEvent[]; past: ChartEvent[]; symbol: string }) {
  return (
    <section className="panel" aria-labelledby="cal-h">
      <div className="panel-head">
        <h2 id="cal-h" className="h3">
          {symbol}&apos;s calendar
        </h2>
        <Link href="/events" className="tiny link">
          All events
        </Link>
      </div>
      <ul className={s.cal}>
        {upcoming.slice(0, 6).map((e) => (
          <CalRow key={e.id} e={e} />
        ))}
        {past.slice(0, 6).map((e) => (
          <CalRow key={e.id} e={e} past />
        ))}
      </ul>
      {!upcoming.length && !past.length ? <p className={`small muted ${s.body}`}>No releases in this window.</p> : null}
    </section>
  );
}

function CalRow({ e, past }: { e: ChartEvent; past?: boolean }) {
  const iso = new Date(e.at).toISOString();
  return (
    <li data-past={past ? "" : undefined}>
      <Link href={past ? `/r/${e.id}` : `/e/${e.id}`} className={s.calRow}>
        <span className="num tiny faint">{fmtDayEt(iso)}</span>
        <span className={s.calTitle}>{e.title}</span>
        <span className="num small">
          {past ? (
            e.move !== null ? (
              <span className={e.move >= 0 ? "up" : "down"}>{fmtMove(e.move, 1)}</span>
            ) : (
              <span className="faint">—</span>
            )
          ) : (
            fmtEt(iso)
          )}
        </span>
      </Link>
    </li>
  );
}
