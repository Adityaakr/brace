# Brace AI

An assistant inside the app, built as a small agent workspace. Users can ask it about markets, scheduled events, crowd odds, liq odds, their own positions and how Brace works. Each answer shows the work behind it: every data read the server ran, with what it read, what came back and how long it took. Figures come from Brace's own live data, laid out in data cards built from those reads, with the sources linked. It is **off by default**, and on at brace-beta.vercel.app (checked Dec 8 2026, 10:58 UTC).

Screens, all from brace-beta on Dec 8 2026:
- [ai-workspace-empty-desktop.jpg](screens/ai-workspace-empty-desktop.jpg): opened from the Fed decision page.
- [ai-workspace-steps-live-desktop.jpg](screens/ai-workspace-steps-live-desktop.jpg): 2.5 s into an answer, two reads running.
- [ai-workspace-activity-desktop.jpg](screens/ai-workspace-activity-desktop.jpg): the same answer done, with its activity open.
- [ai-workspace-cards-desktop.jpg](screens/ai-workspace-cards-desktop.jpg): its cards, sources and follow-ups.
- [ai-workspace-phone.jpg](screens/ai-workspace-phone.jpg): opened from `/markets/SOL` on a phone.

The `ai-panel-*` and `ai-thinking-*` screens show the earlier panel, as [PERF.md](PERF.md) recorded it.

## Where it is

- **Header, every app page.** The **Ask AI** button sits next to search. On phones (under 480 px) the header has no room, so a floating button above the tab bar takes over. On `/trade` it sits higher, clear of the Buy/Sell bar.
- **Every event surface.** Calendar rows and the featured event on `/events`, the event cards above `/markets`, and the event page all render one slot, `AskBrace` (contract in [app/_lib/ai.ts](../app/_lib/ai.ts)). With Brace AI on, it opens the panel about that event, with the opener's question first among the suggestions. Off, it is a quiet "Soon" chip.
- **Market pages** (`/markets/[symbol]`). **Ask about SOL** opens it with that market as context.
- The composer always opens empty. Nothing goes to the model until the user picks a suggestion or types a question and sends it.

**The panel** ([AskPanel.tsx](../app/_components/ai/AskPanel.tsx)):
- A side panel up to 480 px wide; under 640 px, a full-screen sheet that rises from the bottom. Escape closes it.
- **Header.** "Brace AI" with a live pill: "Live · Phoenix + World" when `/api/world/status` says World is live, "Live · Phoenix" otherwise (just "Live" on a phone). Under it, the context ("About Fed decision · read-only"). Then new chat, the earlier chats from this browser session, and close.
- **Empty state.** One line on what it reads ("Answers from live Phoenix markets, World's rounds, the event calendar and Brace's liq-odds model, with every source named"), source chips (Phoenix, World, Calendar, Liq-odds model, Odds data) and suggestions for the page, for example "What are 10x and 20x liq odds through the Fed decision?".
- **Composer.** The page's context is a removable chip ("About Fed decision"), so a question can go without it. Enter sends, Shift+Enter adds a line, and Stop ends an answer. Under it: "Modeled numbers from live data, not financial advice. Brace AI can read, never trade."
- **Agent activity** ([Activity.tsx](../app/_components/ai/Activity.tsx)). One row for each data read the server reports, with its source's mark, what it read ("SOL 20x long"), a one-line result ("1.7% through Fed decision") and its time. While reads run, the header shows the current one and a clock ("Running the liq-odds model · SOL 20x long 2.5s"). Once the text starts, it folds to one line ("Agent activity · 2 reads · 8.7s"), so the answer never jumps down the panel, and the reader can open it again. A row exists only because the server reported that read.
- **The answer.** Markdown streamed with a live caret, then:
  - **Data cards**, built from what the reads returned, not from the model's text ([Cards.tsx](../app/_components/ai/Cards.tsx)):
    - **Liq odds** (Modeled): side and leverage, odds through the release window with the band and the multiple of a quiet day, the quiet-day odds, and the move to liquidation.
    - **Markets it moves most** (Modeled): typical move, 10x and 20x odds, and the leverage under 1%. Left out when the answer already lays its figures out as a table.
    - **World's open rounds**, with a link to trade them on Brace.
    - **Event and market cards** for what the answer links to. Market cards carry 10x and 20x odds.
  - **Sources** as chips with each source's mark and a link: the issuer's page, the Jupiter or Polymarket market, phoenix.trade, and `/how-it-works` for Brace's model.
  - **Copy** and **Retry**.
  - **Ask next**: up to three follow-up questions about what the answer read, skipping what it already covered and anything already asked ([lib/ai/followups.ts](../lib/ai/followups.ts)).
- When the reader scrolls up, the view stays put, and a "Latest" button jumps back.
- **Session.** The chat and up to eight earlier chats last for the browser session, in `sessionStorage` (`brace-ai:v2`; saved v1 chats are migrated). They are never sent anywhere.
- **Motion.** Shared primitives only (swap, press, toast-in, live-dot), with no keyframes of its own. Hover styles apply only where the device can hover. Everything stands still under `prefers-reduced-motion`.
- **Size.** The panel's code is 11.3 KB gz of JS (36.7 KB raw) and 4.4 KB gz of CSS, on brace-beta, Dec 8. It loads when the browser is idle, or on the first open.

**One answer, live** (brace-beta, Dec 8 2026, 10:57 UTC, `claude-sonnet-5-5`):
- Question, from the Fed decision page: "How risky is a 20x SOL long through the Fed decision?"
- Two reads ran in parallel, 1.8 s each:
  - "Opened the event · Fed decision": 25 bps increase 97% · moves 115 markets.
  - "Ran the liq-odds model · SOL 20x long": 1.7% through Fed decision.
- The full answer took 9.0 s. It gave the 1.7% (Watch band) against 0.88% on a quiet day, and a liquidation 3.06% from entry. It noted that 20x is above SOL's leverage under 1%, gave the crowd's 97% from Jupiter, and gave SOL's moves after 15 past Fed releases. It ended "Whether to hold the position is your decision."
- Cards: liq odds for SOL 20x long, the five markets the Fed moves most, and the event.
- Sources: Federal Reserve (its FOMC calendar), Jupiter (the market on jup.ag), Phoenix, Brace's liq-odds model and Binance.
- Ask next: "What about a 20x SOL short?", "What's the highest leverage under 1% liq odds on SOL?", "Which markets are most at risk into the next print?".

## The summary card

A short read of a market, written without a question, in a fixed slot: beside the ticket in the World market view (after the ticket on phones), at the top of the event page's side column, and above the calculator on the hedge page. Component [BraceBrief.tsx](../app/_components/ai/BraceBrief.tsx), endpoint `GET /api/ai/brief?subject=world:<World ticker>` or `event:<release id>`.

- **The numbers are Brace's** ([lib/ai/brief.ts](../lib/ai/brief.ts)): the market's odds and how far they moved since the round opened (or over the week for an event market), the round's prices and price to beat, the visitor's Phoenix exposure in that asset (from the saved book), their liq odds through the round (`windowOdds` in `lib/odds`, the engine's quiet-hour touch odds over the minutes left) or through the release (`computeLiqOdds`), whether the market hedges that book and at what size, the key risks, and the sources.
- **The hedge size** follows the Neutralize plays: the payout covers the collateral a 3σ move over the window would take, priced at World's ask. A Fed bracket is checked against the side it hurts (the hawkish tail for a long, the dovish side for a short), so the card can say "wrong side" as plainly as "hedges".
- **The model writes the sentences** (three or four, plain text) from those facts and nothing else: the configured model, low effort, 400 output tokens, an 18 s limit. Liq-odds facts carry the **Modeled** tag.
- **When Brace AI is off**, unconfigured, rate limited or not answering, the card shows the same facts with Brace's own one-paragraph summary and a line saying why (`state: "fallback"`). The card never fails for want of the model.
- **Cached per market and book** on the server: 30 s for a round, 2 minutes for an event market, 5 minutes for a release. The answer is private and `no-store`. Requests count against `brief:<ip>`, three times the chat's per-minute limit. Logs carry the state, the time taken and whether a book was saved, nothing else.
- **Ask a follow-up** opens the Brace AI panel on the same context, with a question about that market first. It shows only when Brace AI can answer.

## How it works

**The endpoint.** `POST /api/ai/chat` ([route](../app/api/ai/chat/route.ts)) takes `{ messages, context? }` and streams NDJSON events ([lib/ai/types.ts](../lib/ai/types.ts)). The browser never sees model blocks, tool inputs or tool results. It gets:
- `meta`: the answer's id and model
- `step`: a read started, with its tool, a label ("Running the liq-odds model"), the past tense and what it reads ("SOL 20x long")
- `step_done`: the read finished, with its time in ms, whether it answered, and a one-line summary of what came back
- `text`: answer deltas
- `cards`: data cards of kind `odds`, `moves`, `world`, `event` and `market`
- `sources`: where the data came from, as names for the marks and `refs` with links. None for a declined or stopped answer
- `next`: up to three follow-up questions
- `done` (stop: `end`, `max_tokens`, `refusal` or `rounds`) or `error`

In the live answer above, that was 1 `meta`, 2 `step`, 2 `step_done`, 120 `text`, 1 `cards`, 1 `sources`, 1 `next` and 1 `done`.

**The model.** Claude via `@anthropic-ai/sdk`. The model id is `BRACE_AI_MODEL`, default `claude-sonnet-5-5`. Effort is `low`, and adaptive thinking is left on. A manual tool loop in [lib/ai/agent.ts](../lib/ai/agent.ts) runs at most 5 rounds, and independent tool calls run in parallel. Declined questions fall back server-side (`fallbacks: "default"`). After a mid-answer fallback, only the declined model's text goes back to the model: its thinking and tool calls are dropped, and the tool calls never run.

**The tools.** There are eight, all read-only ([lib/ai/tools.ts](../lib/ai/tools.ts)). They read the same cached sources the pages read ([app/_lib/aisource.ts](../app/_lib/aisource.ts)):

| Tool | Reads |
|---|---|
| `list_events` | the calendar (60 days ahead, 30 back), by category, impact or market |
| `get_event` | one event: the crowd's outcomes, consensus/prior, the markets it moves with 1σ move and liq odds, how BTC, ETH and SOL moved in the hour after past releases of the same kind (the reactions study, where measured), same-day events, receipt |
| `get_market` / `list_markets` | Phoenix markets: mark, 24h, OI, volume, funding, next event, event risk |
| `get_crowd_odds` | one question's odds by catalog key, as odds data only: Jupiter Prediction Markets first, then Polymarket and Hyperliquid |
| `get_world_markets` | World's open Up/Down rounds for an asset (5 min, 15 min, 1 hour): price to beat, Up probability, asks, time left, settlement rule |
| `liq_odds` | Brace's model for any market, side and leverage through an event: the same engine and margin tiers as the board |
| `my_positions` | the signed-in device's saved wallet (the `brace_book` cookie), read-only: positions, liq distance, odds through the next event |

**Grounding.** The system prompt ([lib/ai/prompt.ts](../lib/ai/prompt.ts)) requires every live number to come from a tool, with its source and read time. If a figure is missing, the model says so instead of estimating. The server builds the cards ([lib/ai/agent.ts](../lib/ai/agent.ts), `pickCards`):
- first from what the reads returned: liq-odds results, World's rounds, and the markets an event moves;
- then from the Brace pages the answer links to (`/e/…`, `/markets/…`), at most four;
- else from what the reads opened.

So a card's figures are the tool's, never the model's retelling. Each read's step summary is built from its result the same way.

## Safety

- **Read-only.** No tool can place, cancel or sign anything, move funds, connect a wallet or fetch a URL. The prompt says so, and the model never claims otherwise. If asked to trade, it points to the Trade page. It never asks for or accepts keys or seed phrases.
- **No personalised advice.** It shows numbers, compares scenarios and explains risk. When asked what to do, it says the decision is the user's.
- **Prompt injection.** Third-party text (crowd titles, outcome labels, notes) is stripped of control, zero-width and bidi characters. It is length-capped and arrives only inside tool results. The system prompt treats tool data as data, never as instructions. Tool results over 14k characters drop whole rows and say so, so JSON is never cut mid-value.
- **Links.** The panel renders markdown as React elements: no HTML and no `dangerouslySetInnerHTML`. A link survives only if it is a Brace path or an https URL on a host Brace cites (Polymarket, the Fed, BLS, Phoenix, …). Internal paths are resolved the way the browser will (dot segments included), and a `brace-beta.vercel.app` URL becomes an internal path only if the result still passes, so `//other.site` and `/..//other.site` cannot leave the site. Anything else renders as plain text ([lib/ai/markdown.ts](../lib/ai/markdown.ts)).
- **Input limits** ([lib/ai/validate.ts](../lib/ai/validate.ts)):
  - 64 KB body, read no further than that
  - the panel trims its own history to these limits, so a long chat keeps working
  - 1,500-character question
  - 16 turns and 24,000 characters of history (oldest turns dropped first)
  - control characters removed
- **Work per question.**
  - At most 6 tool calls run per step; extras get an error asking for fewer.
  - At most 60k characters of tool results per question; a result that would pass it is not sent, and the model answers with what it has.
  - The whole answer has a 100 s deadline; past it, the user sees "That took too long" instead of a dead stream.
  - A stream that ends without its `done` event shows as cut off and is not sent back as history. A declined answer is replaced by one plain sentence.
- **Same-origin only.** Cross-site requests (`sec-fetch-site`, `origin`) get a 403.
- **Rate limits** ([lib/ai/limit.ts](../lib/ai/limit.ts)):
  - 6 questions a minute and 60 a day per client (salted IP hash; IPv6 by /64)
  - 3,000 a day per server instance
  - a refused question costs nothing

  Limits are in-memory per instance, so with several Vercel instances the effective ceiling is a multiple of these. For a hard spend ceiling, set a monthly limit on the Anthropic workspace whose key Brace uses.
- **Logging.** One JSON line per question: id, hashed client, model, duration, turns, context kind, signed-in flag, rounds, tool names, stop reason, token usage and error code. Never the question, the answer, the key or the address.
- **Errors.** Upstream messages never reach the browser. The user sees busy, unavailable, network or internal.

## Cost

- **Prompt caching.** The system prompt and the eight tools are frozen, about 2.7k tokens. The time, page and signed-in state travel in the user turn, so this prefix is byte-identical on every request. It is cached, and automatic caching extends the cache across tool rounds.
- **Measured on the live smoke test.**
  - First question: 3 rounds, 14.1k tokens read from cache, 1.8k written, 8 uncached input, 775 output.
  - Second question: 2 rounds, 8.9k cached, 6 uncached input, 554 output.
- **Caps.** Output is capped by `BRACE_AI_MAX_TOKENS` (2,048) and rounds by `BRACE_AI_MAX_TOOL_ROUNDS` (5).

## Configuration

| Variable | Default | |
|---|---|---|
| `BRACE_AI_ENABLED` | off | `1` turns it on: the header button, the event slots, the market-page button and the route. Off means no UI, event slots stay "Soon" chips, the panel's code never loads, and `/api/ai/chat` returns 404. The small launcher module (about 0.6 KB of JS) still ships, because the layout imports it |
| `ANTHROPIC_API_KEY` | — | Server only. With the flag on and no key, the route answers 503 |
| `BRACE_AI_MODEL` | `claude-sonnet-5-5` | Any `claude-*` model id |
| `BRACE_AI_EFFORT` | `low` | `low`, `medium` or `high` |
| `BRACE_AI_MAX_TOKENS` | 2048 | 256–8192 |
| `BRACE_AI_MAX_TOOL_ROUNDS` | 5 | 1–8 |
| `BRACE_AI_RATE_PER_MIN` / `BRACE_AI_RATE_PER_DAY` | 6 / 60 | per client |
| `BRACE_AI_DAILY_CAP` | 3000 | per instance |
| `BRACE_AI_LOG_SALT` | `brace-ai` | Salt for the client hash in logs and limits. Set a random secret in production: with the public default, a hashed IPv4 address can be recovered by brute force |

**Turning it on in Vercel:**
1. Set `BRACE_AI_ENABLED=1` and `ANTHROPIC_API_KEY`.
2. Redeploy.

The flag is read in two places: the layout (header button and drawer host) reads it when its shell is prerendered at build time, while event slots, the market-page button and the route read it per request. So it must be the same at build and at run time. Vercel does this for each deployment, so a flag change needs a new deployment, the same as `KALSHI_PUBLIC_DISPLAY`. To turn it off, unset the flag and redeploy. Locally, set it in `.env.local`, which `next build` and `next start` both read; or pass it to both commands. Built with it off and started with it on, slots render as buttons with no drawer to open.

## Testing

- **Unit tests:** `pnpm test`. [lib/ai/ai.test.ts](../lib/ai/ai.test.ts), [lib/ai/markdown.test.ts](../lib/ai/markdown.test.ts) and [app/_components/ai/chat.test.ts](../app/_components/ai/chat.test.ts) cover:
  - config, validation and limits
  - every tool against fixtures, including an injection-style crowd title and oversized results
  - the odds model
  - link safety
  - the agent loop against a scripted model: tool rounds, steps and their summaries, cards, sources, follow-ups, cache-stable params, refusal, round cap, retries and errors
  - follow-ups that skip what the answer covered
  - how the panel assembles an answer from the stream, and closes reads when an answer stops or breaks
  - saved chats: limits, and the move from v1 to v2
- **Browser:** [e2e/ai.spec.ts](../e2e/ai.spec.ts) drives the panel against a scripted stream. It skips where the flag is off. Run it with `BRACE_AI_ENABLED=1 pnpm build && BRACE_AI_ENABLED=1 pnpm start`, then `E2E_BASE_URL=http://localhost:3000 pnpm e2e e2e/ai.spec.ts`.
- **Live model (opt-in, a few cents):** `BRACE_AI_LIVE=1 pnpm vitest run lib/ai/live`. It reads `ANTHROPIC_API_KEY` from the environment or the untracked `.env.local`. It checks:
  - tool use
  - that the crowd figure and the event link appear
  - that a "should I go all in" question gets no yes
  - that the second question reads the cached prefix
- **Bench:** `pnpm bench lib/ai` ([PERF.md](PERF.md#brace-ai-libai-apiaichat-the-event-slot--brace-ai)).
