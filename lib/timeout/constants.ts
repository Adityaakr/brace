/** Addresses, seeds and codes shared with `programs/timeout`. */
import type { Address } from "@/lib/types";

/** The Brace Timeout program (`programs/timeout`, declare_id!). */
export const TIMEOUT_PROGRAM_ID: Address = "tmoX8b9HAnmzmJo936Khr4JMJ2QQFkeKBFgbVifDG82";

/** Phoenix Eternal perps, mainnet. */
export const PHOENIX_PROGRAM_ID: Address = "EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih";
export const PHOENIX_LOG_AUTHORITY: Address = "GdxfTLSsdSY37G6fZoYtdGDSfgFnbT2EmRpuePZxWShS";
export const PHOENIX_GLOBAL_CONFIG: Address = "2zskx2iyCvb6Stg7RBZkt1f6MrF4dpYtMG3yMvKwqtUZ";
export const SYSTEM_PROGRAM_ID: Address = "11111111111111111111111111111111";
export const SYSVAR_RECENT_BLOCKHASHES: Address = "SysvarRecentB1ockHashes11111111111111111111";
export const SYSVAR_RENT: Address = "SysvarRent111111111111111111111111111111111";

/** Phoenix permission bit that lets a delegate trade (not withdraw). */
export const POSITION_AUTHORITY_PERMISSION = 1n << 13n;
/** Signer actions granted per play: one cut, one restore. */
export const SIGNER_ACTIONS_PER_PLAY = 2n;

/**
 * Compute-unit limits per transaction, from the mainnet-binary fork test
 * (arm tx 24.9k with a bump-255 permission PDA, cut 61.6k, restore 58.4k)
 * with headroom. Arm keeps extra room for ids not chosen by `newPlayIdFor`:
 * Phoenix searches the permission bump on-chain at ~1.5k CU per miss.
 * Setting limits explicitly cuts the priority fee versus the 200k default.
 */
export const COMPUTE_UNIT_LIMITS = { arm: 60_000, cut: 100_000, restore: 100_000, close: 10_000, cancel: 20_000 } as const;

export const PLAY_SEED = "play";
export const DELEGATE_SEED = "delegate";
export const PERMISSION_SEED = "permission";

export const PLAY_ACCOUNT_LEN = 320;
export const PLAY_DISCRIMINATOR = "brcplay1";

/** Lamports per byte-year × 2 years, Solana's rent-exemption rule. */
export function rentExemptLamports(dataLen: number): bigint {
  return BigInt(128 + dataLen) * 3480n * 2n;
}
/** Phoenix permission account size (168 bytes). */
export const PERMISSION_ACCOUNT_LEN = 168;

/** Program bounds, mirrored from `policy.rs`. */
export const LIMITS = {
  maxWindowSecs: 24 * 60 * 60,
  maxLeadSecs: 60 * 60,
  maxAttestedLeadSecs: 24 * 60 * 60,
  minRestoreGraceSecs: 60,
  maxRestoreGraceSecs: 6 * 60 * 60,
} as const;

export const Trigger = { Clock: 0, Odds: 1, Outcome: 2 } as const;
export type Trigger = (typeof Trigger)[keyof typeof Trigger];

export const PlayStatus = { Armed: 1, Cut: 2, Restored: 3 } as const;
export type PlayStatus = (typeof PlayStatus)[keyof typeof PlayStatus];

export const Tag = { Arm: 0, Cut: 1, Restore: 2, Cancel: 3, Close: 4, Guard: 5 } as const;

export const EventTag = { Armed: 1, Cut: 2, Restored: 3, Closed: 4 } as const;

/** Custom error codes from `error.rs`, with copy the UI can show. */
export const TIMEOUT_ERRORS: Record<number, { name: string; message: string }> = {
  6000: { name: "InvalidInstruction", message: "The instruction was malformed." },
  6001: { name: "InvalidWindow", message: "The event window is empty, longer than a day, or already over." },
  6002: { name: "InvalidGrace", message: "The lead or restore grace is outside the allowed range." },
  6003: { name: "InvalidSize", message: "The cut size must be positive, within the position, and at least the restore size." },
  6004: { name: "MissingPriceLimit", message: "Each leg needs a worst-price bound." },
  6005: { name: "UnsupportedTrigger", message: "Unknown trigger." },
  6006: { name: "NoPosition", message: "There is no open position on this market." },
  6007: { name: "TooEarly", message: "Too early: the trigger time has not arrived." },
  6008: { name: "TooLate", message: "Too late: the window has passed." },
  6009: { name: "WrongStatus", message: "This leg already ran or the play is in another state." },
  6010: { name: "PositionChanged", message: "The position closed or flipped since arming; Brace will not act on it." },
  6011: { name: "NoFill", message: "Nothing filled inside the price bound." },
  6012: { name: "AccountMismatch", message: "An account does not match the play." },
  6013: { name: "WrongAuthority", message: "This play or Phoenix account belongs to another wallet." },
  6014: { name: "Overflow", message: "Arithmetic overflow." },
  6015: { name: "NotClosable", message: "The play is still live." },
  6016: { name: "RestoreBoundExceeded", message: "Restoring would take the position past its size before the cut." },
  6017: { name: "GuardClock", message: "Guard: outside the allowed time." },
  6018: { name: "GuardPosition", message: "Guard: the position is not what the order was signed for." },
  6019: { name: "InsufficientTip", message: "The play cannot cover the keeper tip." },
  6020: { name: "MissingAttester", message: "This leg needs the attester's signature." },
};

/** Map a `Custom(n)` program error to its entry, if it is one of ours. */
export function timeoutError(code: number): { code: number; name: string; message: string } | null {
  const e = TIMEOUT_ERRORS[code];
  return e ? { code, ...e } : null;
}
