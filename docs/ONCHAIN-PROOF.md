# On-chain actions, tested end to end

This page covers every action in Brace that writes to Solana. For each one it
gives the code path, the program it touches on each network, who signs it,
and the run that shows it goes through. [ONCHAIN.md](ONCHAIN.md) records what
Brace has done on chain. This page tests each path a user can take.

All runs are from December 8, 2026. Each devnet signature below was read back
from the public devnet RPC that day: all are finalized, and none failed.

| Area | Network | Result | How |
|---|---|---|---|
| [Timeout program](#devnet-run-timeout-and-receipts): arm, cut, restore, close, revoke, cancel | Solana devnet | **19/19 checks pass**, 4 runs; the last on the [upgraded, audited program](#after-the-upgrade-to-the-audited-program) | Sent through the app's own routes. Two runs went over HTTP to a production build. Each transaction was confirmed on chain, and the accounts it changed were read back |
| [Security fixes on the deployed program](#after-the-upgrade-to-the-audited-program): B7-01, B7-02, B7-03, B7-12 | Solana devnet | **15/15 checks pass** | `pnpm onchain:audit`, after the devnet program was upgraded to the reviewed code |
| [Failure paths](#failure-paths): no SOL, wrong signer, expired blockhash, program errors | Solana devnet | **All pass**: each gives a specific sentence, not a raw code | The same runs |
| [Receipts memo](#devnet-run-timeout-and-receipts) commitment and read-back | Solana devnet | **Pass** | The production commit code, then `readOnChain` |
| [Phoenix actions](#phoenix-on-mainnet-simulated-only): order, cancel, TP/SL, deposit, withdraw, margin moves, activation | Mainnet, **simulated only** | **13/13 checks pass** | Phoenix has no devnet. Each action is built through `buildTransaction`, and its exact bytes are simulated. Nothing is signed or sent |
| [World hedges](#not-tested-and-why) | Mainnet only | **Not tested on chain** | No devnet, and no World key in this environment |
| [What the harness found](#what-the-harness-found) | | **6 bugs fixed**, 5 of them on mainnet paths | Commits listed below |

## Run it

| Command | What it does | Needs |
|---|---|---|
| `pnpm onchain:devnet` | Sends every Timeout action through the app's route handlers on public devnet. It confirms each transaction and reads the state it left | A trader with 0.3 devnet SOL ([funding](#funding)) |
| `APP_URL=http://localhost:3117 pnpm onchain:devnet` | The same checks, over HTTP against a running server. Start the server with the devnet settings the script prints | The same |
| `pnpm onchain:audit` | The security review's proofs of concept against the deployed Timeout program ([SECURITY.md](SECURITY.md#deployed-on-devnet)). Run `pnpm onchain:devnet` first, with the same `OUT_DIR` | The harness's keys |
| `pnpm onchain:phoenix-sim` | Builds and simulates every Phoenix action on mainnet through the same code as `POST /api/trade/build`. It signs nothing and sends nothing | Nothing |

- **Output.** Each command prints a table and writes a JSON proof to `OUT_DIR` (default `.devnet/onchain/`, gitignored). It exits 0 only when every check passes.
- **CI.** The workflow [`onchain-devnet.yml`](../.github/workflows/onchain-devnet.yml) runs both commands on demand and keeps the JSON proofs as artifacts.
- **Cluster checks.** The devnet harness refuses to run unless the RPC's genesis hash is devnet's `EtWTRA…rZBG` (exit 2). The Phoenix check refuses unless it is mainnet's `5eykt4…2N9d`.
- **Keys.** The harness creates throwaway keys under `OUT_DIR/keys/`, mode 0600 and gitignored.
- **Mainnet.** Nothing in either script can send a mainnet transaction.

### Funding

Devnet's RPC faucet was closed on Dec 8, 2026 ("The RPC faucet is closed on
this cluster", HTTP 410). The harness tries the faucet first. If that fails,
it moves 1 SOL from `FUND_KEYPAIR`, a devnet keypair file. Without either, it
prints the address that needs SOL and exits 3. In CI the `DEVNET_FUND_KEYPAIR`
secret plays that role, and exit 3 becomes a warning.

The recorded runs used a trader funded with 2 devnet SOL from the Timeout
deployer
([`5QC68T…tEsW`](https://explorer.solana.com/tx/5QC68Tu2Jbdfnmq5kK9VR1LfUioSF15GL9pPQT17P4rBUFBChuKd78skVS13oqC6B9fzRKeKzuwfd3KryxH2tEsW?cluster=devnet)).

## Every on-chain action

Every user write follows one pattern:

1. Build and simulate on the server.
2. The user's wallet signs those exact bytes.
3. Brace relays the signed bytes and waits for confirmation.

Brace holds no user key. The only server keys are Brace's own: the receipts
commit key and a keeper key.

| Action | Where in the app | Code path | Program, mainnet | Program, devnet | Signer | Tested here |
|---|---|---|---|---|---|---|
| Activate a Phoenix account | Order ticket, Account panel | `planActivate` in `lib/trade/server/actions.ts`, using Phoenix's instruction API. Sent by `sendViaPhoenixOnboarding` (relay `phoenix-onboard`) | Phoenix Eternal `EtrnLz…jWih` | none (no devnet) | Trader (fee payer and authority), then Phoenix's onboarder co-signs | F3, simulated |
| Market or limit order, including reduce-only cuts and restores | Order ticket, position close, Neutralize cut, Restore ticket, armed plays | `planOrder` in `lib/trade/server/actions.ts` | Phoenix | none | Trader | P1, P2, P8, F1, F4, simulated |
| Cancel orders | Open orders tab | `planCancel` | Phoenix | none | Trader | P3, simulated |
| Take profit / stop loss | Order ticket, Positions tab | `planTpsl` | Phoenix | none | Trader | P4, simulated |
| Deposit USDC | Funds dialog | `planDeposit` | Phoenix, SPL Token, Associated Token, Ember (Phoenix's USDC wrapper) | none | Trader | P6, simulated |
| Withdraw USDC | Funds dialog | `planWithdraw` | The same four | none | Trader | P5, F2, simulated |
| Move margin between cross and isolated | Neutralize shield, armed plays, Funds dialog | `planTransfer` | Phoenix | none | Trader | P7, P7b, simulated |
| Arm a Timeout play (with the venue permission grant) | No button yet; `POST /api/timeout/arm` | `lib/timeout/server/arm.ts`, then relayed by `POST /api/trade/send` | Timeout `tmoX8b…DG82` is **not deployed on mainnet** | Timeout `tmoX8b…DG82` and the stub venue `StbhWC…QLV6` | Trader, once | A1–A3, C1, X1, X3, **on devnet** |
| Cut, restore, close | No UI; the keeper | `runKeeperRound` in `lib/timeout/server/keeper.ts` (`scripts/timeout-keeper.ts` runs it) | not deployed | Timeout, with a CPI into the venue | Keeper key (permissionless) | A4–A8, **on devnet** |
| Cancel a play, revoke the permission | No button yet | `buildCancelInstruction` and `revokePermissionIx` in `lib/timeout/instructions.ts`, then relayed by `POST /api/trade/send` | not deployed | Timeout and the stub venue | Trader | A9, C2, C4, **on devnet** |
| Path B guard (pre-signed reduce order on a durable nonce) | No UI | `buildGuardInstruction`, driven by `scripts/timeout-smoke.ts` | not deployed | Timeout and the stub venue | Trader | Not in this harness; see [ONCHAIN.md §3](ONCHAIN.md#3-path-b-a-pre-signed-guarded-reduce-order-devnet) |
| Buy a World hedge or floor | Neutralize hedge, Predictions | `POST /api/world/order` (World builds the transaction; Brace re-quotes it, checks the region and binds a token), then `POST /api/world/submit` (`lib/world/land.ts` checks the signed message; World's Lander co-signs and sends), then `/api/world/confirm` | World's programs; paid in USDC and settled in CASH `CASHx9…CASH` | none (no devnet) | Trader, then World co-signs | [Not tested on chain](#not-tested-and-why) |
| Commit frozen quotes before a release | No UI; cron `/api/cron/receipts` | `ensureCommitted` in `lib/receipts/commit.ts` | Memo `Memo4c…3oAH` | the same | Brace's commit key (server) | R1, **on devnet**; mainnet in [ONCHAIN.md §6](ONCHAIN.md#6-frozen-quotes-committed-before-each-release-mainnet) |

Reads that go with these writes:

- `GET /api/timeout/plays` lists a wallet's plays by `getProgramAccounts`. A3 checks it.
- `readOnChain` in `lib/receipts/verify.ts` reads a commitment memo back. R1 checks it.
- The Phoenix venue scan is covered in [ONCHAIN.md §5](ONCHAIN.md#5-every-phoenix-trader-read-from-chain-mainnet-read-only).

## Devnet run: Timeout and receipts

These three runs were against the program deployed on Dec 4, before the
security review's fixes. The run on the upgraded program is
[below](#after-the-upgrade-to-the-audited-program).

The last of them started at 12:25 UTC on Dec 8, 2026, over HTTP against a
production build (`pnpm build && pnpm start`). That server was started with
`SOLANA_RPC_URL=https://api.devnet.solana.com` and
`NEXT_PUBLIC_TIMEOUT_NETWORK=devnet`. It passed 19 of 19 checks. The two
earlier runs also passed 19 of 19: one with the route handlers in process
(12:06 UTC), and one over HTTP (12:18 UTC).

| | Address |
|---|---|
| Trader (throwaway) | [`BSvwthPhMoX81K4LjDRVPRzugeXbcSwUqn3XgRaehKSJ`](https://explorer.solana.com/address/BSvwthPhMoX81K4LjDRVPRzugeXbcSwUqn3XgRaehKSJ?cluster=devnet) |
| Keeper (throwaway) | [`3QMf3a7zzJUKon6jmBFo3nhFbKFYc11JpX3o98EAQU1o`](https://explorer.solana.com/address/3QMf3a7zzJUKon6jmBFo3nhFbKFYc11JpX3o98EAQU1o?cluster=devnet) |
| Commit key (throwaway) | [`AqA7aRgxmxbccfyvCxsvyMkpkAzXt31V2c7J2E73EumD`](https://explorer.solana.com/address/AqA7aRgxmxbccfyvCxsvyMkpkAzXt31V2c7J2E73EumD?cluster=devnet) |
| Unfunded wallet (never holds SOL) | `HsHWENVWCR55szHDsxD1KG5Cfi2EtrwnXRVC3KAtxvrt` |
| Stub venue trader account (20 SOL long at $150) | [`51t1GuLhSoQtNc7RtehMfb2NqtDauSGhHjD5F94boC9K`](https://explorer.solana.com/address/51t1GuLhSoQtNc7RtehMfb2NqtDauSGhHjD5F94boC9K?cluster=devnet) |

| # | Action | Through | Signer | What was checked on chain | Signature |
|---|---|---|---|---|---|
| V1 | Stub venue fixture: SOL market at $150, trader account, 20 SOL long | script | trader | confirmed | [`BSbEFB…kVVP`](https://explorer.solana.com/tx/BSbEFBQAAPmMJ75YB2heJaTi19xAzgx6wigyRENLhQfpwSds5LQyhbPn3AFRK4angSUjoQXmSoAsMRc7Ji2kVVP?cluster=devnet) |
| A1 | Arm: build and simulate the owner's one transaction | `POST /api/timeout/arm` | | HTTP 200, network devnet, simulation ok, 9,607 CU | |
| A2 | Arm: the wallet signs the exact bytes, Brace relays them | `POST /api/trade/send` | trader | confirmed, slot 530,820,394 | [`3maxdi…1Egny`](https://explorer.solana.com/tx/3maxdi1PNRvUJ6MSUL2bwQ6bdSJACG17pb5jwdSxzLJX3FLfQ9a1dE1fGFLUPw4Yjxiw8S749ErghjsfSCc1Egny?cluster=devnet) |
| A3 | Arm: state on chain and in the app | `getAccountInfo`, `GET /api/timeout/plays` | | Play status Armed, position at arm 2,000 lots, cut 1,500. Venue permission bits `0x2000`, 2 actions. The app reports phase `waiting-cut` | |
| A5 | Keeper cut inside the window (CPI delegated reduce order) | `runKeeperRound` | keeper | Position 500 lots (was 2,000). Play status Cut, 1,500 removed. App phase `waiting-restore` | [`tt7oyS…qu7h`](https://explorer.solana.com/tx/tt7oyScc1CHYm1Wu1TeXsPBfc9e85GfF9mhP9tKGMuy3oynoArBFdUGsn3aka7Yg38in5ZiUnja6At34mfgqu7h?cluster=devnet) |
| A7 | Keeper restore after the window, bounded by the cut | `runKeeperRound` | keeper | Position back to 2,000 lots. Play status Restored, 1,500 restored | [`5px48k…hzjJ`](https://explorer.solana.com/tx/5px48kiTcWuo6mVvVbWBwMKMJn4Jj1R6QmZD6KAizmu9qoa8nFqU1d2XeKaoQeF38bFeq3Ae3Q6eYzomv2EhnzjJ?cluster=devnet) |
| A8 | Keeper closes the finished play; the rent goes to the owner | `runKeeperRound` | keeper | Play account closed; owner +0.0011536 SOL | [`3pmDUA…7zPi`](https://explorer.solana.com/tx/3pmDUAyXoYeQzTKkqrkWX7iPdY24N1wVHacMFWym2FgZ7Q6d5Rw6PFPf1tKpxWng1GR89vVkC8nNbCbUWu8J7zPi?cluster=devnet) |
| A9 | Owner revokes the venue permission | `POST /api/trade/send` | trader | Permission bits `0x0` | [`bBGHJD…nv9n`](https://explorer.solana.com/tx/bBGHJDDeKoxWG2hJ6Sw3A6qMUNr3TKarJckof2wEdwRSXbVFVcr4zZfNb9wm1QFdDUFfV8kW98pgUAjJLZvnv9n?cluster=devnet) |
| C1 | Arm a second play, an hour out | `POST /api/timeout/arm`, `POST /api/trade/send` | trader | confirmed | [`3EdpP9…Q9KN`](https://explorer.solana.com/tx/3EdpP9aNzNsMMZnd71sDas3cq6TCygFXaEqsq6gBHJyrLYYzUS6LLu33T81snidN4YPyZHajPmDpm817PK2ZQ9KN?cluster=devnet) |
| C4 | Owner cancels the play and revokes, with one signature | `POST /api/trade/send` | trader | Play closed, permission bits `0x0`, owner +0.0011881 SOL (rent back, fee paid) | [`3e9x6P…KZSiS`](https://explorer.solana.com/tx/3e9x6P6SHoEtdxWCFG5oFZgqJLGd2bCv8EAYnDmaGuuePNcd763urvDmXErDe2nyAdJ7S5Yk1Z9xRzrDwQ3KZSiS?cluster=devnet) |
| R1 | Receipts: a frozen-quote memo committed before a release | `ensureCommitted` (`lib/receipts/commit.ts`) | commit key | The memo `readOnChain` reads back matches the SHA-256 | [`3KrhQd…Vibjz`](https://explorer.solana.com/tx/3KrhQdHnjMkBHQfq5LA2Wzq7UgFNcNSXCDqcQ8YLQiopJaPR8wTvP8BaqqqMHnAqa1K3xgdBNXYYXw7FrRUVibjz?cluster=devnet) |

To check them yourself:

```sh
curl -s https://api.devnet.solana.com -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"getSignatureStatuses","params":[["3maxdi1PNRvUJ6MSUL2bwQ6bdSJACG17pb5jwdSxzLJX3FLfQ9a1dE1fGFLUPw4Yjxiw8S749ErghjsfSCc1Egny"],{"searchTransactionHistory":true}]}' | jq '.result.value'
```

## After the upgrade to the audited program

At 12:59 UTC on Dec 8, 2026 the devnet Timeout program was upgraded in place
to the code the [security review](SECURITY.md) fixed (`main` at `d976f9aa`),
by the same upgrade authority:
[`XfhX87…KZUj`](https://explorer.solana.com/tx/XfhX87jAu7tZT8Z9K4bLjHdcTdBVQes3MfLrbXJHJ8MYW1jbgzwvH3micuxFsjPUwat2dTzUZ6FXE1drudgKZUj?cluster=devnet),
slot 530830252. `solana program dump` after the upgrade gives the build's
SHA-256, `ac9d5ec1…4232` (40,952 bytes). The build and hashes are in
[SECURITY.md](SECURITY.md#deployed-on-devnet).

`pnpm onchain:devnet` then passed **19 of 19** at 13:01 UTC, with the route
handlers in process. Same keys and checks as above; the arm simulated at
9,504 CU.

| # | Action | Signature |
|---|---|---|
| V1 | Stub venue fixture | [`2id7UZ…9WCt`](https://explorer.solana.com/tx/2id7UZqAfMrJjsNZYLDQeAPpiUrGre6TLJ2y4GyYWDzoKk4G1P5bY2aGF4Wbib8MUpJyWw8PRm7LAbvqMDh19WCt?cluster=devnet) |
| A2 | Arm, signed by the wallet, relayed by `POST /api/trade/send` | [`RNdxPM…FUVV`](https://explorer.solana.com/tx/RNdxPMetCnBmNQmSU9HjrhR6TmF3q48RCQaob8vvLR4buAir4MX63iZ8gR5LLWbEKNhABy44nMBQU7S3PULFUVV?cluster=devnet) |
| A5 | Keeper cut: 2,000 → 500 lots | [`2ApboL…ZaYj`](https://explorer.solana.com/tx/2ApboL3KaMWSEajEjoMtE2kUfd19fgFDkfNcdNPCxyeTsJ9SetGoLx4SC4LcBnkdkefGZrGW3PEV5NNDDb4WZaYj?cluster=devnet) |
| A7 | Keeper restore: back to 2,000 lots | [`5qBmkp…QmnS`](https://explorer.solana.com/tx/5qBmkpbRu1JvGwuBXAdtaXywPCchmr2dA2VtYiajAdq8fn5rTMZrZGNzYWDsSuW1RM3Tp5KgS9bad1tTBYFQQmnS?cluster=devnet) |
| A8 | Keeper close, rent to the owner | [`2WsNU5…Vdhd`](https://explorer.solana.com/tx/2WsNU5kD4rv8z1YfydpwGFJtB74fzPhUEtsYTUuMcY9YQyZF9FcbeBS1XrbRP8148fCxVD8pYLR1YouJXB2MVdhd?cluster=devnet) |
| A9 | Owner revokes the permission | [`2XvyvM…Lsui`](https://explorer.solana.com/tx/2XvyvMCZc9UTDgKHUZUR6u4NwxXXm9o7kfyJwFgKwU7TEtozT9xUVXewsjEf7z6hoQgdmfs1T8VfGJHuwYfiLsui?cluster=devnet) |
| C1 | Arm a second play | [`H3wZZY…JU4n`](https://explorer.solana.com/tx/H3wZZY4Dc5nWrKR1qSXTCJpM2cBoF7W6wW4sJTsz7yzn6EpGBMcM5qrse7SXDi85QBqxu5PDNgmibEVsJiFJU4n?cluster=devnet) |
| C4 | Owner cancels and revokes, one signature | [`5ntUJL…GCkm`](https://explorer.solana.com/tx/5ntUJLdKVU1XXKWpp856aV4B3SteEMqX34nKjyTAi3uPyKRYaHi3edkhdNjR9izQxL644qjWqKhKmgyykJD1GCkm?cluster=devnet) |
| R1 | Receipts memo, read back with the same SHA-256 | [`2MKKKv…jCL4`](https://explorer.solana.com/tx/2MKKKvD8rd8JKjaJp4MscFSeM4LviWfDCLrbLR4yJS4wYKTh8KexezvU4hCnCTsr1pwBuJj3FigRdbeAg8mojCL4?cluster=devnet) |

The checks with no transaction (X1, X2, A1, A3, A4, A6, C2, C3, X3) passed
too, with the same sentences as in [Failure paths](#failure-paths).

`pnpm onchain:audit` then passed **15 of 15** at 13:04 UTC: the review's
proofs of concept for B7-01, B7-02, B7-03 and B7-12, run against the deployed
program. What each one did, with its signatures, is in
[SECURITY.md](SECURITY.md#deployed-on-devnet).

## Failure paths

Each failure must reach the user as a sentence that says what to do, before
anything is signed or sent wherever possible.

| # | What goes wrong | Where it is caught | What the user reads |
|---|---|---|---|
| X1 | The wallet has 0 SOL (arm) | Simulation in `POST /api/timeout/arm` | "This wallet has no SOL to pay the network fee. Add a little SOL (about 0.01) and try again." |
| F1–F3 | The wallet has 0 SOL (Phoenix order, withdraw, activation; mainnet) | Simulation in `POST /api/trade/build` | The same sentence. The Sign button stays disabled |
| X2 | Signed bytes call a program Brace did not build for (a System transfer) | Relay allowlist | HTTP 403 `program_not_allowed`: "Brace only relays Phoenix transactions it built." |
| C3 | The bytes were signed by a different key than the fee payer | Relay signature check, before sending | HTTP 400 `bad_signature`: "The transaction was signed by a different wallet than the one it was built for. Reconnect the wallet that owns this position and sign again." Nothing is sent |
| C2 | Another wallet tries to cancel the owner's play | Timeout program, error 6013 | "WrongAuthority: This play or Phoenix account belongs to another wallet." |
| A4 | The keeper tries to cut before the window | Timeout program, `TooEarly` | "Too early: the trigger time has not arrived." |
| A6 | The keeper tries a second cut | Timeout program, `WrongStatus` | "This leg already ran or the play is in another state." |
| X3 | The wallet signs after the blockhash expired | Relay, by block height | The relay answers `expired`, and no play account is created |
| F4 | The slippage asked for is above the cap | `POST /api/trade/build`, before simulation | "Slippage cap must be between 1 and 300 bps." |

## Phoenix on mainnet, simulated only

Phoenix has no devnet, so Phoenix transactions cannot land on a test cluster.
`pnpm onchain:phoenix-sim` builds each action the app offers, with the same
code as `POST /api/trade/build`:

1. The Phoenix SDK or Phoenix's instruction API.
2. The compute budget.
3. A v0 compile.
4. `simulateTransaction` on the exact bytes, with signature checks off.

It never signs or sends. The wallets are public Phoenix traders, read-only. The
fresh wallet is a new key that never held SOL. A check passes when the
simulation succeeds. Where failing is the expected outcome, it passes when the
simulation fails with a specific sentence rather than the generic fallback.

Run on Dec 8, 2026 at 12:09 UTC: **13/13 pass**. It was run again at 12:34
UTC on the final code and passed 13/13 again. In that run Phoenix's API
rate-limited the activation request, so F3 showed Phoenix's refusal ("Phoenix
would not prepare the account activation: rate_limited.") instead of a
simulation.

| # | Action | Wallet | Simulation | CU | What the user sees |
|---|---|---|---|---|---|
| P1 | Market order, reduce-only, smallest lot of a SOL long | `J7cQBz…NbrH` | ok | 177,402 | Sell 0.01 SOL at market (reduce-only), 100 bp cap |
| P2 | Limit order, post-only, reduce-only, 20% from mid | `J7cQBz…NbrH` | ok | 212,912 | Sell 0.01 SOL limit 72.3420 (post-only, reduce-only) |
| P3 | Cancel every SOL order | `J7cQBz…NbrH` | ok | 77,571 | Cancel every SOL order |
| P4 | Take profit and stop loss on the whole position | `J7cQBz…NbrH` | ok | 28,184 | Set take profit 90.4275 and stop loss 30.1425 |
| P5 | Withdraw $1 USDC from cross margin | `J7cQBz…NbrH` | ok | 107,840 | Withdraw $1.00 USDC to your wallet |
| P6 | Deposit $1 USDC into cross margin | `J7cQBz…NbrH` | ok | 35,351 | Deposit $1.00 USDC into Phoenix |
| P7 | Move $1 from cross into isolated subaccount 1 | `DtsRq1…cGW3` | ok | 21,417 | Move 1.00 USDC from cross into isolated subaccount 1 |
| P7b | Move $1 from isolated subaccount 1 back to cross | `DtsRq1…cGW3` | ok | 28,578 | Move 1.00 USDC back to cross |
| P8 | Reduce-only cut on an isolated ZEC position | `DtsRq1…cGW3` | ok | 103,953 | Buy 0.01 ZEC at market (reduce-only), 200 bp cap |
| F1 | New wallet (0 SOL, no Phoenix account): market order | fresh | refused | | "This wallet has no SOL to pay the network fee. Add a little SOL (about 0.01) and try again." |
| F2 | New wallet: withdraw | fresh | refused | | The same |
| F3 | New wallet: activate the Phoenix account | fresh | refused | | The same |
| F4 | Order above Brace's slippage cap | `J7cQBz…NbrH` | not built | | "Slippage cap must be between 1 and 300 bps." |

The Timeout program's CPI into Phoenix's real mainnet binary is tested
separately, by the fork tests in [ONCHAIN.md §4](ONCHAIN.md#4-the-same-plan-against-phoenixs-real-mainnet-binary-local-validator).

## What the UI shows

These checks used a Wallet Standard test wallet that holds no key. It
connects, and it refuses every signing request. The runs drove a production
build and the live site with Playwright on Dec 8, 2026.

- **A new wallet activating Phoenix, on https://bracemarkets.com before the
  fixes.** The review dialog said "Simulation failed" and "The simulation
  failed. Nothing was sent. Open details for the program logs." The logs
  section was empty.
- **The same flow on a production build of the fixed code (mainnet,
  desktop and phone).** The dialog says "This wallet has no SOL to pay the
  network fee. Add a little SOL (about 0.01) and try again." The Sign button
  is disabled, and the wallet received no signing request.
- **The devnet trader connected to a production build pointed at devnet.**
  The page fetched `/api/timeout/plays` and got the armed play back (status
  Armed, cut 1,500 lots). The Account panel lists on-chain plays only once the
  wallet has a Phoenix account. Phoenix has no devnet, so that row cannot
  render for a devnet wallet. See [Not tested, and why](#not-tested-and-why).

## What the harness found

The first devnet run (11:59 UTC) stopped at A2, with 2 of 8 checks failing.
Every bug below was fixed, and the run that followed passed.

| Found by | What a user hit | Mainnet? | Fixed in |
|---|---|---|---|
| A2 | The relay refused every devnet arm with 403 "Brace only relays Phoenix transactions it built.": the stub venue was not on its allowlist | No, devnet only | `9fff61d6` |
| X1, F1–F3, and the live site | A wallet with 0 SOL read "The simulation failed. Nothing was sent." (trades) or a raw `InvalidAccountForFee` (arm) | Yes, every new wallet | `9fff61d6` |
| C3 | Bytes signed by the wrong wallet were relayed anyway. The validator dropped them, and the trader waited 45 s for "expired" | Yes | `9fff61d6` |
| R1 | `readOnChain` could not parse the log format of the memo program Brace sends to (`Memo (len N)`, then the memo on the next line), so a committed quote would read as unverified | Yes: mainnet commitments started Dec 8 | `852ca749` |
| P7 | Every margin move between cross and isolated failed to build. The Neutralize shield, armed plays and the Funds dialog all hit it. On https://bracemarkets.com at 12:32 UTC a transfer build answered "Could not reach Phoenix or Solana", while a cancel built at the same moment succeeded | Yes | `d6421481` |
| Load-balanced RPC | 1 of 7 activation builds simulated on an RPC node that had not seen the blockhash yet. The trader read "The transaction expired before it landed" for bytes they never signed. Builds now simulate the same bytes once more, 600 ms later | Yes, sometimes | `1d413682` |

## Not tested, and why

- **Phoenix transactions never land on a test cluster.** Phoenix has no
  devnet. Its paths are built and simulated on mainnet, never sent, and
  Phoenix's onboarder co-signature on activation is not exercised. Landing one
  needs a funded mainnet wallet, which this work does not use.
- **World is not tested on chain.** World has no devnet, its API needs
  `WORLD_API_KEY` (none here), and it is region-gated. Its message and
  signature checks are covered offline by `lib/world/world.test.ts` and
  `lib/world/browser.test.ts`. The keyless e2e suite covers its pages.
- **The Timeout program is not on mainnet.** See [TIMEOUT.md](TIMEOUT.md#mainnet-test-plan).
- **No UI path reaches a Timeout signature yet.** There is no arm or cancel
  button. The Timeout legs in the Neutralize ticket are Phoenix reduce
  orders, built and simulated like P1. The Account panel lists on-chain plays
  only for a wallet with a Phoenix account, so a devnet wallet's plays show in
  the API and not on the page.
- **The Path B guard is not in this harness.** Its devnet runs are in
  [ONCHAIN.md §3](ONCHAIN.md#3-path-b-a-pre-signed-guarded-reduce-order-devnet).
- **Brace runs no hosted keeper.** The harness calls the production
  `runKeeperRound` with a throwaway keeper key, as `scripts/timeout-keeper.ts`
  does.
- **No browser wallet signs in these runs.** The harness signs the exact
  bytes the route returned with `@solana/kit`'s `signTransaction`, which is
  what a wallet does with them.
