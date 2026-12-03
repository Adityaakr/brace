#!/usr/bin/env bash
# Forked-validator tests for lib/trade: start a surfpool fork of mainnet,
# run lib/trade/server/fork.test.ts against it, stop it. Keys live only on the fork.
set -euo pipefail
PORT="${BRACE_FORK_PORT:-18899}"
command -v surfpool >/dev/null || { echo "surfpool not found: https://docs.surfpool.run" >&2; exit 1; }
LOG="$(mktemp -t brace-fork.XXXXXX)"
surfpool start --network mainnet --no-tui --no-deploy --no-studio --ci -y -p "$PORT" -w "$((PORT + 1))" >"$LOG" 2>&1 &
PID=$!
trap 'kill $PID 2>/dev/null || true' EXIT
for _ in $(seq 1 60); do
  if curl -s -X POST -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"getSlot"}' "http://127.0.0.1:$PORT" | grep -q result; then break; fi
  sleep 0.5
done
BRACE_FORK_RPC="http://127.0.0.1:$PORT" pnpm exec vitest run lib/trade/server/fork.test.ts --silent=false
