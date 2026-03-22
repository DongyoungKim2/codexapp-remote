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

TAILSCALE_BIN=$(find_bin "$(command -v tailscale 2>/dev/null || true)" /Applications/Tailscale.app/Contents/MacOS/tailscale /opt/homebrew/bin/tailscale /usr/local/bin/tailscale)

if [ -z "${TAILSCALE_BIN:-}" ]; then
  echo "tailscale CLI was not found." >&2
  exit 1
fi

if [ -f "$ENV_FILE" ]; then
  set -a
  . "$ENV_FILE"
  set +a
fi

EDGE_PORT="${CODEX_REMOTE_EDGE_PORT:-8080}"

"$TAILSCALE_BIN" serve --bg --https=443 "http://127.0.0.1:${EDGE_PORT}"
"$TAILSCALE_BIN" serve status
