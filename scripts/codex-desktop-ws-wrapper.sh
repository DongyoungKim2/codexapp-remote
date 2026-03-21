#!/bin/sh
set -eu

REAL_CLI_PATH="${CODEX_REMOTE_REAL_CLI_PATH:-/Applications/Codex.app/Contents/Resources/codex}"
LISTEN_URL="${CODEX_REMOTE_DESKTOP_WS_URL:-ws://127.0.0.1:9234}"

if [ "${1-}" = "app-server" ]; then
  for arg in "$@"; do
    if [ "$arg" = "--listen" ]; then
      exec "$REAL_CLI_PATH" "$@"
    fi
  done

  exec "$REAL_CLI_PATH" "$@" --listen "$LISTEN_URL"
fi

exec "$REAL_CLI_PATH" "$@"
