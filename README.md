# Codex Remote

Thin web client for the Codex Mac app runtime on a Mac mini.

## Apps

- `apps/bridge`: Fastify bridge that either spawns `codex app-server` over `stdio` or attaches to a desktop-owned `codex app-server` websocket, then exposes SQLite-backed thread state, approvals, and SSE.
- `apps/web`: Next.js client for project registration, existing thread browsing, live response streaming, and approval handling.
- `packages/shared`: shared thread/project contracts and schemas.

## What changed

This project no longer spins up its own `responses_local` + shell runtime. The bridge now talks to the locally installed Codex app runtime through `codex app-server`, and the web UI behaves like a thin remote client for that runtime.

## Quick start on the Mac mini

1. Make sure Codex Desktop is installed and the binary exists at `/Applications/Codex.app/Contents/Resources/codex`, or set `CODEX_REMOTE_CODEX_BINARY` to the right path.
2. Copy `.env.example` values into your shell, `launchd`, or another service manager.
3. Install dependencies with `pnpm install`.
4. Start the bridge with `pnpm dev:bridge`.
5. Start the web app with `pnpm dev:web`.
6. Open the web UI and register allowlisted project directories.

## Transport modes

### `spawn-stdio`

- Default mode.
- The bridge launches its own `codex app-server` child process.
- Set `CODEX_REMOTE_APP_SERVER_TRANSPORT=spawn-stdio`.

### `websocket`

- Attach mode for a desktop-owned `codex app-server`.
- Set:
  - `CODEX_REMOTE_APP_SERVER_TRANSPORT=websocket`
  - `CODEX_REMOTE_APP_SERVER_URL=ws://127.0.0.1:9234`
- Launch Codex Desktop through the wrapper so the desktop-owned `app-server` listens on that websocket:

```bash
chmod +x /Users/dongyoungkim/Projects/codexapp-remote/scripts/codex-desktop-ws-wrapper.sh
CODEX_CLI_PATH=/Users/dongyoungkim/Projects/codexapp-remote/scripts/codex-desktop-ws-wrapper.sh \
  /Applications/Codex.app/Contents/MacOS/Codex
```

- The wrapper forwards everything to the real Codex CLI and only appends `--listen ws://127.0.0.1:9234` when Desktop launches `codex app-server`.

## Runtime model

- The bridge keeps one long-lived `codex app-server` connection open over either `stdio` or websocket.
- The UI lists currently available non-archived threads, including existing desktop threads that the bridge can import.
- Each registered project is just an allowlisted `cwd`.
- A new web thread starts a new Codex thread, immediately submits the first user message, and then streams normalized events over SSE.
- Existing threads can be imported on demand and continued from the web UI.

## Docker

Because the bridge must execute the macOS Codex binary, the `bridge` service should run on the Mac host, not inside a Linux container.

The provided `docker-compose.yml` is therefore for the web + Caddy edge only:

1. Run the bridge directly on the Mac mini.
2. Set `CODEX_REMOTE_SESSION_TOKEN` and start the host bridge.
3. Start the containerized web stack with `docker compose up --build`.
4. Open [http://localhost:8080](http://localhost:8080).

The containers proxy `/api/*` to the host bridge at `host.docker.internal:8787`, which matches the macOS-hosted bridge use case.

## Notes

- Caddy and `launchd` examples live in `config/`.
- The bridge stores SQLite state under `./state` by default.
- The bridge authenticates `/api/*` with `CODEX_REMOTE_SESSION_TOKEN` when that token is set.
