# Wallets and sign-in

How a trader signs in, which wallet signs, and what happens when a signature
fails. Brace never holds a key: every transaction is built and simulated on
the server, then signed in the trader's own wallet.

## Two ways in, one account

| Way in | What happens | Who holds the key |
|---|---|---|
| **Email** (Privy) | A six-digit code by email, entered in Brace's own connect modal. The first sign-in creates a Solana wallet for the account (an embedded wallet). | Privy's isolated iframe. Brace never sees it; the trader approves each transaction in Privy's confirmation screen, and can export the key from the account menu. |
| **Phantom, Solflare, Backpack, MetaMask, Nightly** or any Wallet Standard wallet | Connected directly from the same modal's wallet step (`standard:connect`), not through Privy: the Brace Markets Privy app has Solana wallet sign-in off. | The wallet. |

On a phone without a wallet extension, the Phantom, Solflare and Backpack
rows open Brace inside that wallet's own browser (its browse universal link,
`lib/wallet/deeplinks.ts`), where it connects like an extension. MetaMask and
Nightly link to their install pages.

### The connect modal

Every **Sign in** and **Connect wallet** opens one modal
(`app/_components/auth/ConnectModal.tsx`), a centered card on desktop and a
bottom sheet on phones:

1. **Log in or sign up**: the Brace Markets wordmark, an email field and
   **Continue**, which stays disabled until the address is valid. The
   6-digit code is entered in the same modal, with a back arrow, a resend
   timer and **Use another email**.
2. **Continue with Wallet** opens the wallet step (back arrow returns, the
   typed email kept): Phantom, Solflare, Backpack, MetaMask and Nightly with
   their own marks, each **Detected** when this browser has it, otherwise
   **Install** (or **Open in app** on a phone), then any other Wallet
   Standard wallet found.

The footer links the [Terms of Service](https://bracemarkets.com/terms) and says Brace never holds
the trader's keys. Without a Privy app id, or when the account menu asks for
a wallet (**Switch wallet**), the modal opens on the wallet step. There is no
Google button: Google login is off in the Brace Markets Privy app (see
Configuration).

A trader can have both: an email account and a browser wallet. The account
menu's **Signing wallet** picks which one signs, and the choice is kept on the
device. Only one wallet signs at a time.

The header shows the account (the email, or the wallet's short address), a
wallet mark with the Solana mark at its corner (ringed in amber on a test
network), and, at 1440 px and wider, the SOL balance
(narrower, it is in the menu, so the header row never overflows). The menu
shows the wallet type ("Brace wallet · Privy embedded" or "Phantom · browser
wallet"), the network, the address with copy and an explorer link, SOL and
USDC, a warning when SOL is too low to pay fees, deposit and withdraw,
**Switch wallet**, **Test signing**, **Export wallet key** (email accounts),
**Disconnect** and **Sign out**.

## One signer path

Components never call a wallet. They use two hooks and one function:

| API | File | Use |
|---|---|---|
| `useBraceAccount()` | `lib/wallet/account.ts` | Who is signed in, which wallet signs, network, balances, connect modal state |
| `useBraceSigner(owner)` | `lib/wallet/account.ts` | Whether the signing wallet is `owner` (`ready`), another wallet (`other`) or none (`none`) |
| `signWithBrace(tx, { owner })` | `lib/wallet/signer.ts` | Sign a transaction Brace built. Throws a `SignerError` with a code |

Phoenix orders and Neutralize legs (`lib/trade/client.ts`), covers
(`useCover`), World orders (`useWorldCover`) and Test signing
(`lib/wallet/check-client.ts`) all sign through `signWithBrace`. The Timeout
program's keeper and the receipts' memo commitments are signed on the server
by Brace's own keys, not by a trader.

Before the wallet is asked, `signWithBrace` checks:

1. a wallet is connected;
2. it is the account's owner (`owner`);
3. it supports the network Brace is on;
4. it can sign transactions;
5. it holds at least 0.00002 SOL (the last balance read, if under two minutes old).

A failure at any step, or in the wallet, becomes one code with one message
and one next step:

| Code | Message | Next step offered |
|---|---|---|
| `rejected` | You declined in your wallet. Nothing was sent. | Review again |
| `wrong-wallet` | The connected wallet does not own this account. | Switch wallet |
| `wrong-network` | Your wallet is on a different Solana network. | Switch wallet |
| `insufficient-sol` | Not enough SOL to pay the network fee. | The address to send about 0.01 SOL to, with Copy |
| `expired-blockhash` | The transaction expired before it was signed. | Review again (a fresh blockhash) |
| `locked` | Your wallet is locked. Unlock it, then try again. | Try again |
| `timeout` | The wallet did not answer in 120 s. Nothing was sent. | Try again |
| `no-wallet` | No wallet is connected. | Sign in or connect |
| `unsupported` | This wallet cannot sign Solana transactions for Brace. | Switch wallet |

The codes are in `lib/wallet/errors.ts`; the transaction review shows them
with `data-code` and `SignerRecovery`. A review older than 45 s is rebuilt
before signing, so an expired blockhash is rare. A balance read before a
deposit does not block: a low cached balance is read again before the
trader is refused.

### Signing with an email account

Privy shows its own confirmation (network, fee, the wallet), then a
"Signed" screen; the signature comes back to Brace when the trader closes
that screen, and the screen says so. Two details keep this working inside
Brace:

- Privy draws these screens in Headless UI's portal on `<body>`. Brace's
  transaction sheet, funds dialog and Neutralize drawer are modal
  `<dialog>`s, which make the rest of the page inert, so while a signature
  is pending the portal sits inside the topmost modal dialog
  (`lib/auth/privy-layer.ts`) and goes back afterwards.
- Privy's screen reads the chain for its fee display. It gets the public
  mainnet and devnet endpoints; the private `SOLANA_RPC_URL` stays on the
  server.

A failure inside Privy's SDK turns off email sign-in for that page view
with a message; it never takes the page down, and browser wallets keep
working.

## Network

`NEXT_PUBLIC_TIMEOUT_NETWORK` (`mainnet`, `devnet` or `fork`) sets the chain
Brace asks the wallet to sign for, the explorer links and the network label
in the menu. The server's `SOLANA_RPC_URL` must point at the same cluster.
Production is mainnet.

## Test signing

**Test signing** in the account menu proves the signing wallet works,
end to end, on the deployment's network:

1. `POST /api/wallet/check` `{"action":"build","owner"}` builds one memo
   transaction, "Brace wallet check <time>", paid by that wallet, and
   simulates it.
2. The wallet signs it through `signWithBrace`.
3. `POST /api/wallet/check` `{"action":"send"}` relays it only if it is
   exactly what step 1 builds: a legacy or v0 message with one signer, the
   payer and the memo program as its only keys, one memo instruction with no
   accounts and that exact text, and no lookup tables. The payer's signature
   is verified before anything reaches Solana. Then it waits for
   confirmation. Any other transaction is refused, so the route cannot relay
   arbitrary transactions.

It costs the network fee (5,000 lamports) on that cluster. The route allows
10 requests a minute per client.

## Configuration

| Variable | Effect |
|---|---|
| `NEXT_PUBLIC_PRIVY_APP_ID` | Turns on email sign-in. Without it the modal offers wallets only |
| `NEXT_PUBLIC_TIMEOUT_NETWORK` | `mainnet` (default), `devnet` or `fork` |

The Privy app (dashboard.privy.io) is set up as: email login on; Google, X and
Solana wallet sign-in off (Google is under **User management → Authentication
→ Socials**; turning it on is the first step to a "Continue with Google"
button, which Brace would then add through Privy's OAuth login); Solana embedded wallets created on login for all
users; Ethereum off; no fiat on-ramp. Privy loads only on the origins in
**Allowed origins** (for this app, `https://bracemarkets.com` and
`https://www.bracemarkets.com`). On any other origin, including localhost,
Privy's frame is blocked and email sign-in cannot finish; browser wallets still
connect. Add `http://localhost:3000` there to test email sign-in locally.

The SDK loads only when someone opens the connect modal or already has a
session, so read-only pages never download it.

## Tests

- **Unit** (`pnpm test`): error classification (`lib/wallet/errors.test.ts`),
  the checks before signing (`lib/wallet/signer.test.ts`), and the Test
  signing relay's validation (`lib/wallet/check.test.ts`).
- **e2e** (`e2e/wallet-connect.spec.ts`, desktop and phone): scripted Wallet
  Standard wallets named Phantom and Solflare (`e2e/fixtures/mock-wallet.ts`)
  that sign with a real Ed25519 key. The modal's first step (Continue
  disabled until the email is valid; Continue with Wallet and back, the email
  kept; it runs only in a build with a Privy app id) and its wallet step
  (all five wallets, Detected or Install, the Terms link); connecting from
  the modal; header,
  wallet type, network and SOL; copy; switching to Solflare, and a declined
  switch that leaves Phantom signing; staying connected after a reload;
  disconnecting; a declined connect and a retry;
  phone deep links; and a portfolio Close that is declined, then retried and
  relayed, refused for no SOL before the wallet is asked, and refused for a
  wallet that does not own the account. The relay and balances are mocked.
  These run without a Privy app id, as in CI.
- **Devnet** (`e2e/wallet-devnet.spec.ts`, opt-in): with `E2E_DEVNET_WALLETS`
  naming funded devnet keys and a server built for devnet, each scripted
  wallet runs Test signing and the test reads the transaction back from
  devnet.

Email sign-in needs a real inbox and an allowed origin, so CI does not run
it. It was checked on devnet as below.

## Verified on devnet (Dec 8, 2026)

A local production build of this branch with `NEXT_PUBLIC_TIMEOUT_NETWORK=devnet`
and a devnet RPC. Every transaction below was signed through `signWithBrace`
and read back with `getTransaction` (confirmed, no error, fee payer as shown).

| Wallet | How | Signature |
|---|---|---|
| Scripted "Phantom" `9Wb7…twSc` | Test signing (`e2e/wallet-devnet.spec.ts`) | [`5DVpZewK…xYq8b7s`](https://explorer.solana.com/tx/5DVpZewKiNhDESpnVEJV7WMbkLQ6KWgNwVBq2e82TSYGeYGQLYgXgX3M6QPLe4yhAYDc9gin5ZZdkqzGrxYq8b7s?cluster=devnet) |
| Scripted "Solflare" `Esox…Ssz8` | Test signing (`e2e/wallet-devnet.spec.ts`) | [`4R3J4BYo…LpojaQ5S`](https://explorer.solana.com/tx/4R3J4BYoXZqEBrvKyMNhhZ41ur6KY2wz91hUd5B6eueHVBhWDh91mUW7723ofH8XB9NcEiUWLmuzkzpCLpojaQ5S?cluster=devnet) |
| Email account's embedded wallet `Dvq1…CTzx`, created at first sign-in | Test signing from the account menu: Privy confirmation, Approve, Close | [`3mBFYqXy…beufZ2`](https://explorer.solana.com/tx/3mBFYqXypfYxr1j7dd1p9H3dRSU8WcaVbvyNc8Es2XtjfbxLApQ3SS42fegyhm8pPfX1eznxJ2M3Ha1ZjYbeufZ2?cluster=devnet) |
| The same embedded wallet | Inside the portfolio's transaction sheet (a modal dialog) | [`3yXnAFYv…w94Jazd`](https://explorer.solana.com/tx/3yXnAFYv3yfoudzXn8VxujzZVZtKqA4nvwN35vc7WyjSVsNDXsWNNtyX9ghKrTaHDtcNqGNte1gDEMMBmw94Jazd?cluster=devnet) |

How these were run:

- The scripted wallets are Playwright's Wallet Standard wallets with
  throwaway devnet keys, not the Phantom and Solflare apps.
- Privy accepts only the bracemarkets.com origins, so for the email rows the
  test browser served the local devnet build at `https://bracemarkets.com`
  (Playwright request routing). The one-time code came from a throwaway
  inbox.
- Phoenix is not on devnet, so in the transaction-sheet row the trader's
  Phoenix state and the build were mocked: the build returned a real devnet
  memo transaction paid by the embedded wallet, and the test relayed the
  signed bytes to devnet itself.
