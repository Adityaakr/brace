import { MOVES, KIND_NOUN, movesFor } from "@/lib/backtest/moves";
import type { BacktestKind } from "@/lib/backtest/releases";
import { RadioTabs } from "./kit";
import { LevelTable, MoveHistogram } from "./MoveHistogram";
import { KIND_SHORT } from "./RecordChart";
import k from "./charts.module.css";

const SOURCE_LABEL = { reference: "Binance spot 1-minute klines", phoenix: "Phoenix mark candles" } as const;
const pct = (v: number) => `${(v * 100).toFixed(2)}%`;
const month = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });

export interface MovesTab {
  symbol: string;
  kind: BacktestKind;
}

/** Fewer windows than this make a histogram of anecdotes, not a distribution. */
export const MIN_WINDOWS = 8;

/** The tabs a page can show: each (market, release type) the backtest scored often enough to draw. */
export function movesTabs(symbols: string[], kinds: BacktestKind[], min = MIN_WINDOWS): MovesTab[] {
  return symbols.flatMap((symbol) => {
    const m = movesFor(symbol);
    return m ? m.kinds.filter((x) => kinds.includes(x.kind) && x.stats.windows >= min).map((x) => ({ symbol, kind: x.kind })) : [];
  });
}

function MovesPanel({ tab, id, maxLeverage }: { tab: MovesTab; id: string; maxLeverage?: number }) {
  const m = movesFor(tab.symbol)!;
  const st = m.kinds.find((x) => x.kind === tab.kind)!.stats;
  const caption = `${tab.symbol}, ${st.windows} ${KIND_NOUN[tab.kind]} (${month(st.from)} – ${month(st.to)}), ${SOURCE_LABEL[m.source]}, 30 minutes before to 60 after each release`;
  const levels = [5, 10, 20, 50].filter((l) => !maxLeverage || l <= maxLeverage);
  return (
    <div className={k.movesPanel}>
      <MoveHistogram stats={st} edges={MOVES.edges} id={id} levels={levels} caption={caption} />
      <dl className={k.movesStats}>
        <div>
          <dt>Median largest move</dt>
          <dd className="num">{pct(st.median)}</dd>
        </div>
        <div>
          <dt>Largest</dt>
          <dd className="num">{pct(st.max)}</dd>
        </div>
        <div>
          <dt>Same clock, quiet weekday</dt>
          <dd className="num">{st.quietMedian !== null ? pct(st.quietMedian) : "—"}</dd>
        </div>
        <div>
          <dt>Release ÷ quiet</dt>
          <dd className="num">{st.quietMedian ? `${(st.median / st.quietMedian).toFixed(1)}×` : "—"}</dd>
        </div>
      </dl>
      {st.levels.length ? <LevelTable stats={st} caption={`Liquidation levels touched, ${caption}`} /> : null}
    </div>
  );
}

/**
 * Past release windows for one or more (market, release type) pairs, one tab
 * each: the move histogram against the liquidation levels, and the quotes
 * against what happened per leverage. Null when the backtest has none.
 */
export function ReleaseMoves({ tabs, name, defaultIndex = 0, maxLeverage, label }: { tabs: MovesTab[]; name: string; defaultIndex?: number; maxLeverage?: number; label: string }) {
  if (!tabs.length) return null;
  const multiSymbol = new Set(tabs.map((t) => t.symbol)).size > 1;
  const multiKind = new Set(tabs.map((t) => t.kind)).size > 1;
  const tabLabel = (t: MovesTab) => [multiSymbol ? t.symbol : null, multiKind || !multiSymbol ? KIND_SHORT[t.kind] : null].filter(Boolean).join(" · ");
  if (tabs.length === 1) return <MovesPanel tab={tabs[0]!} id={`${name}-0`} maxLeverage={maxLeverage} />;
  return (
    <RadioTabs
      name={name}
      label={label}
      defaultIndex={Math.min(defaultIndex, tabs.length - 1)}
      tabs={tabs.map((t, i) => ({ key: `${t.symbol}-${t.kind}`, label: tabLabel(t), panel: <MovesPanel tab={t} id={`${name}-${i}`} maxLeverage={maxLeverage} /> }))}
    />
  );
}
