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
| `POST /api/actions/odds?do=reduce&key=SOL-0&lev=5` `{account}` | `{type:"transaction"}`: an unsigned, simulated, reduce-only Phoenix market order that cuts the signer's position to 5x. On success, `links.next` is a `completed` card. |
| `GET /api/actions/odds/image[?wallet=]` | The 640×640 PNG icon: the worst position's hold-through odds. |
| `GET /actions.json` | `/api/actions/**` maps to itself, and `/w/*` maps to `/api/actions/odds/w/*`, so a shared wallet link unfurls as a Blink. |

The wallet card has these parts:

- **Title:** the worst position's hold-through odds through its release.
- **Description:** up to three positions, then the suggested cut.
- **Buttons:**
  - **Cut SYMBOL to Nx** (`transaction`). The target is the Neutralize
    ticket's own default: half the leverage, at most 5x, at least 1x.
  - **Hedge the Fed on World** (`external-link`). It opens
    `/w/<wallet>/n/<key>?e=<event>&play=hedge`, where the ticket starts on
    Hedge.
  - **Every release** (`external-link`). It opens the wallet's risk tab.

Why the hedge is a link, not a transaction: World's Lander adds its own
signature after the trader signs, while a Blink wallet sends what it signs
itself. The World region gate also lives on Brace's ticket.

What the server guarantees:

- **It never signs or sends.** `reduce` returns the bytes from
  `lib/trade/server/build`, which are the same ones the site's tickets sign.
- **It re-reads the signer's position at POST time.** The card may be minutes
  old or someone else's. It refuses in these cases:
  - 404 when the signer has no such position;
  - 409 when the position is already at or under the target;
  - 422 with Phoenix's own reason when the simulation fails.
- **The order is reduce-only,** at the deployment's default slippage cap
  (`BRACE_DEFAULT_SLIPPAGE_BPS`, 50 bps).
- **Every response carries the spec headers:**
  - `Access-Control-Allow-Origin: *`
  - `X-Action-Version: 2.4`
  - `X-Blockchain-Ids: solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp`
- **Errors are `{message}`.**
- **Rate limits:** GET 60 and POST 20 per minute per client.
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
