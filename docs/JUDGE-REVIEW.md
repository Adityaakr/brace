# Judge review: Brace Markets, read the way an AI judge reads it

This is an honest audit of the repository as a judge for the Solana
Foundation **Perps & Prediction Markets** hackathon would read it: a person
skimming the README, or an AI agent given the repo URL and told to score it.
It scores the repo before this pass, lists every gap found, and records how
each gap was closed.

- **Before:** `Adityaakr/brace` at `6d087e6` (Dec 8 2026, 08:11 UTC).
- **After:** this pass (README rewrite, on-chain ledger, agent surface,
  diagrams, references, doc fixes).

## The rubric

The hackathon page asks one question of the main track: *"could this be a
real product that people will actually use?"* Judges look for a real user
and problem, a working end-to-end demo, a reason it belongs on Solana, and
quality of execution. World and Phoenix are among the judging partners. The
page also asks a project that builds on earlier work to say what it added
during the hackathon.

Brace is scored on those four, plus two that decide how an AI judge scores
the first four: can it **verify** the claims, and can it **find** them fast.
The weights are this review's own, not the hackathon's.

| # | Criterion | Weight | What a 10 looks like |
|---|---|---|---|
| A | Real user and problem, with evidence | 20% | A named user, a sized problem with cited numbers, and outside voices asking for it |
| B | Working end-to-end demo | 20% | A live link, a two-minute path with exact clicks and expected results, real data |
| C | Why Solana: depth of Phoenix, World, Jupiter and Solana use | 20% | Program ids, accounts, endpoints and instructions named; things only Solana makes possible |
| D | Quality of execution | 15% | Tests with counts, CI green, measured performance, a clear codebase |
| E | Proof and verifiability | 15% | Every on-chain action with a signature; modeled numbers labelled; results reproducible by command |
| F | Agent legibility | 10% | `llms.txt`, an accurate `AGENTS.md`, a machine-readable claims manifest, an API an agent can call |

## Scores

Three reads, all on the same rubric:

- **Before**: this review's first read of `6d087e6`.
- **Independent**: a second reviewer given only the repo, the live site and
  the rubric, after the first docs pass (`fffbd08`). It found nine factual
  errors and several overclaims, listed [below](#an-independent-read).
- **After**: this review again, once those were fixed. It drops below the
  first pass's own estimate (9.4) because the independent read was right
  about things no document can change.

| # | Criterion | Before | Independent | After | What decides it |
|---|---|---|---|---|---|
| A | User and problem | 7.0 | 5.5 | 8.0 | The README now opens with the problem, cited numbers and public references checked word for word. Held down by Brace's own scan: Phoenix traders hold little leverage today (594 of 597 positions under 1% over the Fed's window), which the README now says plainly |
| B | Working demo | 8.0 | 6.5 | 8.0 | A two-minute path with exact clicks and expected results, checked on production. Held down by no mainnet write yet, a low-risk demo wallet (the path now says so and uses the 20x ticket for the risky case), and no video |
| C | Why Solana | 8.0 | 7.5 | 8.5 | Program ids, accounts, endpoints and instructions named per integration. The Timeout CPI into Phoenix is proven on devnet against a stand-in and on a local validator against Phoenix's binary, not on mainnet |
| D | Execution | 8.5 | 7.5 | 9.0 | 884 unit tests, 140 Playwright runs, Rust tests, measured performance. The Rust workflow had never run on this repository; it now has a manual trigger and runs on program changes |
| E | Proof | 4.5 | 6.5 | 8.0 | 21 devnet signatures with what each proves, the first live receipt (Dec 4 jobs: 626 positions), and the backtest with its out-of-sample ratio up front. No mainnet transaction yet |
| F | Agent legibility | 3.0 | 7.5 | 9.5 | `llms.txt` with a glossary, `llms-full.txt`, `AGENTS.md`, a claims manifest with a machine check per claim where one exists, OpenAPI 3.1, all served by the site and kept in step by a test |
| | **Weighted** | **6.9** | **6.8** | **8.4** | |

Before: 0.2·7.0 + 0.2·8.0 + 0.2·8.0 + 0.15·8.5 + 0.15·4.5 + 0.1·3.0 = 6.85.
Independent: 0.2·5.5 + 0.2·6.5 + 0.2·7.5 + 0.15·7.5 + 0.15·6.5 + 0.1·7.5 = 6.75.
After: 0.2·8.0 + 0.2·8.0 + 0.2·8.5 + 0.15·9.0 + 0.15·8.0 + 0.1·9.5 = 8.40.

These are the team's own scores, so read them as a self-assessment with its
working shown. What keeps it under 10 is listed under
[Still open](#still-open): no outside user has traded through Brace yet, the Timeout
program not on mainnet, the first memo commitment still pending, low
leverage on Phoenix today, alerts off in production, and no demo video.

## An independent read

A second reviewer read the repository cold after the first pass, checked its
claims against the code and the live API, and reported the following. Each
was confirmed and fixed in the docs unless it says otherwise.

| # | Finding | Fix |
|---|---|---|
| I1 | The README said the Rust program tests run in CI; on the public copy the reviewer read, `timeout-program.yml` had never run (its path filter had not fired) | The workflow gained a manual trigger. In this repository it has run 6 times since Dec 3 (5 green), and [green on Dec 8](https://github.com/Adityaakr/brace/actions/runs/48032825228): fmt and clippy on both programs, 15 unit and property tests, the golden test; the fork tests skip without Phoenix's binaries. The README says what CI runs and what runs locally |
| I2 | "Alerts by web push, email or Telegram" listed as live; production's `/api/alerts/config` has every channel off | Stated as built but not configured; added to Limitations |
| I3 | `.env.example` lacked `BRACE_ATTEST_SECRET` (required to buy on World), `JUPITER_API_KEY`, `USAGE_SALT`, `BRACE_ADMIN_TOKEN`, `NEXT_PUBLIC_TIMEOUT_NETWORK` | Added, each with what it does |
| I4 | "`solana:signTransaction` only": wallets without it fall back to `signAndSendTransaction` | Stated as it is |
| I5 | `docs/API.md` put the venue at-risk threshold at 5%; the code and the API use 25% | Corrected, in the route's comment too |
| I6 | The OpenAPI `event` parameter accepted "a release id"; only macro ids work (earnings ids answer 404) | Described exactly |
| I7 | ONCHAIN.md said the venue scan runs every 15 minutes; it re-scans on read once 15 minutes old | Corrected |
| I8 | `llms.txt` and the manifest put the Phoenix backtest (32 releases) under "62 releases" | Split per source |
| I9 | The Blink was "rendered by wallets and X"; that needs Dialect registration, not done | Stated; added to Limitations |
| I10 | Overclaims: "works end to end" with no mainnet write; "CPIs Phoenix's delegated orders" without saying where; the backtest's 1.11 is partly in sample; the pitch said "the odds the release liquidates it" when the headline is mostly ordinary volatility through the hold | Each reworded: reads vs writes, devnet stand-in and local validator, the out-of-sample 1.25 up front, and a pitch that separates the hold from what the release adds |
| I11 | The first memo commitment (trade balance) moves FX only and may commit an empty snapshot | Said so; the Fed on Dec 9 is named as the first with positions, with a machine check |
| I12 | Usage figures read as traction; 608 of the 904 quotes came on Dec 5–6, with one wallet each day | Labelled as testing |
| I13 | Brace's own scan shows almost no at-risk Phoenix positions, and the demo wallet is low risk | Said plainly in "What Phoenix looks like today" and in the judge path; the product value is pricing a new order before it is opened |
| I14 | The first live receipt (Dec 4 jobs: 626 positions, 1 touched against 0.4 expected) was undersold | Now in the README, ONCHAIN.md and the manifest |
| I15 | Agents: two manifest checks needed a browser, the window odds have two names across APIs, `llms.txt` had no glossary, `llms-full.txt` is about 250 KB | A curl check for commitments, the naming spelled out in OpenAPI and `llms.txt`, a glossary, and a size note |

## What a judge sees first, before this pass

1. **The README opened on a feature sentence**, not a problem: "Brace Markets
   trades on two venues…". The one-line pitch, the problem and its numbers
   lived in `docs/brief.md`.
2. **No path for a judge.** The routes table listed 18 pages and no order to
   see them in, and no wallet to look at. A judge without a Phoenix position
   would not know to open `/w/J7cQ…NbrH`.
3. **No proof of anything on chain.** No signature, no explorer link, no
   program id in the README.
4. **Agents had nothing to read** but 21 Markdown files with no index: no
   `llms.txt`, no `AGENTS.md`, no manifest of claims and evidence.

## Gaps found, and how each was closed

| # | Gap | Severity | Fix | Status |
|---|---|---|---|---|
| G1 | README has no pitch, problem, user or evidence up top | High | New README: one-line pitch, the problem with cited numbers, the first user, why now | Closed |
| G2 | No two-minute judge path | High | "Judge it in two minutes": exact URLs, clicks and expected results, run on production Dec 8 | Closed |
| G3 | No architecture or flow diagrams | Medium | Two Excalidraw diagrams (sources in `docs/diagrams/`, SVGs in the README, light and dark) and three Mermaid diagrams | Closed |
| G4 | Solana integrations not named concretely | High | Per-integration table: Phoenix (program `EtrnLz…Wih`, REST, Global Trader Index, delegated orders), World (REST, price websocket, Lander, CASH), Jupiter Prediction Markets, Solana memo, Blinks, Privy | Closed |
| G5 | No on-chain proof in the repo | High | [ONCHAIN.md](ONCHAIN.md): 21 devnet signatures read back from RPC, with what each proves, and the honest mainnet status | Closed |
| G6 | `docs/TIMEOUT.md` said the devnet run was waiting for SOL; it ran on Dec 4 | Medium | Status corrected, with links to the signatures | Closed |
| G7 | A local machine path with a personal handle in `docs/TIMEOUT.md` | High (publication rule) | Replaced with a placeholder path outside the repo (`8ac4ddb`) | Closed |
| G8 | Kalshi still named as a hedge venue or data source in `WORLD.md`, `TRADE.md`, `RECEIPTS.md` and `JUDGING-WEEK.md` after it was dropped | Medium | Each line corrected to what the code does now (Kalshi off unless `KALSHI_PUBLIC_DISPLAY=1`) | Closed |
| G9 | Testing evidence scattered | Medium | README "Testing proof": vitest 884 passed / 11 skipped in 102 files, Playwright 140 runs (70 tests × desktop and mobile), Rust fmt, clippy, 15 unit and property tests and 6 fork tests, CI link, perf numbers from PERF.md | Closed |
| G10 | Modeled vs live not separated in one place | Medium | README "What is live, what is modeled" table and the liq-odds Mermaid diagram | Closed |
| G11 | No `llms.txt` (`/llms.txt` returned 404) | High for agents | `llms.txt` and `llms-full.txt` at the repo root, served at `/llms.txt` and `/llms-full.txt`; a test keeps the copies identical | Closed |
| G12 | No `AGENTS.md` | Medium | `AGENTS.md`: commands, layout, rules, gotchas, and how to verify | Closed |
| G13 | No machine-readable claims | Medium | `docs/judge.json`, served at `/.well-known/brace.json`: each claim with evidence links and a check command | Closed |
| G14 | API documented in prose only | Medium | `docs/openapi.json` (OpenAPI 3.1), served at `/openapi.json`; curl examples checked against production | Closed |
| G15 | Hackathon rule: say what was built during the hackathon, and name open-source components | Medium | README states it: a new project, first commit Dec 3 2026, over 270 commits by Dec 8; the open-source components it builds on are named | Closed |
| G16 | "Who asked for this" evidence lived only on the landing | Medium | README References: each quote checked against its source, with link and date | Closed |
| G17 | Business model, roadmap and limitations not in the README | Medium | Added, with the limits stated plainly | Closed |
| G18 | `bracemarkets.com` does not resolve yet | Medium | The domain now serves production over HTTPS (checked Dec 8 2026); `www` 308-redirects to the apex, and `brace-beta.vercel.app` keeps serving the same deploy. Every link, the served `llms.txt`, `llms-full.txt`, OpenAPI and manifest, and `NEXT_PUBLIC_SITE_URL` in Production point at `https://bracemarkets.com` | Closed |
| G19 | No user trade relayed on mainnet (`/stats`: `phoenixOrders 0`, `worldHedges 0`) | High for "real product" | On Dec 8 2026 the founder's two wallets sent 8 real transactions through Brace on mainnet (Phoenix activation, deposits, two SOL longs; two World buys), each read back on chain and found in Brace's relay record ([ONCHAIN.md](ONCHAIN.md#7-user-trades-relayed-by-brace-mainnet)). No outside user has traded yet | Closed for the founder's tests; open for outside users |
| G20 | The Timeout program is not on mainnet | Medium | Stated plainly. Needs about 1 SOL and a Phoenix-activated wallet ([plan](TIMEOUT.md#mainnet-test-plan)) | Open |
| G21 | First memo commitment not yet on chain | Medium | Scheduled for Dec 8 12:30–13:10 UTC; [ONCHAIN.md](ONCHAIN.md#6-frozen-quotes-committed-before-each-release-mainnet) gets its signature when it lands | Open until it lands |
| G22 | No demo video | Medium | Not in this pass | Open |
| G23 | No `LICENSE` file | Low | MIT `LICENSE` added at the root on the owner's decision (Dec 8 2026); `package.json` says `"license": "MIT"`; the README's License section notes that third-party logos, marks, photos and fonts keep their owners' terms | Closed |
| G24 | The GitHub repo is private, and has no topics | High for judging: a private repo hides the code, and every repo link answers 404 without access | The site now serves every doc at its repo path (`/README.md`, `/AGENTS.md`, `/docs/*.md`, the README's diagrams), and `llms.txt`, `llms-full.txt` and the manifest link there. The code stays hidden: make the repository public before submission and add topics. Its description and homepage (`brace-beta.vercel.app`) are set | Docs served; repo still private, owner action |
| G25 | The event page prints each release's time in ET and in IST for every visitor (`fmtIst` in `app/e/[event]/page.tsx`); a judge in the US or Europe sees "12:30 AM IST" | Low | App UI, outside this docs pass; show the visitor's own zone or UTC | Open, app |
| G26 | On `/trade/SOL` the deck's leverage grid and the order ticket's risk card give different 90-minute window odds for the same position: on Dec 8 the grid read 1.7% for a 20x long and the card read 7.2%. Traced: the grid shows the market board's odds, priced at each market's stored 30-day vol (`volFor` in `lib/phoenix/board.ts`; SOL 0.70, and `/api/v1/markets?symbol=SOL` gives 0.0168 at 20x), while the card uses Phoenix's 1-minute EWMA live vol (121% that morning) | Medium | App, outside this docs pass; price the grid at live vol too, or label each with its vol | Open, app |
| G27 | Phoenix traders hold little leverage today; the target user barely appears in Brace's own venue scan | High for "real product" | Stated in the README; nothing a document can fix. It changes as Phoenix's leverage and open interest grow, or with another venue | Open |
| G28 | Alerts are off in production, so Timeout restore reminders cannot be delivered there | Medium | Configure a channel (VAPID keys, Resend or a Telegram bot) on the live project | Open, owner action |
| G29 | The Blink is not registered with Dialect | Low | Register the domain at dial.to/register | Open, owner action |

## Still open

These are the gaps a strict judge will still mark down. None of them can be
closed by writing documents.

- **The repository is private.** A judge or agent without access sees none of
  the code, and a link into the repository answers 404. The site serves
  `llms.txt`, `llms-full.txt`, the OpenAPI spec, the manifest and every doc at
  its repo path (`/README.md`, `/AGENTS.md`, `/docs/*.md`), and the agent files
  link there, so the docs read in full, but the code does not. Making the
  repository public closes it.

- **No outside user yet.** On Dec 8 the founder's own wallets sent 8 real
  transactions through Brace on mainnet: a Phoenix activation, three
  deposits, two SOL longs and two World buys
  ([ONCHAIN.md](ONCHAIN.md#7-user-trades-relayed-by-brace-mainnet)). They
  are small test trades. No one else has traded through Brace, and no reduce
  order (a Timeout cut) has landed on mainnet yet.
- **Timeout on mainnet.** Devnet and the mainnet-binary fork pass; mainnet
  needs funds and an activated Phoenix wallet.
- **The first commitment.** It is scheduled, the key and RPC preflight are
  checked by the watchdog, and the receipt verifies in the browser. Until the
  first memo lands, it is a design, not a proof.
- **A two-minute video.** Judges who will not click through a live app need it.
- **Leverage on Phoenix.** Over the Dec 9 Fed's window, 594 of 597 open
  Phoenix positions carried under 1% liq odds. The problem Brace prices is real in the
  wider market; on Phoenix today it is mostly ahead of the trade, not in the
  book.
- **Alerts and the Blink registration** are owner actions on the live project.

## How this review was done

- Read every file under `docs/`, the README, `package.json`, the CI
  workflows and the program sources.
- Hit production: `/api/v1/events`, `/api/v1/odds`, `/api/v1/markets`
  (115 markets), `/api/v1/venue/risk`, `/api/v1/wallet/J7cQ…NbrH`,
  `/api/world/status` (`live`), `/api/world/rounds?asset=SOL`, `/stats`,
  `/actions.json`, the Blink, and `POST /api/ai/chat` (answered on
  `claude-sonnet-5-5`).
- Read the Timeout program and stub venue history from devnet RPC
  (`getSignaturesForAddress`, `getTransaction`) and decoded each instruction
  from its first data byte.
- Ran `pnpm test` (870 passed, 11 skipped, 101 files before; 884 passed in 102 files after this pass, on the rebased tree), listed the Playwright
  suite (140), and ran `programs/timeout/scripts/test.sh` with the fork tests.
- Checked mainnet `getAccountInfo` for the Timeout program id (`null`: not
  deployed) and devnet (executable).
- Gave a second reviewer only the repository, the live site and the rubric,
  with no access to this review, and checked each of its findings against the
  code and the live API before fixing it ([An independent read](#an-independent-read)).
