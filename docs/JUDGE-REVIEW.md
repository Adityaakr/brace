# Judge review: Brace Markets, read the way an AI judge reads it

This is an honest audit of the repository as a judge for the Solana
Foundation **Perps & Prediction Markets** hackathon would read it: a person
skimming the README, or an AI agent given the repo URL and told to score it.
It scores the repo before this pass, lists every gap found, and records how
each gap was closed.

- **Before:** `builderbroxd/brace-market` at `33d0b70` (Dec 8 2026, 08:11 UTC).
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

| # | Criterion | Before | After | Why it moved |
|---|---|---|---|---|
| A | User and problem | 7.0 | 9.5 | The problem and its evidence were in `docs/brief.md` and `docs/PROOF-REFERENCES.md` but not in the README. The README now opens with the problem, the numbers and their sources, the first user, and a References section of public statements checked word for word |
| B | Working demo | 8.0 | 9.5 | The live site works on real data (World live, Brace AI on, 115 Phoenix markets). There was no judge path. Now there is a two-minute path with exact clicks and expected results, checked against production on Dec 8. No demo video yet |
| C | Why Solana | 8.0 | 9.5 | The depth was real (Phoenix's on-chain trader index, a Pinocchio program that CPIs Phoenix's delegated orders, World's Lander, Solana memo commitments, a Blink) but invisible from the README. A per-integration table now names program ids, accounts, endpoints and instructions |
| D | Execution | 8.5 | 9.5 | 870 passing unit tests, 140 Playwright runs, Rust program tests, green CI and a 1,800-line performance log were already there. The README now reports them with counts and commands, and links the CI |
| E | Proof | 4.5 | 9.0 | No signature appeared anywhere in the repo, and `docs/TIMEOUT.md` said the devnet run was still waiting for SOL when it had run on Dec 4. All 21 devnet transactions are now in [ONCHAIN.md](ONCHAIN.md) with what each proves. Mainnet holds no Brace transaction yet, and the docs say so |
| F | Agent legibility | 3.0 | 9.5 | `/llms.txt` returned 404, there was no `AGENTS.md`, no claims manifest and no OpenAPI. All four now exist and are served by the site |
| | **Weighted** | **6.9** | **9.4** | |

Before: 0.2·7.0 + 0.2·8.0 + 0.2·8.0 + 0.15·8.5 + 0.15·4.5 + 0.1·3.0 = 6.85.
After: 0.2·9.5 + 0.2·9.5 + 0.2·9.5 + 0.15·9.5 + 0.15·9.0 + 0.1·9.5 = 9.43.

These are this review's own scores, written by the team that built Brace, so read them as a self-assessment with its working shown. What keeps it under 10 is listed under [Still open](#still-open): no user
trade relayed on mainnet yet, the Timeout program not on mainnet, the first
memo commitment still pending, and no demo video.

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
| G7 | A local machine path with a personal handle in `docs/TIMEOUT.md` | High (publication rule) | Replaced with a placeholder path outside the repo (`89d3f2c`) | Closed |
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
| G18 | `bracemarkets.com` does not resolve yet, and the README linked `brace-beta.vercel.app`, a deploy of an earlier copy of the code | Medium | Every link now points at `brace-market.vercel.app`, which deploys from this repository's `main`, so the site a judge opens is the code they read; switch to the domain once it resolves | Closed for the link; the domain is open, not code |
| G19 | No user trade relayed on mainnet (`/stats`: `phoenixOrders 0`, `worldHedges 0`) | High for "real product" | Stated plainly in README and ONCHAIN.md. Needs a real trade on mainnet | Open |
| G20 | The Timeout program is not on mainnet | Medium | Stated plainly. Needs about 1 SOL and a Phoenix-activated wallet ([plan](TIMEOUT.md#mainnet-test-plan)) | Open |
| G21 | First memo commitment not yet on chain | Medium | Scheduled for Dec 8 12:30–13:10 UTC; [ONCHAIN.md](ONCHAIN.md#6-frozen-quotes-committed-before-each-release-mainnet) gets its signature when it lands | Open until it lands |
| G22 | No demo video | Medium | Not in this pass | Open |
| G23 | No `LICENSE` file | Low | An owner's choice; not added here | Open, owner decision |
| G24 | The GitHub repo has no description, topics or homepage | Low | A repository setting, not a file | Open, owner action |
| G25 | The event page prints each release's time in ET and in IST for every visitor (`fmtIst` in `app/e/[event]/page.tsx`); a judge in the US or Europe sees "12:30 AM IST" | Low | App UI, outside this docs pass; show the visitor's own zone or UTC | Open, app |
| G26 | On `/trade/SOL` the deck's leverage grid and the order ticket's risk card give different 90-minute window odds for the same position: on Dec 8 the grid read 1.7% for a 20x long and the card read 7.3% (at 121% live vol). The grid looks to use a different vol input; not yet traced | Medium | App, outside this docs pass; one vol for both, or say which each uses | Open, app |

## Still open

These are the gaps a strict judge will still mark down. None of them can be
closed by writing documents.

- **No real trade relayed yet.** Every buy and order path is built and tested
  against live quotes, but `/stats` counts 0 Phoenix orders and 0 World
  hedges relayed by Brace in the last seven days. One real World hedge from a
  non-restricted region, and one real Phoenix reduce order, would close it.
- **Timeout on mainnet.** Devnet and the mainnet-binary fork pass; mainnet
  needs funds and an activated Phoenix wallet.
- **The first commitment.** It is scheduled, the key and RPC preflight are
  checked by the watchdog, and the receipt verifies in the browser. Until the
  first memo lands, it is a design, not a proof.
- **A two-minute video.** Judges who will not click through a live app need it.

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
