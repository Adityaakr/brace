import Link from "next/link";
import { SOURCE_LABEL } from "@/lib/crowd/types";
import { SourceBadge } from "../SourceBadge";
import { band, fmtDayEt, fmtEt, fmtLev, fmtPrice, fmtProb, fmtUsdCompact } from "../../_lib/format";
import { tradeHref } from "../../_lib/links";
import type { PredCard } from "../../_lib/predictions";
import { Countdown } from "../Countdown";
import { MarketLogo } from "../markets/MarketLogo";
import s from "./predictions.module.css";

const iso = (t: number) => new Date(t).toISOString();

/**
 * One crowd question: the deepest venue's outcomes as bars, every other venue's
 * price on one line, and Brace's join: the event it resolves on, the perps that
 * event moves and the liq odds through it. Server-rendered; only the countdown
 * ticks on the client.
 */
export function PredictionCard({ c, now, lead = false }: { c: PredCard; now: number; lead?: boolean }) {
  const max = Math.max(...c.outcomes.map((o) => o.prob), 0.0001);
  const top = Math.max(...c.outcomes.map((o) => o.prob), 0);
  const ordered = c.shape === "categorical" || c.shape === "binary" || c.shape === "matchup";
  // The lead card repeats in its section below, so its heading needs its own id.
  const hid = `q-${lead ? "lead-" : ""}${c.id}`;
  return (
    <article className={`box ${s.card}`} data-lead={lead ? "" : undefined} aria-labelledby={hid}>
      <header className={s.cardHead}>
        <span className={s.venue} title={c.lead.stale ? "The venue is not answering; this is its last good price" : undefined}>
          <SourceBadge source={c.lead.source} label={SOURCE_LABEL[c.lead.source]} />
          {c.lead.stale ? <span className={s.stale}> · last price</span> : null}
          {c.lead.volumeUsd ? <span className={s.dim}> · {fmtUsdCompact(c.lead.volumeUsd)} traded</span> : null}
        </span>
        {c.closesAt && c.closesAt > now ? (
          <span className={s.closes}>
            Resolves in <Countdown to={iso(c.closesAt)} serverNow={now} className="num" />
          </span>
        ) : c.closesAt ? (
          <span className={s.closes}>Resolving</span>
        ) : null}
      </header>

      <h3 id={hid} className={s.title}>
        {c.title}
      </h3>
      <p className={s.headline}>{c.lead.headline}</p>

      {c.outcomes.length ? (
        <ul className={s.bars} aria-label={c.shape === "touch" ? "Chance the price touches each level first" : "Priced outcomes"}>
          {c.outcomes.map((o) => (
            <li key={o.label} className={s.bar} data-top={ordered && o.prob === top ? "" : undefined}>
              <span className={s.barLabel}>{o.label}</span>
              <span className={s.barProb}>{fmtProb(o.prob)}</span>
              <span className={s.track} aria-hidden="true">
                <span style={{ width: `${Math.max(2, (o.prob / max) * 100)}%` }} />
              </span>
            </li>
          ))}
        </ul>
      ) : null}

      {c.others.length ? (
        <p className={s.others}>
          <span className={s.dim}>Also priced on</span>{" "}
          {c.others.map((v, i) => (
            <span key={v.source + i}>
              {i ? " · " : ""}
              <a href={v.url} target="_blank" rel="noreferrer">
                <SourceBadge source={v.source} label={SOURCE_LABEL[v.source]} />
              </a>{" "}
              {v.headline}
            </span>
          ))}
        </p>
      ) : null}

      {c.event || c.underlying ? (
        <div className={s.join}>
          {c.event ? (
            <Link href={c.event.href} className={s.event}>
              <span className={s.impact} data-level={c.event.impact} aria-label={`${c.event.impact} impact`}>
                <i />
                <i />
                <i />
              </span>
              <span className={s.eventText}>
                Resolves on <strong>{c.event.title}</strong>
                <span className={s.dim}>
                  {" "}
                  · {fmtDayEt(iso(c.event.at))} {fmtEt(iso(c.event.at))}
                </span>
              </span>
            </Link>
          ) : null}
          {c.markets.length ? (
            <ul className={s.moves} aria-label="Phoenix perps it moves">
              {c.markets.map((m) => (
                <li key={m.symbol}>
                  <Link href={tradeHref(m.symbol)} className={s.move} title={`Trade ${m.symbol}: ±${(m.move * 100).toFixed(1)}% typical, ${fmtProb(m.odds20)} liq odds at 20x`}>
                    <MarketLogo symbol={m.symbol} uri={m.logoUri} size={16} />
                    <b>{m.symbol}</b>
                    <span className={s.dim}>±{(m.move * 100).toFixed(1)}%</span>
                    <span className={s.odds} data-band={band(m.odds20)}>
                      {fmtProb(m.odds20)} at 20x
                    </span>
                  </Link>
                </li>
              ))}
              {c.marketsMoved > c.markets.length ? <li className={s.more}>+{c.marketsMoved - c.markets.length} more</li> : null}
            </ul>
          ) : null}
          {c.underlying ? (
            <Link href={tradeHref(c.underlying.symbol)} className={s.move}>
              <b>{c.underlying.symbol}</b>
              {c.underlying.mark ? <span className={s.dim}>{fmtPrice(c.underlying.mark)} on Phoenix</span> : null}
              <span className={s.odds} data-band="calm">
                Your liq price against these levels →
              </span>
            </Link>
          ) : null}
          {c.markets[0] && c.markets[0].safe > 0 ? (
            <p className={s.safe}>
              Under 1% liq odds through it up to <strong>{fmtLev(c.markets[0].safe)}</strong> on {c.markets[0].symbol}
            </p>
          ) : null}
        </div>
      ) : null}

      {/* In a row of cards, a short card has height to spare: it goes to how the question resolves, as many lines as fit. */}
      {c.rules ? (
        <div className={s.spare}>
          <p className={s.rules}>
            <b>How it resolves</b> {c.rules}
          </p>
        </div>
      ) : null}

      <footer className={s.cardFoot}>
        <a href={c.lead.url} target="_blank" rel="noreferrer">
          Odds data from <SourceBadge source={c.lead.source} label={SOURCE_LABEL[c.lead.source]} /> ↗
        </a>
        {c.event ? <Link href={c.event.href}>Event page →</Link> : c.underlying ? <Link href={tradeHref(c.underlying.symbol)}>Trade {c.underlying.symbol} →</Link> : null}
      </footer>
    </article>
  );
}
