# On-chain proof

Every on-chain action Brace has taken, with its signature, the network, and
what it proves. Each entry was read back from a public RPC on December 8,
2026. Nothing here is a simulation unless it says so.

| # | Action | Network | Status | What it proves |
|---|---|---|---|---|
| 1 | [Timeout program deployed, then upgraded](#1-timeout-program-deployed-and-upgraded-devnet) | Solana devnet | **Done**, Dec 4 2026 | The sign-once Timeout program builds, deploys and upgrades under one authority on a public cluster |
| 2 | [Two full Timeout plays: arm → cut → restore → close → revoke](#2-two-full-timeout-plays-devnet) | Solana devnet | **Done**, 2 runs, 0 failed transactions | A trader signs once and permissionless keepers do the rest; the keeper's cut and restore are enforced by the program, not trusted |
| 3 | [Path B: a pre-signed, guarded reduce order on a durable nonce](#3-path-b-a-pre-signed-guarded-reduce-order-devnet) | Solana devnet | **Done**, 2 runs | The fallback that delegates nothing works on chain |
| 4 | [The same plan against Phoenix's real mainnet binary](#4-the-same-plan-against-phoenixs-real-mainnet-binary-local-validator) | Local validator + LiteSVM running Phoenix's mainnet program | **PASS 17/17**, twice; the 6 fork tests re-run on Dec 8 | The CPI into Phoenix's real `PlaceMarketOrderDelegated` works byte for byte |
| 5 | [Every Phoenix trader read from chain](#5-every-phoenix-trader-read-from-chain-mainnet-read-only) | Solana mainnet (read-only) | **Live**, re-scanned on read once the last scan is 15 minutes old | The venue board decodes Phoenix's on-chain Global Trader Index, not a seed list |
| 6 | [Frozen quotes committed by memo before each release](#6-frozen-quotes-committed-before-each-release-mainnet) | Solana mainnet | **Pending**: the first is scheduled for Dec 8 12:30–13:10 UTC | Quotes cannot be edited after the print |
| 7 | [User trades relayed by Brace](#7-user-trades-relayed-by-brace-mainnet) | Solana mainnet | **0 so far** (`/stats`) | Nothing yet; counted honestly |
| 8 | [Every user action tested end to end](ONCHAIN-PROOF.md) | Solana devnet; mainnet by simulation | **19/19** on devnet, **13/13** simulated, Dec 8 2026 | Each action goes through the app's own routes and lands, and each failure tells the user what to do. Phoenix and World have no devnet; Phoenix is simulated only, and World is not tested |
| 9 | [Wallet signing checks: email and browser wallets](#9-wallet-signing-checks-devnet) | Solana devnet | **Done**, Dec 8 2026, 4 transactions | An email account's embedded wallet and Wallet Standard wallets sign through Brace's one signer path, and the result lands |

Not on mainnet: the Timeout program. Deploying it needs about 1 SOL and a
wallet already activated on Phoenix. The plan is in
[TIMEOUT.md](TIMEOUT.md#mainnet-test-plan).

## 1. Timeout program deployed and upgraded (devnet)

| | Address |
|---|---|
| Timeout program (Pinocchio, SBPF v3; 40,952 bytes since the Dec 8 upgrade) | [`tmoX8b9HAnmzmJo936Khr4JMJ2QQFkeKBFgbVifDG82`](https://explorer.solana.com/address/tmoX8b9HAnmzmJo936Khr4JMJ2QQFkeKBFgbVifDG82?cluster=devnet) |
| Stub venue (stands in for Phoenix, which is not on devnet) | [`StbhWC6a2vfDiTssZE3pnFW8jtcfeL6qWwKKeGSQLV6`](https://explorer.solana.com/address/StbhWC6a2vfDiTssZE3pnFW8jtcfeL6qWwKKeGSQLV6?cluster=devnet) |
| Upgrade authority (deployer) | [`9MqN98b28Fc37Ftz785S4PQLR5gTLNDArzxLhPBShMY4`](https://explorer.solana.com/address/9MqN98b28Fc37Ftz785S4PQLR5gTLNDArzxLhPBShMY4?cluster=devnet) |

| Time (UTC) | Slot | Transaction | Signature |
|---|---|---|---|
| Dec 4 09:06:06 | 529333255 | Stub venue deployed (`BPFLoaderUpgradeable` deploy) | [`Q9HuXC…QYUZ`](https://explorer.solana.com/tx/Q9HuXCgFQzpq2KHR8tZj6VZhEj4fLxjiu5YGiN4ZaTeGn8tBXJuxUtLLs8S8we6BrKsKGKvquiEToUc2L9zQYUZ?cluster=devnet) |
| Dec 4 09:06:53 | 529333454 | Timeout program deployed | [`4fbXa2…hnTP`](https://explorer.solana.com/tx/4fbXa2NRpzhi4WkN6gvDZyytiSTdLa4TmwBt5A4Z6dWc7TVUBRfP2VuS8tAKLyVJ53YA9ubfwR2H7oqDStnshnTP?cluster=devnet) |
| Dec 4 09:10:01 | 529334233 | Stub venue upgraded by the same authority | [`27soXT…gGew`](https://explorer.solana.com/tx/27soXTFypoDhcdLzMj9YjGzLhdWDVYriV9s1zieiW7muBs3rzpBdSTNwQpgqqBpT85NUQjUQSpkggYKcZ35MgGew?cluster=devnet) |
| Dec 4 09:10:48 | 529334430 | Timeout program upgraded by the same authority | [`2CGoAB…4Mcc`](https://explorer.solana.com/tx/2CGoABLaoRXgfzNLafYBBLJ7B4GdYQgJz25oCJZBHZtuWbY6bA1cQHcahUA5cbCRLoy24RseUzgDjTdSEXg64Mcc?cluster=devnet) |
| Dec 8 12:53:37 | 530828841 | Timeout program data extended by 10,240 bytes, for the bigger fixed build | [`5CyXNN…6Gjpu`](https://explorer.solana.com/tx/5CyXNNgnpwBrtGqgDP1WW5xkFNRxrGmvnAbeuC8VsvcW21PCUMHv9yGhyFqotvTyKZg3AP8Tnzd9e2YGKMS6Gjpu?cluster=devnet) |
| Dec 8 12:59:16 | 530830252 | Timeout program upgraded to the [security review](SECURITY.md#deployed-on-devnet)'s fixed code (40,952 bytes, SHA-256 `ac9d5ec1…4232`) | [`XfhX87…KZUj`](https://explorer.solana.com/tx/XfhX87jAu7tZT8Z9K4bLjHdcTdBVQes3MfLrbXJHJ8MYW1jbgzwvH3micuxFsjPUwat2dTzUZ6FXE1drudgKZUj?cluster=devnet) |

The program address is the same on every network. Mainnet `getAccountInfo`
for it returns `null` today: it has not been deployed there.

## 2. Two full Timeout plays (devnet)

`pnpm timeout:devnet` ran the mainnet test plan twice: once after the fresh
deploy, once after the upgrade. Each run used a new trader and a new keeper.
The stub venue lists a SOL market at $150 and opens a 20 SOL long for the
trader. Then:

1. **Arm.** The trader signs **one** transaction: Timeout `Arm` plus the
   venue's `CreatePermission` and `SetPermission`. The permission lets the
   play's PDA trade but not withdraw, and it expires at the restore deadline.
2. **Cut.** A keeper, not the trader, sends Timeout `Cut` inside the window.
   The program checks the clock, the bounds and the size, then CPIs the
   venue's delegated market order (reduce-only, price-capped).
3. **Restore.** After the window the keeper sends `Restore`. The program
   allows no more than what the cut removed.
4. **Close.** The keeper closes the finished play and the rent goes back to
   the trader.
5. **Revoke.** The trader sets the permission back to zero.

**Run 1** (fresh deploy). Trader
[`G6G7i4…G7Xp`](https://explorer.solana.com/address/G6G7i4ZMjTwn7n2JKd8P24ntJh88aVSYHhoMMtKoG7Xp?cluster=devnet),
keeper
[`5GKYPM…gMvn`](https://explorer.solana.com/address/5GKYPM6MP3oFhXtRQQovko6Di8ZvpA2JB8yBrFZFgMvn?cluster=devnet).

| Time (UTC) | Step | Signer | Instructions | CU | Signature |
|---|---|---|---|---|---|
| 09:07:11–14 | Venue setup: market, trader, 20 SOL long | trader | stub setup ×3 | — | [`3un6zh…SvSz`](https://explorer.solana.com/tx/3un6zhsWU2KFAEWDFpwtN8utSxGwu1M12nLUefpD6kC9pZzAMWiX25WQxeVef5JbHjTa1zsfJSjQVfGhSnWGSvSz?cluster=devnet), [`itr2eT…pWc9`](https://explorer.solana.com/tx/itr2eTfZhLrT3U6BaCaYJNH4yDDjjtcWMfHTq5zyA8q2oVGiUPG4gG2pQJQJ3Q7WNdYWHbEUnPvWGAxKjSRpWc9?cluster=devnet), [`1QdU23…Ta1P`](https://explorer.solana.com/tx/1QdU234XuKd91qj2sZxsK6qFcM5nkfo3SwfQp8qhVEAJTr4pwCxUFKmV6GX9r3qp2FFXq8ac9Ri2GwJDhVTa1P?cluster=devnet) |
| 09:07:17 | **Arm**, one signature | trader | `Timeout.Arm` + `CreatePermission` + `SetPermission` | 9,607 | [`2HjGsT…pB9P`](https://explorer.solana.com/tx/2HjGsTzyiUDW95M6HsE1nozuKSNtvSjyU6bYr9zhQFeuN42kS1RKFT1mRSxgKexTiXRAfdmP4sZKDznXYQPfpB9P?cluster=devnet) |
| 09:07:49 | **Cut** on the clock | keeper | `Timeout.Cut` → CPI delegated order (`stub fill`) | 5,141 | [`XRedzs…AqdC`](https://explorer.solana.com/tx/XRedzsz9gyioBdNwgvtumCmyQP4f9US8tZiwYQo9th7Cpj6iyHkY9aRTM8MtTj9aGwPwJsJaJviA2E55revAqdC?cluster=devnet) |
| 09:08:29 | **Restore** after the window | keeper | `Timeout.Restore` → CPI delegated order (`stub fill`) | 5,149 | [`61gCUu…yZdH`](https://explorer.solana.com/tx/61gCUuTYK4RuHRojayJr48ixEvWLpBtR9jWDpwJGtG2Dm3aL3SP1QuUfW7Ug4tnmMfvLnkRt1sJhHkg8PaW4yZdH?cluster=devnet) |
| 09:08:36 | **Close**, rent to the trader | keeper | `Timeout.Close` | 956 | [`3qrXKc…mX6b`](https://explorer.solana.com/tx/3qrXKcZJeKZzA2C4pAviuRpWMehVxU763zkEBSpb9N3QRSnd12hsGtH9EHUSC89Pu5ugK8jZ2HScYgSzQ84zmX6b?cluster=devnet) |
| 09:08:38 | **Revoke** the permission | trader | `SetPermission` (0) | 460 | [`QHHyu5…2GQB`](https://explorer.solana.com/tx/QHHyu5Jz565zjJucKkNZ256xaRcZCQGf93ZDidcFgn9b41ognyrhGbwhEWyAF5F1NoLm7Ezk6HR1p6iX1Ku2GQB?cluster=devnet) |

**Run 2** (after the upgrade). Trader
[`4ATfvj…fAUW`](https://explorer.solana.com/address/4ATfvjdGsHzevbna9UV9q2jdZkous1dga5taW7UWfAUW?cluster=devnet),
keeper
[`ESdFTk…JRCD`](https://explorer.solana.com/address/ESdFTkCfgL37BtUUPcyF1YV1qQuaXce32BcZmhPyJRCD?cluster=devnet).

| Time (UTC) | Step | Signer | CU | Signature |
|---|---|---|---|---|
| 09:11:05–07 | Venue setup | trader | — | [`63FHPm…oYHW`](https://explorer.solana.com/tx/63FHPmr6cSTk2hGiNw2R3JZxpFufZVugK6BK2eRCJBBftLXyssqx3Ef9YHHJvUrcrd6qoaraEbGXpvzGoyQPoYHW?cluster=devnet), [`4q1YAD…KVyq`](https://explorer.solana.com/tx/4q1YADSBeSenr3Fhji9e3wy2A8qvAVb5yg9oZM6zBgRXd2zLR62Fv5H7KUfToJKaTKYkpGFuUQTg3Mv75W5jKVyq?cluster=devnet) |
| 09:11:10 | **Arm** | trader | 9,607 | [`5EeiKR…qhYp`](https://explorer.solana.com/tx/5EeiKRrgm5LU7xqF5vRGyBTt1nT9bs4ZHQA54mxgr5dEvCv8eDMb4KZ6Aa8QB4kyATVwLGNKHLHYkhQq75qCqhYp?cluster=devnet) |
| 09:11:42 | **Cut** | keeper | 5,141 | [`3qkpAN…Xffa`](https://explorer.solana.com/tx/3qkpANWC6rFwbaqLVv9qHKkUnJhdg3k5Z6PnrGWxT3TV72XNCejjhRQvq5Mzb2RnTa3VGsoxanhyswV3jEcKXffa?cluster=devnet) |
| 09:12:22 | **Restore** | keeper | 5,149 | [`43G4AH…TMo2`](https://explorer.solana.com/tx/43G4AHHxMHbD3NseukvAPXtWqmKmvUHFcgzP471TBzQVQnZua7TFX1Qvvqnr157N2WWWSnqNVTAx7tXN4EkKTMo2?cluster=devnet) |
| 09:12:29 | **Close** | keeper | 956 | [`2SnzVg…4EKW`](https://explorer.solana.com/tx/2SnzVgvLKJrt6VXNnoaufbVRqCqkM4xU2ZpmwZLA7YRScJfrsuLMvD9rEWqZVX96X8MUSyuENDbsPH1dN7Yt4EKW?cluster=devnet) |
| 09:12:31 | **Revoke** | trader | 460 | [`4hR7ep…jmJG`](https://explorer.solana.com/tx/4hR7epSWCH4uLwb5WBEaZjgcVk4fk1HHu4MVPwcisTdkMoYpL7x25Ghadh1JpNSr4mf2FShCp7CjonLnZeVjjmJG?cluster=devnet) |

All 21 transactions that touch the two programs succeeded (`err: null`).

## 3. Path B: a pre-signed, guarded reduce order (devnet)

For wallets that will not delegate, the trader pre-signs a reduce order on a
durable nonce. Timeout's `Guard` instruction sits in front of the order and
fails the whole transaction unless the clock is inside the window and the
position is what was planned. A replay is refused.

| Run | Time (UTC) | Instructions | CU | Signature |
|---|---|---|---|---|
| 1 | Dec 4 09:09:04 | `AdvanceNonceAccount` + `Timeout.Guard` + `PlaceMarketOrder` | 1,131 | [`5crDJC…HKmp`](https://explorer.solana.com/tx/5crDJCea28GmHQfAYga1w7H6sp5VYaVKLxkUcutJfRatJjDLT27DravBGhJamThfM8UWX28q3sfAVBZsrZCRHKmp?cluster=devnet) |
| 2 | Dec 4 09:12:57 | same | 1,131 | [`2wtXdB…xEKS`](https://explorer.solana.com/tx/2wtXdBB5pzZJbwZE4rF8w9d8kHqgybi45EjLEwUoyDvpA7hDau2xyUqQNx8XYqcbZ4aTdghFhXxtNsyaQLTpxEKS?cluster=devnet) |

## 4. The same plan against Phoenix's real mainnet binary (local validator)

Phoenix is not on devnet, so the delegated-order path was also run against
Phoenix's **mainnet** program, fetched read-only and loaded into LiteSVM and
`solana-test-validator` (Agave 4.1.2). This is a local cluster, not a public
one, so there are no public signatures; it is reproducible with one command.

| Check | Result |
|---|---|
| `pnpm timeout:fork` (deploy, arm, keeper cut, keeper restore, close, revoke, path B) | **PASS 17/17**, run twice ([TIMEOUT.md](TIMEOUT.md#fork-the-real-phoenix-binary-on-a-real-validator--pass-1717)) |
| `programs/timeout/scripts/test.sh`, re-run Dec 8 2026 after the [security review](SECURITY.md) fixes | fmt and clippy clean; 15 unit and property tests; golden encoder test; SBPF v3 build (42,720 bytes); 9 fork tests on Phoenix's mainnet binary, all pass |
| Compute units on Phoenix's real program (fork tests) | arm 24,922 · cut 61,647 · restore 58,409 · a user-signed reduce order 42,164 |

## 5. Every Phoenix trader read from chain (mainnet, read-only)

The board and the receipts loop do not keep a list of wallets. They decode
Phoenix's **Global Trader Index**, an on-chain red-black tree, then resolve
each trader account's owner with `getMultipleAccounts` (`lib/receipts/discovery.ts`).

```bash
curl -s https://bracemarkets.com/api/v1/venue/risk | jq .coverage
```

On Dec 8 2026 the scan of 09:42 UTC returned: 139 trader authorities read,
0 failed, 87 with open positions, 597 positions, $17.36M of position notional,
read at mainnet slot `478945095`. Phoenix's own OI for the venue was about
$51.6M (it includes liquidity-provider inventory, which is not in the trader
index).

Each scan is a fresh read, so the counts move: scans earlier that day (08:01
to 09:10 UTC) read 137 to 139 authorities and 568 to 594 positions.

## 6. Frozen quotes committed before each release (mainnet)

Before each release, the receipts loop hashes the frozen quotes (SHA-256 of
canonical JSON) and sends a memo `brace:quotes:v1:<eventId>:<sha256>` to
Solana, signed by a key used only for this (`lib/receipts/commit.ts`). A
commitment counts only if its block time is before the release. `/r/<event>`
shows the Solscan link, and **Verify** re-hashes the committed JSON in the
browser and checks it against the memo. How it works: [RECEIPTS.md](RECEIPTS.md#committed-on-solana).

| Release | Commit window (UTC) | Signature |
|---|---|---|
| US trade balance `trade-2026-12-08` | Dec 8 12:30–13:10 | missed. Brace's store (Vercel Blob) was suspended through the window, so nothing could be frozen or committed |
| Fed decision `fed-2026-12-09` | Dec 9 18:00–18:40 | pending. The first commitment with positions in it |
| US CPI `cpi-2026-12-10` | Dec 10 12:30–13:10 | pending |

Where the commitments live: since Dec 8 2026 (13:56 UTC, deploy `eb2229d9`), the
commitment record and the committed JSON are kept in Postgres on Railway
(project `brace-storage`), read by `/api/receipts/<event>/commitment` and
`/committed`. The site stays on Vercel. A Railway cron ticks the loop every 5
minutes, so the commit windows no longer depend on Vercel Hobby crons or
GitHub's scheduler ([RECEIPTS.md](RECEIPTS.md#storage)). Before that the
store was Vercel Blob, which was suspended on the Hobby plan, and the route
answered 503.

Schedule: [JUDGING-WEEK.md](JUDGING-WEEK.md). Check from a terminal:

```bash
curl -s "https://bracemarkets.com/api/receipts/fed-2026-12-09/commitment?chain=1" | jq .
# {"commitment":null} until the memo lands; then the signature, memo and block time
```

The receipts loop already ran off chain before this: the Dec 4 jobs report
froze 626 Phoenix positions 50 minutes before the print (not committed on
chain) and settled after it (expected 0.4 touches, 1 happened). That
snapshot and receipt were in the Vercel Blob store, which can no longer be
read, so `/r/jobs-2026-12-04` no longer shows them.

## 7. User trades relayed by Brace (mainnet)

Brace never holds a key. When a trader buys on World or sends a Phoenix
order, they sign it in their own wallet. Brace relays it and counts it once
by its signature (`/stats`).

```bash
curl -s https://bracemarkets.com/stats | jq '{phoenixOrders, worldHedges, wallets, quotes}'
```

On Dec 8 2026 at 09:48 UTC, the seven days to date showed
`phoenixOrders: 0`, `worldHedges: 0`, `wallets: 2`, `quotes: 998`. No user
trade has been relayed yet, and Brace does not claim one.

## 9. Wallet signing checks (devnet)

The account menu's **Test signing** builds a one-memo transaction paid by the
signing wallet, the wallet signs it through `signWithBrace`, and Brace
relays it. Run on a devnet build on Dec 8 2026
([WALLETS.md](WALLETS.md#verified-on-devnet-dec-8-2026) has how):

| Wallet | Signature |
|---|---|
| Email account's embedded wallet `Dvq1Wng1kTEXLnTi8uUV6RRo6iCtNWy6c8ds7VMoCTzx` | [`3mBFYqXy…beufZ2`](https://explorer.solana.com/tx/3mBFYqXypfYxr1j7dd1p9H3dRSU8WcaVbvyNc8Es2XtjfbxLApQ3SS42fegyhm8pPfX1eznxJ2M3Ha1ZjYbeufZ2?cluster=devnet) (account menu), [`3yXnAFYv…w94Jazd`](https://explorer.solana.com/tx/3yXnAFYv3yfoudzXn8VxujzZVZtKqA4nvwN35vc7WyjSVsNDXsWNNtyX9ghKrTaHDtcNqGNte1gDEMMBmw94Jazd?cluster=devnet) (inside the transaction sheet) |
| Scripted Wallet Standard "Phantom" `9Wb7rRosaUSnjNxiLwwGWEFcDNPdtRweUACmf2LYtwSc` | [`5DVpZewK…xYq8b7s`](https://explorer.solana.com/tx/5DVpZewKiNhDESpnVEJV7WMbkLQ6KWgNwVBq2e82TSYGeYGQLYgXgX3M6QPLe4yhAYDc9gin5ZZdkqzGrxYq8b7s?cluster=devnet) |
| Scripted Wallet Standard "Solflare" `Esoxhtg6zzEEVrxSMv6ak7LtU8UdmrmjHpTsreiVSsz8` | [`4R3J4BYo…LpojaQ5S`](https://explorer.solana.com/tx/4R3J4BYoXZqEBrvKyMNhhZ41ur6KY2wz91hUd5B6eueHVBhWDh91mUW7723ofH8XB9NcEiUWLmuzkzpCLpojaQ5S?cluster=devnet) |

The scripted wallets are test wallets with throwaway keys, not the Phantom
and Solflare apps.

## Verify any signature yourself

```bash
# any signature above; devnet entries need the devnet RPC
curl -s https://api.devnet.solana.com -H 'content-type: application/json' -d '{
  "jsonrpc":"2.0","id":1,"method":"getTransaction",
  "params":["2HjGsTzyiUDW95M6HsE1nozuKSNtvSjyU6bYr9zhQFeuN42kS1RKFT1mRSxgKexTiXRAfdmP4sZKDznXYQPfpB9P",
            {"encoding":"json","maxSupportedTransactionVersion":0}]}' | jq '.result.meta.err, .result.meta.logMessages[:4]'

# or with the Solana CLI
solana confirm -v 2HjGsTzyiUDW95M6HsE1nozuKSNtvSjyU6bYr9zhQFeuN42kS1RKFT1mRSxgKexTiXRAfdmP4sZKDznXYQPfpB9P -u devnet

# every transaction that touched the Timeout program
curl -s https://api.devnet.solana.com -H 'content-type: application/json' -d '{
  "jsonrpc":"2.0","id":1,"method":"getSignaturesForAddress",
  "params":["tmoX8b9HAnmzmJo936Khr4JMJ2QQFkeKBFgbVifDG82"]}' | jq '.result | length'
```

Instruction names come from the first data byte of each Timeout instruction
(`programs/timeout/src/instruction.rs`: 0 Arm, 1 Cut, 2 Restore, 3 Cancel,
4 Close, 5 Guard) and the venue's Phoenix discriminators
(`programs/stub-venue/src/lib.rs`).
