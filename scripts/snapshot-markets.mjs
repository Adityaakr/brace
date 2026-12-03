#!/usr/bin/env node
// Refresh lib/phoenix/markets-snapshot.json: the trimmed Phoenix markets list
// that a cold server instance falls back to when the live markets call is
// rate-limited or down. Tiers and maintenance change rarely; refresh weekly.
// Usage: node scripts/snapshot-markets.mjs
import { writeFileSync } from "node:fs";

async function fetchMarkets(tries = 8) {
  for (let i = 0; ; i++) {
    const res = await fetch("https://perp-api.phoenix.trade/v1/view/exchange/markets", { headers: { accept: "application/json" } });
    if (res.ok) return res.json();
    if (i + 1 >= tries || !(res.status === 429 || res.status >= 500)) throw new Error(`Phoenix HTTP ${res.status}`);
    const after = Number(res.headers.get("retry-after")) * 1000;
    await new Promise((r) => setTimeout(r, Math.max(after || 0, 1000 * 2 ** i)));
  }
}
const raws = await fetchMarkets();
const trimmed = raws
  .filter((m) => m.marketStatus === "active")
  .map((m) => ({
    symbol: m.symbol,
    marketStatus: m.marketStatus,
    metadata: {
      name: m.metadata?.name,
      assetClass: m.metadata?.assetClass ?? null,
      ...(m.metadata?.earningsDatesV2?.length ? { earningsDatesV2: m.metadata.earningsDatesV2 } : {}),
    },
    baseLotsDecimals: m.baseLotsDecimals,
    takerFee: m.takerFee,
    makerFee: m.makerFee,
    leverageTiers: m.leverageTiers,
    riskFactors: { maintenanceBps: m.riskFactors?.maintenanceBps },
    ...(m.isolatedOnly ? { isolatedOnly: true } : {}),
  }))
  .sort((a, b) => a.symbol.localeCompare(b.symbol));
const out = new URL("../lib/phoenix/markets-snapshot.json", import.meta.url);
writeFileSync(out, JSON.stringify({ asOf: new Date().toISOString(), markets: trimmed }) + "\n");
console.error(`${trimmed.length} markets → ${out.pathname}`);
