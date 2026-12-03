/**
 * Pure parsers from each venue's account payload to VenuePosition[]. No IO:
 * tested against recorded payloads in __fixtures__.
 *
 * Endpoints and field meanings (research report section 4, venue docs):
 *  - Jupiter Perps  GET perps-api.jup.ag/v1/positions?walletAddress=  — one
 *    isolated position per custody; size is USD; every price is a USD string.
 *  - Pacifica       GET api.pacifica.fi/api/v1/positions?account= (+ /account
 *    for equity, /info/prices for marks). side "bid" = long, "ask" = short;
 *    amount is base units; a negative liquidation_price means none.
 *  - BULK           POST mainnet-api1.bulk.trade/api/v1/account
 *    {type:"fullAccount",user}. size is signed base units, price is the entry,
 *    fairPrice the mark; iso marks per-instrument isolated rows. 404 = no account.
 *  - Bullet         GET tradingapi.bullet.xyz/fapi/v3/account?address=
 *    (Binance FAPI shape, OpenAPI at /docs/rest/openapi.json). positionAmt is
 *    signed; `leverage` is the user's max setting (e.g. 1000), not effective
 *    leverage; liquidationPrice "0" is reported for cross longs the account can
 *    carry, which is not proof of safety. 404 = no account.
 */
import { baseSymbol, num, type VenuePosition } from "./types";

/** Jupiter Perps custody mints → asset. */
export const JUPITER_MARKETS: Record<string, string> = {
  So11111111111111111111111111111111111111112: "SOL",
  "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs": "ETH",
  "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh": "BTC",
};

const pos = (p: Omit<VenuePosition, "id">, account: string, suffix = ""): VenuePosition => ({
  id: `${p.venue}:${account}:${p.venueSymbol}${suffix}`,
  ...p,
});

function shape(raw: unknown, what: string): Record<string, unknown> {
  if (!raw || typeof raw !== "object") throw new Error(`${what}: expected an object`);
  return raw as Record<string, unknown>;
}

// ---------------------------------------------------------------- Jupiter Perps

export function parseJupiterPerps(raw: unknown, wallet: string): { positions: VenuePosition[]; equityUsd: number | null } {
  const list = shape(raw, "jupiter perps").dataList;
  if (!Array.isArray(list)) throw new Error("jupiter perps: dataList missing");
  const positions = list.map((r: Record<string, unknown>) => {
    const sizeUsd = num(r.size);
    const mark = num(r.markPrice);
    const liq = num(r.liquidationPrice);
    const mint = String(r.marketMint);
    return pos(
      {
        venue: "jupiter-perps",
        symbol: JUPITER_MARKETS[mint] ?? mint.slice(0, 4),
        venueSymbol: mint,
        side: r.side === "short" ? "short" : "long",
        sizeUsd,
        size: mark > 0 ? sizeUsd / mark : 0,
        entry: num(r.entryPrice),
        mark,
        liq: liq > 0 ? liq : null,
        ...(liq > 0 ? {} : { liqNote: "Jupiter reports no liquidation price" }),
        leverage: num(r.leverage),
        marginMode: "isolated",
        collateralUsd: num(r.value),
        unrealizedPnl: num(r.pnlAfterFeesUsd),
      },
      wallet,
      `:${String(r.side)}`,
    );
  });
  // Jupiter has no account balance: equity is the sum of position values.
  return { positions, equityUsd: positions.length ? positions.reduce((a, p) => a + (p.collateralUsd ?? 0), 0) : null };
}

// ---------------------------------------------------------------- Pacifica

export function parsePacificaMarks(raw: unknown): Map<string, number> {
  const data = shape(raw, "pacifica prices").data;
  if (!Array.isArray(data)) throw new Error("pacifica prices: data missing");
  return new Map(data.map((p: Record<string, unknown>) => [String(p.symbol), num(p.mark)]));
}

export function parsePacificaEquity(raw: unknown): number | null {
  const data = shape(raw, "pacifica account").data as Record<string, unknown> | null;
  return data ? num(data.account_equity) : null;
}

export function parsePacifica(raw: unknown, account: string, marks: Map<string, number>, equityUsd: number | null): VenuePosition[] {
  const data = shape(raw, "pacifica positions").data;
  if (!Array.isArray(data)) throw new Error("pacifica positions: data missing");
  return data.map((r: Record<string, unknown>) => {
    const symbol = String(r.symbol);
    const size = Math.abs(num(r.amount));
    const entry = num(r.entry_price);
    const mark = marks.get(symbol) ?? entry;
    const isolated = r.isolated === true;
    const margin = num(r.margin);
    const collateral = isolated ? margin : equityUsd;
    const liq = num(r.liquidation_price);
    const side = r.side === "ask" ? "short" : "long";
    return pos(
      {
        venue: "pacifica",
        symbol: baseSymbol(symbol),
        venueSymbol: symbol,
        side,
        sizeUsd: size * mark,
        size,
        entry,
        mark,
        liq: liq > 0 ? liq : null,
        ...(liq > 0 ? {} : { liqNote: "Pacifica reports no liquidation price" }),
        leverage: collateral && collateral > 0 ? (size * mark) / collateral : NaN,
        marginMode: isolated ? "isolated" : "cross",
        collateralUsd: collateral,
        unrealizedPnl: (side === "long" ? 1 : -1) * (mark - entry) * size,
      },
      account,
      isolated ? ":iso" : "",
    );
  });
}

// ---------------------------------------------------------------- BULK

export function parseBulk(raw: unknown, user: string): { positions: VenuePosition[]; equityUsd: number | null } {
  const rows = Array.isArray(raw) ? raw : [raw];
  const acct = rows.map((r) => (r as Record<string, unknown>)?.fullAccount).find(Boolean) as Record<string, unknown> | undefined;
  if (!acct) throw new Error("bulk: fullAccount missing");
  const margin = (acct.margin ?? {}) as Record<string, unknown>;
  const equityUsd = num(margin.totalMargin);
  const list = Array.isArray(acct.positions) ? acct.positions : [];
  const positions = list
    .filter((r: Record<string, unknown>) => num(r.size) !== 0)
    .map((r: Record<string, unknown>) => {
      const signed = num(r.size);
      const size = Math.abs(signed);
      const mark = num(r.fairPrice);
      const liq = num(r.liquidationPrice);
      const iso = r.iso === true;
      const sizeUsd = Math.abs(num(r.notional)) || size * mark;
      const leverage = num(r.leverage);
      return pos(
        {
          venue: "bulk",
          symbol: baseSymbol(String(r.symbol)),
          venueSymbol: String(r.symbol),
          side: signed < 0 ? "short" : "long",
          sizeUsd,
          size,
          entry: num(r.price),
          mark,
          liq: liq > 0 ? liq : null,
          ...(liq > 0 ? {} : { liqNote: "BULK reports none at current equity" }),
          leverage: Number.isFinite(leverage) && leverage > 0 ? leverage : Number.isFinite(equityUsd) && equityUsd > 0 ? sizeUsd / equityUsd : NaN,
          marginMode: iso ? "isolated" : "cross",
          collateralUsd: iso ? null : Number.isFinite(equityUsd) ? equityUsd : null,
          unrealizedPnl: num(r.unrealizedPnl),
        },
        user,
        iso ? `:iso:${String(r.isoPubkey ?? "")}` : "",
      );
    });
  return { positions, equityUsd: Number.isFinite(equityUsd) ? equityUsd : null };
}

// ---------------------------------------------------------------- Bullet

export function parseBullet(raw: unknown, address: string): { positions: VenuePosition[]; equityUsd: number | null } {
  const a = shape(raw, "bullet account");
  if (!Array.isArray(a.positions)) throw new Error("bullet: positions missing");
  const equity = num(a.totalMarginBalance);
  const positions = a.positions
    .filter((r: Record<string, unknown>) => num(r.positionAmt) !== 0)
    .map((r: Record<string, unknown>) => {
      const signed = num(r.positionAmt);
      const size = Math.abs(signed);
      const mark = num(r.markPrice);
      const sizeUsd = Math.abs(num(r.notional)) || size * mark;
      const isolated = String(r.marginType).toUpperCase() === "ISOLATED";
      const collateral = isolated ? num(r.isolatedWallet) || num(r.isolatedMargin) : equity;
      const liq = num(r.liquidationPrice);
      return pos(
        {
          venue: "bullet",
          symbol: baseSymbol(String(r.symbol)),
          venueSymbol: String(r.symbol),
          side: signed < 0 ? "short" : "long",
          sizeUsd,
          size,
          entry: num(r.entryPrice),
          mark,
          liq: liq > 0 ? liq : null,
          ...(liq > 0 ? {} : { liqNote: "Bullet reports 0, which is not proof the position is safe" }),
          leverage: collateral > 0 ? sizeUsd / collateral : NaN,
          marginMode: isolated ? "isolated" : "cross",
          collateralUsd: Number.isFinite(collateral) ? collateral : null,
          unrealizedPnl: num(r.unrealizedProfit),
        },
        address,
        isolated ? ":iso" : "",
      );
    });
  return { positions, equityUsd: Number.isFinite(equity) ? equity : null };
}
