/** Decode play accounts and the program's `sol_log_data` events. */
import type { Address, Side } from "@/lib/types";
import { Reader, base58Encode, base64Decode } from "./bytes";
import { EventTag, PLAY_ACCOUNT_LEN, PLAY_DISCRIMINATOR, PlayStatus, TIMEOUT_PROGRAM_ID, type Trigger } from "./constants";

export interface PlayAccount {
  version: number;
  bump: number;
  delegateBump: number;
  status: PlayStatus;
  side: Side;
  trigger: Trigger;
  flags: number;
  assetId: number;
  leadSecs: number;
  owner: Address;
  traderAccount: Address;
  orderbook: Address;
  playId: bigint;
  positionAtArm: bigint;
  cutBaseLots: bigint;
  restoreBaseLots: bigint;
  windowStart: bigint;
  windowEnd: bigint;
  restoreDeadline: bigint;
  cutLimitTicks: bigint;
  restoreLimitTicks: bigint;
  tipPerLegLamports: bigint;
  positionBeforeCut: bigint;
  removedBaseLots: bigint;
  restoredBaseLots: bigint;
  cutTs: bigint;
  restoreTs: bigint;
  cutSlot: bigint;
  restoreSlot: bigint;
  /** null when no leg is attested. */
  attester: Address | null;
}

const DISC = new TextEncoder().encode(PLAY_DISCRIMINATOR);
const ZERO_KEY = base58Encode(new Uint8Array(32));

/** Decode a play account; null when the bytes are not a Brace play. */
export function decodePlay(data: Uint8Array): PlayAccount | null {
  if (data.length < PLAY_ACCOUNT_LEN) return null;
  for (let i = 0; i < 8; i++) if (data[i] !== DISC[i]) return null;
  const r = new Reader(data).skip(8);
  const version = r.u8();
  const bump = r.u8();
  const delegateBump = r.u8();
  const status = r.u8() as PlayStatus;
  const side: Side = r.u8() === 0 ? "long" : "short";
  const trigger = r.u8() as Trigger;
  const flags = r.u8();
  r.skip(1);
  const play: PlayAccount = {
    version,
    bump,
    delegateBump,
    status,
    side,
    trigger,
    flags,
    assetId: r.u32(),
    leadSecs: r.u32(),
    owner: r.pubkey(),
    traderAccount: r.pubkey(),
    orderbook: r.pubkey(),
    playId: r.u64(),
    positionAtArm: r.i64(),
    cutBaseLots: r.u64(),
    restoreBaseLots: r.u64(),
    windowStart: r.i64(),
    windowEnd: r.i64(),
    restoreDeadline: r.i64(),
    cutLimitTicks: r.u64(),
    restoreLimitTicks: r.u64(),
    tipPerLegLamports: r.u64(),
    positionBeforeCut: r.i64(),
    removedBaseLots: r.u64(),
    restoredBaseLots: r.u64(),
    cutTs: r.i64(),
    restoreTs: r.i64(),
    cutSlot: r.u64(),
    restoreSlot: r.u64(),
    attester: null,
  };
  const attester = r.pubkey();
  play.attester = attester === ZERO_KEY ? null : attester;
  return play;
}

/** What a play is waiting for, as of `nowSecs`. Drives keepers and the UI. */
export type PlayPhase =
  | { phase: "waiting-cut"; opensAt: bigint }
  | { phase: "cut-due"; closesAt: bigint }
  | { phase: "waiting-restore"; opensAt: bigint }
  | { phase: "restore-due"; closesAt: bigint }
  | { phase: "done" }
  | { phase: "expired"; reason: "cut-missed" | "restore-missed" };

export function playPhase(play: PlayAccount, nowSecs: bigint): PlayPhase {
  switch (play.status) {
    case PlayStatus.Armed: {
      const opensAt = play.windowStart - BigInt(play.leadSecs);
      if (nowSecs < opensAt) return { phase: "waiting-cut", opensAt };
      if (nowSecs < play.windowEnd) return { phase: "cut-due", closesAt: play.windowEnd };
      return { phase: "expired", reason: "cut-missed" };
    }
    case PlayStatus.Cut:
      if (nowSecs < play.windowEnd) return { phase: "waiting-restore", opensAt: play.windowEnd };
      if (nowSecs <= play.restoreDeadline) return { phase: "restore-due", closesAt: play.restoreDeadline };
      return { phase: "expired", reason: "restore-missed" };
    default:
      return { phase: "done" };
  }
}

export type TimeoutEvent =
  | { kind: "armed"; play: Address; positionAtArm: bigint; restoreDeadline: bigint }
  | { kind: "cut" | "restored"; play: Address; before: bigint; after: bigint; priceLimitTicks: bigint; ts: bigint }
  | { kind: "closed"; play: Address };

/**
 * Parse Timeout events from transaction log lines. Only `Program data:` lines
 * emitted while our program is the innermost frame are read.
 */
export function parseTimeoutEvents(logs: readonly string[]): TimeoutEvent[] {
  const events: TimeoutEvent[] = [];
  const stack: string[] = [];
  for (const line of logs) {
    const invoke = /^Program (\w+) invoke/.exec(line);
    if (invoke) {
      stack.push(invoke[1]);
      continue;
    }
    if (/^Program \w+ (success|failed)/.test(line)) {
      stack.pop();
      continue;
    }
    if (!line.startsWith("Program data: ") || stack[stack.length - 1] !== TIMEOUT_PROGRAM_ID) continue;
    const fields = line.slice("Program data: ".length).split(" ").map(base64Decode);
    const tag = fields[0]?.[0];
    const play = fields[1] && fields[1].length === 32 ? base58Encode(fields[1]) : null;
    if (!play) continue;
    const i64 = (b: Uint8Array | undefined) => (b && b.length === 8 ? new Reader(b).i64() : 0n);
    const u64 = (b: Uint8Array | undefined) => (b && b.length === 8 ? new Reader(b).u64() : 0n);
    if (tag === EventTag.Armed) {
      events.push({ kind: "armed", play, positionAtArm: i64(fields[2]), restoreDeadline: i64(fields[3]) });
    } else if (tag === EventTag.Cut || tag === EventTag.Restored) {
      events.push({
        kind: tag === EventTag.Cut ? "cut" : "restored",
        play,
        before: i64(fields[2]),
        after: i64(fields[3]),
        priceLimitTicks: u64(fields[4]),
        ts: i64(fields[5]),
      });
    } else if (tag === EventTag.Closed) {
      events.push({ kind: "closed", play });
    }
  }
  return events;
}
