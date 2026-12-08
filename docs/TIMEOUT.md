# Timeout

> **Live today (v1): two orders you sign, and a one-tap restore.**
> "Timeout cuts your leverage now. When the window closes, we'll send you a
> one-tap restore." The cut is a reduce-only Phoenix order the trader signs on
> the Neutralize ticket. Once it lands, the ticket asks where the restore link
> should go (browser, Telegram, email, or an alert channel already set up) and
> stores the size before the cut. At the window's end the minute job sends a
> link to `/w/<wallet>/restore/<id>`, a restore ticket prefilled with the size
> cut and the slippage cap; the trader reviews the simulation and signs. Brace
> never sends a transaction. Details: [docs/MARKETS.md, Timeout restore
> links](MARKETS.md#timeout-restore-links).
>
> The sign-once program below is the next step: deployed and run on devnet
> ([signatures](ONCHAIN.md)), not on mainnet.

Timeout is the Neutralize play that sits a position out of an event. Before the
print it cuts the position to a safer leverage with a reduce-only order. After
the window it buys back what it cut. The trader signs once, when they arm the
play, and does not need to be online when either leg fires.

```
arm (trader signs once)         cut (keeper, in window)          restore (keeper, after window)
Timeout.arm                     Timeout.cut                      Timeout.restore
+ Phoenix CreatePermission  ->    CPI PlaceMarketOrderDelegated ->  CPI PlaceMarketOrderDelegated
+ Phoenix SetPermission           reduce-only, price-capped         bounded by what was cut
  (expires at restore deadline,
   2 signer actions)
```

| Piece | Where | What it does |
|---|---|---|
| Program | `programs/timeout` (Pinocchio, 40 KB, SBPF v3) | Stores the play and enforces every bound. Cranks are permissionless and CPI Phoenix's delegated market order. |
| Client | `lib/timeout` (zero dependencies, 4.2 KB gzip) | Instruction builders in `@solana/kit` shape, PDAs, account and event decoders, and the Timeout ticket math. |
| Keeper | `lib/timeout/server/keeper.ts`, `pnpm timeout:keeper` | Finds due legs, simulates each one, then sends and confirms. Closes finished plays. |
| Path B | `presignedReduceInstructions` | Nothing is delegated. A durable-nonce, pre-signed, guarded reduce order. |
| App API | `POST /api/timeout/arm`, `GET /api/timeout/plays` | Builds and simulates the trader's unsigned arm transaction; lists a wallet's plays and their phase. |
| Smoke test | `pnpm timeout:smoke` | The mainnet test plan as a script: arm, cut, restore, close, revoke, path B. |
| Fork rehearsal | `pnpm timeout:fork` | The smoke test on a local validator running Phoenix's real mainnet binary. |
| Devnet rehearsal | `pnpm timeout:devnet`, `programs/stub-venue` | Deploys, upgrades and runs the smoke test on devnet against a Phoenix stand-in. |

## Research: Phoenix's delegate path

All of this was confirmed from the rise-public SDK sources (rev `84e95e59`) and
then exercised against the **real mainnet Phoenix binary**, loaded read-only
into LiteSVM (`programs/timeout/tests/fork.rs`).

**Permission account.** The PDA is `["permission", authority, delegate]` under
Phoenix (`EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih`), 168 bytes:

| Field | Type | Meaning |
|---|---|---|
| `permission` | u64 | Bit flags. Bit 13 is `POSITION_AUTHORITY`: the delegate may trade but not withdraw. |
| `expires_at_timestamp` | i64 | 0 means no expiry. Otherwise the permission is dead once `now > expires_at`. |
| `num_signer_actions_remaining` | i64 | Each delegated action decrements it. |

- `CreatePermission` is called with the payer, authority, delegate and system program.
- `SetPermission { permission, expires_at: Option<i64>, allowed_signer_actions: Option<i64> }` is signed by the authority. Revoking is `SetPermission` with `permission = 0`.

**Delegated order.** `PlaceMarketOrderDelegated` takes the delegate as
`trader_wallet` (signer) plus the permission account. A program PDA can be
that signer through `invoke_signed`, which is what Timeout does. The order
packet is an IOC with `order_flags = ReduceOnly (128)` on the cut and `None` on
the restore.

**Flight.** Flight builder routing wraps the same order in a proxy CPI. Timeout
calls Phoenix directly, so a Timeout fill never pays a builder fee. Routing
the crank through Flight is a one-account change if the captain registers a
builder code. It is not tested on the fork yet.

**Verdict.** Path A works on the mainnet binary: a third-party program PDA
holding a scoped, expiring, two-action position authority can cut and
restore. Path B also works: a pre-signed durable-nonce order gated by Timeout's
guard instruction, with replay rejected.

## Security model

The internal security review (not an external audit), its findings and the
tests behind each fix are in [SECURITY.md](SECURITY.md).

What the trader grants is the smallest grant Phoenix allows:

- **Per play, not per wallet.** Each play gets its own delegate PDA,
  `["delegate", play]`, and its own permission account. One play can never
  act on another.
- **Position authority only.** The delegate cannot withdraw or transfer
  collateral.
- **Two actions, then dead.** `allowed_signer_actions = 2` covers one cut and
  one restore. The permission also expires at the restore deadline.

What the program enforces on every crank (`src/policy.rs`, property-tested):

- **Cut.** It runs only in `[window_start − lead, window_end)`. The order is
  reduce-only and is capped at `cut_base_lots` and at the live position. It
  fills no worse than the owner's price bound; a keeper may tighten that
  bound, never loosen it. If the position closed or flipped since arming, the
  program refuses (`PositionChanged`).
- **Restore.** It runs only in `[window_end, restore_deadline]`. The size is
  `min(removed, restore cap, room back up to the pre-cut size)`, so it can
  never leave the trader bigger than before. It also respects the owner's
  price bound. If the trader closed the position by hand in between, it
  refuses.
- **What actually filled is measured** from the Phoenix trader account before
  and after the CPI, not trusted from the order.
- **Accounts are the play's own.** A crank must name the play's trader
  account, orderbook and its own delegate PDA, or Timeout refuses it before
  calling Phoenix. Sending lamports to a play's address before it exists
  cannot block arming it, and a live play is never re-initialized.
- **Attested triggers.**
  - Odds trigger: the cut needs the attester's signature, and may fire up to
    24 hours ahead.
  - Outcome trigger: the restore needs the attester's signature.
  - Clock trigger: needs no attester.
  - The attester's signature is the trigger, so the keeper co-signs an
    attested leg only when an attestation policy (`approveAttested`) says the
    condition holds, asked right before that leg is signed. Without one it
    signs nothing and reports the leg as awaiting the attester. No odds or
    outcome checker ships yet; `TIMEOUT_ATTEST_POLICY=sign-when-due` signs the
    due legs of the plays named in `TIMEOUT_ATTEST_PLAYS`, for rehearsals
    only.
- **Dry runs send nothing.** Without `--send` the keeper simulates each leg
  with its signatures zeroed, so the RPC never holds a transaction it could
  land.
- **Keepers.** Anyone can crank. A keeper chooses only *when* within the
  window, and earns the per-leg tip the owner pre-funded in the play account.
- **Exit.** The owner can `cancel` at any time. The client pairs it with a
  `SetPermission(0)` revoke. Anyone can `close` a finished or expired play,
  and the rent goes back to the owner.

Failure modes, also shown on the ticket:

- **The cut finds no fill inside the bound.** Nothing is sold, and the
  position rides the print at full leverage.
- **Price gaps past the restore bound.** The restore does not fill, and the
  trader stays cut until they add size themselves.
- **No keeper shows up.** The play expires harmlessly, the permission lapses,
  and `close` refunds the rent.

## Instructions and accounts

Tags are the first data byte. Payloads are fixed-size little-endian structs.

| Tag | Instruction | Signers | Notes |
|---|---|---|---|
| 0 | `arm` | owner | Creates the play PDA `["play", owner, play_id_le]` and funds rent plus 2 tips. Checks that the trader account belongs to the owner and holds a position on the orderbook's asset. |
| 1 | `cut` | keeper (+ attester for odds) | 12 fixed accounts, then the GTI and ATB arenas. |
| 2 | `restore` | keeper (+ attester for outcome) | Same accounts as `cut`. |
| 3 | `cancel` | owner | Closes the play to the owner. |
| 4 | `close` | anyone | Only when finished or expired. |
| 5 | `guard` | none | Path B: fails unless the clock and position match. |

Error codes run from 6000 to 6020. `lib/timeout/constants.ts` maps each one to
UI copy. Events are `sol_log_data` records with tags 1 armed, 2 cut,
3 restored and 4 closed; `parseTimeoutEvents` reads them.

Byte layouts are pinned by `lib/timeout/__fixtures__/golden.json`, which the
Rust program and Phoenix's Rust SDK generate. The TS encoders, PDA derivation
and account decoder must match it byte for byte. Both test suites check it:
`cargo test --test golden` and vitest.

## Using it from the app

```ts
import { buildTimeoutTicket, buildArmInstructions, traderAccountAddress, newPlayIdFor, Trigger } from "@/lib/timeout";

const ticket = buildTimeoutTicket(position, market, event, { targetLeverage: 5 });
// ticket.costs, ticket.oddsBefore / oddsAfter, ticket.worstCase, ticket.schedule, ticket.bounds
const { instructions, addresses } = await buildArmInstructions({
  owner, traderAccount: await traderAccountAddress(owner, position.subaccountIndex),
  market, playId: await newPlayIdFor(owner), // permission PDA bump 255: arm is a fixed 25.2k CU
  cutBaseLots: ticket.cutBaseLots, restoreBaseLots: ticket.restoreBaseLots,
  windowStart: BigInt(ticket.schedule.windowStart), windowEnd: BigInt(ticket.schedule.windowEnd),
  leadSecs: ticket.schedule.leadSecs, restoreGraceSecs: ticket.schedule.restoreGraceSecs,
  cutLimitTicks: ticket.bounds.cutLimitTicks, restoreLimitTicks: ticket.bounds.restoreLimitTicks,
  tipPerLegLamports: 20_000n, trigger: Trigger.Clock,
});
// instructions are @solana/kit Instructions (programAddress, accounts[{address, role}], data):
// add a compute budget of COMPUTE_UNIT_LIMITS.arm, have the wallet sign, relay via /api/trade/send
// (the relay already allowlists the Timeout program).
```

Or let the server do it: `POST /api/timeout/arm` takes the ticket's numbers
(`cutBaseLots`, `restoreBaseLots`, `cutLimitTicks`, `restoreLimitTicks`,
`windowStart`, `windowEnd`, `leadSecs`, `restoreGraceSecs`, `symbol`,
`subaccountIndex`, `owner`) and returns an unsigned, already-simulated v0
transaction plus the play's addresses. The wallet signs it and sends it through
`POST /api/trade/send`. `GET /api/timeout/plays?owner=` returns the wallet's
plays with their phase (`waiting-cut`, `cut-due`, `waiting-restore`,
`restore-due`, `done`, `expired`) from one filtered `getProgramAccounts`.
`scripts/timeout-app-check.ts` drives all three routes end to end.

### Pointing the app at a network

| | Mainnet | Fork (local) | Devnet |
|---|---|---|---|
| `SOLANA_RPC_URL` | a private mainnet RPC | `http://127.0.0.1:8899` | `https://api.devnet.solana.com` |
| `NEXT_PUBLIC_TIMEOUT_NETWORK` | `mainnet` (default) | `fork` | `devnet` |
| `TIMEOUT_VENUE_FILE` | unset (markets come from Phoenix's API) | `.fork/venue.json` | `.devnet/venue.json` |
| Venue program | Phoenix `EtrnLz…Wih` | Phoenix `EtrnLz…Wih` (real binary) | stub `StbhWC…LV6` |

The Timeout program id, `tmoX8b9HAnmzmJo936Khr4JMJ2QQFkeKBFgbVifDG82`, is the
same everywhere. `NEXT_PUBLIC_TIMEOUT_NETWORK` only switches which program the
client calls for permissions and orders and which explorer links it prints
(`explorerTx`). For a fork demo:

```bash
KEEP=1 pnpm timeout:fork      # leaves the validator up with Phoenix, a funded trader and a 20 SOL long
SOLANA_RPC_URL=http://127.0.0.1:8899 NEXT_PUBLIC_TIMEOUT_NETWORK=fork \
  TIMEOUT_VENUE_FILE=$PWD/.fork/venue.json pnpm dev
KEEPER_KEYPAIR=.fork/keys/keeper.json SOLANA_RPC_URL=http://127.0.0.1:8899 \
  NEXT_PUBLIC_TIMEOUT_NETWORK=fork pnpm timeout:keeper --send --loop
```

The trade flow's current Timeout legs (`lib/trade/plays.ts`) ask for the
wallet at each leg. Arming a play replaces both prompts with one signature.
The one-tap, user-signed reduce order stays as the fallback for wallets that
will not delegate.

## Tests

```bash
pnpm timeout:test            # fmt, clippy, unit + property tests, SBF build, golden, mainnet-binary fork tests
SKIP_FORK=1 pnpm timeout:test  # offline: no mainnet binary download
pnpm vitest run lib/timeout  # TS client: golden bytes, PDAs, decoders, ticket, keeper, network switch
pnpm timeout:fork            # the mainnet test plan on a local validator running Phoenix's mainnet binary
DEPLOYER_KEYPAIR=<funded devnet key> pnpm timeout:devnet   # deploy/upgrade + the same plan on devnet
```

The fork tests run the real mainnet Phoenix program, fetched read-only, in
LiteSVM:

- **Clock play, end to end:** arm, cut 15 of 20 SOL, a second cut refused, an
  early restore refused, restore, close with the rent refunded.
- **The restore stays bounded** even after the trader trades by hand, and a
  keeper cannot loosen the owner's price bound.
- **Odds and outcome triggers** need the attester, and the owner can `cancel`.
- **A pre-funded play address** (lamports sent before arming, less or more
  than the play needs) is armed anyway, within the app's 60k CU arm limit;
  re-arming a live play is refused. So is a pre-funded Phoenix permission
  address, the other account the arm transaction creates.
- **A substituted delegate** (any account but the play's PDA, even a signer)
  is refused by Timeout itself with `AccountMismatch`, before Phoenix is
  called.
- **Path B:** a durable-nonce, pre-signed reduce order passes only inside the
  guard's window and position, and a replay is rejected.
- **Baseline:** a user-signed reduce order, for CU comparison.

CI (`.github/workflows/timeout-program.yml`) runs fmt, clippy (including the
`stub-venue` build), the unit, property and golden tests, and fmt and clippy
for `programs/stub-venue`. It skips the fork tests, which need network.

## Rehearsals before mainnet

### Fork: the real Phoenix binary on a real validator — PASS 17/17

`pnpm timeout:fork` runs the whole mainnet test plan below with no funds:

1. `cargo test --test fork export_fork_rehearsal_state` builds a Phoenix
   exchange on the **mainnet Phoenix and Ember binaries** in LiteSVM (SOL
   market, an activated trader, a 20 SOL long at $150) and exports every
   account.
2. `solana-test-validator` (Agave 4.1.2) loads those accounts and the two
   mainnet binaries. Timeout is deployed to its real address with a fresh
   upgrade authority, exactly as on mainnet.
3. `pnpm timeout:smoke --send` runs the plan: the same script that will run on
   mainnet, with the keeper's `runKeeperRound` doing the cranks.

| Step | Result |
|---|---|
| Program deployed (0.4536 SOL programdata rent at `--max-len 65000`, as budgeted) | ✓ |
| Position probe before arming (Timeout `guard` simulated with min = max) | ✓ long 2000 lots |
| Arm + Phoenix `CreatePermission` + `SetPermission`, one signature | ✓ 25,175 CU |
| Keeper before the window: no action, correct next wake | ✓ |
| Keeper cut on the clock | ✓ position 2000 → 1000 |
| Keeper restore after the window | ✓ position 1000 → 2000, never past the start |
| Play finished, keeper closes it, rent to the owner | ✓ |
| Revoke the Phoenix permission | ✓ |
| Path B: durable nonce, pre-signed guarded reduce order refused before its window (`GuardClock`), lands inside it, replay refused, nonce rent withdrawn | ✓ position 2000 → 1800 |

Run it twice in a row: it passed both times. The summary is written to
`.fork/rehearsal.json` with every signature.

**Which simulator runs Phoenix.** Phoenix's mainnet program is an **SBPF v3**
binary (`e_flags = 3`). Surfpool 1.0 cannot execute it
(`InvalidProgramForExecution`, as the trading worker found). LiteSVM 0.16 and
Agave 4.1.2 `solana-test-validator` both run it. The fork rehearsal uses both:
LiteSVM to build the exchange state, the validator to run the real RPC, deploy
and keeper path.

**What the rehearsal caught** (all fixed before mainnet):

- **The deploy needs `--arch v3`.** Agave rejects an SBPF v0 deploy
  ("Detected sbpf_version required by the executable which are not enabled").
  `cargo build-sbf --arch v3` makes a 40,424-byte binary with the same CU.
  The deploy plan below and every script now build v3.
- **Arm could run out of compute.** Phoenix finds the permission PDA's bump
  on-chain, about 1.5k CU per miss, so a random play id once pushed arm past
  the 40k limit. `newPlayIdFor` now picks ids whose permission bump is 255
  (two tries on average, about 1 ms), so arm is a fixed 25.2k CU. The limit is
  raised to 60k for ids picked elsewhere.
- **The keeper could fire a moment early.** The validator's clock trails wall
  time by seconds, so a restore sent on wall time failed with `TooEarly` and
  only landed on the next round. When wall time says a leg is due, the keeper
  now re-plans on the cluster's own `Clock` (one extra call, only then).

**The app against the fork.** With the validator up (`KEEP=1`) and
`pnpm dev` pointed at it, `scripts/timeout-app-check.ts` armed through
`POST /api/timeout/arm` (simulated, 25,175 CU), signed like a wallet, relayed
through `POST /api/trade/send` (confirmed), and watched
`GET /api/timeout/plays` move `waiting-cut → cut-due → waiting-restore →
restore-due → done` while the keeper cranked. PASS.

### Devnet: deploy, upgrade authority and keeper ops on a public network

Phoenix is not on devnet, so `programs/stub-venue` stands in for it at
`StbhWC6a2vfDiTssZE3pnFW8jtcfeL6qWwKKeGSQLV6`. It speaks the four Phoenix
instructions Timeout uses (`CreatePermission`, `SetPermission`,
`PlaceMarketOrderDelegated`, `PlaceMarketOrder`) with Phoenix's
discriminators, PDA seeds, account order and IOC packet. It enforces the
permission bit, expiry and signer-action count, fills a limit order in full
when it crosses the stub's mark, and never lets a reduce-only order cross zero.
Timeout is built with `--features stub-venue`, which changes only the venue id
and the trader-account reader. Everything else, including every Timeout check,
is the mainnet code.

`DEPLOYER_KEYPAIR=<key> pnpm timeout:devnet`:

1. builds both programs (v3);
2. deploys them, or upgrades them if they exist, which proves the upgrade
   authority, and prints `solana program show`;
3. funds a trader and a keeper from the deployer, lists a SOL market at $150
   and opens a 20 SOL long (`scripts/timeout-devnet-setup.ts`);
4. runs the same `pnpm timeout:smoke --send` plan with
   `NEXT_PUBLIC_TIMEOUT_NETWORK=devnet`, printing devnet explorer links.

Status: **ran on public devnet, twice (Dec 4 2026, 09:06–09:13 UTC)**:
first a fresh deploy, then an upgrade of both programs by the same authority.
After each, every on-chain step of the plan landed: arm, keeper cut, keeper
restore, close, revoke and path B. All 21 transactions succeeded; every
signature, with what it proves, is in [ONCHAIN.md](ONCHAIN.md). The same plan had passed 17/17 on
a clean local validator first. The deployer and upgrade authority is
`9MqN98b28Fc37Ftz785S4PQLR5gTLNDArzxLhPBShMY4`, its key kept outside the repo.
A run needs about 1.2 SOL: 0.56 SOL of program rent, about 0.3 SOL of buffer
at peak, and 0.12 SOL for the trader and keeper.

### What only mainnet can prove

- Phoenix's **live** global config, perp asset map and arenas, and a **real
  activated trader account** (the fork's trader is activated in the exported
  state, not through Phoenix's invite flow).
- **Fills against the live book**: price impact, partial fills under the
  owner's price bound, and real taker fees.
- **Landing under mainnet congestion**: priority fees, the keeper's timing
  against a busy leader schedule, and Jito tips if used.
- That a **production wallet** (Phantom, Solflare) signs the arm transaction
  and shows the Phoenix permission grant sensibly.

Everything else, the program, the keeper, path B, the deploy and upgrade
procedure, the network config and the app routes, has now run end to end
against Phoenix's real binary.

## Mainnet test plan

Nothing here has touched mainnet. The same steps have passed end to end on a
fork running Phoenix's real mainnet binary (above). These steps need funds.

**Wallets and funding (the ask):**

| Wallet | Holds | Why |
|---|---|---|
| Deployer (upgrade authority), any fresh keypair | **1 SOL** | Program deploy: about 0.29 SOL of buffer rent (refunded during the deploy) plus 0.4536 SOL locked as program-data rent at `--max-len 65000` (measured on the fork). The rent is recoverable with `solana program close`. |
| Test trader, **a wallet already activated on Phoenix** (Phoenix gates new traders behind invite or referral activation) | **$25 USDC** deposited on Phoenix + **0.05 SOL** | A small open position, e.g. a 0.2 SOL long. Each leg's fee is under $0.01. SOL covers the play rent (0.0031, refunded), the permission rent (0.0021), the fees and the self-paid tips. |
| Keeper | — | The smoke test uses the trader wallet as its own keeper. |

The program keypair, whose address is the vanity
`tmoX8b9HAnmzmJo936Khr4JMJ2QQFkeKBFgbVifDG82`, is kept outside the repo at
`~/.config/brace/brace_timeout-keypair.json`.

**Steps:**

1. Build and check, then rehearse on the fork (no funds):
   ```bash
   pnpm timeout:test   # builds target/deploy/brace_timeout.so as SBPF v3, like Phoenix's own binary
   pnpm timeout:fork   # must print PASS 17/17
   ```
2. Deploy. Use a private RPC, because the public endpoint rate-limits the many buffer writes:
   ```bash
   solana program deploy programs/timeout/target/deploy/brace_timeout.so \
     --program-id ~/.config/brace/brace_timeout-keypair.json \
     --keypair <deployer.json> --max-len 65000 --with-compute-unit-price 50000 \
     --use-rpc -u <private mainnet RPC>
   solana program show tmoX8b9HAnmzmJo936Khr4JMJ2QQFkeKBFgbVifDG82 -u <rpc>
   ```
3. In the Phoenix app, open a small position on the test wallet, e.g. a
   0.2 SOL long in any subaccount.
4. Dry run. This sends nothing; it checks the position, plans the play and
   simulates the arm transaction:
   ```bash
   SOLANA_RPC_URL=<rpc> TEST_WALLET_KEYPAIR=<trader.json> SYMBOL=SOL pnpm timeout:smoke
   ```
5. Live run, about 4 minutes. The script arms a clock play that cuts half the
   position 75 seconds after arming, restores 90 seconds later, closes the
   play and revokes the permission, printing every signature:
   ```bash
   SOLANA_RPC_URL=<rpc> TEST_WALLET_KEYPAIR=<trader.json> SYMBOL=SOL pnpm timeout:smoke --send
   ```
6. Pass criteria:
   - The cut confirms and removes the planned lots.
   - The restore confirms and puts the same lots back.
   - The play account is closed and its rent returned.
   - The permission is revoked.
   - Total SOL spent is under 0.01, excluding the permission rent.
7. To keep plays cranking for the app:
   ```bash
   KEEPER_KEYPAIR=<keeper.json> pnpm timeout:keeper --send --loop
   ```
