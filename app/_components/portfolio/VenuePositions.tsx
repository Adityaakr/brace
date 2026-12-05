import { MACRO_EVENTS } from "@/lib/events";
import { portfolio, type Venue } from "@/lib/venues";
import { priceBook } from "@/lib/venues/odds";
import { fmtDayEt, fmtEt, fmtLev, fmtLiqMove, fmtPrice, fmtProb, fmtUsdCompact } from "../../_lib/format";
import { OddsFigure } from "../Odds";
import { SourceBadge } from "../SourceBadge";
import v from "./venues.module.css";

/** Venues shown beside Phoenix, read-only. */
export const READ_ONLY_VENUES: Venue[] = ["jupiter-perps"];

/**
 * The wallet's Jupiter Perps positions, read-only, each priced by Brace's
 * engine through the next release that moves it. The distance is measured to
 * Jupiter's own liquidation price; vol, the release jump, the window and the
 * hold figure are the same model as every Phoenix number. Renders nothing for
 * a wallet with no Jupiter positions, so a Phoenix-only book sees no empty box.
 */
export async function VenuePositions({ address, now }: { address: string; now: number }) {
  const snap = await portfolio(address, { venues: READ_ONLY_VENUES })
    .then((p) => p.venues[0])
    .catch(() => null);
  if (!snap || snap.empty || (!snap.error && snap.positions.length === 0)) return null;
  const book = priceBook(snap.positions, MACRO_EVENTS, now);
  return (
    <div className="box-body" data-testid="venue-positions">
      <p className="kicker" style={{ margin: "0 0 6px" }}>
        <SourceBadge source="jupiter" label="Jupiter Perps" /> positions, read-only
      </p>
      {snap.error ? (
        <p className="tiny faint">Jupiter is not answering right now; its positions show again on the next refresh.</p>
      ) : (
        <ul className={v.rows}>
          {book.map(({ position: p, event, odds }) => (
            <li key={p.id} className={v.row}>
              <div className={v.what}>
                <span className={v.sym}>
                  {p.symbol} <span data-side={p.side}>{p.side}</span>
                </span>
                <span className="num tiny muted">
                  {fmtUsdCompact(p.sizeUsd)} · {fmtLev(p.leverage)} · entry {fmtPrice(p.entry)}
                </span>
              </div>
              <div className={v.liq}>
                <span className="tiny faint">Liq</span>
                <span className="num small">{p.liq === null ? "—" : fmtPrice(p.liq)}</span>
                {odds ? <span className="num tiny muted">{fmtLiqMove(p.side, odds.distance)}</span> : null}
              </div>
              <div className={v.odds}>
                {odds && event ? (
                  <>
                    <OddsFigure p={odds.withEvent} size="sm" label={`liq odds through ${event.title}`} />
                    <span className="tiny muted">
                      {odds.moved ? (
                        <>
                          through the{" "}
                          <a className="link" href={`/e/${encodeURIComponent(event.id)}`}>
                            {event.short}
                          </a>{" "}
                          {fmtDayEt(new Date(event.releaseAt).toISOString())} {fmtEt(new Date(event.releaseAt).toISOString())} · quiet day {fmtProb(odds.quiet)} · held from now through it {fmtProb(odds.hold)}
                        </>
                      ) : (
                        <>no scheduled release moves {p.symbol} soon · quiet window</>
                      )}
                    </span>
                  </>
                ) : (
                  <span className="tiny faint">{p.liqNote ?? "Jupiter reports no liquidation price"}</span>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="tiny faint" style={{ margin: "8px 0 0" }}>
        Priced by Brace&apos;s engine from Jupiter&apos;s own liquidation price. Read-only here: Neutralize and Timeout act on Phoenix positions.
      </p>
    </div>
  );
}
