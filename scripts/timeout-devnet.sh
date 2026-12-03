#!/usr/bin/env bash
# Devnet rehearsal of the Timeout deploy and play flow, no real funds.
#
# Phoenix has no devnet, so plays trade on programs/stub-venue (Phoenix's
# permission + delegated-order instructions on a one-position account) and
# Timeout is built with --features stub-venue. Proves on a public network:
# deploys with an upgrade authority, an upgrade, permission grant/revoke,
# arm, keeper cut and restore, close, and path B.
#
#   DEPLOYER_KEYPAIR=<funded devnet keypair> pnpm timeout:devnet
#
# Env:
#   DEPLOYER_KEYPAIR         pays deploys (~0.9 SOL peak, ~0.56 SOL stays as program rent)
#   TIMEOUT_PROGRAM_KEYPAIR  the tmoX... program keypair (kept outside the repo)
#   STUB_PROGRAM_KEYPAIR     the Stbh... stub venue keypair (kept outside the repo)
#   TEST_WALLET_KEYPAIR      trader (default: a fresh key funded from the deployer)
#   SOLANA_RPC_URL           default https://api.devnet.solana.com
#   OUT_DIR                  manifest + run summary (default .devnet/)
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
URL="${SOLANA_RPC_URL:-https://api.devnet.solana.com}"
OUT="${OUT_DIR:-$ROOT/.devnet}"
KEYS="${KEYS_DIR:-$HOME/firstmate/data/brace-timeout/keys}"
DEPLOYER="${DEPLOYER_KEYPAIR:?set DEPLOYER_KEYPAIR to a funded devnet keypair}"
TIMEOUT_KP="${TIMEOUT_PROGRAM_KEYPAIR:-$KEYS/brace_timeout-keypair.json}"
STUB_KP="${STUB_PROGRAM_KEYPAIR:-$KEYS/stub_venue-keypair.json}"
mkdir -p "$OUT"

[ "$(solana-keygen pubkey "$TIMEOUT_KP")" = "tmoX8b9HAnmzmJo936Khr4JMJ2QQFkeKBFgbVifDG82" ] || { echo "wrong TIMEOUT_PROGRAM_KEYPAIR" >&2; exit 1; }
[ "$(solana-keygen pubkey "$STUB_KP")" = "StbhWC6a2vfDiTssZE3pnFW8jtcfeL6qWwKKeGSQLV6" ] || { echo "wrong STUB_PROGRAM_KEYPAIR" >&2; exit 1; }

echo "== build (SBPF v3): stub venue, and Timeout with --features stub-venue"
(cd "$ROOT/programs/stub-venue" && cargo build-sbf --arch v3 >/dev/null)
(cd "$ROOT/programs/timeout" && cargo build-sbf --arch v3 --features stub-venue --sbf-out-dir target/deploy-devnet >/dev/null)

deploy() { # name so keypair max-len
  if solana program show "$(solana-keygen pubkey "$3")" -u "$URL" --keypair "$DEPLOYER" >/dev/null 2>&1; then
    echo "-- upgrade $1 (proves the upgrade authority)"
  else
    echo "-- deploy $1"
  fi
  solana program deploy "$2" --program-id "$3" --keypair "$DEPLOYER" --max-len "$4" \
    --with-compute-unit-price 10000 --use-rpc -u "$URL" | grep -E 'Signature|Program Id'
  solana program show "$(solana-keygen pubkey "$3")" -u "$URL" --keypair "$DEPLOYER" | grep -E 'Program Id|Authority|Last Deployed|Balance'
}

echo "== deployer $(solana-keygen pubkey "$DEPLOYER"): $(solana balance -u "$URL" "$(solana-keygen pubkey "$DEPLOYER")")"
deploy "stub venue" "$ROOT/programs/stub-venue/target/deploy/brace_stub_venue.so" "$STUB_KP" 32000
deploy "Timeout (stub-venue build)" "$ROOT/programs/timeout/target/deploy-devnet/brace_timeout.so" "$TIMEOUT_KP" 48000

TRADER="${TEST_WALLET_KEYPAIR:-$OUT/trader.json}"
KEEPER="${KEEPER_KEYPAIR:-$OUT/keeper.json}"
for kp in "$TRADER" "$KEEPER"; do
  [ -f "$kp" ] || solana-keygen new --no-bip39-passphrase -s -o "$kp" >/dev/null
  bal=$(solana balance -u "$URL" "$(solana-keygen pubkey "$kp")" --lamports | awk '{print $1}')
  if [ "$bal" -lt 50000000 ]; then
    solana transfer -u "$URL" --keypair "$DEPLOYER" --allow-unfunded-recipient "$(solana-keygen pubkey "$kp")" 0.06 >/dev/null
  fi
done

echo "== venue setup"
(cd "$ROOT" && SOLANA_RPC_URL="$URL" TEST_WALLET_KEYPAIR="$TRADER" VENUE_OUT="$OUT/venue.json" pnpm -s exec tsx scripts/timeout-devnet-setup.ts)

echo "== the mainnet test plan, on devnet"
(cd "$ROOT" && NEXT_PUBLIC_TIMEOUT_NETWORK=${NETWORK:-devnet} SOLANA_RPC_URL="$URL" TIMEOUT_VENUE="$OUT/venue.json" \
  TEST_WALLET_KEYPAIR="$TRADER" KEEPER_KEYPAIR="$KEEPER" BRACE_PRIORITY_FEE_MICROLAMPORTS=1000 \
  LEAD_SECS="${LEAD_SECS:-30}" WINDOW_SECS="${WINDOW_SECS:-40}" OUT="$OUT/run.json" \
  pnpm -s timeout:smoke --send)
