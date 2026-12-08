import type { ReleaseHistory } from "@/lib/hedge/moves";
import { DistributionChart } from "../../_components/charts/DistributionChart";
import { Countdown } from "../../_components/Countdown";
import { band, fmtMultiple, fmtPct, fmtProb } from "../../_lib/format";
import type { EventRisk as Risk } from "../history";
import h from "../hedge.module.css";

const SOURCE: Record<ReleaseHistory["source"], string> = { reference: "Binance spot, 1-minute", phoenix: "Phoenix mark, 15-minute" };
const KIND_PLURAL: Record<ReleaseHistory["kind"], string> = { cpi: "CPI prints", jobs: "jobs reports", fomc: "Fed decisions", pce: "PCE releases", gdp: "GDP estimates", ppi: "PPI prints" };
const monthYear = (ms: number) => new Date(ms).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
const day = (ms: number) => new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const share = (k: number, n: number) => `${k} of ${n}`;

/** Round ticks from 0 to `top`: five or six of them, on a 1, 2, 2.5 or 5 step. */
function axisTicks(top: number): number[] {
  const step = [0.001, 0.002, 0.0025, 0.005, 0.01, 0.02, 0.025, 0.05, 0.1, 0.2, 0.25, 0.5].find((s) => top / s <= 6) ?? top / 5;
  const out: number[] = [];
  for (let v = 0; v <= top + step * 1e-6; v += step) out.push(Number(v.toFixed(6)));
  return out;
}

/**
 * The release risk, measured: how far this market went against this side in
 * every past release of the kind (the backtest's T−30 to T+60 windows), next
 * to its quiet controls, with today's liquidation distance and the model's
 * 1σ and 3σ window moves on the same axis; beside it, the modeled liq odds
 * through this release against a quiet window, and the time left.
 */
export function EventRiskPanel({
  history,
  risk,
  symbol,
  side,
  distance,
  sd,
  odds,
  releaseAt,
  now,
  eventTitle,
}: {
  history: ReleaseHistory | null;
  risk: Risk | null;
  symbol: string;
  side: "long" | "short";
  distance: number;
  sd: number;
  odds: { withEvent: number; quiet: number };
  releaseAt: number;
  now: number;
  eventTitle: string;
}) {
  const mult = fmtMultiple(odds.withEvent, odds.quiet);
  const against = side === "long" ? "down" : "up";
  return (
    <div className={h.panel} data-testid="event-risk">
      <div className={h.panelHead}>
        <h3 className={h.h3}>Event risk: {eventTitle}</h3>
        {history ? (
          <span className="tiny faint">
            {SOURCE[history.source]} · {history.event.length} releases since {monthYear(history.event[0]!.at)}
          </span>
        ) : null}
      </div>
      <dl className={h.tiles}>
        <div className={h.tile}>
          <dt>Liq odds through it</dt>
          <dd>
            <b className="num" data-band-text={band(odds.withEvent)}>
              {fmtProb(odds.withEvent)}
            </b>
            <small>
              quiet window {fmtProb(odds.quiet)}
              {mult ? ` · ${mult}` : ""}
            </small>
          </dd>
        </div>
        <div className={h.tile}>
          <dt>Starts in</dt>
          <dd>
            <b className="num">
              <Countdown to={new Date(releaseAt).toISOString()} serverNow={now} />
            </b>
            <small>window: 30 min before to 60 after</small>
          </dd>
        </div>
        {risk && history ? (
          <>
            <div className={h.tile}>
              <dt>Typical move {against}</dt>
              <dd>
                <b className="num">{fmtPct(risk.median, 2)}</b>
                <small>
                  median; quiet {risk.quietMedian === null ? "—" : fmtPct(risk.quietMedian, 2)}
                  {risk.ratio && risk.ratio > 1.05 ? ` · ${risk.ratio.toFixed(1)}×` : ""}
                </small>
              </dd>
            </div>
            <div className={h.tile}>
              <dt>Would have reached your liq</dt>
              <dd>
                <b className="num" data-tone={risk.touched > 0 ? "risk" : undefined}>
                  {share(risk.touched, risk.n)}
                </b>
                <small>
                  quiet {share(risk.quietTouched, risk.quietN)} · liq {fmtPct(Math.min(distance, 9.99), 1)} away
                </small>
              </dd>
            </div>
            <div className={h.tile}>
              <dt>Worst past move {against}</dt>
              <dd>
                <b className="num">{risk.max ? fmtPct(risk.max.move, 2) : "—"}</b>
                <small>{risk.max ? day(risk.max.at) : ""}</small>
              </dd>
            </div>
            <div className={h.tile}>
              <dt>Beyond the model&apos;s 3σ</dt>
              <dd>
                <b className="num">{share(risk.beyond3, risk.n)}</b>
                <small>
                  beyond 1σ ({fmtPct(sd, 2)}): {share(risk.beyond1, risk.n)}
                </small>
              </dd>
            </div>
          </>
        ) : null}
      </dl>
      {risk && history ? (
        <DistributionChart
          bins={risk.bins}
          overlay={risk.quietBins}
          top={risk.top}
          riskFrom={distance}
          fmtX={(x) => (x === 0 ? "0" : fmtPct(x, Math.abs(x * 100 - Math.round(x * 100)) < 1e-6 ? 0 : x < 0.01 ? 2 : 1))}
          ticks={axisTicks(risk.top)}
          markers={[
            { x: sd, label: "1σ", tone: "accent" },
            { x: 3 * sd, label: "3σ", tone: "accent" },
            { x: distance, label: "Your liq", tone: "risk" },
          ]}
          summary={`Worst move ${against} in each of ${risk.n} past ${KIND_PLURAL[history.kind]} for ${symbol}: median ${fmtPct(risk.median, 2)}, worst ${risk.max ? fmtPct(risk.max.move, 2) : "none"}; ${risk.touched} reached today's liquidation distance of ${fmtPct(distance, 1)}.`}
          legend={{ bars: `Past ${KIND_PLURAL[history.kind]}`, overlay: "Quiet windows, same clock", risk: risk.touched > 0 ? "Reached your liq" : undefined }}
        />
      ) : (
        <p className="small muted">
          The backtest has no past windows of this release for {symbol} (it replays CPI, jobs, Fed, PCE, GDP and PPI on the markets it covers), so there is no measured history to show: the odds above are the model alone.
        </p>
      )}
      <p className="tiny faint">
        Measured, not modeled: the worst price {against} from 30 minutes before each release to 60 after, from the backtest&apos;s committed windows
        {history ? ` (data through ${day(Date.parse(history.dataThrough) - 1)})` : ""}. Liq odds and σ are Brace&apos;s model.
      </p>
      {history && history.event.length ? <PastList history={history} side={side} distance={distance} /> : null}
    </div>
  );
}

/**
 * Every past window, newest first. It only fills the height the column beside
 * it leaves (its box adds none of its own), so on a wide screen the two
 * columns end level; where there is no room it is not shown, and on a phone
 * the replay below lists the same releases.
 */
function PastList({ history, side, distance }: { history: ReleaseHistory; side: "long" | "short"; distance: number }) {
  const rows = [...history.event].reverse();
  const signed = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${fmtPct(Math.abs(v), 2)}`;
  return (
    <div className={h.fill}>
      <div className={h.past}>
        <table className={h.table}>
          <caption className="sr-only">
            Each past {KIND_PLURAL[history.kind].replace(/s$/, "")} for {history.symbol}: the worst move against a {side}, the close, and whether it reached today&apos;s liquidation distance
          </caption>
          <thead>
            <tr>
              <th scope="col">Past release</th>
              <th scope="col">Worst against you</th>
              <th scope="col">Close</th>
              <th scope="col">Your liq</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((w) => {
              const worst = side === "long" ? -w.low : w.high;
              const hit = worst >= distance;
              return (
                <tr key={w.id}>
                  <th scope="row">{day(w.at)}</th>
                  <td className="num" data-sign={hit ? -1 : undefined}>
                    {fmtPct(worst, 2)}
                  </td>
                  <td className="num">{signed(w.close)}</td>
                  <td className="num" data-sign={hit ? -1 : undefined}>
                    {hit ? "Reached" : "—"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
