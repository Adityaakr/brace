/**
 * Phoenix trader state -> Brace Account/Position.
 *
 * One GET /v1/trader/state/{owner} returns every subaccount with Phoenix's own
 * margin numbers (effective collateral, maintenance margin per position, its
 * liquidation estimate). Subaccount 0 is the cross-margin account; 1+ are
 * isolated subaccounts holding one position each. Mark price is recovered as
 * |positionValue| / size, so a wallet costs one upstream call (markets are
 * cached separately).
 */
import { fetchJson, HttpError, type IoStats } from "@/lib/receipts/io";
import type { Account, Address } from "@/lib/types";
import { PHOENIX_API, type RawTraderState, type RawTraderView } from "./api";
import { memoByKey } from "./cache";
import { getMarkets } from "./markets";
import { parseTraderState } from "./parse";

// The parser lives in ./parse (no I/O, no market loader) so the browser can use it alone.
export { parseTraderState, type ParseOptions } from "./parse";

export interface AccountOptions {
  stats?: IoStats;
  /** Skip the owner-resolution fallback. */
  noResolve?: boolean;
}

async function fetchState(address: Address, stats?: IoStats): Promise<RawTraderState> {
  return fetchJson<RawTraderState>(`${PHOENIX_API}/v1/trader/state/${address}`, { stats, timeoutMs: 8_000, retries: 2, priority: "high" });
}

/** If `address` is a Phoenix trader account (PDA), return its owner wallet. */
export async function resolveOwner(address: Address, stats?: IoStats): Promise<Address | null> {
  try {
    const view = await fetchJson<RawTraderView>(`${PHOENIX_API}/v1/view/trader/${address}`, {
      stats,
      timeoutMs: 5_000,
      retries: 1,
    });
    if (view?.authority && view.authority !== address && view.state !== "uninitialized") return view.authority;
  } catch (err) {
    if (!(err instanceof HttpError)) throw err;
  }
  return null;
}

async function marksFor(symbols: string[], stats?: IoStats): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  await Promise.all(
    symbols.map(async (s) => {
      try {
        const r = await fetchJson<{ markPrice?: { price: number } }>(`${PHOENIX_API}/v1/market/${s}/mark-price`, {
          stats,
          timeoutMs: 5_000,
          retries: 1,
        });
        if (r.markPrice?.price) out[s] = r.markPrice.price;
      } catch {
        /* fall back to entry price */
      }
    }),
  );
  return out;
}

async function loadAccount(address: Address, opts: AccountOptions = {}): Promise<Account> {
  const [markets, first] = await Promise.all([getMarkets(opts.stats), fetchState(address, opts.stats)]);
  let raw = first;
  let resolvedFrom: Address | undefined;
  let account = parseTraderState(raw, markets);
  if (account.empty && !opts.noResolve) {
    const owner = await resolveOwner(address, opts.stats);
    if (owner) {
      raw = await fetchState(owner, opts.stats);
      resolvedFrom = address;
      account = parseTraderState(raw, markets);
    }
  }
  if (account.degraded?.length) {
    // Phoenix returned no margin block for some subaccount: re-price it
    // with live marks instead of entry prices (rare path, one call per symbol).
    const symbols = account.positions.filter((p) => account.degraded!.includes(p.subaccountIndex)).map((p) => p.symbol);
    const marks = await marksFor([...new Set(symbols)], opts.stats);
    account = parseTraderState(raw, markets, { marks });
  }
  return resolvedFrom ? { ...account, resolvedFrom } : account;
}

/** Per-wallet cache: 15 s, so reloads and concurrent renders share one call. */
export const ACCOUNT_TTL_MS = 15_000;
/** When Phoenix throttles or fails, serve a wallet loaded up to 5 min ago, flagged stale. */
export const ACCOUNT_MAX_STALE_MS = 5 * 60_000;

/** Timeouts, network errors, 408/425/429 and 5xx: worth retrying, so worth serving stale over. */
export function isTransient(err: unknown): boolean {
  if (!(err instanceof HttpError)) return !(err instanceof SyntaxError);
  return err.status === 408 || err.status === 425 || err.status === 429 || err.status >= 500;
}

const accounts = memoByKey((a) => loadAccount(a as Address), ACCOUNT_TTL_MS, 1000, Date.now, {
  staleOnError: isTransient,
  maxStaleMs: ACCOUNT_MAX_STALE_MS,
  markStale: (a) => ({ ...a, stale: true }),
});

/**
 * Load a wallet's Phoenix book. Accepts the owner wallet or a trader account
 * address. Cached for 15 s per instance unless `stats` is passed (cron runs
 * want fresh, accounted calls). If Phoenix is throttling, a copy loaded in the
 * last 5 minutes is returned with `stale: true` (its `fetchedAt` says when).
 */
export async function getAccount(address: Address, opts: AccountOptions = {}): Promise<Account> {
  if (opts.stats || opts.noResolve) return loadAccount(address, opts);
  return accounts.get(address);
}
