#!/usr/bin/env bash
# One command for the Timeout program: lint, unit/property tests, SBF build,
# and fork tests against the real Phoenix mainnet binaries (fetched read-only
# from mainnet RPC and cached for 24h; no transactions, no keys, no funds).
#
#   programs/timeout/scripts/test.sh          # everything
#   SKIP_FORK=1 programs/timeout/scripts/test.sh   # no network
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$here"

cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo clippy --features stub-venue -- -D warnings
cargo test --lib
cargo test --test golden
cargo build-sbf --arch v3
ls -l target/deploy/brace_timeout.so

if [[ "${SKIP_FORK:-0}" != "1" ]]; then
  PHOENIX_MAINNET_BPF_PROGRAMS=1 \
  RISE_SDK_LOCALNET_REQUIRE_PROGRAMS=1 \
  cargo test --test fork -- --nocapture --test-threads=4 2>&1 | grep -E '^test |test result|PERF'
fi
