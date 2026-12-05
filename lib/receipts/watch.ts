/**
 * The receipts loop's watchdog. The tick does the work; this checks that the
 * work happened in time, per release:
 *
 *   snapshot   frozen quotes stored            due T-55 min
 *   commit     their hash confirmed on Solana   due T-20 min (only with a commit key)
 *   receipt    settled against the real path    due window end + 20 min
 *
 * A step past its due time and not done is "late" and raises one ops alert
 * (lib/receipts/ops.ts). A commitment still missing at the release can never
 * be made (it would prove nothing) and reads "missed".
 */
import type { EventDef } from "@/lib/types";

import { type Commitment, landedBeforeRelease } from "./commit";
import type { EventReceipt, EventSnapshot } from "./model";
import { windowFor } from "./snapshot";
import { KEYS, type Store } from "./store";

const MIN = 60_000;
export const SNAPSHOT_DUE_MIN = 55;
export const COMMIT_DUE_MIN = 20;
export const RECEIPT_GRACE_MIN = 20;

export type StepName = "snapshot" | "commit" | "receipt";
export type StepState = "ok" | "waiting" | "late" | "missed" | "skipped";

export interface StepCheck {
  step: StepName;
  due: number;
  state: StepState;
  detail: string;
}

export interface EventCheck {
  eventId: string;
  title: string;
  releaseAt: number;
  steps: StepCheck[];
}

export function dueTimes(event: EventDef): Record<StepName, number> {
  const w = windowFor(event);
  return {
    snapshot: event.releaseAt - SNAPSHOT_DUE_MIN * MIN,
    commit: event.releaseAt - COMMIT_DUE_MIN * MIN,
    receipt: w.end + RECEIPT_GRACE_MIN * MIN,
  };
}

const ago = (ms: number) => `${Math.round(ms / MIN)} min`;

/** Pure: the state of each step from what the store holds. */
export function judge(
  event: EventDef,
  now: number,
  held: { snapshot: Pick<EventSnapshot, "takenAt" | "leadMinutes" | "lines"> | null; commitment: Commitment | null; receipt: Pick<EventReceipt, "settledAt"> | null },
  opts: { commitConfigured: boolean },
): StepCheck[] {
  const due = dueTimes(event);
  const { snapshot: snap, commitment: k, receipt } = held;
  const steps: StepCheck[] = [];

  steps.push(
    snap
      ? {
          step: "snapshot",
          due: due.snapshot,
          state: "ok",
          detail: `${snap.lines.length} quotes frozen ${snap.leadMinutes} min before the release${snap.leadMinutes > 75 ? " (early: no tick refreshed it nearer T-60)" : ""}`,
        }
      : now < due.snapshot
        ? { step: "snapshot", due: due.snapshot, state: "waiting", detail: `due in ${ago(due.snapshot - now)}` }
        : { step: "snapshot", due: due.snapshot, state: now < windowFor(event).start ? "late" : "missed", detail: "no snapshot stored" },
  );

  if (!opts.commitConfigured) steps.push({ step: "commit", due: due.commit, state: "skipped", detail: "no BRACE_COMMIT_SECRET_KEY on this deployment" });
  else {
    const current = k && snap && k.takenAt === snap.takenAt;
    const ok = current && landedBeforeRelease(k);
    const landedLate = current && k.state === "confirmed" && !ok;
    steps.push(
      ok
        ? { step: "commit", due: due.commit, state: "ok", detail: `landed ${ago(event.releaseAt - (k.blockTime ?? k.confirmedAt ?? k.sentAt))} before the release · ${k.signature}` }
        : landedLate || now >= event.releaseAt
          ? {
              step: "commit",
              due: due.commit,
              state: "missed",
              detail: landedLate ? `landed after the release · ${k.signature}` : k ? `last attempt ${k.state}${k.error ? `: ${k.error}` : ""}` : "never sent",
            }
          : now < due.commit
            ? { step: "commit", due: due.commit, state: "waiting", detail: k ? `${k.state}${current ? "" : " (for an earlier snapshot)"}` : `due in ${ago(due.commit - now)}` }
            : { step: "commit", due: due.commit, state: "late", detail: k ? `${k.state}${k.error ? `: ${k.error}` : ""}${current ? "" : " (for an earlier snapshot)"}` : "never sent" },
    );
  }

  steps.push(
    receipt
      ? { step: "receipt", due: due.receipt, state: "ok", detail: receipt.settledAt ? `settled ${new Date(receipt.settledAt).toISOString()}` : "settled" }
      : now < due.receipt
        ? { step: "receipt", due: due.receipt, state: "waiting", detail: `due in ${ago(due.receipt - now)}` }
        : { step: "receipt", due: due.receipt, state: snap ? "late" : "skipped", detail: snap ? "window closed, no receipt stored" : "no snapshot to settle" },
  );
  return steps;
}

/** Events worth watching at `now`: snapshot span open through a day after the window. */
export function watched(events: EventDef[], now: number): EventDef[] {
  return events.filter((e) => now >= e.releaseAt - 3 * 60 * MIN && now <= windowFor(e).end + 24 * 60 * MIN);
}

export async function checkEvent(event: EventDef, store: Store, now: number, opts: { commitConfigured: boolean }): Promise<EventCheck> {
  // The watch runs only around releases, so reading the ~350 KB snapshot each time is fine.
  const [receipt, commitment, snapshot] = await Promise.all([
    store.getJSON<EventReceipt>(KEYS.receipt(event.id)),
    store.getJSON<Commitment>(KEYS.commitment(event.id)),
    store.getJSON<EventSnapshot>(KEYS.snapshot(event.id)),
  ]);
  return { eventId: event.id, title: event.title, releaseAt: event.releaseAt, steps: judge(event, now, { snapshot, commitment, receipt }, opts) };
}

export const failing = (c: EventCheck) => c.steps.filter((s) => s.state === "late" || s.state === "missed");
