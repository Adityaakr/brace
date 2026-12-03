#!/usr/bin/env bash
# Mainnet-fork rehearsal of the Timeout test plan, no real funds:
#   1. build programs/timeout (SBPF v3, like Phoenix's own mainnet binary)
#   2. build a Phoenix exchange on the real mainnet binary (LiteSVM fixture),
#      open a 20 SOL long, export every account + keys + a venue manifest
#   3. start solana-test-validator with Phoenix's mainnet binary and that state
#   4. deploy Timeout exactly as docs/TIMEOUT.md says (fresh deployer, --max-len)
#   5. run `pnpm timeout:smoke --send` against it (arm, keeper cut, bounded
#      restore, close, revoke, path B), then stop the validator
#
# Why not surfpool: surfpool 1.0 cannot execute Phoenix's SBPF v3 binary
# (InvalidProgramForExecution); Agave's solana-test-validator can.
#
#   pnpm timeout:fork            # run the rehearsal and stop
#   KEEP=1 pnpm timeout:fork     # leave the validator running (http://127.0.0.1:8899)
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PROGRAM="$ROOT/programs/timeout"
DIR="${BRACE_FORK_DIR:-$ROOT/.fork}"
PROGRAM_KEYPAIR="${TIMEOUT_PROGRAM_KEYPAIR:-}"
PORT="${PORT:-8899}"
URL="http://127.0.0.1:$PORT"

for bin in solana solana-test-validator cargo-build-sbf; do
  command -v "$bin" >/dev/null || { echo "missing $bin (install the Agave CLI)" >&2; exit 1; }
done

echo "== build (SBPF v3)"
(cd "$PROGRAM" && cargo build-sbf --arch v3 >/dev/null)

echo "== export fork state from the mainnet Phoenix binary"
rm -rf "$DIR" && mkdir -p "$DIR"
(cd "$PROGRAM" && BRACE_FORK_EXPORT_DIR="$DIR" PHOENIX_MAINNET_BPF_PROGRAMS=1 RISE_SDK_LOCALNET_REQUIRE_PROGRAMS=1 \
  cargo test -q --test fork export_fork_rehearsal_state -- --nocapture | grep exported)
CACHE="$PROGRAM/target/deploy/.cache"

echo "== start solana-test-validator"
solana-test-validator --reset --quiet --ledger "$DIR/ledger" --rpc-port "$PORT" --faucet-port $((PORT + 1012)) \
  --bpf-program EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih "$CACHE/phoenix_eternal-mainnet.so" \
  --bpf-program EMBERpYNE6ehWmXymZZS2skiFmCa9V5dp14e1iduM5qy "$CACHE/phoenix_ember_program-mainnet.so" \
  --account-dir "$DIR/accounts" >"$DIR/validator.log" 2>&1 &
VALIDATOR=$!
if [ -z "${KEEP:-}" ]; then trap 'kill $VALIDATOR 2>/dev/null || true' EXIT; fi
for _ in $(seq 1 60); do solana -u "$URL" slot >/dev/null 2>&1 && break; sleep 1; done

echo "== deploy Timeout (fresh deployer, as on mainnet)"
solana-keygen new --no-bip39-passphrase -s -o "$DIR/keys/deployer.json" >/dev/null
solana -u "$URL" airdrop 5 "$(solana-keygen pubkey "$DIR/keys/deployer.json")" >/dev/null
if [ -z "$PROGRAM_KEYPAIR" ]; then
  # The real vanity keypair lives outside the repo; any keypair rehearses the
  # flow, but the client targets tmoX..., so prefer the real one when present.
  PROGRAM_KEYPAIR="$PROGRAM/target/deploy/brace_timeout-keypair.json"
  for candidate in "$HOME/firstmate/data/brace-timeout/keys/brace_timeout-keypair.json"; do
    [ -f "$candidate" ] && PROGRAM_KEYPAIR="$candidate"
  done
fi
if [ "$(solana-keygen pubkey "$PROGRAM_KEYPAIR")" != "tmoX8b9HAnmzmJo936Khr4JMJ2QQFkeKBFgbVifDG82" ]; then
  echo "TIMEOUT_PROGRAM_KEYPAIR must be the tmoX... program keypair (the client targets that id)" >&2; exit 1
fi
solana program deploy "$PROGRAM/target/deploy/brace_timeout.so" --program-id "$PROGRAM_KEYPAIR" \
  --keypair "$DIR/keys/deployer.json" --max-len 65000 --with-compute-unit-price 50000 -u "$URL" | tail -1
solana program show tmoX8b9HAnmzmJo936Khr4JMJ2QQFkeKBFgbVifDG82 --keypair "$DIR/keys/deployer.json" -u "$URL" | grep -E 'Authority|Data Length|Balance'

echo "== run the mainnet test plan against the fork"
(cd "$ROOT" && SOLANA_RPC_URL="$URL" TIMEOUT_VENUE="$DIR/venue.json" \
  TEST_WALLET_KEYPAIR="$DIR/keys/owner.json" KEEPER_KEYPAIR="$DIR/keys/keeper.json" \
  NEXT_PUBLIC_TIMEOUT_NETWORK=fork LEAD_SECS="${LEAD_SECS:-20}" WINDOW_SECS="${WINDOW_SECS:-30}" OUT="$DIR/rehearsal.json" \
  pnpm -s timeout:smoke --send)

if [ -n "${KEEP:-}" ]; then echo "validator left running at $URL (pid $VALIDATOR)"; fi
