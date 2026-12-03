import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Countdown } from "../../_components/Countdown";
import { EventChart } from "../../_components/markets/EventChart";
import { MarketLogo } from "../../_components/markets/MarketLogo";
import { BandChip } from "../../_components/Odds";
import { CLASS_LABEL, getMarketDetail, type ChartEvent, type MarketRow } from "../../_lib/catalog";
import { fmtDayEt, fmtEt, fmtLev, fmtMove, fmtPct, fmtPrice, fmtProb, fmtUsdCompact } from "../../_lib/format";
import { requestNow } from "../../_lib/time";
import s from "./market.module.css";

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
    <div className="page">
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
    <div className="stack" style={{ "--gap": "28px" } as React.CSSProperties}>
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
        </div>
      </header>

      <dl className="stats">
        <div className="stat">
          <dt>Open interest</dt>
          <dd>{r.oiUsd ? fmtUsdCompact(r.oiUsd) : "—"}</dd>
          <span className="stat-sub">one side, at mark</span>
        </div>
        <div className="stat">
          <dt>24h volume</dt>
          <dd>{r.volume24hUsd ? fmtUsdCompact(r.volume24hUsd) : "—"}</dd>
          <span className="stat-sub">taker fee {fmtPct(r.takerFee, 3)}</span>
        </div>
        <div className="stat">
          <dt>Funding APR</dt>
          <dd className={r.fundingApr !== null && r.fundingApr < 0 ? "down" : undefined}>{r.fundingApr === null ? "—" : fmtPct(r.fundingApr, 1)}</dd>
          <span className="stat-sub">{r.fundingApr === null ? "unavailable" : r.fundingApr >= 0 ? "longs pay shorts" : "shorts pay longs"}</span>
        </div>
        <div className="stat">
          <dt>Next release</dt>
          <dd>{next ? next.label : "—"}</dd>
          <span className="stat-sub">
            {next ? `${fmtDayEt(new Date(next.at).toISOString())}, ${fmtEt(new Date(next.at).toISOString())}` : "nothing scheduled in 30 days"}
          </span>
        </div>
      </dl>

      <section className="panel" aria-labelledby="chart-h">
        <div className="panel-head">
          <h2 id="chart-h" className="h3">
            What moved {r.symbol}, and what is next
          </h2>
          <span className="tiny faint">Phoenix mark candles</span>
        </div>
        <div className={s.chartPad}>
          {bars && bars.length > 24 ? (
            <EventChart bars={bars} events={events} now={now} mark={r.mark} lev={lev} maintenanceRate={r.maintenanceRate} />
          ) : (
            <p className="small muted">Phoenix&apos;s candle history is unavailable right now; the table below still prices the next release.</p>
          )}
        </div>
      </section>

      <div className={s.split}>
        {r.eventRisk && next ? <RiskTable r={r} next={next} now={now} /> : <NoEvent r={r} />}
        <Calendar upcoming={upcoming} past={past} symbol={r.symbol} />
      </div>
    </div>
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
              <th scope="col">Isolated, opened now</th>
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
                  <span className={s.odds}>
                    <span className="num">{fmtProb(o.long)}</span>
                    <BandChip p={o.long} />
                  </span>
                </td>
                <td className="r">
                  <span className={s.odds}>
                    <span className="num">{fmtProb(o.short)}</span>
                    <BandChip p={o.short} />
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
          <Link href="/risk" className="btn btn-primary btn-sm">
            Check my position
          </Link>
          <Link href={`/e/${next.id}`} className="btn btn-sm">
            The event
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
