/**
 * "How it moves your markets": the markets an event moves most, each with its
 * price, its typical release move as a ± band, and its liq odds at the chosen
 * leverage as the lead number with a four-step risk meter and a word. A
 * 5x / 10x / 20x toggle switches every market at once; then a separate
 * summary of every market the event moves and their open interest.
 *
 * Server component. The toggle is three radio inputs and CSS (`:has`), so it
 * ships no JavaScript: every leverage is already in the engine's ladder and
 * rendered, and the stylesheet shows the checked one.
 */
import Link from "next/link";
import { pickOdds } from "../../_lib/eventinsight";
import { BAND_LABEL, band, fmtLev, fmtPct, fmtPrice, fmtProb, fmtUsdCompact } from "../../_lib/format";
import type { Band } from "../../_lib/model";
import type { MoveLine } from "../../_lib/home";
import { tradeHref } from "../../_lib/links";
import { MarketLogo } from "../markets/MarketLogo";
import m from "./moves.module.css";

export const MOVE_LEVS = [5, 10, 20] as const;
const DEFAULT = 20;
const STEPS: Band[] = ["calm", "watch", "danger", "critical"];

const pct = (x: number) => fmtPct(x, x < 0.01 ? 2 : 1);

export function MovesPanel({ id, moves, marketsMoved, oiMoved, href }: { id: string; moves: MoveLine[]; marketsMoved: number; oiMoved: number; href: string }) {
  const shown = moves.slice(0, 4);
  // The ± band is scaled to the largest move shown, so the four read against each other.
  const top = Math.max(0.0001, ...shown.map((x) => x.move));
  const name = `lev-${id}`;
  return (
    <section className={m.panel} aria-labelledby={`${name}-h`}>
      <div className={m.head}>
        <h3 id={`${name}-h`} className="kicker">
          How it moves your markets
        </h3>
        <fieldset className={m.lev}>
          <legend>Liq odds at</legend>
          <span className={m.seg}>
            {MOVE_LEVS.map((l) => (
              <span key={l} className={m.opt}>
                <input type="radio" name={name} id={`${name}-${l}`} value={l} defaultChecked={l === DEFAULT} />
                <label htmlFor={`${name}-${l}`}>{l}x</label>
              </span>
            ))}
          </span>
        </fieldset>
      </div>

      <div className={m.body}>
        {shown.length ? (
          <ul className={m.grid}>
            {shown.map((x) => (
              <li key={x.symbol}>
                <Link href={tradeHref(x.symbol)} prefetch={false} className={m.cell} title={`Trade ${x.symbol}`}>
                  <MarketLogo symbol={x.symbol} uri={x.logoUri} color={x.color} size={28} />
                  <span className={m.name}>
                    <b>{x.symbol}</b>
                    {x.mark !== null ? <span className="num">{fmtPrice(x.mark)}</span> : null}
                  </span>
                  <span className={m.move} title="Typical release move (1σ)">
                    <span className="num">±{pct(x.move)}</span>
                    <span className={m.band} aria-hidden="true">
                      <i style={{ width: `${Math.max(6, Math.round((x.move / top) * 100))}%` }} />
                    </span>
                    <span className="sr-only"> typical move</span>
                  </span>
                  {MOVE_LEVS.map((l) => (
                    <Odds key={l} x={x} lev={l} />
                  ))}
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className={m.none}>No Phoenix market is priced off it.</p>
        )}

        <aside className={m.sum} aria-label="Every market it moves">
          <dl>
            <div>
              <dt>Phoenix {marketsMoved === 1 ? "market" : "markets"} it moves</dt>
              <dd className="num">{marketsMoved}</dd>
            </div>
            <div>
              {/* Zero across every market it moves means Phoenix stats did not answer, not an empty venue. */}
              <dt>{oiMoved > 0 ? "Open interest in them" : "Open interest unavailable"}</dt>
              <dd className="num">{oiMoved > 0 ? fmtUsdCompact(oiMoved) : "—"}</dd>
            </div>
          </dl>
          <Link href={href} className={`btn btn-sm ${m.cta}`}>
            Event details <span aria-hidden="true">→</span>
          </Link>
        </aside>
      </div>
      <p className={m.foot}>
        {shown.length && shown.length < marketsMoved && oiMoved > 0 ? `The ${shown.length === 1 ? "market" : shown.length} it moves most by open interest × typical move. ` : ""}± is the typical release move (1σ); liq odds are isolated, worst side, through the
        release. Modeled.
      </p>
    </section>
  );
}

/** Liq odds at one leverage: the lead number, the four-step meter and its word. Shown only while its leverage is checked. */
function Odds({ x, lev }: { x: MoveLine; lev: number }) {
  const o = pickOdds(x.ladder, lev as 5 | 10 | 20);
  if (!o) {
    return (
      <span className={m.odds} data-lev={lev}>
        <span className={`num ${m.fig}`}>—</span>
        <span className={m.word}>No odds</span>
      </span>
    );
  }
  const b = band(o.worst);
  const step = STEPS.indexOf(b);
  const capped = o.leverage < lev;
  return (
    <span className={m.odds} data-lev={lev} data-band={b} title={`Isolated liq odds through the release at ${fmtLev(o.leverage)}, worst side`}>
      <span className={`num ${m.fig}`}>{fmtProb(o.worst)}</span>
      <span className={m.risk}>
        <span className={m.meter} aria-hidden="true">
          {STEPS.map((st, k) => (
            <i key={st} data-on={k <= step ? "" : undefined} />
          ))}
        </span>
        <span className={m.word}>
          {BAND_LABEL[b]}
          {capped ? <span className={m.cap}> · {fmtLev(o.leverage)} max</span> : null}
        </span>
      </span>
      <span className="sr-only"> liq odds at {fmtLev(o.leverage)}</span>
    </span>
  );
}
