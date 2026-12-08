"use client";

import { signedUsd, usd } from "@/lib/terminal/format";
import { figuresOf, subsOf, type FundsMode, type WindowStats } from "./figures";
import { FundsButtons } from "./FundsButtons";
import { useLive, useLiveAccount } from "./live";
import { RetryButton } from "./Retry";
import s from "./portfolio.module.css";

const pct = (f: number) => `${(f * 100).toFixed(1)}%`;

/** Equity, PnL, volume, fees, funding, margin and what can be withdrawn, live from the trader's browser, with the funds buttons. */
export type { WindowStats };

export function AccountCard({ stats, wallet, initial }: { stats: WindowStats; wallet: { usdc: number | null; sol: number | null } | null; initial: FundsMode | null }) {
  const { readOnly, owner } = useLive();
  const { acct, status } = useLiveAccount();
  const f = figuresOf(acct, stats);
  const loading = !acct;
  const tone = (v: number | null) => (v === null || Math.abs(v) < 0.005 ? "" : v > 0 ? "up" : "down");
  const missing = acct?.state === "missing";

  return (
    <>
      <div className={s.equity}>
        <span className="kicker">Account equity</span>
        <strong className="num" data-testid="equity">
          {f.equity === null ? (status.phase === "error" ? "—" : "…") : usd(f.equity)}
        </strong>
        <span className={`num small ${tone(f.unrealized)}`}>
          {f.unrealized === null ? (status.phase === "error" ? status.message : "Reading Phoenix…") : missing ? "No Phoenix account yet" : `${signedUsd(f.unrealized)} unrealized`}
        </span>
      </div>
      <dl className={s.kv}>
        <div title={f.pnl.hint}>
          <dt>{f.pnl.label}</dt>
          <dd className={`num ${tone(f.pnl.value)}`}>{f.pnl.value === null ? "—" : signedUsd(f.pnl.value)}</dd>
        </div>
        <div>
          <dt>Volume ({stats.range})</dt>
          <dd className="num">{stats.volume ?? "—"}</dd>
        </div>
        <div>
          <dt>{f.fees.label}</dt>
          <dd className="num">{f.fees.value === null ? "—" : usd(f.fees.value)}</dd>
        </div>
        <div>
          <dt>{f.funding.label}</dt>
          <dd className={`num ${tone(f.funding.value)}`}>{f.funding.value === null ? "—" : signedUsd(f.funding.value)}</dd>
        </div>
        <div title="Initial margin of open positions and orders over cross equity. Liquidation starts when maintenance margin reaches 100% of equity.">
          <dt>Margin used</dt>
          <dd className="num">
            {f.marginUsed === null ? "—" : pct(f.marginUsed)}
            {f.maintUsed !== null && f.maintUsed > 0 ? <small className={s.sub}>maintenance {pct(f.maintUsed)} · liq at 100%</small> : null}
          </dd>
        </div>
        <div>
          <dt>Withdrawable</dt>
          <dd className="num" data-testid="withdrawable">
            {f.withdrawable === null ? "—" : usd(f.withdrawable)}
          </dd>
        </div>
        <div>
          <dt>Net deposits</dt>
          <dd className="num">{stats.netDeposits === null ? "—" : usd(stats.netDeposits)}</dd>
        </div>
        <div>
          <dt>Positions</dt>
          <dd className="num">{acct ? acct.account.positions.length : "—"}</dd>
        </div>
      </dl>
      {readOnly ? null : (
        <FundsButtons
          owner={owner}
          wallet={wallet}
          withdrawable={f.withdrawable}
          subs={subsOf(acct)}
          active={Boolean(acct) && !missing}
          loading={loading}
          initial={initial}
        />
      )}
    </>
  );
}

/** The PnL chart's empty state, from the live account so it never contradicts the card beside it. */
export function PnlEmpty({ readOnly, failed = false }: { readOnly: boolean; failed?: boolean }) {
  const { acct, status } = useLiveAccount();
  const [title, body] = !acct
    ? status.phase === "error"
      ? ["PnL chart unavailable right now.", status.message]
      : ["Reading your Phoenix account…", "The chart appears once Phoenix publishes this account's hourly PnL."]
    : acct.state === "missing"
      ? ["No Phoenix account yet.", readOnly ? "This wallet has never deposited on Phoenix." : "Deposit USDC to activate your account and start trading."]
      : failed
        ? // The history read failed: say so, never "starts after the first hour" for an account that has traded for months.
          ["PnL history could not be read right now.", `Phoenix did not answer for this account's hourly PnL. Now: ${usd(acct.account.totalEquity)} equity, ${signedUsd(acct.unrealizedPnl)} unrealized.`]
        : [
            "Your PnL chart starts after the first full hour.",
            `Phoenix publishes PnL hourly once an account has traded for a full hour. Until then: ${usd(acct.account.totalEquity)} equity, ${signedUsd(acct.unrealizedPnl)} unrealized, and the card shows PnL since your first deposit.`,
          ];
  return (
    <div className="empty" data-testid="pnl-empty" data-failed={failed && acct && acct.state !== "missing" ? "" : undefined}>
      <strong>{title}</strong>
      <p>{body}</p>
      {failed && acct && acct.state !== "missing" ? <RetryButton /> : null}
    </div>
  );
}
