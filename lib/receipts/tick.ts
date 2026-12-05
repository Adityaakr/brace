/**
 * The calibration loop's scheduler. One idempotent `tick(now)` decides, for
 * every event on the slate, whether to take the pre-event snapshot or settle
 * the receipt. Any trigger can call it any number of times: Vercel cron,
 * the GitHub Actions backup schedule, the admin button, or a page visit.
 *
 * Rules (times relative to the release T; the window is T-30 to T+60 by
 * default):
 * - Snapshot: allowed from T-120 until the window opens. The first run in
 *   that span takes it. A later run between T-65 and the window start
 *   refreshes a snapshot that is older than T-75, so the stored quote sits as
 *   close to T-60 as the trigger cadence allows. Quotes are never taken once
 *   the window has opened.
 * - Commitment (when a commit key is configured): from the snapshot until
 *   the release, the current snapshot's frozen quotes are hashed and written
 *   to Solana in a memo (lib/receipts/commit.ts). Retried every tick until it
 *   confirms; never sent after the release.
 * - Receipt: once the window has closed (plus a 3-minute grace for the last
 *   candle to finalise), if a snapshot exists and no receipt does. Then the
 *   calibration tally is recomputed from all receipts.
 */
import type { EventDef } from "@/lib/types";

import { type CommitDeps, type Commitment, type EnsureResult, ensureCommitted, landedBeforeRelease, SEND_CUTOFF_MS, settleCommitment } from "./commit";
import type { EventReceipt, EventSnapshot } from "./model";
import { recomputeCalibration, type SettleDeps, settleReceipt } from "./receipt";
import { type SnapshotDeps, takeSnapshot, windowFor } from "./snapshot";
import { KEYS } from "./store";

export const SNAPSHOT_EARLIEST_MIN = 120;
export const SNAPSHOT_REFRESH_FROM_MIN = 65;
export const SNAPSHOT_STALE_LEAD_MIN = 75;
export const SETTLE_GRACE_MS = 3 * 60_000;

export type TickAction =
  | { eventId: string; action: "snapshot"; positions: number; leadMinutes: number; runtimeMs: number; calls: number }
  | { eventId: string; action: "receipt"; positions: number; touched: number; runtimeMs: number; calls: number }
  | { eventId: string; action: "commit"; state: Commitment["state"]; signature: string; sha256: string; explorer: string }
  | { eventId: string; action: "calibration"; events: number; predictions: number }
  | { eventId: string; action: "error"; step: "snapshot" | "commit" | "receipt"; message: string };

export type TickDeps = SnapshotDeps & SettleDeps & { events: () => EventDef[]; commit?: CommitDeps | null };

export type Phase = "early" | "snapshot" | "window" | "settle" | "done";

/** Where an event is in the loop at `now`. Pure. */
export function phaseOf(event: EventDef, now: number): Phase {
  const w = windowFor(event);
  if (now < event.releaseAt - SNAPSHOT_EARLIEST_MIN * 60_000) return "early";
  if (now < w.start) return "snapshot";
  if (now < w.end + SETTLE_GRACE_MS) return "window";
  return "settle";
}

export function shouldSnapshot(event: EventDef, now: number, existing: Pick<EventSnapshot, "leadMinutes"> | null): boolean {
  if (phaseOf(event, now) !== "snapshot") return false;
  if (!existing) return true;
  // Taken before the normal span (an early admin snapshot): replace it at the
  // first in-span tick, whenever the cron happens to fire.
  if (existing.leadMinutes > SNAPSHOT_EARLIEST_MIN) return true;
  const refreshOpen = now >= event.releaseAt - SNAPSHOT_REFRESH_FROM_MIN * 60_000;
  return refreshOpen && existing.leadMinutes > SNAPSHOT_STALE_LEAD_MIN;
}

export interface TickOptions {
  /** Only consider this event. */
  eventId?: string;
  /** Admin override: take a snapshot now even outside the normal span (never after the window opens). */
  forceSnapshot?: boolean;
  /** Admin override: re-settle an existing receipt. */
  forceReceipt?: boolean;
  /** Skip events whose release is more than this far in the past. */
  lookbackMs?: number;
}

export async function tick(now: number, deps: TickDeps, opts: TickOptions = {}): Promise<TickAction[]> {
  const actions: TickAction[] = [];
  const lookback = opts.lookbackMs ?? 3 * 24 * 3600_000;
  let settled = false;
  for (const event of deps.events()) {
    if (opts.eventId && event.id !== opts.eventId) continue;
    if (event.releaseAt < now - lookback && !opts.eventId) continue;
    const phase = phaseOf(event, now);
    // The snapshot this tick read or took, for the commitment step.
    let current: EventSnapshot | null = null;
    try {
      if (phase === "snapshot" || (opts.forceSnapshot && now < windowFor(event).start)) {
        const existing = await deps.store.getJSON<EventSnapshot>(KEYS.snapshot(event.id));
        current = existing;
        if (opts.forceSnapshot || shouldSnapshot(event, now, existing)) {
          const s = await takeSnapshot(event, deps);
          current = s;
          actions.push({
            eventId: event.id,
            action: "snapshot",
            positions: s.lines.length,
            leadMinutes: s.leadMinutes,
            runtimeMs: s.perf.runtimeMs,
            calls: s.perf.io.calls,
          });
        }
      }
    } catch (err) {
      actions.push({ eventId: event.id, action: "error", step: "snapshot", message: errMsg(err) });
    }
    try {
      if (deps.commit && (phase === "snapshot" || phase === "window" || current)) {
        let r: EnsureResult | null = null;
        if (event.releaseAt - now >= SEND_CUTOFF_MS) {
          // Always against the stored snapshot: a commitment confirmed for an
          // earlier one must not stop the latest from being committed.
          current ??= await deps.store.getJSON<EventSnapshot>(KEYS.snapshot(event.id));
          if (current) r = await ensureCommitted(current, deps.store, deps.commit, now);
        } else {
          // Too late to send; record how the last send ended (it may land in the final minutes).
          r = await settleCommitment(event.id, deps.store, deps.commit);
        }
        if (r?.acted) {
          const c = r.commitment;
          actions.push({ eventId: event.id, action: "commit", state: c.state, signature: c.signature, sha256: c.sha256, explorer: c.explorer });
          if (c.state === "failed" || c.state === "expired") actions.push({ eventId: event.id, action: "error", step: "commit", message: c.error ?? c.state });
          else if (c.state === "confirmed" && !landedBeforeRelease(c)) actions.push({ eventId: event.id, action: "error", step: "commit", message: "The commitment landed after the release; it proves nothing." });
        }
      }
    } catch (err) {
      actions.push({ eventId: event.id, action: "error", step: "commit", message: errMsg(err) });
    }
    try {
      if (phase === "settle") {
        // Check for the receipt first: an idle tick on an already
        // settled event then never downloads the ~350 KB snapshot again.
        const receipt = opts.forceReceipt ? null : await deps.store.getJSON<EventReceipt>(KEYS.receipt(event.id));
        const snap = receipt ? null : await deps.store.getJSON<EventSnapshot>(KEYS.snapshot(event.id));
        if (snap) {
          const r = await settleReceipt(snap, deps);
          settled = true;
          actions.push({
            eventId: event.id,
            action: "receipt",
            positions: r.summary.positions,
            touched: r.summary.touched,
            runtimeMs: r.perf.runtimeMs,
            calls: r.perf.io.calls,
          });
        }
      }
    } catch (err) {
      actions.push({ eventId: event.id, action: "error", step: "receipt", message: errMsg(err) });
    }
  }
  if (settled) {
    const t = await recomputeCalibration(deps.store, now);
    actions.push({ eventId: "*", action: "calibration", events: t.events.length, predictions: t.overall.n });
  }
  return actions;
}

function errMsg(err: unknown) {
  return err instanceof Error ? err.message : String(err);
}
