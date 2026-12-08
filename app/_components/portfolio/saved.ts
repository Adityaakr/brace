/**
 * The last good read of a wallet's Phoenix account, kept in this browser so a
 * reload while Phoenix is slow, throttled or down paints the positions at
 * once (labelled with when they were read) instead of an empty account.
 *
 * Public data only (a Phoenix account is on chain), at most four wallets,
 * nothing older than a week. Every read is validated: a copy that does not
 * look like an account for this owner is dropped, never shown.
 */
import type { TerminalAccount } from "@/lib/terminal/account";

const PREFIX = "brace.portfolio.v1:";
const INDEX = "brace.portfolio.v1.index";
export const SAVED_MAX_AGE_MS = 7 * 86_400_000;
const MAX_WALLETS = 4;

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function store(): Store | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null; // storage blocked (private mode, sandboxed frame)
  }
}

function index(s: Store): string[] {
  try {
    const v = JSON.parse(s.getItem(INDEX) ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** Keep this read as the wallet's last good copy (most recent wallets first, four at most). */
export function saveAccount(a: TerminalAccount, s: Store | null = store()): void {
  if (!s) return;
  try {
    s.setItem(PREFIX + a.authority, JSON.stringify(a));
    const keep = [a.authority, ...index(s).filter((x) => x !== a.authority)];
    for (const old of keep.slice(MAX_WALLETS)) s.removeItem(PREFIX + old);
    s.setItem(INDEX, JSON.stringify(keep.slice(0, MAX_WALLETS)));
  } catch {
    /* quota or blocked storage: the live read still works */
  }
}

/** The wallet's last good copy, or null when there is none, it is too old, or it does not parse as this owner's account. */
export function loadAccount(owner: string, now = Date.now(), s: Store | null = store()): TerminalAccount | null {
  if (!s) return null;
  try {
    const raw = s.getItem(PREFIX + owner);
    if (!raw) return null;
    const a = JSON.parse(raw) as TerminalAccount;
    const ok =
      a &&
      a.authority === owner &&
      typeof a.fetchedAt === "number" &&
      now - a.fetchedAt <= SAVED_MAX_AGE_MS &&
      a.account?.authority === owner &&
      Array.isArray(a.account.positions) &&
      Array.isArray(a.orders) &&
      a.account.positions.every((p) => p && typeof p.symbol === "string" && typeof p.notional === "number" && typeof p.subaccountIndex === "number");
    if (!ok) {
      s.removeItem(PREFIX + owner);
      return null;
    }
    // JSON has no Infinity: a position with no equity behind it was saved with leverage null.
    for (const p of a.account.positions) if (typeof p.leverage !== "number") p.leverage = Infinity;
    return a;
  } catch {
    return null;
  }
}
