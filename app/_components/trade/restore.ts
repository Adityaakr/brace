/**
 * Timeout v1, client side and pure: what the restore reminder registers once
 * a cut lands, and how much the restore ticket buys back.
 */
import type { Plan } from "@/lib/trade/plans";

export interface CutDone {
  wallet: string;
  symbol: string;
  subaccountIndex: number;
  side: "long" | "short";
  originalSize: number;
  cutSize: number;
  targetLeverage: number;
  slippageBps: number;
  eventId: string;
  eventShort: string;
  /** 30, 60 (window end) or 120 minutes after the release. */
  offsetMin: 30 | 60 | 120;
  restoreAt: number;
  cutSignature: string;
}

/** The restore offset the reminder service sends at (30, 60 or 120 minutes after the release), nearest to the chosen delay. */
export function restoreOffset(msAfterRelease: number): 30 | 60 | 120 {
  const m = msAfterRelease / 60_000;
  return m <= 45 ? 30 : m <= 90 ? 60 : 120;
}

/** What the restore reminder registers once a Timeout cut lands. */
export function cutDoneOf(plan: Plan, cutSize: number, signature: string): CutDone | null {
  const t = plan.timeout;
  if (!t || !(cutSize > 0)) return null;
  return {
    wallet: plan.authority,
    symbol: plan.symbol,
    subaccountIndex: plan.subaccountIndex,
    side: plan.positionSide,
    originalSize: t.originalSize,
    cutSize: Math.min(cutSize, t.originalSize),
    targetLeverage: t.targetLeverage,
    slippageBps: plan.slippageBps,
    eventId: plan.eventId,
    eventShort: t.eventShort,
    offsetMin: t.offsetMin,
    restoreAt: t.restoreAt,
    cutSignature: signature,
  };
}

export interface RestoreView {
  id: string;
  wallet: string;
  symbol: string;
  subaccountIndex: number;
  side: "long" | "short";
  originalSize: number;
  cutSize: number;
  slippageBps: number;
  eventTitle: string;
  eventShort: string;
  restoreAt: number;
  cutSignature: string;
  /** null once the reminder was cancelled. */
  channel: string | null;
}

export interface CurrentPosition {
  size: number;
  side: "long" | "short";
  leverage: number;
  markPrice: number;
}

/** How much to buy back: the cut, less anything already restored by hand. Pure, for tests. */
export function restorePlan(v: Pick<RestoreView, "side" | "originalSize" | "cutSize">, current: CurrentPosition | null) {
  if (!current) return { size: v.cutSize, note: "Couldn't load your position just now; this restores the full cut.", tone: "warn" as const, blocked: false };
  if (current.size > 0 && current.side !== v.side) {
    return { size: 0, note: `Your position is ${current.side} now, not ${v.side}. Restoring would trade against it, so this ticket stops here.`, tone: "warn" as const, blocked: true };
  }
  if (current.size === 0) {
    return { size: v.cutSize, note: `No ${v.side} is open now; restoring opens a new one of this size.`, tone: "warn" as const, blocked: false };
  }
  const gap = Math.max(0, v.originalSize - current.size);
  if (gap <= v.cutSize * 1e-6) return { size: 0, note: "Your position is already back at its size before the cut. Nothing to restore.", tone: "ok" as const, blocked: true };
  const size = Math.min(v.cutSize, gap);
  return { size, note: size < v.cutSize ? "Part of the cut is already back, so this restores the rest." : null, tone: null, blocked: false };
}

