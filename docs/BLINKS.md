# Liq odds inside wallets: the embed card and the Blink

Brace's odds can show up where traders already are. There are two surfaces:

- **An embed card** that a wallet's perps tab (or any page) can iframe.
- **A Solana Action**, which wallets and X render as a Blink. It has a
  reduce-only cut you sign in one tap, a World hedge, and the full page.

Both read the same numbers as the position cards (`app/_lib/blink.ts`):

- The headline is the **hold-through** odds: from now to the end of the next
  release window that moves the market (`lib/terminal/risk` `oddsByEvent`,
  hold on).
- Below it are the **window alone** and a **quiet day**.
- Jupiter Perps positions are priced by the same engine from Jupiter's own
  liquidation price (`lib/venues/odds.ts`). They are read-only.

## Embed: `/embed/<wallet>`

```html
<iframe src="https://<brace>/embed/<wallet>?theme=dark&max=4"
        style="width:100%;max-width:560px;height:320px;border:0" loading="lazy"></iframe>
```

| Param | Values | Default |
|---|---|---|
| `theme` | `dark`, `light` | `dark` |
| `max` | 1 to 8 positions (worst first) | 4 |

- It is one self-contained HTML document: inline CSS, a system font stack, no
  script, no images. That is about 3.4 KB, so it paints in the first round trip.
- It refreshes itself every 2 minutes (`meta refresh`). The CDN caches it for
  15 s, like the wallet's positions.
- It can be framed from anywhere. There is no `X-Frame-Options` and no CSP
  `frame-ancestors`, because `*` would still refuse non-network schemes, such as
  a wallet extension's `chrome-extension://` popup. The CSP otherwise denies
  everything (`default-src 'none'`).
- "Open in Brace" opens `/w/<wallet>` in a new tab.

## Solana Action (Blink)

| Request | Answer |
|---|---|
| `GET /api/actions/odds` | The intro card, with one `post` button: "Check my liq odds". |
| `GET /api/actions/odds?wallet=<addr>` or `/api/actions/odds/w/<addr>` | That wallet's card. |
| `POST /api/actions/odds?do=check` `{account}` | `{type:"post", links.next: inline}`: the signer's own card. |
| `POST /api/actions/odds?do=reduce&key=SOL-0&lev=5&w=<wallet>` `{account}` | `{type:"transaction"}`: an unsigned, simulated, reduce-only Phoenix market order that cuts the signer's position to 5x, only when the signer is `w`. On success, `links.next` is a `completed` card for that 5x. |
| `GET /api/actions/odds/image[?wallet=]` | The 640×640 PNG icon: the worst position's hold-through odds. The pitch caches for a day, a wallet's icon for a minute, and nothing caches when Phoenix did not answer. 60 a minute per client. |
| `GET /actions.json` | `/api/actions/**` maps to itself, and `/w/*` maps to `/api/actions/odds/w/*`, so a shared wallet link unfurls as a Blink. |

The wallet card has these parts:

- **Title:** the worst position's hold-through odds through its release.
- **Description:** up to three positions, then the suggested cut.
- **Buttons:**
  - **Cut SYMBOL to Nx** (`transaction`). The target is the Neutralize
    ticket's own default: half the leverage, at most 5x, at least 1x. The
    link names the card's wallet (`w=`), and it is only offered when Phoenix
    answered for that wallet.
  - **Hedge the Fed on World** (`external-link`). It opens
    `/w/<wallet>/n/<key>?e=<event>&play=hedge`, where the ticket starts on
    Hedge.
  - **Every release** (`external-link`). It opens the wallet's risk tab.
  - **My liq odds** (`post`), on a card fetched by URL. A shared `/w/<wallet>`
    link unfurls to *that* wallet's card, so a viewer prices their own book
    here; the answer is their own card, inline, with their own cut.

When Phoenix does not answer, the card and the embed say so and show only
Jupiter positions, and the card is not cached.

Why the hedge is a link, not a transaction: World's Lander adds its own
signature after the trader signs, while a Blink wallet sends what it signs
itself. The World region gate also lives on Brace's ticket.

What the server guarantees:

- **It never signs or sends.** `reduce` returns the bytes from
  `lib/trade/server/build`, which are the same ones the site's tickets sign.
- **It only cuts the card's own wallet.** A cut tapped on someone else's card
  is refused with a 403 that points to "My liq odds", never sized against the
  viewer's own position of the same market.
- **It sizes from a fresh read at POST time,** not the 15 s account cache: the
  card may be minutes old (a second tap after a cut has landed is then a 409,
  not a second cut). It refuses in these cases:
  - 400 when the link is malformed or names no wallet;
  - 403 when the signer is not the card's wallet;
  - 503 when the fresh read fails or takes longer than 9 s (Phoenix's own
    retries would otherwise outlast the 30 s function);
  - 404 when the signer has no such position;
  - 409 when the position is already at or under the target;
  - 422 with Phoenix's own reason when the simulation fails;
  - 502 when the blockhash, fee or simulation RPC can't be reached.
- **The order is reduce-only,** at the deployment's default slippage cap
  (`BRACE_DEFAULT_SLIPPAGE_BPS`, 50 bps).
- **Every response carries the spec headers:**
  - `Access-Control-Allow-Origin: *`
  - `X-Action-Version: 2.4`
  - `X-Blockchain-Ids: solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp`
- **Errors are `{message}`,** including unexpected failures (a 500 with CORS
  on, the cause logged server-side only).
- **Rate limits:** GET 60, POST 20 and the icon 60 per minute per client IP,
  per instance. The CDN answers repeat GETs for 15 s before the limiter sees
  them. A client that proxies every user's requests through its own servers
  would share one budget; if a registered Blink client does that, raise the
  POST limit for its proxy rather than per user.
- **Links come from the request's own origin, never `x-forwarded-host`,**
  so a forged header can't poison the CDN-cached card.

## Testing it

What ran locally (Dec 5, prod build on :3419):

- **Unit and e2e checks:**
  - `app/_lib/blink.test.ts` checks the card shapes, links, cut sizing and
    numbers, and that the embed has no script and escapes its input.
  - `e2e/blink.spec.ts` checks `actions.json`, preflight, the intro card, the
    icon and the refusals, all without touching Phoenix.
- **A live wallet** (`J7cQ…NbrH`, 13 Phoenix positions):
  - GET card, `check` and `reduce` all answered.
  - `reduce` returned a 554-byte v0 transaction. The fee payer is the signer,
    the one signature slot is empty, and the only programs are ComputeBudget
    and Phoenix Eternal.
  - Re-simulating it independently on mainnet (`simulateTransaction`,
    `sigVerify: false`) gave `err: null` at 156,550 CU, with "Place Market
    Order". The script is
    `firstmate/data/brace-judge-next/blink/check-tx.mts`. Nothing was sent.
- **After review fixes** (same day): a cut to 2x, which is not the card's
  default, re-simulated with `err: null` at 156,933 CU and its done card said
  2x. The same link signed by another wallet returned the 403. Nothing was
  sent.
- `app/api/actions/odds/_handlers.test.ts` covers the reduce path with
  Phoenix and the builder mocked: the side for longs and shorts, the size for
  the link's leverage, the fresh read, the 403 before any read, and the 400,
  404, 409, 422, 502 and 503 refusals (including a Phoenix that hangs).
- **The embed** was framed from a third-party `file://` page in both themes.

What needs the deployed site (Blink clients only fetch public HTTPS URLs):

1. Open `https://dial.to/?action=solana-action:https://<brace>/api/actions/odds`.
   This is the Dialect inspector, and it renders the intro card.
2. Paste `https://<brace>/w/<wallet>` into Phantom's, Solflare's or Backpack's
   in-app browser, or post it on X with the Blinks extension on. Through
   `actions.json` it becomes the wallet card.
3. Before X and wallets unfurl Brace's links outside the inspector, register
   the domain with Dialect's Actions registry
   (https://dial.to/register).
