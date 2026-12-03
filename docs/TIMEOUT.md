# Timeout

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
| Program | `programs/timeout` (Pinocchio, 43 KB) | Stores the play and enforces every bound. Cranks are permissionless and CPI Phoenix's delegated market order. |
| Client | `lib/timeout` (zero dependencies, 4.2 KB gzip) | Instruction builders in `@solana/kit` shape, PDAs, account and event decoders, and the Timeout ticket math. |
| Keeper | `lib/timeout/server/keeper.ts`, `pnpm timeout:keeper` | Finds due legs, simulates each one, then sends and confirms. Closes finished plays. |
| Path B | `presignedReduceInstructions` | Nothing is delegated. A durable-nonce, pre-signed, guarded reduce order. |
| Smoke test | `pnpm timeout:smoke` | One real play on mainnet: arm, cut, restore, close, revoke. |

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
- **Attested triggers.**
  - Odds trigger: the cut needs the attester's signature, and may fire up to
    24 hours ahead.
  - Outcome trigger: the restore needs the attester's signature.
  - Clock trigger: needs no attester.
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
import { buildTimeoutTicket, buildArmInstructions, traderAccountAddress, newPlayId, Trigger } from "@/lib/timeout";

const ticket = buildTimeoutTicket(position, market, event, { targetLeverage: 5 });
// ticket.costs, ticket.oddsBefore / oddsAfter, ticket.worstCase, ticket.schedule, ticket.bounds
const { instructions, addresses } = await buildArmInstructions({
  owner, traderAccount: await traderAccountAddress(owner, position.subaccountIndex),
  market, playId: newPlayId(),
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

The trade flow's current Timeout legs (`lib/trade/plays.ts`) ask for the
wallet at each leg. Arming a play replaces both prompts with one signature.
The one-tap, user-signed reduce order stays as the fallback for wallets that
will not delegate.

## Tests

```bash
pnpm timeout:test            # fmt, clippy, unit + property tests, SBF build, golden, mainnet-binary fork tests
SKIP_FORK=1 pnpm timeout:test  # offline: no mainnet binary download
pnpm vitest run lib/timeout  # TS client: golden bytes, PDAs, decoders, ticket, keeper
```

The fork tests run the real mainnet Phoenix program, fetched read-only, in
LiteSVM:

- **Clock play, end to end:** arm, cut 15 of 20 SOL, a second cut refused, an
  early restore refused, restore, close with the rent refunded.
- **The restore stays bounded** even after the trader trades by hand, and a
  keeper cannot loosen the owner's price bound.
- **Odds and outcome triggers** need the attester, and the owner can `cancel`.
- **Path B:** a durable-nonce, pre-signed reduce order passes only inside the
  guard's window and position, and a replay is rejected.
- **Baseline:** a user-signed reduce order, for CU comparison.

CI (`.github/workflows/timeout-program.yml`) runs fmt, clippy, the unit,
property and golden tests. It skips the fork tests, which need network.

## Mainnet test plan

Nothing here has touched mainnet. Everything above ran against the real
Phoenix binary in a local VM. These steps need funds.

**Wallets and funding (the ask):**

| Wallet | Holds | Why |
|---|---|---|
| Deployer (upgrade authority), any fresh keypair | **1 SOL** | Program deploy: about 0.30 SOL of buffer rent (refunded during the deploy) plus about 0.45 SOL locked as program-data rent at `--max-len 65000`. The rent is recoverable with `solana program close`. |
| Test trader, **a wallet already activated on Phoenix** (Phoenix gates new traders behind invite or referral activation) | **$25 USDC** deposited on Phoenix + **0.05 SOL** | A small open position, e.g. a 0.2 SOL long. Each leg's fee is under $0.01. SOL covers the play rent (0.0031, refunded), the permission rent (0.0021), the fees and the self-paid tips. |
| Keeper | — | The smoke test uses the trader wallet as its own keeper. |

The program keypair, whose address is the vanity
`tmoX8b9HAnmzmJo936Khr4JMJ2QQFkeKBFgbVifDG82`, is kept outside the repo at
`/Users/adityakrx/firstmate/data/brace-timeout/keys/brace_timeout-keypair.json`.

**Steps:**

1. Build and check:
   ```bash
   pnpm timeout:test
   ```
2. Deploy. Use a private RPC, because the public endpoint rate-limits the many buffer writes:
   ```bash
   solana program deploy programs/timeout/target/deploy/brace_timeout.so \
     --program-id /Users/adityakrx/firstmate/data/brace-timeout/keys/brace_timeout-keypair.json \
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
