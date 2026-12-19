#!/usr/bin/env bash
# Runs the Phase 0 black-box HTTP contract conformance suite against the live Rust
# `timesheet-server` binary (backed by `ledger-store`) in an isolated temp workspace.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
if [[ -n "${CONFORMANCE_PORT:-}" ]]; then
  PORT="$CONFORMANCE_PORT"
else
  PORT="$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1]); s.close()')"
fi
ORIGIN="${CONFORMANCE_ORIGIN:-https://log.example.test}"
BIN="${TIMESHEET_RS_BIN:-$REPO_ROOT/server-rs/target/debug/timesheet-server}"

if [[ ! -x "$BIN" ]]; then
  echo "[conformance] building timesheet-server..."
  cargo build --locked --manifest-path "$REPO_ROOT/server-rs/Cargo.toml" --bin timesheet-server
fi

TMP_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/ct-rs-conformance-XXXXXX")"
SRV_PID=""
cleanup() {
  if [[ -n "$SRV_PID" ]]; then
    kill "$SRV_PID" 2>/dev/null || true
    wait "$SRV_PID" 2>/dev/null || true
  fi
  rm -rf "$TMP_ROOT"
}
trap cleanup EXIT

mkdir -p "$TMP_ROOT/data" "$TMP_ROOT/files" \
  "$TMP_ROOT/static/s" "$TMP_ROOT/static/login" \
  "$TMP_ROOT/static/register" "$TMP_ROOT/static/redeem"
printf '<!doctype html><html><body>app</body></html>\n' > "$TMP_ROOT/static/index.html"
printf '<!doctype html><html><body>share</body></html>\n' > "$TMP_ROOT/static/s/index.html"
printf '<!doctype html><html><body>login</body></html>\n' > "$TMP_ROOT/static/login/index.html"
printf '<!doctype html><html><body>register</body></html>\n' > "$TMP_ROOT/static/register/index.html"
printf '<!doctype html><html><body>redeem</body></html>\n' > "$TMP_ROOT/static/redeem/index.html"

export LEDGER_DIR="$TMP_ROOT/data"
export FILES_DIR="$TMP_ROOT/files"
export STATIC_DIR="$TMP_ROOT/static"
export HOST="127.0.0.1"
export PORT="$PORT"
export APP_ORIGIN="$ORIGIN"
export CSRF_HMAC_KEY="ci-conformance-csrf-key-32-bytes"

"$BIN" serve > "$TMP_ROOT/server.log" 2>&1 &
SRV_PID=$!

for _ in $(seq 1 50); do
  if curl -fsS "http://127.0.0.1:$PORT/api/config" > /dev/null 2>&1; then
    break
  fi
  sleep 0.1
done

if ! curl -fsS "http://127.0.0.1:$PORT/api/config" > /dev/null 2>&1; then
  echo "[conformance] server failed to start; log:" >&2
  cat "$TMP_ROOT/server.log" >&2
  exit 1
fi

cd "$REPO_ROOT"
TSX_BIN="$REPO_ROOT/node_modules/.bin/tsx"
if [[ ! -x "$TSX_BIN" ]]; then
  TSX_BIN="npx --no-install tsx"
fi

echo "[conformance] running Phase 0 black-box suite against http://127.0.0.1:$PORT..."
CONFORMANCE_BASE_URL="http://127.0.0.1:$PORT" \
CONFORMANCE_ORIGIN="$ORIGIN" \
CONFORMANCE_CLI_BIN="$BIN" \
$TSX_BIN --test server/conformance/contract.conformance.test.ts
