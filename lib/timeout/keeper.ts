/**
 * Keeper planning: which plays need a crank now, which can be closed, and when
 * to wake up next. Pure: the server runner (`server/keeper.ts`) does the I/O.
 *
 * Anyone can run a keeper. The program enforces every bound (window, size,
 * price, restore cap), so a keeper decides only *when* and pays the fee,
 * and is repaid by the play's per-leg tip.
 */
import type { Address } from "@/lib/types";
import { playPhase, type PlayAccount } from "./account";
import { PlayStatus } from "./constants";

/** Flags from `state.rs`. */
export const FLAG_CUT_NEEDS_ATTESTER = 1;
export const FLAG_RESTORE_NEEDS_ATTESTER = 2;

export type KeeperAction =
  | { kind: "cut" | "restore"; play: Address; account: PlayAccount; deadline: bigint; attester: Address | null }
  | { kind: "close"; play: Address; account: PlayAccount };

export interface KeeperPlan {
  actions: KeeperAction[];
  /** Legs that are due but wait on an attester signature this keeper lacks. */
  awaitingAttester: Address[];
  /** Unix seconds of the next leg opening, or null when nothing is pending. */
  nextWakeSecs: bigint | null;
}

export interface PlanOptions {
  /**
   * Attester keys this keeper can sign for. A leg planned with one is only a
   * candidate: `runKeeperRound` signs it only if its attestation policy
   * approves (`approveAttested`).
   */
  attesters?: ReadonlySet<Address>;
  /** Close finished and expired plays (refunds rent to owners). Default true. */
  closeFinished?: boolean;
}

/**
 * Plan one keeper round. Due legs come first, most urgent deadline first, so
 * a keeper with a small budget spends it where a miss costs the most.
 */
export function planKeeperRound(
  plays: readonly { address: Address; account: PlayAccount }[],
  nowSecs: bigint,
  opts: PlanOptions = {},
): KeeperPlan {
  const attesters = opts.attesters ?? new Set<Address>();
  const closeFinished = opts.closeFinished ?? true;
  const legs: Extract<KeeperAction, { kind: "cut" | "restore" }>[] = [];
  const closes: KeeperAction[] = [];
  const awaitingAttester: Address[] = [];
  let nextWake: bigint | null = null;
  const wake = (t: bigint) => {
    if (nextWake === null || t < nextWake) nextWake = t;
  };

  for (const { address, account } of plays) {
    const phase = playPhase(account, nowSecs);
    switch (phase.phase) {
      case "waiting-cut":
      case "waiting-restore":
        wake(phase.opensAt);
        break;
      case "cut-due":
      case "restore-due": {
        const kind = phase.phase === "cut-due" ? "cut" : "restore";
        const flag = kind === "cut" ? FLAG_CUT_NEEDS_ATTESTER : FLAG_RESTORE_NEEDS_ATTESTER;
        const needs = (account.flags & flag) !== 0;
        if (needs && !(account.attester && attesters.has(account.attester))) {
          awaitingAttester.push(address);
          break;
        }
        legs.push({ kind, play: address, account, deadline: phase.closesAt, attester: needs ? account.attester : null });
        break;
      }
      case "done":
      case "expired":
        if (closeFinished) closes.push({ kind: "close", play: address, account });
        break;
    }
  }
  legs.sort((a, b) => (a.deadline < b.deadline ? -1 : a.deadline > b.deadline ? 1 : 0));
  return { actions: [...legs, ...closes], awaitingAttester, nextWakeSecs: nextWake };
}

/** True once a play can never act again (what `close` accepts). */
export function isClosable(account: PlayAccount, nowSecs: bigint): boolean {
  if (account.status === PlayStatus.Restored) return true;
  const p = playPhase(account, nowSecs);
  return p.phase === "expired";
}
