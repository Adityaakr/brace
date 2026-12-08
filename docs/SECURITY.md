# Security review

An **internal** review of the Timeout program and the code around it, done
on Dec 8 2026 inside the Brace team (AI-assisted). It is **not** an external
audit; no third party has audited Brace.

Each finding below has a test that failed before its fix and passes after.
What was reviewed and found sound is listed too, so a reader can see what
"no finding" covers.

## Scope

| Area | Files |
|---|---|
| Timeout program | `programs/timeout/src`: `lib.rs`, `processor.rs`, `instruction.rs`, `state.rs`, `policy.rs`, `error.rs` |
| Devnet stub venue | `programs/stub-venue/src/lib.rs` |
| Client that builds Timeout instructions | `lib/timeout` (`instructions.ts`, `pda.ts`, `account.ts`, `keeper.ts`, `server/arm.ts`, `server/keeper.ts`, `server/tx.ts`), `scripts/timeout-keeper.ts`, `app/api/timeout` |
| Server paths that sign or hold a secret | Receipt memo commitments (`lib/receipts/commit.ts`, `BRACE_COMMIT_SECRET_KEY`), the residence cookie and World order tokens (`lib/markets/attest.ts`, `lib/world/land.ts`, `BRACE_ATTEST_SECRET`), cron and admin auth (`lib/receipts/auth.ts`) |

## Method

1. Read every instruction line by line against a Solana checklist: signer
   and owner checks; account substitution; PDA seeds and bumps; writable and
   signer flags; overflow and rounding; re-initialization and closed-account
   revival; lamports and rent; CPI targets; prices and oracles; clock
   assumptions; replay; upgrade authority; denial of service; and the trust
   boundary between client, server and chain.
2. For each finding, write the test that shows it, watch it fail on the
   current code, make the smallest fix, and watch it pass.
3. Re-run the whole program suite and the app's tests.
4. Have a separate reviewer, which did not write the fixes, read the fix
   code for bugs and bypasses; act on what it found, then have the changes
   that made read the same way (below).

Program tests run in LiteSVM against **Phoenix's real mainnet binary**
(`programs/timeout/tests/fork.rs`, fetched read-only). The deployed devnet
program was not changed during the review.

## Findings

| ID | Severity | Where | Finding | Status |
|---|---|---|---|---|
| B7-01 | Medium | `lib/timeout/server/keeper.ts`, `scripts/timeout-keeper.ts` | A keeper given the attester key co-signed every due attested leg, without checking the trigger's condition. The attester's signature *is* the trigger: on an odds play it says the odds crossed the owner's line, on an outcome play that the event resolved as priced. So an odds play fired like a clock play, and an outcome play restored whatever the outcome. Bounded by the program (window, size, price), but not what the owner chose. | **Fixed.** `runKeeperRound` co-signs only when an `approveAttested` policy approves the leg, and fails closed when there is none, it declines, or it throws. The policy is asked about each leg right before that leg is signed, so an approval is never older than its send. The CLI signs attested legs only with `TIMEOUT_ATTEST_POLICY=sign-when-due`, for rehearsals, and only for the plays named in `TIMEOUT_ATTEST_PLAYS`. No odds or outcome checker ships yet, so attested legs now wait. |
| B7-02 | Low | `processor.rs`, `arm` | Arming could be blocked. Anyone can send lamports to an address before it exists, and `CreateAccount` refuses an address that holds any. Sending dust to a play's PDA made that play unarmable. Random play ids leave this to whoever sees the unsigned transaction first. The same transaction creates Phoenix's permission PDA, which is just as predictable. | **Fixed.** A play address that is still an empty system account but holds lamports is topped up to rent plus tips, then allocated and assigned. Anything else, a live play included, still goes to `CreateAccount`, which refuses it, so a play is never re-initialized. A fork test shows Phoenix's mainnet binary already arms over a pre-funded permission PDA. |
| B7-03 | Low | `processor.rs`, `crank` | The crank handed its delegate account to the Phoenix CPI without checking that it is the play's own delegate PDA. Phoenix's permission check refused a substitute ("Permission account user mismatch"), so no exploit was found. But the program relied on the venue for its own account check. | **Fixed.** Timeout derives `["delegate", play, bump]` and refuses any other account with `AccountMismatch` (6012) before the CPI. Cost: 1,549 CU per crank. |
| B7-04 | Low (economic) | Ticket defaults, permissionless keepers | Any keeper chooses *when* inside the window a leg lands. The price bound is the one the owner signed: by default the cut's floor is 10% under the mark at arm time, and the restore's cap 5% over. A keeper who is also the counterparty, on a thin book, can fill a leg near that bound or cut late in the window. | **Accepted.** The loss is bounded by what the owner signed; reduce-only, size caps and the restore bound always hold; Brace's keeper cranks as soon as a leg opens. Recommended: tighter defaults on thin markets, or an oracle-relative bound on-chain. |
| B7-05 | Info | Upgrade authority | The program is upgradeable. Whoever holds the upgrade authority could ship code that signs with any live play's delegate, within what each trader granted on Phoenix: position authority (no withdrawal), two actions, until the restore deadline. | **Open, before mainnet.** On devnet the authority is one key (below). Before mainnet: a multisig upgrade authority and a verifiable build, then freeze the program once it is stable. |
| B7-06 | Info | `arm` | `arm` accepts any valid bump the client sends for the play and delegate PDAs, not only the canonical one, so an owner could create more than one play per id. | **Accepted.** It affects only the owner's own plays, and Brace's clients always send the canonical bump. Enforcing it costs about 1.5k CU per extra try on every arm. |
| B7-07 | Info | `cancel` | `cancel` closes the play but does not revoke the Phoenix permission; the client pairs it with `SetPermission(0)`. | **Accepted.** A permission left behind is inert: only this program signs for that delegate, only through a live play at that address, and only the owner can create one there. |
| B7-08 | Info | Clock | Windows are judged on `Clock.unix_timestamp`, which is stake-weighted and can sit seconds off wall time. | **Accepted.** The keeper re-plans on the cluster's own clock before it sends. |
| B7-09 | Info | `lib/markets/attest.ts`, `lib/world/land.ts` | One secret, `BRACE_ATTEST_SECRET`, signs both the residence cookie and World order tokens. | **Accepted.** The inputs cannot collide: order-token inputs start with `world-order.`, and cookie payloads are base64url, which has no `.`. Give each token an explicit prefix if a third type is added. |
| B7-10 | Info | `programs/stub-venue` | Devnet test venue: anyone can move the mark (by design); the permission account's discriminator is not checked; market orders do not check the trader's asset against the orderbook's; position arithmetic is unchecked. | **Accepted.** Devnet only, it holds no value and is not an exchange. Timeout's own checks (orderbook owner and discriminant, the trader's asset id, the measured fill) cover the flows that matter. |
| B7-11 | Info | `programs/timeout/scripts/test.sh` | `pnpm timeout:test` skipped the golden encoder test and the devnet-build lint, though TIMEOUT.md says it runs them. | **Fixed.** Both now run. |
| B7-12 | Low | `lib/timeout/server/tx.ts`, the keeper's dry run | A dry run (no `--send`) still gave the RPC the fully signed transaction to simulate, with the attester's signature on attested legs. The RPC, or anyone it passes the transaction to, could broadcast it, so a rehearsal could land a leg nobody chose to send. Found by the independent re-review. | **Fixed.** A dry run never signs: it simulates the same message unsigned, with signature checks off, and reports no signature. Only a real send asks a key to sign. |

## Independent re-review

A separate reviewer read the fix code after the fixes were committed. It
found no bug in either fix and no way past them. It raised four risks, and
each is now handled:

| Risk raised | What was done |
|---|---|
| Pre-funding Phoenix's permission PDA, created in the same arm transaction, might block arming just as the play PDA did | Tested: `prefunded_permission_address_cannot_block_arm` passes on Phoenix's mainnet binary, which already copes. No change needed. |
| The keeper asked the policy about every leg up front, so an approval could be a minute old by the time a later leg was signed | Fixed (B7-01): the policy is asked right before each leg is signed, and never about a leg past `maxActions`. |
| `sign-when-due` approved every play that names the attester, so run with a real attester key it would sign every user's plays | Fixed (B7-01): it needs `TIMEOUT_ATTEST_PLAYS` and signs only for the plays listed there. |
| A dry run handed the RPC a signed transaction | Fixed: B7-12. |

It also suggested tightening some tests: the re-arm error, an over-funded
play address, the 60k arm compute limit, and proof that the delegate is
refused before Phoenix is called. Those are now in the fork tests.

A second pass read those follow-ups. It also found no bug. Its points, all
handled:

| Point raised | What was done |
|---|---|
| A dry run still signed, zeroing the signatures only in what it sent, and returned the real fee-payer signature: if anything logged it, a single-signer leg was landable | A dry run no longer signs at all (B7-12), and a test spies on both keys |
| The permission pre-fund test tried only an amount below rent | It now also tries one far above rent, checks Phoenix owns the account, and cuts through it |
| A round whose every leg was declined still fetched a blockhash; a slow policy aged the round's one blockhash for later legs | The blockhash is fetched per leg, after its approval (the RPC client caches it for 10 s) |
| `TIMEOUT_ATTEST_PLAYS` entries were not checked to be addresses; a policy with no attester key was dropped silently | Invalid entries are refused; the CLI says when the key is missing |
| The re-arm test matched an error both `CreateAccount` and `Allocate` log; the `maxActions` test never filled the budget early | The test matches `CreateAccount`'s message; a fourth leg proves later legs are never asked |

Still true and accepted: the smoke script's Path B guard probe
(`scripts/timeout-smoke.ts`) simulates a signed owner transaction even
without `--send`. It is a devnet script, the transaction only reads, and
landing it costs one fee.

## Reviewed and sound

- **Signers and owners.** `arm` and `cancel` need the owner's signature; the
  trader account must belong to that owner on Phoenix. Cranks need a signing
  keeper; attested legs need the stored attester as a signer. The play must
  be owned by this program, carry its discriminator, and name the trader
  account and orderbook passed in. Phoenix accounts must be owned by Phoenix.
- **PDAs.** The play is `["play", owner, play_id]` and the delegate
  `["delegate", play]`, both checked on `arm`; the delegate is now checked on
  every crank too (B7-03).
- **CPI targets.** The system program and Phoenix program ids are checked
  before any call.
- **Arithmetic.** Every sum and difference that can overflow is checked or
  saturating; the property test drives the cut and restore math through
  random sizes, fills and manual trades.
- **Bounds.** The cut is reduce-only and capped by size and price. The
  restore is capped by what the cut removed, the owner's restore cap and the
  pre-cut size. Each leg runs once: the status moves Armed → Cut → Restored.
  What filled is measured from the trader account, not trusted from the order.
- **Closing.** `close` pays the owner only. A closed play is owned by the
  system program with no data, so no later instruction in the same
  transaction can load it, and lamports sent to it afterwards revive nothing.
- **Tips.** A tip is paid only when a leg fills, and never takes the play
  below rent.
- **Replay.** An attested signature covers one crank transaction, and the
  status change makes each leg one-shot. The durable-nonce path B order is
  single-use (fork test). A World order token binds the wallet, an expiry two
  minutes out and the hash of the exact message; the server checks the
  wallet's signature over those bytes before relaying.
- **Server keys.** No route signs for a user. The only server signing key,
  `BRACE_COMMIT_SECRET_KEY`, pays for receipt memo commitments. Those run
  only from cron or admin calls that carry a 16+ character bearer secret
  (compared in constant time), and the memo holds only the event id and a
  SHA-256 hash. The residence
  cookie is HMAC-signed, HttpOnly, expires after 30 days, and is refused
  without `BRACE_ATTEST_SECRET` in production.

## Test evidence

Run on Dec 8 2026, UTC times.

| What | Result |
|---|---|
| Baseline, before any change (11:54) | `programs/timeout/scripts/test.sh`: 15 unit and property tests, 6 fork tests, all pass |
| The new tests on the old code (12:00, 12:01) | `prefunded_play_address_cannot_block_arm` **fails**: `Create Account: account … already in use`. `crank_rejects_a_substituted_delegate` **fails**: Phoenix answers `IncorrectAuthority` from inside the CPI, not Timeout's 6012. Three keeper tests **fail**: the keeper simulated and signed the attested leg with no policy. |
| After the fixes (12:01) | `pnpm timeout:test`: fmt clean; clippy `-D warnings` clean on the mainnet and devnet builds; 15 unit and property tests; golden encoder test; SBPF v3 build, 42,720 bytes; **8 of 8 fork tests** on Phoenix's mainnet binary, including the two above |
| After the re-review (12:17) | `pnpm timeout:test` again: all of the above, now **9 of 9 fork tests**. The two new keeper tests (approval timing, dry run) **fail** on the committed keeper and pass after (12:16). |
| After the second pass (12:30) | `pnpm timeout:test`: **9 of 9 fork tests**, same compute. Three keeper tests **fail** on the previous commit (a dry run asked both keys to sign; a declined round fetched a blockhash; a bad play address was accepted) and pass after. |
| Compute, after the fixes (fork tests) | arm 24,922 CU · cut 61,647 · restore 58,409 (before: 25,025 · 60,098 · 56,860) |
| TS client | `pnpm vitest run lib/timeout`: 35 tests pass, including the keeper tests above and the rehearsal policy's |
| Devnet build | `cargo build-sbf --arch v3 --features stub-venue` compiles (40,952 bytes) |

Reproduce:

```bash
pnpm timeout:test                 # the whole program suite, fork tests included (needs network once)
pnpm vitest run lib/timeout       # the TS client and keeper
```

## Program ids and upgrade authority

Read from public RPC (`getAccountInfo`) on Dec 8 2026 at 11:58 UTC.

| Program | Id | Devnet | Mainnet |
|---|---|---|---|
| Timeout | `tmoX8b9HAnmzmJo936Khr4JMJ2QQFkeKBFgbVifDG82` | Deployed, upgradeable. Authority `9MqN98b28Fc37Ftz785S4PQLR5gTLNDArzxLhPBShMY4`; program data `Eew2wAXx5WUdJtezCMFXZjXFfyJBi5DM4GTcrPuB4Fkm`, last deployed at slot 529334430 | Not deployed |
| Stub venue (devnet stand-in for Phoenix) | `StbhWC6a2vfDiTssZE3pnFW8jtcfeL6qWwKKeGSQLV6` | Deployed, upgradeable, same authority | Not deployed |
| Phoenix Eternal (third party) | `EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih` | Not on devnet | Phoenix's own |

The devnet Timeout binary predates these fixes; upgrading it is a separate
step. `solana program deploy` extends the program data account on upgrade.

## Out of scope

- Phoenix, World, Jupiter and the wallets themselves: Brace calls them and
  trusts their programs and APIs.
- The web UI, Privy sign-in, and the liq-odds model's accuracy.
- RPC providers and Vercel's infrastructure.
- Formal verification and fuzzing beyond the property test.
- An external audit. None has been done.
