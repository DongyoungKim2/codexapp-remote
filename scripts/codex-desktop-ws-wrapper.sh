#!/bin/sh
set -eu

REAL_CLI_PATH="${CODEX_REMOTE_REAL_CLI_PATH:-/Applications/Codex.app/Contents/Resources/codex}"
LISTEN_URL="${CODEX_REMOTE_DESKTOP_WS_URL:-ws://127.0.0.1:9234}"
STDERR_LOG_PATH="${CODEX_REMOTE_DESKTOP_WS_STDERR_LOG:-$HOME/Library/Logs/com.openai.codex/codex-desktop-ws-wrapper.stderr.log}"

if [ "${1-}" = "app-server" ]; then
  mkdir -p "$(dirname "$STDERR_LOG_PATH")"

  for arg in "$@"; do
    if [ "$arg" = "--listen" ]; then
      exec "$REAL_CLI_PATH" "$@" 2>>"$STDERR_LOG_PATH"
    fi
  done

  exec "$REAL_CLI_PATH" "$@" --listen "$LISTEN_URL" 2>>"$STDERR_LOG_PATH"
fi

exec "$REAL_CLI_PATH" "$@"
