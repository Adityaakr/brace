import type { MoveStats } from "@/lib/backtest/proof";
import { fmtProb } from "../../_lib/format";
import { barsPath, f2, Pane } from "./kit";
import k from "./charts.module.css";

const pct = (v: number) => `${(v * 100).toFixed(v < 0.01 ? 2 : 1).replace(/\.?0+$/, "")}%`;

/** Position of a move on the histogram's bin axis (0 … edges.length), interpolated inside its bin; the last bin is drawn as wide as the one before it. */
export function binPos(v: number, edges: readonly number[]): number {
  const n = edges.length;
  for (let i = 0; i < n - 1; i++) if (v < edges[i + 1]!) return i + (v - edges[i]!) / (edges[i + 1]! - edges[i]!);
  const w = edges[n - 1]! - edges[n - 2]!;
  return Math.min(n, n - 1 + (v - edges[n - 1]!) / w);
}

/**
 * How far a market moved inside past release windows: drops to the left
 * (what liquidates longs), rises to the right (shorts), one bar per move
 * size, with the liquidation distance of each leverage as a dashed line and
 * how many windows reached it. Bins widen with the move, so the tail stays
 * readable; the last bin holds every move from its edge up.
 */
export function MoveHistogram({ stats, edges, id, levels, caption }: { stats: MoveStats; edges: readonly number[]; id: string; levels: number[]; caption: string }) {
  const nb = edges.length;
  const max = Math.max(1, ...stats.down, ...stats.up);
  const cols = nb * 2;
  // Column centres in percent: drops mirrored on the left, rises on the right.
  const cx = (side: "down" | "up", i: number) => f2(side === "down" ? ((nb - 1 - i + 0.5) / cols) * 100 : ((nb + i + 0.5) / cols) * 100);
  const lx = (side: "down" | "up", v: number) => f2(side === "down" ? ((nb - binPos(v, edges)) / cols) * 100 : ((nb + binPos(v, edges)) / cols) * 100);
  // The tallest bar stops short of the top, so its count and the level labels have room.
  const y = (n: number) => f2(100 - (n / max) * 84);
  const bars = (side: "down" | "up") => barsPath(stats[side].flatMap((n, i) => (n ? [{ x: cx(side, i), y0: 100, y1: y(n) }] : [])));
  const shown = stats.levels.filter((l) => levels.includes(l.leverage));
  const labels: { side: "down" | "up"; i: number }[] = [];
  for (const side of ["down", "up"] as const) stats[side].forEach((n, i) => n && labels.push({ side, i }));
  const edgeLabel = (i: number) => (i === nb - 1 ? `${pct(edges[i]!)}+` : pct(edges[i]!));

  return (
    <figure className={k.figure} aria-labelledby={`${id}-cap`}>
      <figcaption id={`${id}-cap`} className="sr-only">
        {`${caption}. Drops: ${stats.down.map((n, i) => `${n} from ${edgeLabel(i)}`).join(", ")}. Rises: ${stats.up.map((n, i) => `${n} from ${edgeLabel(i)}`).join(", ")}.`}
      </figcaption>
      <div className={k.histHead} aria-hidden="true">
        <span>← Largest drop (longs)</span>
        <span>Largest rise (shorts) →</span>
      </div>
      <Pane
        height={170}
        gutter={8}
        n={cols}
        rules={[{ y: 100, tone: "zero" }]}
        overlay={
          <>
            <span className={k.histMid} style={{ left: "50%" }} />
            {labels.map(({ side, i }) => (
              <span key={`${side}${i}`} className={k.histCount} style={{ left: `${cx(side, i)}%`, top: `${y(stats[side][i]!)}%` }}>
                {stats[side][i]}
              </span>
            ))}
            {shown.flatMap((l, li) =>
              (["down", "up"] as const).flatMap((side) => {
                const d = side === "down" ? l.long : l.short;
                if (d.distance >= edges[nb - 1]! * 1.5) return [];
                return [
                  <span key={`${l.leverage}${side}`} className={k.histLevel} style={{ left: `${lx(side, d.distance)}%` }} data-side={side} data-row={li % 2}>
                    <i>
                      {l.leverage}x {side === "down" ? "long" : "short"}
                      <b>
                        {d.hits}/{d.n}
                      </b>
                    </i>
                  </span>,
                ];
              }),
            )}
          </>
        }
      >
        <path d={bars("down")} className={`${k.bars} ${k.histDown}`} />
        <path d={bars("up")} className={`${k.bars} ${k.histUp}`} />
      </Pane>
      <div className={k.histAxis} aria-hidden="true">
        <span style={{ left: "50%" }}>0</span>
        {Array.from({ length: nb - 1 }, (_, j) => j + 1).flatMap((i) => [
          <span key={`d${i}`} style={{ left: `${f2(((nb - i) / cols) * 100)}%` }} data-skip={i % 2 || i < 4 ? "" : undefined}>
            −{pct(edges[i]!)}
          </span>,
          <span key={`u${i}`} style={{ left: `${f2(((nb + i) / cols) * 100)}%` }} data-skip={i % 2 || i < 4 ? "" : undefined}>
            +{pct(edges[i]!)}
          </span>,
        ])}
      </div>
      <p className={`tiny faint ${k.note}`}>{caption}. Dashed lines: where each leverage liquidates, with the windows that reached it out of all quoted.</p>
    </figure>
  );
}

/** The table under a histogram: per leverage and side, the distance, the average quote and what happened. */
export function LevelTable({ stats, caption }: { stats: MoveStats; caption: string }) {
  return (
    <div className="table-scroll">
      <table className={`table ${k.dense}`}>
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Leverage</th>
            <th scope="col" className="r">
              Long liq
            </th>
            <th scope="col" className="r">
              Quoted
            </th>
            <th scope="col" className="r">
              Touched
            </th>
            <th scope="col" className="r">
              Short liq
            </th>
            <th scope="col" className="r">
              Quoted
            </th>
            <th scope="col" className="r">
              Touched
            </th>
          </tr>
        </thead>
        <tbody>
          {stats.levels.map((l) => (
            <tr key={l.leverage}>
              <th scope="row" className="num">
                {l.leverage}x
              </th>
              <td className="r num">−{pct(l.long.distance)}</td>
              <td className="r num">{fmtProb(l.long.p)}</td>
              <td className="r num" data-hit={l.long.hits ? "" : undefined}>
                {l.long.hits}/{l.long.n} <span className="faint">({l.long.hits ? fmtProb(l.long.hits / l.long.n) : "none"})</span>
              </td>
              <td className="r num">+{pct(l.short.distance)}</td>
              <td className="r num">{fmtProb(l.short.p)}</td>
              <td className="r num" data-hit={l.short.hits ? "" : undefined}>
                {l.short.hits}/{l.short.n} <span className="faint">({l.short.hits ? fmtProb(l.short.hits / l.short.n) : "none"})</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
