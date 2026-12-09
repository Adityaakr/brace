/**
 * Flight builder attribution, checked on chain.
 *
 * Setting BRACE_BUILDER_AUTHORITY (a public address) is the only switch:
 * once that address is registered as a Flight builder, every order Brace
 * builds is wrapped in Flight's proxy instruction, which tags it with the
 * builder and pays the builder its registered fee. Two things here make that
 * safe to flip on from an environment variable alone:
 *
 * - The builder must be live on chain. A Flight proxy for an unregistered or
 *   inactive builder fails, so before routing Brace reads the BuilderState
 *   account (one getAccountInfo, cached 10 minutes, 1 minute while missing)
 *   and checks it is active and that its fee-collector trader is the one the
 *   SDK derives from BRACE_BUILDER_PDA_INDEX / BRACE_BUILDER_SUBACCOUNT_INDEX.
 *   Anything else and orders go to Phoenix directly, exactly as with no
 *   builder set, and the reason is logged once.
 * - The fee is what the chain charges. Flight charges the builder's
 *   registered fee (capped at 10 bps by Flight's global state), so the cost
 *   Brace shows is that fee, not BRACE_BUILDER_FEE_BPS.
 */
import { flight, getPhoenixTraderSubaccountAddress } from "@ellipsis-labs/rise";
import type { TradeConfig } from "../config";
import type { RpcClient } from "./rpc";

export const PHOENIX_PROGRAM = "EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih";
/** Flight's global cap (GlobalState.maxFeeCapBps on mainnet, read Dec 10 2026). */
export const FLIGHT_MAX_FEE_BPS = 10;
const LIVE_TTL_MS = 10 * 60_000;
const MISSING_TTL_MS = 60_000;

export interface BuilderStatus {
  authority: string;
  /** Routed: registered, active and its fee collector matches. */
  live: boolean;
  feeBps: number;
  reason: string | null;
  /** The BuilderState account address, for the docs and the dashboard. */
  account: string;
  checkedAt: number;
}

const cache = new Map<string, { at: number; ttl: number; p: Promise<BuilderStatus> }>();
const warned = new Set<string>();

/** Decode and judge a BuilderState account read (base64 data, or null when it does not exist). */
export async function judgeBuilder(
  config: Pick<TradeConfig, "builderAuthority" | "builderPdaIndex" | "builderSubaccountIndex">,
  account: string,
  value: { owner: string; data: [string, string] } | null,
  now = Date.now(),
): Promise<BuilderStatus> {
  const authority = config.builderAuthority ?? "";
  const base = { authority, account, checkedAt: now };
  if (!value) return { ...base, live: false, feeBps: 0, reason: "not registered as a Flight builder" };
  if (value.owner !== flight.FLIGHT_PROGRAM_ADDRESS) return { ...base, live: false, feeBps: 0, reason: "builder account is not owned by Flight" };
  let state: ReturnType<ReturnType<typeof flight.getBuilderStateDecoder>["decode"]>;
  try {
    state = flight.getBuilderStateDecoder().decode(new Uint8Array(Buffer.from(value.data[0], "base64")));
  } catch {
    return { ...base, live: false, feeBps: 0, reason: "builder account could not be decoded" };
  }
  const feeBps = Math.min(FLIGHT_MAX_FEE_BPS, Math.max(0, Number(state.feeBps)));
  if (!state.isActive) return { ...base, live: false, feeBps, reason: "builder is registered but not active" };
  const want = await getPhoenixTraderSubaccountAddress({
    authority: authority as never,
    traderPdaIndex: config.builderPdaIndex,
    subaccountIndex: config.builderSubaccountIndex,
    phoenixProgramAddress: PHOENIX_PROGRAM as never,
  });
  if (state.traderKey !== want) {
    return { ...base, live: false, feeBps, reason: `fee collector ${state.traderKey} is not the trader BRACE_BUILDER_PDA_INDEX/SUBACCOUNT_INDEX derive (${want})` };
  }
  return { ...base, live: true, feeBps, reason: null };
}

/** The builder's on-chain status, cached. Null when no builder is configured. */
export function builderStatus(config: TradeConfig, rpc: RpcClient, now = Date.now()): Promise<BuilderStatus> | null {
  const authority = config.builderAuthority;
  if (!authority) return null;
  const key = `${authority}:${config.builderPdaIndex}:${config.builderSubaccountIndex}`;
  const hit = cache.get(key);
  if (hit && now - hit.at < hit.ttl) return hit.p;
  const p = (async () => {
    const account = await flight.getFlightBuilderStateAddress(authority as never, PHOENIX_PROGRAM as never);
    const r = await rpc.call<{ value: { owner: string; data: [string, string] } | null }>("getAccountInfo", [account, { encoding: "base64", commitment: "confirmed" }], undefined, {
      timeoutMs: 5_000,
      retries: 1,
    });
    return judgeBuilder(config, account, r.value, now);
  })();
  const entry = { at: now, ttl: LIVE_TTL_MS, p };
  cache.set(key, entry);
  p.then(
    (s) => {
      if (!s.live) {
        entry.ttl = MISSING_TTL_MS;
        if (!warned.has(key)) {
          warned.add(key);
          console.warn(`[flight] BRACE_BUILDER_AUTHORITY ${authority} is set but ${s.reason}: orders go to Phoenix directly`);
        }
      } else warned.delete(key);
    },
    () => cache.delete(key),
  );
  return p;
}

/**
 * The trade config with Flight as the chain has it: the builder kept (with
 * its registered fee) only when it is live; otherwise none, so orders are
 * built natively. An RPC failure also falls back to native orders.
 */
export async function effectiveTradeConfig(config: TradeConfig, rpc: RpcClient): Promise<TradeConfig> {
  const pending = builderStatus(config, rpc);
  if (!pending) return config;
  const s = await pending.catch((err: unknown) => {
    console.warn("[flight] could not read the builder account; building without Flight", err instanceof Error ? err.message : err);
    return null;
  });
  if (!s?.live) return { ...config, builderAuthority: null, builderFeeBps: 0 };
  return config.builderFeeBps === s.feeBps ? config : { ...config, builderFeeBps: s.feeBps };
}

/** Test hook. */
export function resetBuilderCache(): void {
  cache.clear();
  warned.clear();
}
