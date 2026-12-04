import Link from "next/link";
import { Countdown } from "../Countdown";
import { band, BAND_LABEL, fmtDowEt, fmtLev, fmtLiqMove, fmtProb, fmtUsd } from "../../_lib/format";
import { neutralizeHref } from "../../_lib/links";
import { buildMatrix } from "../../_lib/matrix";
import type { EventExposure, Position } from "../../_lib/model";
import s from "./book.module.css";

export { buildMatrix };

/**
 * The book as a heat grid: one row per position, one column per upcoming
 * release, each cell the modeled liq odds through that release, shaded by
 * band (CoinGlass-style heat, but per position and per event). Every cell
 * opens the Neutralize ticket for that position through that event, so the
 * trader goes from "which print hurts" to "take it off" in one tap.
 */
export function RiskMatrix({
  address,
  positions,
  exposures,
  now,
  maxEvents = 4,
  maxRows = 8,
  caption,
}: {
  address: string;
  positions: Position[];
  exposures: EventExposure[];
  now: number;
  maxEvents?: number;
  maxRows?: number;
  caption: string;
}) {
  const { events, rows } = buildMatrix(positions, exposures, now, maxEvents);
  if (!events.length) return <p className="small muted">No scheduled release moves this book in the next two weeks.</p>;
  const shown = rows.slice(0, maxRows);
  return (
    <div className={s.matrixWrap}>
      <table className={s.matrix} data-cols={events.length}>
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col" className={s.posHead}>
              Position
            </th>
            {events.map((x) => (
              <th key={x.event.slug} scope="col" className={s.evHead}>
                <Link href={`/e/${x.event.slug}`} className={s.evLink} prefetch={false}>
                  <span className={s.evName}>{x.event.short}</span>
                  <span className="tiny faint num">
                    {fmtDowEt(x.event.at)} · <Countdown to={x.event.at} serverNow={now} />
                  </span>
                </Link>
              </th>
            ))}
            <th scope="col" className={s.actHead}>
              <span className="sr-only">Action</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {shown.map(({ p, cells, worst }, ri) => {
            const act = worst >= 0 && cells[worst]!.withEvent >= 0.0001 ? neutralizeHref(address, p.id, events[worst]!.event.slug) : undefined;
            return (
              <tr key={p.id}>
                <th scope="row" className={s.pos}>
                  <span className={s.posTop}>
                    <Link href={`/markets/${encodeURIComponent(p.market)}`} className={s.sym} prefetch={false}>
                      {p.market}
                    </Link>
                    <span className="side" data-side={p.side}>
                      {p.side}
                    </span>
                    <span className="num faint small">{fmtLev(p.leverage)}</span>
                  </span>
                  <span className="tiny faint num">
                    {fmtUsd(p.notional)} · liq {fmtLiqMove(p.side, p.liqDistance)}
                  </span>
                </th>
                {cells.map((c, i) => {
                  const ev = events[i]!.event;
                  if (!c)
                    return (
                      <td key={ev.slug} className={s.cell} data-empty="">
                        <span className="faint" title={`${ev.title} does not move ${p.market}`}>
                          —
                        </span>
                      </td>
                    );
                  const b = band(c.withEvent);
                  const href = neutralizeHref(address, p.id, ev.slug);
                  const label = `${p.market} ${p.side}: ${fmtProb(c.withEvent)} liq odds through ${ev.phrase} (${BAND_LABEL[b]}), ${fmtProb(c.quiet)} on a quiet day`;
                  const body = (
                    <>
                      <span className="num">{fmtProb(c.withEvent)}</span>
                      <span className={s.quiet}>vs {fmtProb(c.quiet)}</span>
                    </>
                  );
                  return (
                    <td key={ev.slug} className={s.cell} data-band={b} data-worst={i === worst ? "" : undefined}>
                      {href ? (
                        <Link href={href} className={s.cellLink} aria-label={label} title={label} prefetch={false}>
                          {body}
                        </Link>
                      ) : (
                        <span className={s.cellLink} title={label}>
                          {body}
                        </span>
                      )}
                    </td>
                  );
                })}
                <td className={s.act}>
                  {act ? (
                    <Link href={act} className={`btn btn-sm${ri === 0 ? " btn-primary" : ""}`} prefetch={false}>
                      Neutralize
                    </Link>
                  ) : (
                    <span className="tiny faint">Clear</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {rows.length > shown.length ? <p className={`tiny faint ${s.more}`}>{rows.length - shown.length} more positions, lower risk, in the full book.</p> : null}
    </div>
  );
}
