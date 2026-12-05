import Link from "next/link";
import { fmtDayEt, fmtEt, fmtUsdCompact } from "../../_lib/format";
import { noCrowdNote } from "../../_lib/eventinsight";
import { getEventBand, type BandEvent } from "../../_lib/home";
import { Countdown } from "../Countdown";
import { AskBrace } from "../events/AskBrace";
import { CrowdMini, Forecast, History, Meaning, PerpRows } from "../events/parts";
import s from "./EventBand.module.css";

const iso = (t: number) => new Date(t).toISOString();

/**
 * The events that will move these markets next, above a list of perps. Each
 * card is the event's analysis in brief: when, the read in one sentence, the
 * crowd and how it moved over a day, forecasts against the last print, how
 * the same release moved BTC before, real open interest riding in, and the
 * three perps it shakes most with their 20x liq odds. The title opens the
 * event; each perp opens its terminal.
 */
/**
 * The band's place while it streams: the band's own height, so the strip and
 * table under it do not jump when it lands, with the shared skeleton shimmer
 * (app/motion.css, an empty aria-busy box).
 */
export function EventBandSkeleton() {
  return <div className={`${s.band} ${s.skel}`} aria-busy="true" />;
}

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
          <Card key={e.row.id} e={e} now={now} />
        ))}
      </ol>
    </section>
  );
}

function Card({ e, now }: { e: BandEvent; now: number }) {
  const at = iso(e.row.at);
  return (
    <li className={`box ${s.card}`}>
      <span className={s.top}>
        <span className="imp" data-imp={e.row.impact} aria-label={`${e.row.impact} impact`}>
          <i />
          <i />
          <i />
        </span>
        <span className={s.when}>
          {fmtDayEt(at)} · {e.row.timeKnown ? fmtEt(at) : "all day"}
        </span>
        <Countdown to={at} serverNow={now} className={`num ${s.cd}`} />
      </span>
      <Link href={e.href} className={s.title}>
        {e.row.title}
      </Link>
      <Meaning text={e.meaning} />
      {e.crowd ? <CrowdMini c={e.crowd} /> : <p className={s.dim}>{noCrowdNote(e.row, now)}</p>}
      {e.cons?.consensus ? <Forecast cons={e.cons} /> : null}
      <History h={e.hist} assets={1} />
      <div className={s.reach}>
        <span>
          Moves {e.marketsMoved} {e.marketsMoved === 1 ? "perp" : "perps"}
          {e.oiMoved ? <span className={s.dim}> · {fmtUsdCompact(e.oiMoved)} OI</span> : null}
        </span>
        {e.venue ? (
          <span className={s.dim} title="Every Phoenix position the venue scan quoted through it">
            {fmtUsdCompact(e.venue.oiUsd)} riding in · {fmtUsdCompact(e.venue.expectedLiqUsd)} modeled liq vs {fmtUsdCompact(e.venue.expectedLiqUsdQuiet)} quiet
          </span>
        ) : null}
      </div>
      <PerpRows perps={e.perps} lev={20} limit={3} oi={false} />
      <span className={s.actions}>
        <Link href={e.href} className={s.open}>
          Open the event →
        </Link>
        <AskBrace about={{ kind: "event", id: e.row.id, title: e.row.title, at: e.row.at }} />
      </span>
    </li>
  );
}
