/**
 * The portfolio's pure arithmetic: the account card's figures, why a funds
 * button is unavailable, and what each position card shows. No React, no
 * CSS, so it is unit-tested directly.
 */
import { positionKeyOf, type PositionTriggers, type TerminalAccount } from "@/lib/terminal/account";
import type { EventOdds } from "@/lib/terminal/risk";
import type { Position } from "@/lib/types";

export type FundsMode = "deposit" | "withdraw" | "transfer";

export interface Sub {
  index: number;
  label: string;
  equity: number;
}

/** Window figures the server read from Phoenix's history endpoints (null where Phoenix did not answer). */
export interface WindowStats {
  range: string;
  /** Change over the window from Phoenix's PnL series; null when the series is empty or unread. */
  pnl: number | null;
  fees: number | null;
  funding: number | null;
  /** Fees from the fills read, used when the series is empty. */
  feesFromFills: number | null;
  /** Volume text (may start with "≥"). */
  volume: string | null;
  /** Lifetime deposits less withdrawals. */
  netDeposits: number | null;
}

export interface Figures {
  equity: number | null;
  unrealized: number | null;
  pnl: { label: string; value: number | null; hint?: string };
  fees: { label: string; value: number | null };
  funding: { label: string; value: number | null };
  marginUsed: number | null;
  maintUsed: number | null;
  withdrawable: number | null;
}

/**
 * The account card's numbers, never a bare "—" when the answer is known:
 * with no PnL series yet (Phoenix starts it after an account's first full
 * hour), PnL is equity less net deposits and labelled "since first deposit";
 * fees come from the fills; funding from what open positions have settled.
 * Pure, so it is unit-tested.
 */
export function figuresOf(acct: TerminalAccount | null, w: WindowStats): Figures {
  const equity = acct ? acct.account.totalEquity : null;
  const unrealized = acct ? acct.account.positions.reduce((a, p) => a + p.unrealizedPnl, 0) : null;
  const pnl =
    w.pnl !== null
      ? { label: `PnL (${w.range})`, value: w.pnl }
      : equity !== null && w.netDeposits !== null
        ? { label: "PnL (since first deposit)", value: equity - w.netDeposits, hint: "Equity less net deposits; Phoenix's hourly series starts after the first full hour." }
        : { label: `PnL (${w.range})`, value: null };
  const fees = w.fees !== null ? { label: `Fees (${w.range})`, value: w.fees } : { label: `Fees (${w.range})`, value: w.feesFromFills };
  const settled = acct ? Object.values(acct.funding ?? {}).reduce((a, x) => a + x, 0) : null;
  const funding = w.funding !== null ? { label: `Funding (${w.range})`, value: w.funding } : { label: "Funding (open positions)", value: settled };
  const cross = acct && acct.equity > 0 ? acct : null;
  return {
    equity,
    unrealized,
    pnl,
    fees,
    funding,
    marginUsed: cross ? cross.initialMargin / cross.equity : acct ? 0 : null,
    maintUsed: cross ? cross.maintenanceMargin / cross.equity : acct ? 0 : null,
    withdrawable: acct ? acct.withdrawable : null,
  };
}

/** Subaccounts as the transfer dialog lists them: cross (0) and each isolated position's own. */
export function subsOf(acct: TerminalAccount | null): Sub[] {
  if (!acct || acct.state === "missing") return [];
  const out: Sub[] = [{ index: 0, label: "Cross", equity: acct.equity }];
  for (const p of acct.account.positions) {
    if (p.marginMode === "isolated" && !out.some((x) => x.index === p.subaccountIndex)) out.push({ index: p.subaccountIndex, label: `Isolated ${p.symbol}`, equity: p.collateral });
  }
  return out;
}

/** About what one Solana transaction plus a possible token-account rent costs; below this, signing fails. */
export const MIN_SOL = 0.003;

/** Why each funds button is unavailable right now, or null when it works. Pure. */
export function fundsBlocked(mode: FundsMode, o: { active: boolean; loading: boolean; withdrawable: number | null; subs: number }): string | null {
  if (mode === "deposit") return null;
  if (o.loading) return "Reading your Phoenix account…";
  if (!o.active) return "No Phoenix account yet: deposit first.";
  if (mode === "withdraw") return o.withdrawable !== null && o.withdrawable < 0.01 ? "Nothing withdrawable: open positions use all the margin." : null;
  return o.subs < 2 ? "Transfer moves USDC between cross and an isolated position's subaccount. This account has only cross margin." : null;
}

/** Everything a position card shows, derived once per render from the live account. Pure. */
export interface PositionView {
  p: Position;
  key: string;
  /** Initial margin this position ties up, USD (isolated: its subaccount's equity). */
  margin: number;
  /** Unrealized PnL over initial margin. */
  roe: number | null;
  liq: number | null;
  /** Fractional move from mark to liquidation, signed the way the price must go. */
  liqMove: number | null;
  funding: number | null;
  triggers: PositionTriggers | null;
  odds: EventOdds[];
}

export function positionView(p: Position, acct: TerminalAccount | null, maintenanceFactor: number, odds: EventOdds[]): PositionView {
  const key = positionKeyOf(p);
  const mmRate = p.maintenanceRate > 0 ? p.maintenanceRate : 0;
  const im = maintenanceFactor > 0 ? (mmRate * p.notional) / maintenanceFactor : 0;
  const margin = p.marginMode === "isolated" ? p.collateral : im > 0 ? im : p.notional / Math.max(1, p.leverage);
  const liq = p.phoenixLiquidationPrice ?? odds[0]?.liquidationPrice ?? null;
  const liqMove = liq !== null && liq > 0 && p.markPrice > 0 ? liq / p.markPrice - 1 : null;
  return {
    p,
    key,
    margin,
    roe: margin > 0 ? p.unrealizedPnl / margin : null,
    liq: liq !== null && liq > 0 ? liq : null,
    liqMove,
    funding: acct ? (acct.funding?.[key] ?? 0) : null,
    triggers: acct?.triggers[key] ?? null,
    odds,
  };
}


/** What one raw Phoenix trader state holds, without market specs: open positions (any subaccount) and total equity. Null for a body that is not a trader state. Pure. */
export function stateSummary(raw: unknown): { positions: number; equity: number; active: boolean } | null {
  const snap = (raw as { snapshot?: { subaccounts?: unknown; capabilities?: { state?: unknown } } } | null)?.snapshot;
  if (!snap || typeof snap !== "object") return null;
  const subs = Array.isArray(snap.subaccounts) ? (snap.subaccounts as { positions?: unknown; margin?: { effectiveCollateral?: { ui?: unknown } } | null; collateral?: unknown }[]) : [];
  let positions = 0;
  let equity = 0;
  for (const sub of subs) {
    if (!sub || typeof sub !== "object") continue;
    if (Array.isArray(sub.positions)) positions += sub.positions.filter((p: { basePositionLots?: unknown }) => p && Number(p.basePositionLots) !== 0 && Number.isFinite(Number(p.basePositionLots))).length;
    const ui = Number(sub.margin?.effectiveCollateral?.ui);
    const cash = Number(sub.collateral) / 1e6;
    equity += Number.isFinite(ui) ? ui : Number.isFinite(cash) ? cash : 0;
  }
  return { positions, equity, active: subs.length > 0 && snap.capabilities?.state !== "uninitialized" };
}

/** True once a read includes a transaction: Phoenix's snapshot slot has reached the slot it confirmed in, or (sent by the wallet, no slot known) a read came well after it. Pure. */
export function settled(p: { slot: number | null; since: number }, acct: { fetchedAt: number; account: { slot: number } }): boolean {
  if (acct.fetchedAt <= p.since) return false;
  return p.slot !== null ? acct.account.slot >= p.slot : acct.fetchedAt >= p.since + 3_000;
}

/** A Timeout play's phase as /api/timeout/plays returns it (bigints as strings). */
export interface PlayPhaseJson {
  phase: "waiting-cut" | "cut-due" | "waiting-restore" | "restore-due" | "done" | "expired";
  opensAt?: string;
  closesAt?: string;
}

const playTime = (secs?: string) => (secs ? new Date(Number(secs) * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" }) + " ET" : "");

/** What a Timeout play does next, in words. Pure. */
export function playStep(p: PlayPhaseJson): string {
  switch (p.phase) {
    case "waiting-cut":
      return `cuts from ${playTime(p.opensAt)}`;
    case "cut-due":
      return `cutting now, until ${playTime(p.closesAt)}`;
    case "waiting-restore":
      return `cut; restores from ${playTime(p.opensAt)}`;
    case "restore-due":
      return `restoring now, until ${playTime(p.closesAt)}`;
    case "done":
      return "done";
    default:
      return "expired";
  }
}
