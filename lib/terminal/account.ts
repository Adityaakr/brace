/**
 * The signed-in trader's Phoenix account, live: positions with Phoenix's own
 * margin numbers, resting orders, triggers, equity and what can be withdrawn.
 *
 * One REST read of /v1/trader/state (0.5–14 KB) is the source of truth. The
 * anonymous `traderState` WebSocket channel only says "something changed":
 * its frames schedule a re-read (debounced, at most one per 1.5 s), so the
 * terminal never has to merge deltas and can never drift from Phoenix.
 */
import { parseTraderState } from "@/lib/phoenix/trader";
import type { MarketInfo } from "@/lib/phoenix/markets";
import type { RawTraderState } from "@/lib/phoenix/api";
import type { Account, Position } from "@/lib/types";
import { feed, type Feed } from "./feed";
import { PHOENIX_API } from "./market";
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

/**
 * A handle on one trader's account. Creating it has no side effects (safe in
 * render); `start()` reads the state and listens for changes until stopped.
 */
export function accountHandle(authority: string | null, specs: Map<string, MarketSpec>, f: () => Feed = feed): AccountHandle {
  const status = slice<AccountStatus>(authority ? { phase: "loading", authority } : { phase: "signed-out" });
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

      const schedule = (delay = DEBOUNCE_MS) => {
        if (stopped || timer) return;
        const wait = Math.max(delay, lastAt + MIN_GAP_MS - Date.now(), 0);
        timer = setTimeout(() => {
          timer = null;
          void read();
        }, wait);
      };

      const read = async () => {
        if (stopped) return;
        if (inflight) {
          again = true;
          return;
        }
        inflight = true;
        lastAt = Date.now();
        try {
          const r = await fetch(`${PHOENIX_API}/v1/trader/state/${authority}`, { cache: "no-store" });
          if (!r.ok) throw new Error(`Phoenix answered ${r.status}`);
          const raw = (await r.json()) as RawTraderState;
          if (!stopped) status.set({ phase: "ready", data: parseTerminalAccount(raw, specs) });
        } catch (e) {
          const cur = status.get();
          const last = cur.phase === "ready" ? cur.data : cur.phase === "error" ? cur.last : null;
          if (!stopped) {
            status.set({
              phase: "error",
              authority,
              message: e instanceof Error && /\d{3}/.test(e.message) ? e.message : "Could not reach Phoenix; retrying.",
              last,
            });
          }
        } finally {
          inflight = false;
          if (again) {
            again = false;
            schedule(0);
          }
          if (!stopped) {
            if (poll) clearTimeout(poll);
            poll = setTimeout(() => schedule(0), POLL_MS);
          }
        }
      };

      kick = () => schedule(0);
      void read();
      const off = f().subscribe({ channel: "traderState", authority, traderPdaIndex: 0 }, () => schedule());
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
