import type { CoverQuote } from "@/lib/trade/plays";
import type { Ticket } from "@/lib/trade/types";
import { fmtLev, fmtPct, fmtProb, fmtUsd } from "../../_lib/format";
import type { Replay } from "../history";
import type { Method } from "../methods";
import type { ScenarioRow } from "../payoff";
import { pnl } from "./PayoffChart";
import h from "../hedge.module.css";

const KIND_PLURAL: Record<string, string> = { cpi: "CPI prints", jobs: "jobs reports", fomc: "Fed decisions", pce: "PCE releases", gdp: "GDP estimates", ppi: "PPI prints" };

/**
 * What the selected play buys for what it costs: cost against the margin at
 * risk, the 3σ worst case before and after, loss avoided per dollar, the
 * price move from which it beats holding, and for a World cover the payout
 * ratio and implied odds next to how often it would have paid in the past.
 * The basis-risk line is counted from the replay, not described.
 */
export function EfficiencyPanel({
  method,
  name,
  ticket,
  quote,
  priced,
  breakEven,
  rows,
  replay,
  kind,
  curLev,
  lev,
  kept,
}: {
  method: Method;
  name: string;
  ticket: Ticket;
  quote: CoverQuote | null;
  priced: boolean;
  /** Adverse move from which the play beats holding; null when it never does on price alone. */
  breakEven: number | null;
  rows: ScenarioRow[];
  replay: Replay | null;
  kind: string | null;
  curLev: number;
  lev: number;
  kept: number;
}) {
  const atRisk = ticket.worstCaseWithout;
  const cost = ticket.cost.total;
  const after = priced ? ticket.worstCase : atRisk;
  const avoided = Math.max(0, atRisk - after);
  const cover = method === "hedge" || method === "floor";
  const for1 = rows.find((r) => r.key === "for");
  const s = replay && !replay.limit ? replay.summary : null;
  const past = kind ? (KIND_PLURAL[kind] ?? "releases") : "releases";

  return (
    <div className={h.panel} data-testid="hedge-efficiency">
      <div className={h.panelHead}>
        <h3 className={h.h3}>What {name} buys</h3>
        <span className="tiny faint">cost against protection, at today&apos;s prices</span>
      </div>
      {!priced ? (
        <p className="small muted">{cover ? "No live quote yet, so there is nothing to weigh: the cost and payout appear with World's quote." : (ticket.blockedReason ?? "Nothing to price at these settings.")}</p>
      ) : null}
      <dl className={h.tiles}>
        <div className={h.tile}>
          <dt>Cost, all in</dt>
          <dd>
            <b className="num">{priced ? fmtUsd(cost, { cents: true }) : "—"}</b>
            <small>{priced && atRisk > 0 ? `${fmtPct(cost / atRisk, cost / atRisk < 0.01 ? 2 : 1)} of the ${fmtUsd(atRisk)} at risk` : `${fmtUsd(atRisk)} at risk (3σ)`}</small>
          </dd>
        </div>
        <div className={h.tile}>
          <dt>Worst case (3σ)</dt>
          <dd>
            <b className="num">{fmtUsd(after, { cents: after < 1000 })}</b>
            <small>{priced ? `from ${fmtUsd(atRisk)} held · saves ${fmtUsd(avoided)}` : "held as it is"}</small>
          </dd>
        </div>
        <div className={h.tile}>
          <dt>Loss avoided per $1</dt>
          <dd>
            <b className="num">{priced && cost > 0 && avoided > 0 ? `$${(avoided / cost).toFixed(avoided / cost >= 100 ? 0 : 1)}` : priced && avoided > 0 ? "free" : "—"}</b>
            <small>{priced ? (avoided > 0 ? "3σ loss avoided ÷ cost" : "it does not lower the 3σ worst case") : ""}</small>
          </dd>
        </div>
        <div className={h.tile}>
          <dt>Beats holding</dt>
          <dd>
            <b className="num">{method === "hedge" ? "on the decision" : breakEven === null ? "—" : breakEven < 0.0005 ? "any move against" : `past ${fmtPct(breakEven, 2)} against`}</b>
            <small>
              {method === "hedge"
                ? "a bracket pays on what the Fed does, not on the price"
                : method === "floor"
                  ? "if the hour closes against you; otherwise the premium is spent"
                  : method === "shield"
                    ? "only where holding would be liquidated"
                    : "smaller moves cost you the fees, and the size you cut misses gains"}
            </small>
          </dd>
        </div>
        {cover && quote ? (
          <>
            <div className={h.tile}>
              <dt>Payout ratio</dt>
              <dd>
                <b className="num">{quote.premium > 0 ? `${Math.round(quote.payout / quote.premium).toLocaleString("en-US")} : 1` : "—"}</b>
                <small>
                  {fmtUsd(quote.payout)} for {fmtUsd(quote.premium, { cents: true })}
                </small>
              </dd>
            </div>
            <div className={h.tile}>
              <dt>Priced to pay</dt>
              <dd>
                <b className="num">{fmtProb(quote.impliedProbability)}</b>
                <small>{s ? `paid in ${s.hits} of ${s.n} past ${past}` : "World's price, as a chance"}</small>
              </dd>
            </div>
          </>
        ) : null}
        {!cover && priced ? (
          <>
            <div className={h.tile}>
              <dt>Liq odds through it</dt>
              <dd>
                <b className="num">
                  {fmtProb(ticket.before.withEvent)} → {fmtProb(ticket.after.withEvent)}
                </b>
                <small>
                  liq {fmtPct(Math.min(ticket.before.distance, 9.99), 1)} → {ticket.after.distance > 9.99 ? "none" : fmtPct(ticket.after.distance, 1)} away
                </small>
              </dd>
            </div>
            <div className={h.tile}>
              <dt>Upside kept (1σ your way)</dt>
              <dd>
                <b className="num">{for1 ? pnl(for1.with) : "—"}</b>
                <small>
                  {for1 ? `vs ${pnl(for1.hold)} held` : ""}
                  {method === "timeout" ? ` · ${fmtLev(curLev)} → ${fmtLev(lev)}, ${Math.round(kept * 100)}% of size` : ""}
                </small>
              </dd>
            </div>
          </>
        ) : null}
      </dl>
      {replay && !replay.limit && replay.events.length ? <ByRelease replay={replay} name={name} /> : null}
      <p className={h.basis}>
        <b>Basis risk, counted.</b> {basisLine(method, replay, past)}
      </p>
    </div>
  );
}

const day = (ms: number) => new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/**
 * The replay release by release, newest first: held, with the method, and the
 * difference. Like Event risk's list, it only fills the height the other
 * column leaves, so it never makes the page longer.
 */
function ByRelease({ replay, name }: { replay: Replay; name: string }) {
  const rows = [...replay.events].reverse();
  const sign = (v: number) => Math.sign(Math.round(v * 100));
  return (
    <div className={h.fill}>
      <div className={h.past}>
        <table className={h.table}>
          <caption className="sr-only">The replay by past release: P&amp;L held as is, with {name}, and the difference</caption>
          <thead>
            <tr>
              <th scope="col">Past release</th>
              <th scope="col">Held</th>
              <th scope="col">With</th>
              <th scope="col">Difference</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((e) => (
              <tr key={e.id}>
                <th scope="row">{day(e.at)}</th>
                <td className="num" data-sign={sign(e.hold)}>
                  {pnl(e.hold)}
                </td>
                <td className="num" data-sign={sign(e.with)}>
                  {pnl(e.with)}
                </td>
                <td className="num" data-sign={sign(e.with - e.hold)}>
                  {pnl(e.with - e.hold)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function basisLine(method: Method, replay: Replay | null, past: string): string {
  if (!replay) return method === "hedge" ? "A decision contract pays on the Fed's decision; a move from the statement or the press conference is not covered." : "No past windows to count against for this market and release.";
  const e = replay.events;
  const liq = e.filter((x) => x.liqHeld);
  const bad = e.filter((x) => x.hold < 0 && !x.liqHeld);
  if (replay.limit) return `${replay.limit} Held as is, ${liq.length} of ${e.length} past ${past} would have liquidated this position.`;
  switch (method) {
    case "hedge": {
      const paidOnLiq = liq.filter((x) => x.paid).length;
      return `Of ${e.length} past ${past}, ${liq.length} would have liquidated this position held as is; the bracket you picked paid in ${paidOnLiq} of those, and in ${e.filter((x) => x.paid).length} overall. It pays on the decision, so a move driven by the statement is not covered.`;
    }
    case "floor": {
      const unpaid = liq.filter((x) => !x.paid).length;
      return `Of ${e.length} past ${past}, ${liq.length} reached today's liq level; in ${unpaid} of them the window then closed back your way, so a floor that settles on the close would have paid nothing while the position was liquidated.`;
    }
    case "timeout":
    case "flat":
      return `The cut fills five minutes before the print at the live book; the replay counts the whole window from T−30. Of ${bad.length + liq.length} past ${past} that lost money held as is, ${e.filter((x) => x.with > x.hold).length} came out better with ${method === "flat" ? "Go flat" : "Timeout"}.`;
    case "shield":
      return `Shield adds margin; it changes nothing unless the move reaches today's liq. ${replay.summary.liqAvoided} of ${liq.length} past liquidations held as is would have been avoided.`;
  }
}
