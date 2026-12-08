import Link from "next/link";
import { fmtUsd } from "../../_lib/format";
import type { Fill } from "../../_lib/portfolio";

const DAY = 86_400_000;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const day = (ms: number) => new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" });

/**
 * A flat account's recent closes, under "No open positions.": how many closed
 * in the last 7 days, their realized PnL, and a liquidation by name, with the
 * way to the fills. Null when nothing closed in the window (or the fills did
 * not load), so the usual empty state shows.
 */
export function flatNote(fills: Fill[] | null, now: number, readOnly: boolean, tradesHref: string, read: number): React.ReactNode | null {
  const since = now - 7 * DAY;
  const closes = (fills ?? []).filter((f) => f.closes && f.at >= since);
  if (!closes.length) return null;
  // A full read whose oldest fill is still inside the week may have missed older closes: a lower bound then.
  const partial = (fills?.length ?? 0) >= read && (fills?.at(-1)?.at ?? 0) >= since;
  const realized = closes.reduce((a, f) => a + f.realizedPnl, 0);
  const liqs = closes.filter((f) => f.liquidation);
  const last = liqs[0];
  // A sell closes a long; a buy closes a short.
  const liqText = last
    ? ` ${liqs.length > 1 ? `${liqs.length} were liquidations; the last: ` : "Phoenix liquidated "}${readOnly ? "the" : "your"} ${last.symbol} ${last.side === "sell" ? "long" : "short"} on ${day(last.at)} at ${fmtUsd(last.price, { cents: true })}.`
    : "";
  return (
    <span data-testid="positions-recent">
      In the last 7 days {readOnly ? "this wallet" : "you"} closed {partial ? "at least " : ""}
      {plural(closes.length, "trade")}, realized PnL{partial ? " on those" : ""}{" "}
      <strong className={realized > 0 ? "up" : realized < 0 ? "down" : undefined}>{fmtUsd(realized, { cents: true, sign: true })}</strong>.{liqText}{" "}
      <Link href={tradesHref} className="link" scroll={false} prefetch={false}>
        See trade history
      </Link>
    </span>
  );
}
