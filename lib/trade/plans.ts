/**
 * Armed plays: a play the trader has set up, its legs, and which leg is due.
 *
 * The legs are executed by the trader's own wallet (user-signed path), so the
 * plan lives in the browser (localStorage) and the page prompts when a leg
 * falls due. When the on-chain Timeout program lands, the same Plan shape is
 * what gets registered there; only the executor changes.
 */
import type { PlayKind, PlayLeg, Trigger } from "./types";

export type LegStatus = "armed" | "running" | "done" | "failed" | "skipped";

export interface PlanLeg extends PlayLeg {
  status: LegStatus;
  signature?: string;
  doneAt?: number;
  error?: string;
}

export interface Plan {
  id: string;
  play: PlayKind;
  authority: string;
  symbol: string;
  subaccountIndex: number;
  positionSide: "long" | "short";
  eventId: string;
  eventTitle: string;
  slippageBps: number;
  createdAt: number;
  legs: PlanLeg[];
  /** Timeout only: what the restore reminder needs once the cut lands (absent on plans armed before v1). */
  timeout?: TimeoutFacts;
}

/** The size before the cut and when the one-tap restore goes out. */
export interface TimeoutFacts {
  originalSize: number;
  targetLeverage: number;
  eventShort: string;
  /** Minutes after the release: 30, 60 (the window's end) or 120. */
  offsetMin: 30 | 60 | 120;
  restoreAt: number;
}

/** External facts outcome/odds triggers wait on. */
export interface Signals {
  /** Resolved outcome label per event id (absent = not resolved yet). */
  outcomes?: Record<string, string | undefined>;
  /** Latest probability per prediction-market id. */
  probabilities?: Record<string, number | undefined>;
}

export type Readiness =
  | { due: true }
  | { due: false; waiting: "previous-leg" | "clock" | "outcome" | "odds"; at?: number; reason: string };

export function triggerReady(t: Trigger, now: number, s: Signals = {}): Readiness {
  switch (t.kind) {
    case "now":
      return { due: true };
    case "clock":
      return now >= t.at ? { due: true } : { due: false, waiting: "clock", at: t.at, reason: "Waiting for the clock" };
    case "outcome": {
      if (now < t.at) return { due: false, waiting: "clock", at: t.at, reason: "Waiting for the release" };
      const got = s.outcomes?.[t.eventId];
      if (got === undefined) return { due: false, waiting: "outcome", reason: "Waiting for the outcome" };
      return got === t.outcome
        ? { due: true }
        : { due: false, waiting: "outcome", reason: `Outcome was ${got}, not ${t.outcome}: restore by hand if you want it` };
    }
    case "odds": {
      const p = s.probabilities?.[t.marketId];
      if (p === undefined) return { due: false, waiting: "odds", reason: `Waiting for ${t.label} odds` };
      const hit = t.direction === "above" ? p >= t.line : p <= t.line;
      return hit
        ? { due: true }
        : { due: false, waiting: "odds", reason: `${t.label} at ${(p * 100).toFixed(1)}%, line ${(t.line * 100).toFixed(0)}%` };
    }
  }
}

/** The next leg to act on, and whether it is due. Legs run strictly in order. */
export function nextLeg(plan: Plan, now: number, s: Signals = {}): { leg: PlanLeg; readiness: Readiness } | null {
  for (let i = 0; i < plan.legs.length; i++) {
    const leg = plan.legs[i];
    if (leg.status === "done" || leg.status === "skipped") continue;
    if (leg.status === "running") return { leg, readiness: { due: false, waiting: "previous-leg", reason: "Signing in progress" } };
    const prev = plan.legs[i - 1];
    if (prev && prev.status !== "done" && prev.status !== "skipped") {
      return { leg, readiness: { due: false, waiting: "previous-leg", reason: "Waiting for the previous leg" } };
    }
    return { leg, readiness: triggerReady(leg.trigger, now, s) };
  }
  return null;
}

export function planComplete(plan: Plan): boolean {
  return plan.legs.every((l) => l.status === "done" || l.status === "skipped");
}

/** Immutable update of one leg. */
export function updateLeg(plan: Plan, legId: string, patch: Partial<PlanLeg>): Plan {
  return { ...plan, legs: plan.legs.map((l) => (l.id === legId ? { ...l, ...patch } : l)) };
}

/**
 * The restore is bounded by what the cut actually removed: if the cut filled
 * less (or the trader cut by hand), the restore never adds more than that.
 */
export function boundRestore(plan: Plan, cutFilledSize: number): Plan {
  return {
    ...plan,
    legs: plan.legs.map((l) =>
      l.kind === "restore" && l.order ? { ...l, order: { ...l.order, size: Math.min(l.order.size, cutFilledSize) } } : l,
    ),
  };
}

export function newPlanId(now: number, rand: () => number = Math.random): string {
  return `${now.toString(36)}-${Math.floor(rand() * 36 ** 6).toString(36)}`;
}

/** Earliest future clock time across armed legs, for scheduling a wake-up. */
export function nextWake(plans: Plan[], now: number): number | null {
  let best: number | null = null;
  for (const p of plans) {
    const n = nextLeg(p, now);
    if (!n || n.readiness.due || n.readiness.at === undefined) continue;
    if (best === null || n.readiness.at < best) best = n.readiness.at;
  }
  return best;
}

// ---- persistence (browser) -------------------------------------------------

const KEY = "brace.plans.v1";

export function loadPlans(storage: Pick<Storage, "getItem"> | null = safeStorage()): Plan[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(KEY);
    const v = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(v) ? (v.filter(isPlan) as Plan[]) : [];
  } catch {
    return [];
  }
}

export function savePlans(plans: Plan[], storage: Pick<Storage, "setItem"> | null = safeStorage()): void {
  if (!storage) return;
  // Keep finished plans for a day so the trader sees the outcome, then drop them.
  const cutoff = Date.now() - 24 * 3_600_000;
  const keep = plans.filter((p) => !planComplete(p) || (p.legs.at(-1)?.doneAt ?? p.createdAt) > cutoff).slice(-50);
  try {
    storage.setItem(KEY, JSON.stringify(keep));
  } catch {
    /* quota or private mode: plans stay in memory for this tab */
  }
}

function isPlan(v: unknown): boolean {
  const p = v as Plan;
  return !!p && typeof p.id === "string" && typeof p.authority === "string" && Array.isArray(p.legs);
}

function safeStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}
