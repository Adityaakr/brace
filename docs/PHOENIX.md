# Phoenix: what Brace reads and how

Checked on 2026-12-03 against https://docs.phoenix.trade/llms.txt and the live
API at `https://perp-api.phoenix.trade` (no key, no auth). Code: `lib/phoenix/`.

**Verdict: the brief's model holds.** Phoenix's own liquidation equation is the
one in the brief, maintenance is 50% of initial margin on every market, and
Brace's liquidation prices match Phoenix's estimates to within 0.2% on live
wallets, for both isolated and cross accounts. Nothing here needs a product
decision.

## Endpoints used

| Need | Endpoint | Cost |
|---|---|---|
| Positions, collateral, margin mode, Phoenix's margin numbers | `GET /v1/trader/state/{owner}` | 1 call per wallet, 0.5–14 KB |
| Leverage tiers, maintenance factor, fees, lot decimals, asset class, earnings dates | `GET /v1/view/exchange/markets` | 1 call per 10 min per server instance, ~245 KB |
| Resolve a pasted trader-account address to its owner | `GET /v1/view/trader/{traderAccount}` | only when the state is empty |
| Mark price (fallback only) | `GET /v1/market/{symbol}/mark-price` | only when Phoenix returns `marginError` |
| Realized vol (config refresh), realized path (receipts) | `GET /v1/candles/{symbol}?timeframe=1h\|1m` | offline script / receipts cron |

Mark price is *not* fetched per position: Phoenix's margin block carries
`positionValue`, so `mark = |positionValue| / size`. A wallet page therefore
costs exactly one upstream call once markets are warm.

## Account structure

- Trader state is keyed by the **owner wallet** (authority), `traderPdaIndex = 0`.
  Non-zero PDA indexes cannot be activated today.
- `subaccountIndex = 0` is the **cross-margin** account (up to 128 positions).
- `subaccountIndex > 0` are **isolated** subaccounts, one position each.
- One snapshot returns every subaccount. A wallet with no trader account
  returns `subaccounts: []` (Brace shows "no Phoenix account yet", not an error).
- If the user pastes a trader account (PDA) instead of the owner, Brace asks
  `/v1/view/trader/{pubkey}` for its `authority` and loads that.
  Embedded-wallet *signers* (a `position_authority` delegate) cannot be
  resolved from the API; the user must paste the owner.

## Fields Brace reads

Per subaccount, `margin` (HTTP only):

| Field | Meaning | Brace use |
|---|---|---|
| `effectiveCollateral` | cash + unrealized PnL (after the uPnL risk factor, 100% today) | equity `E` |
| `maintenanceMargin` | total maintenance of the subaccount, including resting orders | total `MM` |
| `positions[SYM].positionValue` | signed mark notional | `N`, mark, side |
| `positions[SYM].maintenanceMargin` | this position's maintenance | `m = MM_pos / N` |
| `positions[SYM].liquidationPrice` | Phoenix's estimate; `-1` when no boundary | shown as cross-check |
| `riskTier` | safe / atRisk / cancellable / liquidatable / … | shown |

Per position row: `basePositionLots` (signed, divide by `10^baseLotsDecimals`
from the market), `entryPriceUsd`.

`collateral` on the subaccount is raw quote lots (1e-6 USD), despite the docs
calling it a decimal string. Brace only uses it in the `marginError` fallback,
where it rebuilds equity and maintenance from marks and tiers.

## Margin model (verified)

From [margin math](https://docs.phoenix.trade/phoenix/margin-and-risk/margin-math.md):

```
M_maintenance = M_initial × f_maintenance          (f = riskFactors.maintenanceBps / 1e4 = 0.5)
M_initial     = |q| · P / L_tier                    (L from leverageTiers by position size)
liquidation:  C + U_other + q (P − P_entry) = M_other + f |q| P / L
```

Solving for a fractional move `d` of one price with everything else held:

```
long : d = (E − MM) / (N (1 − m))       short: d = (E − MM) / (N (1 + m))
```

which for an isolated position is the brief's `1 − (1 − C/N)/(1 − m)` and
`(1 + C/N)/(1 + m) − 1`. SOL: one 25x tier up to the OI cap, so `m = 4% × 0.5 = 2%`;
20x → 3.06%, 10x → 8.16%.

Live checks (fixtures in `lib/phoenix/__fixtures__`, tests in
`lib/phoenix/trader.test.ts`):

| Wallet | Position | Phoenix liq | Brace liq |
|---|---|---|---|
| FZws…GPKH (isolated) | SOL long 1.97 @ 64.40 | 52.53 | 52.53 |
| J7cQ…NbrH (cross, 14 positions) | SOL short 304.75 | 103.68 | 103.67 |
| same | NVDA, HOOD, SNDK, SKHY, SPCX, HYPE, ZEC | — | all within 0.2% |

Phoenix reports `-1` for longs whose equity covers a fall to zero; Brace's
distance is then ≥ 100% and the odds are 0.

## Markets

115 active markets on 2026-12-03: 56 crypto, 52 equities, 4 commodities
(GOLD, SILVER, COPPER, WTIOIL), 3 FX (EURUSD, GBPUSD, USDJPY; asset class comes
back empty, Brace labels them `fx`). Every market has `maintenanceBps = 5000`.
Tier lists end in 1x placeholder tiers one lot above the OI cap.

Equity perps carry `earningsDatesV2` (`date`, `time: bmo|amc`), which Brace
turns into earnings rows on the slate (`lib/events`), e.g. AVGO Dec 9 after
the close.

## Rate limits and resilience

The public API is behind CloudFront; it returns `429` with `Retry-After` under
burst (we hit it while probing). Brace:

- retries 408/429/5xx with jittered exponential backoff and honours `Retry-After`
  (`lib/receipts/io.ts#fetchJson`, shared);
- routes every Phoenix call through a per-host token bucket (1.5/s, burst 6:
  the limit varies with recent traffic, from ~4 quick calls on a busy IP to
  12 parallel calls passing on a quiet one); a 429 pauses
  the bucket for `Retry-After`, so one throttled request slows the instance
  instead of every request retrying at once;
- caches markets for 10 minutes and each wallet for 15 seconds per server
  instance, with in-flight de-duplication (50 concurrent renders of one wallet
  = 1 upstream call, tested);
- **wallets:** if Phoenix times out, returns 408/425/429 or 5xx, a copy loaded
  in the last 5 minutes is served with `stale: true` (its `fetchedAt` is the
  real age) instead of an error page; 404s and never-loaded wallets still error;
- **markets:** on failure, the last good list; on a cold instance with
  nothing cached, the bundled snapshot `lib/phoenix/markets-snapshot.json`
  (115 markets' tiers, maintenance, lot decimals; refresh with
  `node scripts/snapshot-markets.mjs`), then a 30 s cooldown before Phoenix is
  asked again. `getMarkets()` never throws, so a cold instance needs only the
  one trader-state call to price a wallet;
- keeps prerendered shells independent of Phoenix (earnings rows are
  request-scoped), so an outage degrades the slate to macro events instead of
  failing pages.

## Not used (and why)

- **WebSocket `traderState`**: better for a live terminal, but a serverless
  page render needs one snapshot; REST is one round trip.
- **Rise SDK**: 30+ releases in five weeks; Brace needs three GETs and a tiny
  parser, so no dependency.
- **Liquidation fee**: not documented and read as 0 on-chain; not modeled.
