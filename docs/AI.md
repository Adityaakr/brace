# Brace AI

An assistant inside the app. Users can ask it about markets, scheduled events, crowd odds, liq odds, their own positions and how Brace works. Every figure in an answer comes from Brace's own live data, with its source. It is **off by default**.

Screens: [ai-panel-desktop.jpg](screens/ai-panel-desktop.jpg), [ai-panel-phone.jpg](screens/ai-panel-phone.jpg), [ai-panel-empty-desktop.jpg](screens/ai-panel-empty-desktop.jpg), [ai-thinking-live.jpg](screens/ai-thinking-live.jpg), [ai-thinking-done.jpg](screens/ai-thinking-done.jpg).

## Where it is

- **Header, every app page.** The **Ask AI** button sits next to search. On phones (under 480 px) the header has no room, so a floating button above the tab bar takes over. On `/trade` it sits higher, clear of the Buy/Sell bar.
- **Every event surface.** Calendar rows and the featured event on `/events`, the event cards above `/markets`, and the event page all render one slot, `AskBrace` (contract in [app/_lib/ai.ts](../app/_lib/ai.ts)). With Brace AI on, it opens the panel about that event with a question filled in: what it means for Phoenix perps and your positions, and how markets moved after it before. Off, it is a quiet "Soon" chip.
- **Market pages** (`/markets/[symbol]`). **Ask about SOL** opens it with that market as context.
- A filled-in question is never sent on its own: nothing goes to the model until the user presses Send.

**The panel.**
- A 460 px slide-over, full screen on phones. Escape closes it.
- Suggested questions per context.
- Answers stream token by token. While one is pending, the panel shows "Thinking" with a live clock and, under it, the data read right now ("Opening the event", "Reading the market"), each new step replacing the line with a short letter-by-letter cascade ([Thinking.tsx](../app/_components/ai/Thinking.tsx): `AgentProgress` and `ReasoningText`, which also has swap and scramble variants). Once done, the steps collapse to one quiet line, "Used 3 sources · 9.5s", that opens to the steps and the sources' official marks. Every transition stands still under `prefers-reduced-motion`.
- Mini-cards for the events and markets the answer links to.
- A "Sources:" line under each finished answer: where its data came from (the event's issuer, Polymarket, Phoenix), each as its official mark through `SourceBadge`, one per brand.
- Stop, retry and new-chat controls.
- The conversation lasts for the browser session.
- The panel's code (6.1 KB gz JS and 2.4 KB gz CSS) loads on the first open, or when the browser is idle.

## How it works

**The endpoint.** `POST /api/ai/chat` ([route](../app/api/ai/chat/route.ts)) takes `{ messages, context? }` and streams NDJSON events:
- `meta`
- `tool` (a data read is running)
- `text` (answer deltas)
- `cards`
- `sources` (where the data came from; none for a declined or stopped answer)
- `done` or `error`

**The model.** Claude via `@anthropic-ai/sdk`. The model id is `BRACE_AI_MODEL`, default `claude-sonnet-5-5`. Effort is `low`, and adaptive thinking is left on. A manual tool loop in [lib/ai/agent.ts](../lib/ai/agent.ts) runs at most 5 rounds, and independent tool calls run in parallel. Declined questions fall back server-side (`fallbacks: "default"`). After a mid-answer fallback, only the declined model's text goes back to the model: its thinking and tool calls are dropped, and the tool calls never run.

**The tools.** There are eight, all read-only ([lib/ai/tools.ts](../lib/ai/tools.ts)). They read the same cached sources the pages read ([app/_lib/aisource.ts](../app/_lib/aisource.ts)):

| Tool | Reads |
|---|---|
| `list_events` | the calendar (60 days ahead, 30 back), by category, impact or market |
| `get_event` | one event: the crowd's outcomes, consensus/prior, the markets it moves with 1σ move and liq odds, how BTC, ETH and SOL moved in the hour after past releases of the same kind (the reactions study, where measured), same-day events, receipt |
| `get_market` / `list_markets` | Phoenix markets: mark, 24h, OI, volume, funding, next event, event risk |
| `get_crowd_odds` | a Polymarket/Hyperliquid question by catalog key |
| `get_world_markets` | World's open Up/Down rounds for an asset (5 min, 15 min, 1 hour): price to beat, Up probability, asks, time left, settlement rule |
| `liq_odds` | Brace's model for any market, side and leverage through an event: the same engine and margin tiers as the board |
| `my_positions` | the signed-in device's saved wallet (the `brace_book` cookie), read-only: positions, liq distance, odds through the next event |

**Grounding.** The system prompt ([lib/ai/prompt.ts](../lib/ai/prompt.ts)) requires every live number to come from a tool, with its source and read time. If a figure is missing, the model says so instead of estimating. Answers link to Brace pages (`/e/…`, `/markets/…`), and the panel turns those links into cards.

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

- **Unit tests:** `pnpm test`. [lib/ai/ai.test.ts](../lib/ai/ai.test.ts) and [lib/ai/markdown.test.ts](../lib/ai/markdown.test.ts) cover:
  - config, validation and limits
  - every tool against fixtures, including an injection-style crowd title and oversized results
  - the odds model
  - link safety
  - the agent loop against a scripted model: tool rounds, cache-stable params, refusal, round cap, retries and errors
- **Browser:** [e2e/ai.spec.ts](../e2e/ai.spec.ts) drives the panel against a scripted stream. It skips where the flag is off. Run it with `BRACE_AI_ENABLED=1 pnpm build && BRACE_AI_ENABLED=1 pnpm start`, then `E2E_BASE_URL=http://localhost:3000 pnpm e2e e2e/ai.spec.ts`.
- **Live model (opt-in, a few cents):** `BRACE_AI_LIVE=1 pnpm vitest run lib/ai/live`. It reads `ANTHROPIC_API_KEY` from the environment or the untracked `.env.local`. It checks:
  - tool use
  - that the crowd figure and the event link appear
  - that a "should I go all in" question gets no yes
  - that the second question reads the cached prefix
- **Bench:** `pnpm bench lib/ai` ([PERF.md](PERF.md#brace-ai-libai-apiaichat-the-event-slot--brace-ai)).
