/**
 * The signed-in trader's Phoenix account, live: positions with Phoenix's own
 * margin numbers, resting orders, triggers, equity and what can be withdrawn.
 *
 * One REST read of /v1/trader/state (0.5–14 KB) is the source of truth. The
 * anonymous `traderState` WebSocket channel only says "something changed":
 * its frames schedule a re-read (debounced, at most one per 1.5 s), so the
 * terminal never has to merge deltas and can never drift from Phoenix.
 */
import { parseTraderState } from "@/lib/phoenix/parse";
import type { MarketInfo } from "@/lib/phoenix/markets";
import type { RawTraderState } from "@/lib/phoenix/api";
import type { Account, Position } from "@/lib/types";
import { feed, type Feed } from "./feed";
import { PHOENIX_API } from "@/lib/phoenix/api";
import { slice, type Slice } from "./store";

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
  /** Re-read now (after a confirmed transaction). */
  refresh(): void;
}

const MIN_GAP_MS = 1_500;
const DEBOUNCE_MS = 600;
const POLL_MS = 20_000;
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

export interface AccountHandleOptions {
  /** A snapshot the server already read: shown at once, and the first browser read waits for the poll. */
  seed?: TerminalAccount | null;
  /** Read at once even with a fresh seed (the seed lacks orders, triggers and funding). */
  readNow?: boolean;
  feed?: () => Feed;
}

/**
 * A handle on one trader's account. Creating it has no side effects (safe in
 * render); `start()` reads the state and listens for changes until stopped.
 */
export function accountHandle(authority: string | null, specs: Map<string, MarketSpec>, f: (() => Feed) | AccountHandleOptions = feed): AccountHandle {
  const opts: AccountHandleOptions = typeof f === "function" ? { feed: f } : f;
  const subscribeFeed = opts.feed ?? feed;
  const seed = opts.seed && authority && opts.seed.authority === authority ? opts.seed : null;
  const status = slice<AccountStatus>(seed ? { phase: "ready", data: seed } : authority ? { phase: "loading", authority } : { phase: "signed-out" });
  let kick: () => void = () => undefined;
  return {
    authority,
    status,
    refresh: () => kick(),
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
          const r = await fetch(`${PHOENIX_API}/v1/trader/state/${authority}`, { cache: "no-store" });
          if (!r.ok) throw new PhoenixHttpError(r.status, retryAfterMs(r.headers.get("retry-after")));
          const body = (await r.json()) as RawTraderState | { error?: string };
          // Phoenix's edge sometimes answers a throttle as 200 {"error":"rate_limited"}.
          if ("error" in body && body.error) throw new PhoenixHttpError(body.error === "rate_limited" ? 429 : 502, null);
          failures = 0;
          if (!stopped) status.set({ phase: "ready", data: parseTerminalAccount(body as RawTraderState, specs) });
        } catch (e) {
          failures++;
          const http = e instanceof PhoenixHttpError ? e : null;
          wait = nextDelay(failures, http?.retryAfterMs ?? null);
          const cur = status.get();
          const last = cur.phase === "ready" ? cur.data : cur.phase === "error" ? cur.last : null;
          if (!stopped) {
            status.set({ phase: "error", authority, message: phoenixMessage(http?.status ?? null), last });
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
      if (seed && !opts.readNow && Date.now() - seed.fetchedAt < POLL_MS) {
        lastAt = seed.fetchedAt;
        poll = setTimeout(() => schedule(0), Math.max(MIN_GAP_MS, POLL_MS - (Date.now() - seed.fetchedAt)));
      } else {
        void read();
      }
      const off = subscribeFeed().subscribe({ channel: "traderState", authority, traderPdaIndex: 0 }, () => schedule());
      return () => {
        stopped = true;
        kick = () => undefined;
        off();
        if (timer) clearTimeout(timer);
        if (poll) clearTimeout(poll);
      };
    },
  };
}
