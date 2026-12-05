/**
 * One question in the list: a summary line (venues, title and category, the
 * favourite's odds as a bar, the day's change, the week's line, volume, the
 * perps it moves, when it resolves) that opens into every outcome, the other
 * venues' prices, the event it resolves on and the actions. Server-rendered;
 * `<details>` opens without script.
 */
import Link from "next/link";
import { SOURCE_LABEL, TOPIC_LABEL } from "@/lib/crowd/types";
import { band, fmtDayEt, fmtEt, fmtLev, fmtPrice, fmtProb, fmtUsdCompact } from "../../_lib/format";
import { tradeHref } from "../../_lib/links";
import type { PredCard } from "../../_lib/predictions";
import type { Trend } from "../../_lib/predtrends";
import { AskBrace } from "../events/AskBrace";
import { Delta, Spark } from "../events/parts";
import { MarketLogo } from "../markets/MarketLogo";
import { SourceBadge } from "../SourceBadge";
import { ImpactBars, VenueStack } from "./bits";
import x from "./explorer.module.css";

const iso = (t: number) => new Date(t).toISOString();
const HOUR = 3600_000;

/** "in 3h", "in 4d": static, rounded down; the time beside it is exact. */
function inWords(ms: number): string {
  if (ms <= 0) return "resolving";
  if (ms < HOUR) return `in ${Math.max(1, Math.floor(ms / 60_000))}m`;
  if (ms < 48 * HOUR) return `in ${Math.floor(ms / HOUR)}h`;
  return `in ${Math.floor(ms / (24 * HOUR))}d`;
}

export function QuestionRow({ c, now, trend }: { c: PredCard; now: number; trend: Trend | null }) {
  const fav = c.favorite;
  const max = Math.max(...c.outcomes.map((o) => o.prob), 0.0001);
  const top = Math.max(...c.outcomes.map((o) => o.prob), 0);
  const ordered = c.shape === "categorical" || c.shape === "binary" || c.shape === "matchup";
  const sources = [c.lead.source, ...c.others.map((v) => v.source)];
  return (
    <details className={x.row}>
      <summary className={x.sum}>
        <span className={x.cVenue}>
          <VenueStack sources={sources} />
        </span>
        <span className={x.cTitle}>
          <span className={x.qTitle}>{c.title}</span>
          <span className={x.qSub}>
            <span className={x.topic}>{TOPIC_LABEL[c.topic]}</span>
            <span className={x.qHead}>{c.lead.headline}</span>
          </span>
        </span>
        <span className={x.cOdds}>
          {fav ? (
            <>
              <span className={x.favLabel} title={fav.label}>
                {fav.label}
              </span>
              <b className="num">{fmtProb(fav.prob)}</b>
              <span className={x.miniTrack} aria-hidden="true">
                <span style={{ width: `${Math.max(3, fav.prob * 100)}%` }} />
              </span>
            </>
          ) : (
            <span className={x.dim}>—</span>
          )}
        </span>
        <span className={x.cChg}>{c.historyRef ? <Delta d={trend?.change24h ?? null} /> : <span className={x.dim}>—</span>}</span>
        <span className={x.cSpark}>{trend && trend.spark.length > 1 ? <Spark values={trend.spark} w={84} h={24} label={`${fav?.label ?? c.title}: the last 7 days`} /> : null}</span>
        <span className={`num ${x.cVol}`}>{c.lead.volumeUsd ? fmtUsdCompact(c.lead.volumeUsd) : "—"}</span>
        <span className={x.cPerps}>
          {c.markets.slice(0, 2).map((m) => (
            <span key={m.symbol} className={x.perpChip} title={`${m.symbol}: ${fmtProb(m.odds20)} liq odds at 20x through it`}>
              <MarketLogo symbol={m.symbol} uri={m.logoUri} size={14} />
              {m.symbol}
              <span className={`num ${x.oddsFig}`} data-band={band(m.odds20)}>
                {fmtProb(m.odds20)}
              </span>
            </span>
          ))}
          {c.marketsMoved > 2 ? <span className={x.dim}>+{c.marketsMoved - 2}</span> : null}
          {!c.markets.length && c.underlying ? (
            <span className={x.perpChip}>
              <MarketLogo symbol={c.underlying.symbol} size={14} />
              {c.underlying.symbol}
              {c.underlying.mark ? <span className="num">{fmtPrice(c.underlying.mark)}</span> : null}
            </span>
          ) : null}
        </span>
        <span className={x.cWhen}>
          {c.closesAt ? (
            <>
              <span className="num">{inWords(c.closesAt - now)}</span>
              <span className={x.dim}>
                {fmtDayEt(iso(c.closesAt))} · {fmtEt(iso(c.closesAt))}
              </span>
            </>
          ) : (
            <span className={x.dim}>Open-ended</span>
          )}
        </span>
        <span className={x.chev} aria-hidden="true" />
      </summary>

      <div className={x.body}>
        {c.outcomes.length ? (
          <ul className={x.outs} aria-label={c.shape === "touch" ? "Chance the price touches each level first" : "Priced outcomes"}>
            {c.outcomes.map((o, i) => (
              <li key={o.label} data-top={ordered && o.prob === top ? "" : undefined} style={{ "--i": i } as React.CSSProperties}>
                <span className={x.outLabel}>{o.label}</span>
                <b className="num">{fmtProb(o.prob)}</b>
                <span className={x.outTrack} aria-hidden="true">
                  <span style={{ width: `${Math.max(1.5, (o.prob / max) * 100)}%` }} />
                </span>
              </li>
            ))}
          </ul>
        ) : null}

        <div className={x.bodySide}>
          <ul className={x.venueLines}>
            {[c.lead, ...c.others].map((v, i) => (
              <li key={v.source + i}>
                <a href={v.url} target="_blank" rel="noreferrer">
                  <SourceBadge source={v.source} label={SOURCE_LABEL[v.source]} /> ↗
                </a>
                <span>{v.headline}</span>
                <span className={`num ${x.dim}`}>{v.volumeUsd ? fmtUsdCompact(v.volumeUsd) : ""}</span>
              </li>
            ))}
          </ul>
          {c.event ? (
            <Link href={c.event.href} className={x.bodyEvent}>
              <ImpactBars level={c.event.impact} />
              <span>
                Resolves on <strong>{c.event.title}</strong>
                <span className={x.dim}>
                  {" "}
                  · {fmtDayEt(iso(c.event.at))} {fmtEt(iso(c.event.at))}
                </span>
              </span>
            </Link>
          ) : null}
          {c.markets[0] ? (
            <p className={x.note}>
              {c.markets[0].symbol} typically moves ±{(c.markets[0].move * 100).toFixed(1)}% on it
              {c.markets[0].safe > 0 ? (
                <>
                  ; under 1% liq odds through it up to <strong>{fmtLev(c.markets[0].safe)}</strong>
                </>
              ) : null}
              {c.marketsMoved > 1 ? `, one of ${c.marketsMoved} Phoenix markets it moves` : ""}.
            </p>
          ) : null}
          <div className={x.actions}>
            <a href={c.lead.url} target="_blank" rel="noreferrer" className="btn btn-sm">
              Open on <SourceBadge source={c.lead.source} label={SOURCE_LABEL[c.lead.source]} /> ↗
            </a>
            {c.event ? (
              <Link href={c.event.href} className="btn btn-sm" prefetch={false}>
                Event page →
              </Link>
            ) : c.underlying ? (
              <Link href={tradeHref(c.underlying.symbol)} className="btn btn-sm" prefetch={false}>
                Trade {c.underlying.symbol} →
              </Link>
            ) : null}
            {c.event && c.markets[0] ? (
              <Link href={tradeHref(c.markets[0].symbol)} className="btn btn-sm" prefetch={false}>
                Trade {c.markets[0].symbol} →
              </Link>
            ) : null}
            {c.event ? <AskBrace about={{ kind: "event", id: c.event.id, title: c.event.title, at: c.event.at }} label="Ask about this" /> : null}
          </div>
        </div>
      </div>
    </details>
  );
}
