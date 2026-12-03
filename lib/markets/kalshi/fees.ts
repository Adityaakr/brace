/**
 * Kalshi trading fees (fee schedule, "quadratic" series):
 *   taker fee = ceil_to_cent(0.07 × C × P × (1 − P))
 *   maker fee = ceil_to_cent(0.0175 × C × P × (1 − P))   ("quadratic_with_maker_fees")
 * C = contracts, P = price in dollars. A series' fee_multiplier scales the rate.
 *
 * Check from the validation report: 500 contracts at $0.04 taker
 *   0.07 × 500 × 0.04 × 0.96 = 1.344 → $1.35.
 */
export const KALSHI_TAKER_RATE = 0.07;
export const KALSHI_MAKER_RATE = 0.0175;

const ceilCents = (x: number) => Math.ceil(Math.round(x * 1e6) / 1e4) / 100;

export function kalshiFee(contracts: number, price: number, opts: { maker?: boolean; multiplier?: number } = {}): number {
  if (contracts <= 0 || price <= 0 || price >= 1) return 0;
  const rate = (opts.maker ? KALSHI_MAKER_RATE : KALSHI_TAKER_RATE) * (opts.multiplier ?? 1);
  return ceilCents(rate * contracts * price * (1 - price));
}

/**
 * Fee for one taker order that fills across several price levels. Kalshi
 * charges per fill; summing per-level fees rounded up to the cent each is the
 * conservative (never under-quoting) figure.
 */
export function kalshiOrderFee(fills: { price: number; size: number }[], multiplier = 1): number {
  let total = 0;
  for (const f of fills) total += kalshiFee(f.size, f.price, { multiplier });
  return Math.round(total * 100) / 100;
}
