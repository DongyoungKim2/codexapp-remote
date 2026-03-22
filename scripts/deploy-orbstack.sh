#!/bin/sh
set -eu

ROOT_DIR=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
ENV_FILE="${ENV_FILE:-$ROOT_DIR/.env}"

find_compose_runner() {
  if command -v docker-compose >/dev/null 2>&1; then
    printf '%s\n' "docker-compose"
    return 0
  fi

  if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
    printf '%s\n' "docker compose"
    return 0
  fi

  if [ -x /Applications/OrbStack.app/Contents/MacOS/xbin/docker-compose ]; then
    printf '%s\n' "/Applications/OrbStack.app/Contents/MacOS/xbin/docker-compose"
    return 0
  fi

  if [ -x /Applications/OrbStack.app/Contents/MacOS/xbin/docker ] \
    && /Applications/OrbStack.app/Contents/MacOS/xbin/docker compose version >/dev/null 2>&1; then
    printf '%s\n' "/Applications/OrbStack.app/Contents/MacOS/xbin/docker compose"
    return 0
  fi

  return 1
}

if [ ! -f "$ENV_FILE" ]; then
  echo "Missing env file: $ENV_FILE" >&2
  exit 1
fi

COMPOSE_RUNNER=$(find_compose_runner || true)
if [ -z "$COMPOSE_RUNNER" ]; then
  echo "Could not find docker compose or docker-compose. Install OrbStack or add its CLI to PATH." >&2
  exit 1
fi

set -a
. "$ENV_FILE"
set +a

export DOCKER_BRIDGE_INTERNAL_URL="${DOCKER_BRIDGE_INTERNAL_URL:-http://host.docker.internal:${CODEX_REMOTE_BRIDGE_PORT:-8787}}"
export DOCKER_BRIDGE_UPSTREAM="${DOCKER_BRIDGE_UPSTREAM:-host.docker.internal:${CODEX_REMOTE_BRIDGE_PORT:-8787}}"
export DOCKER_NEXT_PUBLIC_BRIDGE_URL="${DOCKER_NEXT_PUBLIC_BRIDGE_URL:-}"
export CODEX_REMOTE_EDGE_PORT="${CODEX_REMOTE_EDGE_PORT:-8080}"

cd "$ROOT_DIR"

echo "Using compose runner: $COMPOSE_RUNNER"
echo "Publishing OrbStack edge on http://127.0.0.1:${CODEX_REMOTE_EDGE_PORT}"
echo "Bridge upstream inside containers: ${DOCKER_BRIDGE_INTERNAL_URL}"

sh -c "$COMPOSE_RUNNER up -d --build"
