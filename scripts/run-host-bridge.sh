#!/bin/sh
set -eu

ROOT_DIR=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
ENV_FILE="${ENV_FILE:-$ROOT_DIR/.env}"

find_bin() {
  for candidate in "$@"; do
    if [ -x "$candidate" ]; then
      printf '%s\n' "$candidate"
      return 0
    fi
  done
  return 1
}

COREPACK_BIN=$(find_bin "$(command -v corepack 2>/dev/null || true)" /opt/homebrew/bin/corepack /usr/local/bin/corepack)
PNPM_BIN=$(find_bin "$(command -v pnpm 2>/dev/null || true)" /opt/homebrew/bin/pnpm /usr/local/bin/pnpm)

if [ ! -f "$ENV_FILE" ]; then
  echo "Missing env file: $ENV_FILE" >&2
  exit 1
fi

if [ -z "${COREPACK_BIN:-}" ] && [ -z "${PNPM_BIN:-}" ]; then
  echo "Neither corepack nor pnpm was found in PATH or common install locations." >&2
  exit 1
fi

set -a
. "$ENV_FILE"
set +a

export CODEX_REMOTE_BRIDGE_HOST="${CODEX_REMOTE_BRIDGE_HOST:-0.0.0.0}"
export CODEX_REMOTE_BRIDGE_PORT="${CODEX_REMOTE_BRIDGE_PORT:-8787}"

cd "$ROOT_DIR"

if [ -n "${COREPACK_BIN:-}" ]; then
  "$COREPACK_BIN" pnpm --filter @codex-remote/shared build
  "$COREPACK_BIN" pnpm --filter @codex-remote/bridge build
  exec "$COREPACK_BIN" pnpm --filter @codex-remote/bridge start
fi

"$PNPM_BIN" --filter @codex-remote/shared build
"$PNPM_BIN" --filter @codex-remote/bridge build
exec "$PNPM_BIN" --filter @codex-remote/bridge start
