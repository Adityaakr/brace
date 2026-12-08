/**
 * The signed-in trader's Phoenix account, live: positions with Phoenix's own
 * margin numbers, resting orders, triggers, equity and what can be withdrawn.
 *
 * One REST read of /v1/trader/state (0.5–14 KB) is the source of truth. The
 * anonymous `traderState` WebSocket channel only says "something changed":
 * its frames schedule a re-read (debounced, at most one per 1.5 s), so the
 * terminal never has to merge deltas and can never drift from Phoenix.
 */
import { isTraderState, parseTraderState } from "@/lib/phoenix/parse";
import type { MarketInfo } from "@/lib/phoenix/markets";
import type { RawTraderState } from "@/lib/phoenix/api";
import type { Account, Position } from "@/lib/types";
import { feed, type Feed } from "./feed";
import { PHOENIX_API } from "@/lib/phoenix/api";
import { slice, type Slice } from "./store";

export { isTraderState };

/** What the terminal needs per market to read trader state (sent once by the server). */
export interface MarketSpec {
  symbol: string;
  baseLotsDecimals: number;
  /** Quote lots per base lot per tick. */
  tickSize: number;
  tiers: MarketInfo["tiers"];
  maintenanceFactor: number;
  takerFee: number;
  makerFee: number;
  maxLeverage: number;
  isolatedOnly: boolean;
}

export type ActivityState = "missing" | "uninitialized" | "cold" | "active" | "reduceOnly" | "frozen" | "unknown";

export interface OpenOrder {
  key: string;
  symbol: string;
  subaccountIndex: number;
  orderSequenceNumber: string;
  priceInTicks: string;
  price: number;
  side: "buy" | "sell";
  size: number;
  initialSize: number;
  reduceOnly: boolean;
  /** "limit", "postOnly", or a trigger kind. */
  type: string;
  trigger: boolean;
}

export interface PositionTriggers {
  takeProfit: number | null;
  stopLoss: number | null;
}

export interface TerminalAccount {
  authority: string;
  state: ActivityState;
  /** Brace's parsed account (positions carry Phoenix's margin numbers). */
  account: Account;
  /** Cross margin: equity, free to trade, withdrawable. */
  equity: number;
  available: number;
  withdrawable: number;
  initialMargin: number;
  maintenanceMargin: number;
  unrealizedPnl: number;
  riskTier: string;
  orders: OpenOrder[];
  triggers: Record<string, PositionTriggers>;
  /** Settled funding per position (`symbol:subaccount`), USD; positive = received. */
  funding: Record<string, number>;
  fetchedAt: number;
  /** Built from the server's parsed snapshot: orders, triggers and funding are not read yet (the first browser read brings them). */
  partial?: boolean;
}

export type AccountStatus =
  | { phase: "signed-out" }
  | { phase: "loading"; authority: string }
  | { phase: "ready"; data: TerminalAccount }
  | { phase: "error"; authority: string; message: string; last: TerminalAccount | null };

const fixed = (x: unknown): number => {
  if (x === null || x === undefined) return 0;
  if (typeof x === "number") return x;
  if (typeof x === "string") return Number(x) || 0;
  const v = x as { ui?: string; value?: number; decimals?: number };
  if (v.ui !== undefined) return Number(v.ui) || 0;
  if (typeof v.value === "number" && typeof v.decimals === "number") return v.value / 10 ** v.decimals;
  return 0;
};

/** ticks → USD, the inverse of Phoenix's tick price (decimals >= 0 case covers every live market). */
export function ticksToUsd(ticks: number, spec: Pick<MarketSpec, "tickSize" | "baseLotsDecimals">): number {
  const d = spec.baseLotsDecimals;
  return d >= 0 ? (ticks * spec.tickSize * 10 ** d) / 1e6 : (ticks * spec.tickSize) / (10 ** -d * 1e6);
}

export function positionKeyOf(p: Pick<Position, "symbol" | "subaccountIndex">): string {
  return `${p.symbol}:${p.subaccountIndex}`;
}

interface RawSub {
  subaccountIndex: number;
  orders?: { symbol: string; orders: Record<string, unknown>[] }[];
  positions?: (Record<string, unknown> & { symbol: string })[];
  triggers?: (Record<string, unknown> & { symbol: string })[];
  margin?: Record<string, unknown>;
}

function triggerPrice(list: unknown, spec: MarketSpec | undefined): number | null {
  if (!spec || !Array.isArray(list) || !list.length) return null;
  const t = (list[0] as { trigger?: { triggerPriceTicks?: string } }).trigger;
  const ticks = Number(t?.triggerPriceTicks);
  return ticks > 0 ? ticksToUsd(ticks, spec) : null;
}

/** Parse one /v1/trader/state body. Pure. */
export function parseTerminalAccount(raw: RawTraderState, specs: Map<string, MarketSpec>, now = Date.now()): TerminalAccount {
  const markets = new Map<string, MarketInfo>();
  for (const s of specs.values()) {
    markets.set(s.symbol, {
      symbol: s.symbol,
      name: s.symbol,
      assetClass: "other",
      status: "active",
      tiers: s.tiers,
      maintenanceFactor: s.maintenanceFactor,
      takerFee: s.takerFee,
      makerFee: s.makerFee,
      isolatedOnly: s.isolatedOnly,
      baseLotsDecimals: s.baseLotsDecimals,
    });
  }
  const account = parseTraderState(raw, markets, { fetchedAt: now });
  const snap = (raw as unknown as { snapshot?: { capabilities?: { state?: string }; subaccounts?: RawSub[] } }).snapshot;
  const subs = snap?.subaccounts ?? [];
  const state: ActivityState = !subs.length ? "missing" : ((snap?.capabilities?.state as ActivityState | undefined) ?? "unknown");
  const cross = subs.find((s) => s.subaccountIndex === 0);
  const m = cross?.margin ?? {};
  const equity = fixed(m.effectiveCollateral);
  const initialMargin = fixed(m.initialMargin);

  const orders: OpenOrder[] = [];
  const triggers: Record<string, PositionTriggers> = {};
  const funding: Record<string, number> = {};
  for (const sub of subs) {
    for (const group of sub.orders ?? []) {
      const spec = specs.get(group.symbol);
      for (const o of group.orders ?? []) {
        const scale = 10 ** (spec?.baseLotsDecimals ?? 0);
        const remaining = o.sizeRemainingUnits !== undefined ? Number(o.sizeRemainingUnits) : Number(o.sizeRemainingLots) / scale;
        if (!(remaining > 0)) continue;
        const sideRaw = String(o.side).toLowerCase();
        const price = Number(o.priceUsd);
        orders.push({
          key: `${group.symbol}:${sub.subaccountIndex}:${String(o.orderSequenceNumber)}`,
          symbol: group.symbol,
          subaccountIndex: sub.subaccountIndex,
          orderSequenceNumber: String(o.orderSequenceNumber),
          priceInTicks: String(o.priceTicks),
          price: price > 0 ? price : spec ? ticksToUsd(Number(o.priceTicks), spec) : 0,
          side: sideRaw === "bid" || sideRaw === "buy" ? "buy" : "sell",
          size: remaining,
          initialSize: Number(o.initialSizeLots) / scale,
          reduceOnly: o.reduceOnly === true,
          type: String(o.orderType ?? "limit"),
          trigger: o.isConditionalOrder === true || o.isStopLoss === true,
        });
      }
    }
    for (const p of sub.positions ?? []) {
      const spec = specs.get(p.symbol);
      const tp = triggerPrice(p.conditionalTakeProfitTriggers, spec) ?? triggerPrice(p.takeProfitTriggers, spec);
      const sl = triggerPrice(p.conditionalStopLossTriggers, spec) ?? triggerPrice(p.stopLossTriggers, spec);
      if (tp !== null || sl !== null) triggers[`${p.symbol}:${sub.subaccountIndex}`] = { takeProfit: tp, stopLoss: sl };
      const paid = Number(p.accumulatedFundingQuoteLots);
      if (Number.isFinite(paid) && paid !== 0) funding[`${p.symbol}:${sub.subaccountIndex}`] = paid / 1e6;
    }
  }
  orders.sort((a, b) => a.symbol.localeCompare(b.symbol) || b.price - a.price);

  return {
    authority: raw.authority,
    state,
    account,
    equity,
    available: Math.max(0, equity - initialMargin),
    withdrawable: fixed(m.withdrawableQuoteCollateral),
    initialMargin,
    maintenanceMargin: fixed(m.maintenanceMargin),
    unrealizedPnl: fixed(m.unrealizedPnl),
    riskTier: String(m.riskTier ?? account.cross?.riskTier ?? "safe"),
    orders,
    triggers,
    funding,
    fetchedAt: now,
  };
}

export interface WalletBalance {
  usdc: number;
  sol: number;
}

/** USDC and SOL in the wallet itself (not on Phoenix), for the deposit dialog. */
export async function walletBalance(owner: string): Promise<WalletBalance | null> {
  try {
    const r = await fetch(`/api/trade/balance?owner=${encodeURIComponent(owner)}`, { cache: "no-store" });
    if (!r.ok) return null;
    const j = (await r.json()) as Partial<WalletBalance>;
    return typeof j.usdc === "number" && typeof j.sol === "number" ? { usdc: j.usdc, sol: j.sol } : null;
  } catch {
    return null;
  }
}

export interface AccountHandle {
  authority: string | null;
  status: Slice<AccountStatus>;
  /** Start reading and listening; returns the stop function. Idempotent per start. */
  start(): () => void;
  /** Re-read now (after a confirmed transaction). Waits out a throttle backoff. */
  refresh(): void;
  /** A trader's "Retry": read now even inside a backoff (still at most one read per 1.5 s). */
  retry(): void;
  /** Parse the last body again with the specs as they are now (after missing markets' specs arrived). */
  reparse(): void;
}

const MIN_GAP_MS = 1_500;
const DEBOUNCE_MS = 600;
const POLL_MS = 20_000;
/** A read that has not answered by now is abandoned, so one hung request can never freeze the account. */
export const READ_TIMEOUT_MS = 10_000;
/** Backoff after a throttled or failed read: 2 s, 4 s, 8 s … capped at the poll interval. */
const BACKOFF_MS = 2_000;

/** Phoenix read failed with an HTTP status; `retryAfterMs` from Retry-After when it sent one. */
export class PhoenixHttpError extends Error {
  constructor(
    readonly status: number,
    readonly retryAfterMs: number | null,
  ) {
    super(phoenixMessage(status));
    this.name = "PhoenixHttpError";
  }
}

/** Shown over a copy kept on this device while the first read is in flight. */
export const RESTORED_MESSAGE = "Refreshing from Phoenix…";
/** Shown when Phoenix did not answer the browser and Brace's server answered with an older copy. */
export const SERVER_COPY_MESSAGE = "Phoenix is not answering right now; this is the last copy Brace's server read. Retrying.";

/** What a trader should read for a failed account read (never a bare "429"). */
export function phoenixMessage(status: number | null): string {
  if (status === 429) return "Phoenix is rate-limiting reads right now; retrying shortly. Your positions are unaffected.";
  if (status !== null && status >= 500) return "Phoenix's API is having trouble; retrying. Your positions are unaffected.";
  if (status === 404) return "Phoenix has no account for this wallet.";
  return "Could not reach Phoenix; retrying.";
}

/** Retry-After in ms (seconds or an HTTP date), null when absent or unparsable. */
export function retryAfterMs(header: string | null, now = Date.now()): number | null {
  if (!header) return null;
  const s = Number(header);
  if (Number.isFinite(s)) return Math.max(0, s * 1000);
  const at = Date.parse(header);
  return Number.isFinite(at) ? Math.max(0, at - now) : null;
}

/** Delay before the next read after `failures` consecutive failures (honours Retry-After). */
export function nextDelay(failures: number, retryAfter: number | null): number {
  const exp = Math.min(POLL_MS, BACKOFF_MS * 2 ** Math.max(0, failures - 1));
  return Math.min(60_000, Math.max(exp, retryAfter ?? 0));
}

/** What a second source (Brace's server) answered: Phoenix's raw body, when it was read, and whether it is an older copy. */
export interface FallbackRead {
  state: RawTraderState;
  fetchedAt: number;
  stale: boolean;
}

export interface AccountHandleOptions {
  /** A snapshot the server already read: shown at once, and the first browser read waits for the poll. */
  seed?: TerminalAccount | null;
  /** Read at once even with a fresh seed (the seed lacks orders, triggers and funding). */
  readNow?: boolean;
  feed?: () => Feed;
  /**
   * The last good copy kept on this device, painted (marked as a saved copy)
   * when there is no seed, so a reload while Phoenix is slow or throttled
   * never shows an empty account. Called in start(), never in render.
   */
  restore?: () => TerminalAccount | null;
  /** Called with every good read, to keep that copy. */
  persist?: (a: TerminalAccount) => void;
  /**
   * A second source for the same raw trader state (Brace's server, another
   * IP), asked when the browser's own read fails: a blocked or throttled
   * browser still sees its positions. Null when it has nothing either.
   */
  fallback?: () => Promise<FallbackRead | null>;
}

/**
 * A handle on one trader's account. Creating it has no side effects (safe in
 * render); `start()` reads the state and listens for changes until stopped.
 *
 * Positions never silently disappear: a failed read keeps the last good
 * account on screen (status "error" with `last`), a hung read is abandoned
 * after READ_TIMEOUT_MS, an optional second source is asked before giving
 * up, and an optional saved copy paints while the first read is in flight.
 */
export function accountHandle(authority: string | null, specs: Map<string, MarketSpec>, f: (() => Feed) | AccountHandleOptions = feed): AccountHandle {
  const opts: AccountHandleOptions = typeof f === "function" ? { feed: f } : f;
  const subscribeFeed = opts.feed ?? feed;
  const seed = opts.seed && authority && opts.seed.authority === authority ? opts.seed : null;
  // A seed the server served from its stale cache is labelled as such from the first paint (server and browser agree).
  const first: AccountStatus = seed
    ? seed.account.stale
      ? { phase: "error", authority: seed.authority, message: RESTORED_MESSAGE, last: seed }
      : { phase: "ready", data: seed }
    : authority
      ? { phase: "loading", authority }
      : { phase: "signed-out" };
  const status = slice<AccountStatus>(first);
  let kick: () => void = () => undefined;
  let force: () => void = () => undefined;
  /** The last body parsed, so new specs can re-price it without another read. */
  let lastBody: { raw: RawTraderState; at: number; stale: boolean } | null = null;

  const lastGood = (): TerminalAccount | null => {
    const cur = status.get();
    return cur.phase === "ready" ? cur.data : cur.phase === "error" ? cur.last : null;
  };

  return {
    authority,
    status,
    refresh: () => kick(),
    retry: () => force(),
    reparse() {
      if (!lastBody || !authority) return;
      const data = parseTerminalAccount(lastBody.raw, specs, lastBody.at);
      const cur = status.get();
      status.set(cur.phase === "error" ? { ...cur, last: data } : { phase: "ready", data });
    },
    start() {
      if (!authority) return () => undefined;
      let stopped = false;
      let lastAt = 0;
      let timer: ReturnType<typeof setTimeout> | null = null;
      let poll: ReturnType<typeof setTimeout> | null = null;
      let inflight = false;
      let again = false;
      let failures = 0;
      let wait: number | null = null;

      const schedule = (delay = DEBOUNCE_MS) => {
        if (stopped || timer) return;
        // After a throttled read, nothing (not even a WebSocket nudge) reads before the backoff ends.
        const until = wait !== null ? lastAt + wait : lastAt + MIN_GAP_MS;
        const ms = Math.max(delay, until - Date.now(), 0);
        timer = setTimeout(() => {
          timer = null;
          void read();
        }, ms);
      };

      /** The browser's own read of Phoenix, abandoned after READ_TIMEOUT_MS. */
      const direct = async (): Promise<RawTraderState> => {
        const ac = new AbortController();
        const t = setTimeout(() => ac.abort(), READ_TIMEOUT_MS);
        try {
          const r = await fetch(`${PHOENIX_API}/v1/trader/state/${authority}`, { cache: "no-store", signal: ac.signal });
          if (!r.ok) throw new PhoenixHttpError(r.status, retryAfterMs(r.headers.get("retry-after")));
          const body = (await r.json()) as RawTraderState | { error?: string };
          // Phoenix's edge sometimes answers a throttle as 200 {"error":"rate_limited"}.
          if ("error" in body && body.error) throw new PhoenixHttpError(body.error === "rate_limited" ? 429 : 502, null);
          if (!isTraderState(body, authority)) throw new PhoenixHttpError(502, null);
          return body;
        } finally {
          clearTimeout(t);
        }
      };

      const accept = (raw: RawTraderState, at: number, stale: boolean) => {
        lastBody = { raw, at, stale };
        const data = parseTerminalAccount(raw, specs, at);
        if (stale) {
          status.set({ phase: "error", authority, message: SERVER_COPY_MESSAGE, last: data });
        } else {
          status.set({ phase: "ready", data });
          opts.persist?.(data);
        }
      };

      const read = async () => {
        if (stopped) return;
        if (inflight) {
          again = true;
          return;
        }
        inflight = true;
        lastAt = Date.now();
        wait = null;
        try {
          const body = await direct();
          failures = 0;
          if (!stopped) accept(body, Date.now(), false);
        } catch (e) {
          failures++;
          const http = e instanceof PhoenixHttpError ? e : null;
          wait = nextDelay(failures, http?.retryAfterMs ?? null);
          // Before saying Phoenix failed, ask the second source (it reads from another IP).
          const alt = opts.fallback && !stopped ? await opts.fallback().catch(() => null) : null;
          if (!stopped && alt && isTraderState(alt.state, authority) && (!lastBody || alt.fetchedAt >= lastBody.at)) {
            accept(alt.state, alt.fetchedAt, alt.stale);
            // A fresh answer from the server: the account is current, keep polling at the normal pace.
            if (!alt.stale) wait = Math.max(MIN_GAP_MS, Math.min(wait, POLL_MS));
          } else if (!stopped) {
            status.set({ phase: "error", authority, message: phoenixMessage(http?.status ?? null), last: lastGood() });
          }
        } finally {
          inflight = false;
          if (again && wait === null) {
            again = false;
            schedule(0);
          }
          if (!stopped) {
            if (poll) clearTimeout(poll);
            const next = wait ?? POLL_MS;
            poll = setTimeout(() => schedule(0), next);
          }
        }
      };

      kick = () => schedule(0);
      force = () => {
        if (stopped) return;
        wait = null;
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        schedule(0);
      };
      // No seed: paint the copy kept on this device while the first read is in flight.
      if (status.get().phase === "loading" && opts.restore) {
        const saved = opts.restore();
        if (saved && saved.authority === authority) status.set({ phase: "error", authority, message: RESTORED_MESSAGE, last: saved });
      }
      if (seed && !seed.account.stale && !opts.readNow && Date.now() - seed.fetchedAt < POLL_MS) {
        lastAt = seed.fetchedAt;
        poll = setTimeout(() => schedule(0), Math.max(MIN_GAP_MS, POLL_MS - (Date.now() - seed.fetchedAt)));
      } else {
        void read();
      }
      const off = subscribeFeed().subscribe({ channel: "traderState", authority, traderPdaIndex: 0 }, () => schedule());
      return () => {
        stopped = true;
        kick = () => undefined;
        force = () => undefined;
        off();
        if (timer) clearTimeout(timer);
        if (poll) clearTimeout(poll);
      };
    },
  };
}
