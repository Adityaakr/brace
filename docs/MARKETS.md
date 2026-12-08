# Markets and alerts

What the crowd prices for each release, Hedge/Floor tickets built from live
order books, and opt-in alerts before the print.

- Code: `lib/markets/` (odds sources, quote engine, geo gate) and `lib/alerts/` (subscriptions, dispatch, channels).
- Benchmarks: `pnpm bench`. Numbers are in [PERF.md](PERF.md#markets-and-alerts-libmarkets-libalerts--brace-markets).

## Sources

World is Brace's prediction-market venue: its live Up/Down rounds, the Fed market, Hedge and Floor all run through `lib/world` and `/api/world/*` (docs/WORLD.md). This file covers the older venue-agnostic engine under `lib/markets`, which still holds a Kalshi ticket (off: Kalshi's terms bar public display without written consent, so the registry drops it unless `KALSHI_PUBLIC_DISPLAY=1`) and the geo gate. The crowd's odds Brace shows as data (Jupiter, Polymarket, Hyperliquid) are in docs/DATA.md.

| Venue | What we read | Status | Execution |
|---|---|---|---|
| Kalshi | Public REST v2, no key. `KXPAYROLLS` (jobs), `KXFEDDECISION` (Fed), `KXCPIYOY` (CPI), hourly SOL/BTC/ETH ladders (`KXSOLD`…), monthly low/high (`KXSOLMINMON`…) | live | external: we hand the user a limit-priced order to place on kalshi.com |
| World | Up/Down windows (`WX{ASSET}{N}M`), order book, quote-api `/order`, Lander submit | live once `WORLD_API_KEY` is set (`BRACE_WORLD=0` forces it off); fixtures with `BRACE_WORLD=1` and no key | sign: unsigned Solana transaction, signed in the user's wallet, submitted via `/api/markets/submit` |
| DFlow | none | dormant | none |

Every venue implements `VenueProvider` (`lib/markets/venue.ts`):
`eventContracts`, `priceLadder`, `touchContracts`, `windowContract`,
`orderbook`, `takerFee`, and `prepareExecution`. A new venue is one file plus
one line in `lib/markets/registry.ts`.

### Kalshi notes

- Prices are `*_dollars` strings and sizes are `*_fp` strings. The order book lists bids only, so a YES ask is 1 − the best NO bid.
- Event tickers are guessed from the calendar, which costs one call:
  - `KXFEDDECISION-26DEC` uses the meeting month.
  - `KXPAYROLLS-26NOV` and `KXCPIYOY-26NOV` use the reference month, which is the release month minus one.
  - `KXSOLD-26DEC0417` is 5pm ET.

  If the guess misses, one `/markets?series_ticker=…&status=open` listing is grouped by event.
- Hourly ladders open one hour before close and carry 300 strikes (about 540 KB). We probe with `status=open`: a ladder that is not trading yet answers in 27 bytes. We keep only strikes within ±25% of the median.
- Taker fee: `ceil_to_cent(0.07 × C × P × (1 − P))`, rounded per fill (`lib/markets/kalshi/fees.ts`).

## Tickets

`quote(request, providers)` returns up to four tickets per position and event.
All four are built by walking real asks:

| Kind | Legs | Pays when |
|---|---|---|
| hedge | The adverse outcome of the release (e.g. "payrolls above 150k" for a long that dumps on hot jobs), sized to cover the loss at liquidation | the release goes against you |
| floor | NO "above K" steps on the hourly ladder from mark down to liq | price closes the hour below each step |
| touch | Monthly "below $X" nearest liq | price touches X this month |
| window | World Up/Down over the release window | the window closes down (for a long) |

Each ticket carries:
- `cost` (premium plus fees);
- `keepIfRight` (P&L if the release goes your way);
- `worstCase` (at liquidation, after the payout);
- `coveredLoss`;
- `fill` (full or partial against visible depth);
- `caveats`.

Ticket ids hash `venue:ticker:side` but not size, so a re-quote keeps the same id.

## Geo gate

Buying is allowed only when all of these hold:
1. the venue is live and has an execution mode;
2. the IP country (`x-vercel-ip-country` / `cf-ipcountry`) is known and not restricted;
3. the user has attested their country and it is not restricted.

The attestation is a signed HttpOnly cookie, `brace_attest`: HMAC with `BRACE_ATTEST_SECRET`, valid 30 days, and it holds only the country code. Anything missing fails closed.

| Venue | Restricted |
|---|---|
| Kalshi | 55 jurisdictions from its member agreement, India included |
| World | US and territories plus 34 |
| All | Sanctioned countries |

Restricted users still see every quote, labelled "for information".

## HTTP API

| Route | Does |
|---|---|
| `GET /api/markets/odds?id=&kind=&at=` | What the market prices for one release; CDN-cached 15 s |
| `POST /api/markets/quote` | `{position, liquidationPrice, event, kinds?, budget?}` → tickets, gate, venue status, cost meter |
| `POST /api/markets/execute` | `{quote, ticketId, quotedCost, wallet?, slippageBps?}`. It re-quotes, re-gates, and rejects a price that moved more than the slippage (`409 moved`). It returns an external order or unsigned transactions. |
| `POST /api/markets/submit` | `{signed}` signed World transaction to Lander (gate rechecked) |
| `GET/POST/DELETE /api/markets/attest` | Read, set (`{country, confirm: true}`) or clear the country attestation |
| `GET /api/markets/status` | Venue status plus per-host counters (calls, cache hits, stale served, coalesced, retries, bytes) |

The upstream client (`lib/markets/http.ts`) handles:
- per-host TTL+LRU cache of parsed objects, with request coalescing;
- retries with jittered backoff that honour `Retry-After`;
- a circuit breaker;
- stale-on-error.

## Alerts

"SOL long 20x: 9.4% liq odds into Jobs in 1 hour", with a link straight to the
position's ticket (`/w/<wallet>?e=<event>#positions`).

- **Opt-in** from the wallet page:
  - **Browser push:** the permission grant is the consent.
  - **Email:** a confirmation link must be clicked.
  - **Telegram:** a `/start` deep link binds the chat.
- **Stored:** the channel address, the public wallet and the rule. Nothing else. Unsubscribe writes a tombstone. Every email has an RFC 8058 one-click unsubscribe.
- **Rules** (`/alerts`, `lib/alerts/service.ts`). Each rule has:
  - a line, 0.5% to 50% liq odds (presets 2, 5 and 10%, or custom);
  - a basis: `window` (touching liquidation inside the 90-minute window) or `hold` (from now until the window closes, holding unchanged: `1 − (1 − quiet odds before the window) × (1 − window odds)`);
  - leads, 60 and/or 15 minutes;
  - a scope: every high-impact release, or up to 12 named events. "Alert me before it" on an event opens `/alerts?e=<event>` with that release prefilled.
- **Managing rules without accounts.** The browser keeps each rule's id and capability token (the unsubscribe token) in localStorage. `POST /api/alerts/rules {refs:[{id,token}]}` reads them back, masked; `PATCH /api/alerts/rules {id, token, patch}` changes the line, basis, leads, scope or pauses it. Edits write a latest-state document, so a read never sees a half-applied patch.
- **Which releases** (`lib/alerts/events.ts`, static data only): the liq-odds macro slate and every high-impact calendar release reach every rule; medium-impact releases (PPI, retail sales, unlocks) reach only rules that name them.
- **Dispatch:** idempotent per (event, lead). It runs inside the minute job (`lib/jobs/minute.ts`), which `/api/cron/minute` and `/api/cron/alerts` both serve.
  - "1 hour before" fires 20–90 minutes out and "15 min" fires 0–20 minutes out, so imprecise crons still land.
  - Each wallet is scored once per event, not once per subscriber.
  - Email goes out 100 per Resend call, push 16 in flight, Telegram 10 in flight.
  - Dead push endpoints (404/410) and blocked bots (403) are removed.
- **Triggers.** The minute job works out what is due from static data, so an idle call reads and writes nothing; call it as often as you like:
  - best: a per-minute schedule hitting `/api/cron/minute` with `Authorization: Bearer $CRON_SECRET` (Vercel Pro schedules, or any external pinger);
  - Vercel crons near the T−60 and T−15 marks of the 13:30 and 19:00 UTC releases;
  - `.github/workflows/alerts-cron.yml` every 5 minutes as a backup.

## Timeout restore links

After a Timeout cut lands, the ticket asks where the one-tap restore should go:
an alert rule's channel this device already set up, this browser, Telegram or
email. `POST /api/timeout/remind` stores the reminder: the size before the cut,
the size cut, the slippage cap, the release and the restore time (release + 30,
60 or 120 min). One reminder per cut signature, so a retried POST is harmless.

When the window closes, the minute job sends the link (`lib/restore/service.ts`).
It opens `/w/<wallet>/restore/<id>?t=<token>`: the restore prefilled as a Phoenix
order, sized to the cut less anything already back, simulated before the wallet
signs. Brace never sends it. Failed sends retry every run for 3 hours, 5 tries
each; one that runs out pages the operator.

| Key | What |
|---|---|
| `timeout/rem/<event>/<offset>/<id>.json` | The reminder, filed under the slot it fires in |
| `timeout/slot/<event>/<offset>.json` | What that slot's sends did; `done` once all are sent or out of retries |
| `timeout/ids/<id>.json`, `timeout/sig/<signature>.json` | Lookups: id to slot, cut to reminder |
| `timeout/restored/<id>.json` | The restore's signature, once signed |

## Operator failure alerts

The minute job pages the operator through the receipts watchdog's sender
(`lib/receipts/ops.ts`) when a restore link cannot be delivered or an alert or
restore run throws. Any subset of `BRACE_OPS_TELEGRAM_CHAT_ID` (uses the bot
token), `BRACE_OPS_EMAIL` (uses Resend) and `BRACE_OPS_WEBHOOK_URL` (Slack or
Discord incoming webhook). Each alert key is sent at most once every 6 hours.
With none set, failures go to the function log only.

## Environment

None of these are needed for `pnpm dev`. Without them, World's rounds cards are hidden and Hedge and Floor say World is off on this deployment, and the alert card stays hidden.

| Variable | For |
|---|---|
| `BRACE_ATTEST_SECRET` | HMAC for the country attestation cookie. Required in production; dev uses a random per-process key. |
| `BRACE_DEV_COUNTRY` | Dev only: pretend the request came from this ISO country |
| `BRACE_KALSHI=0` | Turn Kalshi off even when `KALSHI_PUBLIC_DISPLAY=1` (it is off by default) |
| `WORLD_API_KEY` | World API key (server only, never sent to the browser). Setting it turns World on; World odds, Hedge, Floor and positions use it through `/api/world/*` (docs/WORLD.md) |
| `BRACE_WORLD` | `0` keeps World off even with a key; `1` turns it on with recorded fixtures (never executable) when there is no key |
| `WORLD_FEE_ACCOUNT`, `WORLD_FEE_SCALE` | Our platform fee account and scale on World orders |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Web push. Generate a pair with `npx web-push generate-vapid-keys`. |
| `RESEND_API_KEY`, `ALERTS_FROM_EMAIL` | Email alerts through Resend |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`, `TELEGRAM_WEBHOOK_SECRET` | Telegram alerts. Point the bot's `setWebhook` at `/api/alerts/telegram` with `secret_token`. |
| `ALERTS_SECRET` | HMAC for confirm and unsubscribe links. Falls back to `BRACE_ATTEST_SECRET`, then `CRON_SECRET`. |
| `CRON_SECRET` | Bearer token for `/api/cron/*` (shared with receipts) |
| `BRACE_OPS_TELEGRAM_CHAT_ID`, `BRACE_OPS_EMAIL`, `BRACE_OPS_WEBHOOK_URL` | Where operator failure alerts go (any subset) |
| `NEXT_PUBLIC_SITE_URL` | Absolute base for links in alerts |
