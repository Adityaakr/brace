import Link from "next/link";
import { SOURCE_LABEL } from "@/lib/crowd/types";
import { band, fmtDayEt, fmtEt, fmtProb, fmtUsdCompact } from "../../_lib/format";
import { getEventBand } from "../../_lib/home";
import { tradeHref } from "../../_lib/links";
import { Countdown } from "../Countdown";
import { MarketLogo } from "./MarketLogo";
import s from "./EventBand.module.css";

const iso = (t: number) => new Date(t).toISOString();

/**
 * The events that will move these markets next, above a list of perps: when,
 * what the prediction markets price, how much open interest it touches, and
 * the market it shakes most with its 20x liq odds. Every card opens the event;
 * the market chip opens the terminal.
 */
export async function EventBand({ now, title = "Events moving these markets" }: { now: number; title?: string }) {
  const events = await getEventBand(now);
  if (!events.length) return null;
  return (
    <section className={s.band} aria-labelledby="band-h">
      <div className={s.head}>
        <h2 id="band-h">{title}</h2>
        <span className={s.links}>
          <Link href="/predictions">Prediction markets →</Link>
          <Link href="/events">Calendar →</Link>
        </span>
      </div>
      <ol className={s.grid}>
        {events.map((e) => (
          <li key={e.row.id} className={`box ${s.card}`}>
            <Link href={e.href} className={s.main}>
              <span className={s.top}>
                <span className={s.impact} data-level={e.row.impact} aria-label={`${e.row.impact} impact`}>
                  <i />
                  <i />
                  <i />
                </span>
                <span className={s.when}>
                  {fmtDayEt(iso(e.row.at))} · {fmtEt(iso(e.row.at))}
                </span>
                <Countdown to={iso(e.row.at)} serverNow={now} className={`num ${s.cd}`} />
              </span>
              <span className={s.title}>{e.row.title}</span>
              {e.crowd ? (
                <span className={s.crowd}>
                  <span className={s.crowdHead}>{e.crowd.headline}</span>
                  <span className={s.dim}> · {SOURCE_LABEL[e.crowd.source]}</span>
                </span>
              ) : (
                <span className={`${s.crowd} ${s.dim}`}>No prediction market prices it yet</span>
              )}
              <span className={s.reach}>
                Moves {e.marketsMoved} {e.marketsMoved === 1 ? "perp" : "perps"}
                {e.oiMoved ? <span className={s.dim}> · {fmtUsdCompact(e.oiMoved)} open interest</span> : null}
              </span>
            </Link>
            {e.lead ? (
              <Link href={tradeHref(e.lead.symbol)} className={s.lead} title={`Trade ${e.lead.symbol} with ${e.row.short} on the chart`}>
                <MarketLogo symbol={e.lead.symbol} uri={e.lead.logoUri} size={18} />
                <b>{e.lead.symbol}</b>
                <span className={s.dim}>±{(e.lead.move * 100).toFixed(1)}%</span>
                <span className={s.odds} data-band={band(e.lead.odds20)}>
                  {fmtProb(e.lead.odds20)} at 20x
                </span>
                <span className={s.go}>Trade →</span>
              </Link>
            ) : null}
          </li>
        ))}
      </ol>
    </section>
  );
}
