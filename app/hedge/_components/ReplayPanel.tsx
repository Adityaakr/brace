import type { ReleaseHistory } from "@/lib/hedge/moves";
import { EventPnlChart } from "../../_components/charts/EventPnlChart";
import { fmtUsdCompact } from "../../_lib/format";
import type { Replay } from "../history";
import type { Method } from "../methods";
import { pnl } from "./PayoffChart";
import h from "../hedge.module.css";

const KIND_PLURAL: Record<string, string> = { cpi: "CPI prints", jobs: "jobs reports", fomc: "Fed decisions", pce: "PCE releases", gdp: "GDP estimates", ppi: "PPI prints" };
const day = (ms: number) => new Date(ms).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });

/**
 * The play replayed through every past release of the kind, at today's size,
 * leverage and cost: per-release P&L held and with the play, the running
 * totals, and the summary a backtest reads (sample, hit rate, cost, saved,
 * worst case, drawdown, liquidations), with its method and limits in words.
 */
export function ReplayPanel({ history, replay, method, name, symbol, side, lev }: { history: ReleaseHistory; replay: Replay; method: Method; name: string; symbol: string; side: "long" | "short"; lev: string }) {
  const s = replay.summary;
  const past = KIND_PLURAL[history.kind] ?? "releases";
  const cover = method === "hedge" || method === "floor";
  const live = !replay.limit;
  const first = replay.events[0];
  const last = replay.events[replay.events.length - 1];
  return (
    <section className={h.replay} aria-labelledby="replay-h" data-testid="hedge-replay">
      <div className={h.panelHead}>
        <div>
          <span className="eyebrow">Backtest</span>
          <h3 id="replay-h" className={h.h3}>
            {name} replayed through {s.n} past {past}
          </h3>
        </div>
        <span className="tiny faint">
          {symbol} {side} {lev}, today&apos;s size and cost on every window · {first && last ? `${day(first.at)} – ${day(last.at)}` : ""}
        </span>
      </div>
      {replay.limit ? <p className="small muted">{replay.limit}</p> : null}
      <div className={h.replayGrid}>
        <EventPnlChart
          events={replay.events.map((e) => ({ id: e.id, at: e.at, held: e.hold, with: e.with, liqHeld: e.liqHeld, liqWith: e.liqWith }))}
          fmtY={(v) => (Math.abs(v) < 0.5 ? "$0" : fmtUsdCompact(v).replace(/^-/, "−"))}
          showWith={live}
          labels={{ held: "Held as is", with: `With ${name}` }}
          summary={`${s.n} past ${past} at today's size: held as is totals ${pnl(s.totalHeld)} with ${s.liqHeld} liquidations; with ${name}, ${pnl(s.totalWith)} with ${s.liqWith}.`}
        />
        <div className={h.metrics}>
          <table className={h.mTable}>
            <caption className="sr-only">Replay summary</caption>
            <thead>
              <tr>
                <th scope="col">Performance</th>
                <th scope="col">Held</th>
                <th scope="col">{live ? `With ${name}` : "—"}</th>
              </tr>
            </thead>
            <tbody>
              <Row k="Sample" a={`${s.n} releases`} b={live ? `${s.n} releases` : "—"} />
              <Row k="Total P&L" a={pnl(s.totalHeld)} b={live ? pnl(s.totalWith) : "—"} sa={s.totalHeld} sb={live ? s.totalWith : undefined} />
              <Row k="Average per release" a={pnl(s.totalHeld / Math.max(1, s.n))} b={live ? pnl(s.totalWith / Math.max(1, s.n)) : "—"} sa={s.totalHeld} sb={live ? s.totalWith : undefined} />
              <Row k={cover ? "Paid out" : "Beat holding"} a="—" b={live ? `${s.hits} of ${s.n} (${Math.round(s.hitRate * 100)}%)` : "—"} />
            </tbody>
            <thead>
              <tr>
                <th scope="col">Risk</th>
                <th scope="col">Held</th>
                <th scope="col">{live ? `With ${name}` : "—"}</th>
              </tr>
            </thead>
            <tbody>
              <Row k="Liquidations" a={String(s.liqHeld)} b={live ? String(s.liqWith) : "—"} />
              <Row k="Worst release" a={pnl(s.worstHeld)} b={live ? pnl(s.worstWith) : "—"} sa={s.worstHeld} sb={live ? s.worstWith : undefined} />
              <Row k="Max drawdown" a={pnl(-s.ddHeld)} b={live ? pnl(-s.ddWith) : "—"} sa={-s.ddHeld} sb={live ? -s.ddWith : undefined} />
              <Row k="Cost per release" a="—" b={live ? pnl(-s.costEach) : "—"} />
              <Row k="Net effect per release" a="—" b={live ? pnl(s.avgSaved) : "—"} sb={live ? s.avgSaved : undefined} />
            </tbody>
          </table>
        </div>
      </div>
      <p className="tiny faint">
        Method: each past window (30 minutes before the release to 60 after, from the backtest&apos;s committed data) is run at today&apos;s leverage, margin and
        all-in cost. The position is liquidated if the window&apos;s {side === "long" ? "low" : "high"} reached today&apos;s liq distance, and otherwise marked at
        the window&apos;s close.{" "}
        {method === "hedge"
          ? "The bracket pays if the Fed's announced decision (federalreserve.gov's record of rate changes) falls in it. "
          : method === "floor"
            ? "The floor pays if the window closes against you; World's round is the release hour, which this window covers but does not match exactly. "
            : method === "shield"
              ? "Shield replays with the extra margin in place for the whole window. "
              : "The cut replays as in place for the whole window, so the five minutes before it fills are not counted. "}
        {cover ? "Today's World price and payout are applied to every past release, which World did not list then. " : ""}
        Past windows, not a forecast: it shows how this exact play would have fared, not what the next release will do.
      </p>
    </section>
  );
}

function Row({ k, a, b, sa, sb }: { k: string; a: string; b: string; sa?: number; sb?: number }) {
  const sign = (v?: number) => (v === undefined ? undefined : Math.sign(Math.round(v * 100)));
  return (
    <tr>
      <th scope="row">{k}</th>
      <td className="num" data-sign={sign(sa)}>
        {a}
      </td>
      <td className="num" data-sign={sign(sb)}>
        {b}
      </td>
    </tr>
  );
}
