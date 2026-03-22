# Codex Remote

Thin web client for the Codex Mac app runtime on a Mac mini.

## Apps

- `apps/bridge`: Fastify bridge that normally spawns its own `codex app-server` over `stdio`, then exposes SQLite-backed thread state, approvals, and SSE.
- `apps/web`: Next.js client for project registration, existing thread browsing, live response streaming, and approval handling.
- `packages/shared`: shared thread/project contracts and schemas.

## What changed

This project no longer spins up its own `responses_local` + shell runtime. The bridge now talks to the locally installed Codex app runtime through `codex app-server`, and the web UI behaves like a thin remote client for that runtime.

## Recommended run mode

Use this project as a separate mobile/web client over shared persisted Codex threads.

- Run Codex Desktop normally.
- Run the bridge in `spawn-stdio` mode.
- Open the web UI, sync snapshots, and continue saved threads from there.

This is the stable path today. It does not live-mirror the desktop window, but both clients can work against the same saved thread history.

## Quick start on the Mac mini

### 1. Prepare `.env`

```bash
cd /Users/dongyoungkim/Projects/codexapp-remote
cp .env.example .env
```

Set at least these values in `.env`:

```bash
CODEX_REMOTE_APP_SERVER_TRANSPORT=spawn-stdio
CODEX_REMOTE_CODEX_BINARY=/Applications/Codex.app/Contents/Resources/codex
CODEX_REMOTE_REPO_ALLOWLIST=/Users/dongyoungkim/Projects
CODEX_REMOTE_SESSION_TOKEN=change-me
BRIDGE_AUTH_TOKEN=change-me
NEXT_PUBLIC_BRIDGE_TOKEN=change-me
NEXT_PUBLIC_BRIDGE_URL=http://localhost:8787
BRIDGE_INTERNAL_URL=http://localhost:8787
```

Use the same token value for `CODEX_REMOTE_SESSION_TOKEN`, `BRIDGE_AUTH_TOKEN`, and `NEXT_PUBLIC_BRIDGE_TOKEN` for the simplest local setup.

### 2. Install dependencies

```bash
cd /Users/dongyoungkim/Projects/codexapp-remote
corepack pnpm install
```

### 3. Launch Codex Desktop normally

Open Codex from the Dock, Spotlight, or Applications as you usually do.

### 4. Start the bridge

```bash
cd /Users/dongyoungkim/Projects/codexapp-remote
set -a
source .env
set +a
corepack pnpm dev:bridge
```

Optional health check:

```bash
curl -H "x-codex-token: change-me" http://localhost:8787/healthz
```

### 5. Start the web app

In a second terminal:

```bash
cd /Users/dongyoungkim/Projects/codexapp-remote
set -a
source .env
set +a
corepack pnpm dev:web
```

### 6. Open the web UI

- Local access: [http://localhost:3000](http://localhost:3000)
- Remote access over Tailscale: `http://<mac-mini-tailscale-ip>:3000`

### 7. Typical usage

- Register a workspace from the home screen when you want to start a new web-owned thread.
- Open an existing imported thread when you want to continue a desktop conversation from mobile.
- Use `Sync now` on the home screen or `Sync` inside a thread when the desktop app changed a saved thread elsewhere.

## Transport modes

### `spawn-stdio`

- Default mode.
- The bridge launches its own `codex app-server` child process.
- Set `CODEX_REMOTE_APP_SERVER_TRANSPORT=spawn-stdio`.

### `websocket`

- Experimental only.
- The bridge can attach to a websocket `app-server`, but this is not the recommended stock Codex Desktop path.
- In current testing, forcing Desktop to launch `codex app-server --listen ws://...` can leave the desktop UI blank because it stops behaving like the normal `stdio` transport that Desktop expects.
- Keep `CODEX_REMOTE_APP_SERVER_TRANSPORT=spawn-stdio` unless you are explicitly experimenting with custom launch/injection work.

## Runtime model

- The bridge keeps one long-lived `codex app-server` connection open, normally over `stdio`.
- The UI lists currently available non-archived threads, including existing desktop threads that the bridge can import.
- Each registered project is just an allowlisted `cwd`.
- A new web thread starts a new Codex thread, immediately submits the first user message, and then streams normalized events over SSE.
- Existing threads can be imported on demand and continued from the web UI.
- The web UI should be treated as a separate client over shared persisted threads, not as a perfect live mirror of the desktop window. If the desktop app does not immediately show a web-authored turn, reopening or refreshing that thread there is expected.

## Simple Docker + Tailscale setup

Use this when you want the web UI in Docker, but still need the bridge to run on macOS.

Architecture:

- Mac host: bridge (`apps/bridge`)
- Docker/OrbStack: web UI + Caddy
- Tailscale Serve: public HTTPS entrypoint to Caddy

### 1. Prepare `.env`

```bash
cd /Users/dongyoungkim/Projects/codexapp-remote
cp .env.example .env
```

Set these values:

```bash
CODEX_REMOTE_APP_SERVER_TRANSPORT=spawn-stdio
CODEX_REMOTE_CODEX_BINARY=/Applications/Codex.app/Contents/Resources/codex
CODEX_REMOTE_REPO_ALLOWLIST=/Users/dongyoungkim/Projects

CODEX_REMOTE_SESSION_TOKEN=change-me
BRIDGE_AUTH_TOKEN=change-me
NEXT_PUBLIC_BRIDGE_TOKEN=change-me

CODEX_REMOTE_BRIDGE_PORT=8787
DOCKER_BRIDGE_INTERNAL_URL=http://host.docker.internal:8787
DOCKER_BRIDGE_UPSTREAM=host.docker.internal:8787
DOCKER_NEXT_PUBLIC_BRIDGE_URL=
CODEX_REMOTE_EDGE_PORT=8080
```

Rules:

- Use the same token value for `CODEX_REMOTE_SESSION_TOKEN`, `BRIDGE_AUTH_TOKEN`, and `NEXT_PUBLIC_BRIDGE_TOKEN`.
- Leave `DOCKER_NEXT_PUBLIC_BRIDGE_URL` empty.

### 2. Start the bridge on the Mac host

```bash
cd /Users/dongyoungkim/Projects/codexapp-remote
./scripts/run-host-bridge.sh
```

Check it:

```bash
curl -H "x-codex-token: change-me" http://localhost:8787/healthz
```

### 3. Start the Docker web stack

```bash
cd /Users/dongyoungkim/Projects/codexapp-remote
./scripts/deploy-orbstack.sh
```

Open locally:

- [http://127.0.0.1:8080](http://127.0.0.1:8080)

### 4. Turn on Tailscale access

```bash
cd /Users/dongyoungkim/Projects/codexapp-remote
./scripts/expose-tailscale.sh
```

Check the published URL:

```bash
/Applications/Tailscale.app/Contents/MacOS/tailscale serve status
```

Then open the HTTPS URL shown by Tailscale from another device on your tailnet.

### 5. Everyday commands

```bash
# rebuild and restart the Docker web app
./scripts/deploy-orbstack.sh

# stop Docker containers
/Applications/OrbStack.app/Contents/MacOS/xbin/docker-compose down

# turn off Tailscale Serve
/Applications/Tailscale.app/Contents/MacOS/tailscale serve reset
```

### 6. If it does not work

- If the web UI loads but chat fails, the host bridge is probably not running.
- If remote access fails, check `tailscale serve status`.
- If Docker is running but the app is stale, rerun `./scripts/deploy-orbstack.sh`.

## Notes

- Caddy and `launchd` examples live in `config/`.
- The bridge stores SQLite state under `./state` by default.
- The bridge authenticates `/api/*` with `CODEX_REMOTE_SESSION_TOKEN` when that token is set.
